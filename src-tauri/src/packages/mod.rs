//! パッケージ検索（SPEC.md §4.9）。TeX Live のデータベースを主に使い、CTAN から取得した一覧があれば足す。

pub mod ctan;
pub mod folders;
pub mod install;
mod search;
pub(crate) mod tlpdb;
mod words;

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::Path;

use serde::{Deserialize, Serialize};

use search::{SearchIndex, Source};
use words::{Dictionary, Word};

/// topic の無いパッケージを入れるフォルダの key
const NO_TOPIC: &str = "";
const OTHERS: &str = "その他";

#[derive(Debug, Default, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Package {
    pub name: String,
    /// CTAN での名前
    pub key: String,
    pub caption: String,
    pub description: String,
    pub topics: Vec<String>,
    #[serde(skip)]
    also: Vec<String>,
    /// TeX Live の更新番号。大きいほど新しい
    pub revision: u32,
    /// `\usepackage` に書ける名前。先頭がおもなもの
    pub styles: Vec<String>,
    pub classes: Vec<String>,
    /// おもな中身が文書クラスか。付属の .sty があるものも含む
    pub is_class: bool,
    /// 「文書クラス」のタブに出すか。中身の分からない未インストールのものは、分類で決める
    pub in_class_tab: bool,
    pub installed: bool,
    /// まとめて配布されているときの、まとまりの名前
    pub bundle: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Topic {
    pub key: String,
    pub name: String,
    /// CTAN の英語の説明
    pub details: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Category {
    pub name: String,
    pub topics: Vec<Topic>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub packages: Vec<Package>,
    pub categories: Vec<Category>,
    /// TeX Live のデータベースが見つかったか
    pub texlive: bool,
    /// CTAN の一覧を取得した時刻（UNIX 時間のミリ秒）
    pub ctan_updated: Option<u64>,
}

#[derive(Deserialize)]
struct Extra {
    well_known: HashSet<String>,
    main: HashMap<String, String>,
    main_class: HashMap<String, String>,
    package: Vec<ExtraPackage>,
}

#[derive(Deserialize)]
struct ExtraPackage {
    name: String,
    bundle: String,
    caption: String,
    topics: Vec<String>,
    /// CTAN での名前。省略すると `name` と同じ
    key: Option<String>,
}

#[derive(Deserialize)]
struct CategoryFile {
    category: Vec<CategoryRow>,
}

#[derive(Deserialize)]
struct CategoryRow {
    name: String,
    topics: Vec<(String, String)>,
}

#[derive(Debug, Serialize)]
pub struct SearchResult {
    /// 検索文から読み取った言葉
    pub words: Vec<Word>,
    /// 辞書に無かった言葉
    pub unknown: Vec<String>,
    /// 一致したパッケージの名前。関連の強い順
    pub hits: Vec<String>,
    /// 上位の結果と同じ分類のパッケージ
    pub similar: Vec<String>,
}

/// 文書で使っているパッケージと、その代わりになるもの
#[derive(Debug, Serialize)]
pub struct Used {
    /// `\usepackage` に書かれていた名前
    pub name: String,
    /// それを含むパッケージ
    pub package: Option<String>,
    pub alternatives: Vec<String>,
}

pub struct Library {
    pub catalog: Catalog,
    index: SearchIndex,
    dictionary: Dictionary,
    well_known: HashSet<String>,
    by_name: HashMap<String, usize>,
    by_style: HashMap<String, usize>,
    by_topic: HashMap<String, Vec<usize>>,
}

impl Library {
    /// TeX Live のデータベースと、取得してある CTAN の一覧から作る
    pub fn load(cache: &Path) -> Result<Self, String> {
        let read = |path: std::path::PathBuf| {
            std::fs::read(&path)
                .map(|b| String::from_utf8_lossy(&b).into_owned())
                .map_err(|e| format!("{} を読めません: {e}", path.display()))
        };
        let mut database = tlpdb::locate().map(read).transpose()?;
        // 利用者のフォルダに入れたものを、後ろに続ける
        if let (Some(all), Some(path)) = (&mut database, tlpdb::user_database()) {
            all.push_str("\n\n");
            all.push_str(&read(path)?);
        }
        let installed = crate::texlive::installed();
        let files: HashSet<String> = installed
            .packages
            .into_iter()
            .chain(installed.classes)
            .collect();
        Self::build(database.as_deref(), &files, &ctan::cached(cache))
    }

    /// `files` は入っている .sty と .cls の名前
    fn build(
        database: Option<&str>,
        files: &HashSet<String>,
        online: &ctan::Cached,
    ) -> Result<Self, String> {
        let extra: Extra = toml::from_str(include_str!("../../resources/pkg_extra.toml"))
            .expect("pkg_extra.toml の書式が正しくありません");
        let mut packages = collect(database, files, online, &extra);
        packages.sort_by_cached_key(|p| p.name.to_lowercase());

        let details: BTreeMap<String, String> =
            serde_json::from_str(include_str!("../../resources/ctan_topics.json"))
                .expect("ctan_topics.json の書式が正しくありません");
        let mut by_topic: HashMap<String, Vec<usize>> = HashMap::new();
        for (i, p) in packages.iter().enumerate() {
            for topic in &p.topics {
                by_topic.entry(topic.clone()).or_default().push(i);
            }
            // CTAN の一覧だけにあるものは、分類をまだ取得していないだけ
            if p.topics.is_empty() && p.revision > 0 {
                by_topic.entry(NO_TOPIC.into()).or_default().push(i);
            }
        }
        let categories = categorize(&by_topic, &details, database.is_some());

        let index = SearchIndex::build(packages.iter().map(|p| {
            Source {
                name: format!("{} {}", p.name, p.key),
                caption: &p.caption,
                description: &p.description,
                topics: p
                    .topics
                    .iter()
                    .map(|t| format!("{t} {}. ", details.get(t).map_or("", String::as_str)))
                    .collect(),
            }
        }))
        .map_err(|e| format!("パッケージの索引を作れません: {e}"))?;

        let mut by_name = HashMap::new();
        let mut by_style = HashMap::new();
        for (i, p) in packages.iter().enumerate() {
            by_name.insert(p.name.to_lowercase(), i);
            for style in p.styles.iter().chain(&p.classes) {
                by_style.entry(style.to_lowercase()).or_insert(i);
            }
        }
        Ok(Library {
            catalog: Catalog {
                packages,
                categories,
                texlive: database.is_some(),
                ctan_updated: online.updated,
            },
            index,
            dictionary: Dictionary::builtin(),
            well_known: extra.well_known,
            by_name,
            by_style,
            by_topic,
        })
    }

    pub fn search(&self, text: &str) -> Result<SearchResult, String> {
        let query = self.dictionary.read(text);
        let packages = &self.catalog.packages;
        let mut totals: HashMap<usize, f32> = HashMap::new();
        let mut all_weight = 0.0;
        for word in &query.words {
            let scores = self
                .index
                .scores(word)
                .map_err(|e| format!("検索できません: {e}"))?;
            // 珍しい言葉ほど重くする（「色」より「定理」）
            let weight = (1.0 + packages.len() as f32 / (1 + scores.len()) as f32).ln();
            all_weight += weight;
            for (i, score) in scores {
                // 弱い一致でも、一致した言葉の数が多いものを前に出す
                *totals.entry(i).or_default() += weight * (0.4 + 0.6 * score);
            }
        }
        let exact = text.trim().to_lowercase();
        // 名前そのものなら先頭へ。\usepackage に書く名前（tikz など）を含むものは、その次
        if let Some(&i) = self.by_style.get(&exact) {
            totals.insert(i, all_weight * 10.0 + 1.0);
        }
        if let Some(&i) = self.by_name.get(&exact) {
            totals.insert(i, all_weight * 100.0 + 10.0);
        }
        let mut hits: Vec<(f32, usize)> = totals
            .into_iter()
            .map(|(i, score)| (score * self.prior(i), i))
            .collect();
        hits.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));

        let top: Vec<usize> = hits.iter().take(5).map(|h| h.1).collect();
        let shown: HashSet<usize> = hits.iter().take(20).map(|h| h.1).collect();
        let similar = self.related(&top, |i| !shown.contains(&i));
        let name = |i: usize| packages[i].name.clone();
        Ok(SearchResult {
            words: query.words,
            unknown: query.unknown,
            hits: hits.into_iter().map(|h| name(h.1)).collect(),
            similar: similar.into_iter().take(12).map(name).collect(),
        })
    }

    /// 検索の言葉と関係なく決まる、前に出す度合い
    fn prior(&self, i: usize) -> f32 {
        let p = &self.catalog.packages[i];
        let mut prior = 1.0;
        if self.well_known.contains(&p.name) {
            prior *= 1.3;
        }
        // 解説書やフォントなど、文書で読み込むものが無い
        if p.installed && p.styles.is_empty() && p.classes.is_empty() {
            prior *= 0.75;
        }
        if p.topics.iter().any(|t| t == "obsolete") {
            prior *= 0.6;
        }
        prior
    }

    /// `from` と同じ分類のパッケージ。珍しい分類が重なるものほど前に出す
    fn related(&self, from: &[usize], keep: impl Fn(usize) -> bool) -> Vec<usize> {
        let packages = &self.catalog.packages;
        let mut scores: HashMap<usize, f32> = HashMap::new();
        for &i in from {
            for topic in &packages[i].topics {
                let members = &self.by_topic[topic];
                let weight = (packages.len() as f32 / members.len() as f32).ln();
                for &m in members {
                    *scores.entry(m).or_default() += weight;
                }
            }
            // CTAN で似ているとされているもの
            for name in &packages[i].also {
                if let Some(&m) = self.by_name.get(&name.to_lowercase()) {
                    *scores.entry(m).or_default() += 8.0;
                }
            }
        }
        let mut found: Vec<(f32, usize)> = scores
            .into_iter()
            .filter(|&(i, _)| !from.contains(&i) && keep(i))
            .map(|(i, score)| {
                // よく使われるものは、分類が少ししか重ならなくても出す
                let prior = self.prior(i);
                (score * prior * prior * prior, i)
            })
            .collect();
        found.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
        found.into_iter().map(|f| f.1).collect()
    }

    /// 文書で使っているパッケージ（`classes` なら文書クラス）について、同じ分類の代わりになるものを探す
    pub fn alternatives(&self, names: &[String], classes: bool) -> Vec<Used> {
        let find = |name: &String| {
            let name = name.to_lowercase();
            self.by_name
                .get(&name)
                .or_else(|| self.by_style.get(&name))
                .copied()
        };
        let used: HashSet<usize> = names.iter().filter_map(find).collect();
        let packages = &self.catalog.packages;
        names
            .iter()
            .map(|name| {
                let found = find(name);
                let usable = |i: usize| {
                    let p = &packages[i];
                    // 使っているもの同士と、そのまとまり（graphicx に対する graphics）は除く
                    !used.contains(&i)
                        && if classes {
                            p.in_class_tab && !p.classes.is_empty()
                        } else {
                            !p.is_class && !(p.styles.is_empty() && p.installed)
                        }
                        && found.is_none_or(|f| {
                            packages[f].bundle.as_deref() != Some(&p.name)
                                && p.bundle.as_deref() != Some(&packages[f].name)
                        })
                };
                Used {
                    name: name.clone(),
                    package: found.map(|i| packages[i].name.clone()),
                    alternatives: found
                        .map(|i| self.related(&[i], usable))
                        .unwrap_or_default()
                        .into_iter()
                        .take(8)
                        .map(|i| packages[i].name.clone())
                        .collect(),
                }
            })
            .collect()
    }

    /// 入っている TeX Live のパッケージの名前
    pub fn texlive_names(&self) -> HashSet<String> {
        let packages = self.catalog.packages.iter();
        packages
            .filter(|p| p.revision > 0 && p.bundle.is_none())
            .map(|p| p.name.clone())
            .collect()
    }

    /// 画面から渡された名前のパッケージ。一覧にあるものだけを、外部のコマンドや URL に使う
    pub fn find(&self, name: &str) -> Option<&Package> {
        self.by_name
            .get(&name.to_lowercase())
            .map(|&i| &self.catalog.packages[i])
    }
}

/// TeX Live、まとめて配布されているもの、CTAN の順に集める
fn collect(
    database: Option<&str>,
    files: &HashSet<String>,
    online: &ctan::Cached,
    extra: &Extra,
) -> Vec<Package> {
    let mut seen = HashSet::new();
    let mut packages: Vec<Package> = database
        .map(tlpdb::parse)
        .unwrap_or_default()
        .into_iter()
        // 同じものが利用者のフォルダにもあれば、1 つにする
        .filter(|e| seen.insert(e.name.clone()))
        .map(|e| {
            let main = extra.main.get(&e.name).unwrap_or(&e.name);
            let mut styles = e.styles;
            styles.sort_by_key(|s| (!s.eq_ignore_ascii_case(main), s.to_lowercase()));
            styles.dedup();
            let main = extra.main_class.get(&e.name).unwrap_or(&e.name);
            let mut classes = e.classes;
            classes.sort_by_key(|c| (!c.eq_ignore_ascii_case(main), c.to_lowercase()));
            classes.dedup();
            let is_class = !classes.is_empty()
                && (styles.is_empty()
                    || extra.main_class.contains_key(&e.name)
                    || classes.contains(&e.name) && !styles.contains(&e.name));
            Package {
                key: e.catalogue.unwrap_or_else(|| e.name.clone()),
                name: e.name,
                caption: e.caption,
                description: e.description,
                topics: e.topics,
                also: e.also,
                revision: e.revision,
                styles,
                classes,
                is_class,
                in_class_tab: false,
                installed: true,
                bundle: None,
            }
        })
        .collect();

    let mut known: HashSet<String> = packages
        .iter()
        .flat_map(|p| [p.name.to_lowercase(), p.key.to_lowercase()])
        .collect();
    for p in &extra.package {
        // TeX Live に入っていないか、MiKTeX などでデータベースが無いときは、CTAN の一覧に任せる
        let Some(revision) = packages
            .iter()
            .find(|b| b.name == p.bundle)
            .map(|b| b.revision)
        else {
            continue;
        };
        if !known.insert(p.name.to_lowercase()) {
            continue;
        }
        packages.push(Package {
            name: p.name.clone(),
            key: p.key.clone().unwrap_or_else(|| p.name.clone()),
            caption: p.caption.clone(),
            topics: p.topics.clone(),
            revision,
            styles: vec![p.name.clone()],
            installed: true,
            bundle: Some(p.bundle.clone()),
            ..Package::default()
        });
    }
    for item in &online.packages {
        if known.contains(&item.name.to_lowercase()) || !known.insert(item.key.to_lowercase()) {
            continue;
        }
        let installed = files.contains(&item.key);
        packages.push(Package {
            name: item.key.clone(),
            key: item.key.clone(),
            caption: item.caption.clone(),
            styles: if installed {
                vec![item.key.clone()]
            } else {
                Vec::new()
            },
            installed,
            ..Package::default()
        });
    }
    // 取得してある分類。TeX Live に無いものだけに足す（あるものはデータベースに書かれている）
    for (topic, members) in &online.topics {
        for p in packages.iter_mut().filter(|p| p.revision == 0) {
            if members.contains(&p.key) && !p.topics.contains(topic) {
                p.topics.push(topic.clone());
            }
        }
    }
    for p in &mut packages {
        let filed = p.topics.iter().any(|t| t == "class");
        p.in_class_tab = p.is_class || filed && (!p.classes.is_empty() || !p.installed);
    }
    packages
}

/// 大分類の対応表に、パッケージのある topic を割り当てる
fn categorize(
    by_topic: &HashMap<String, Vec<usize>>,
    details: &BTreeMap<String, String>,
    only_used: bool,
) -> Vec<Category> {
    let table: CategoryFile =
        toml::from_str(include_str!("../../resources/pkg_categories_ja.toml"))
            .expect("pkg_categories_ja.toml の書式が正しくありません");
    let topic = |key: &str, name: &str| Topic {
        key: key.into(),
        name: name.into(),
        details: details.get(key).cloned().unwrap_or_default(),
    };
    let mapped: HashSet<&str> = table
        .category
        .iter()
        .flat_map(|c| c.topics.iter().map(|t| t.0.as_str()))
        .collect();
    let unmapped: BTreeSet<&str> = by_topic
        .keys()
        .map(String::as_str)
        .filter(|k| *k != NO_TOPIC && !mapped.contains(k))
        .collect();
    if !unmapped.is_empty() {
        log::info!(
            "大分類の対応表に無い topic が {} 件あります: {unmapped:?}",
            unmapped.len()
        );
    }
    table
        .category
        .iter()
        .map(|c| {
            let mut topics: Vec<Topic> = c
                .topics
                .iter()
                .filter(|(key, _)| !only_used || by_topic.contains_key(key))
                .map(|(key, name)| topic(key, name))
                .collect();
            if c.name == OTHERS {
                topics.extend(unmapped.iter().map(|key| topic(key, key)));
                if by_topic.contains_key(NO_TOPIC) {
                    topics.push(topic(NO_TOPIC, "分類なし"));
                }
            }
            Category {
                name: c.name.clone(),
                topics,
            }
        })
        .filter(|c| !c.topics.is_empty())
        .collect()
}

#[cfg(test)]
mod tests;
