use super::*;

/// 実際のデータベースから抜き出したものに、分類の珍しい 2 件を足したもの
const DATABASE: &str = include_str!("../../../tests/fixtures/packages/sample.tlpdb");

fn library(online: &ctan::Cached) -> Library {
    let files = ["extpkg".to_string()].into();
    Library::build(Some(DATABASE), &files, online).unwrap()
}

fn offline() -> Library {
    library(&ctan::Cached::default())
}

#[test]
fn 日本語の文から探す() {
    let found = offline().search("定理を色付きの枠で囲みたい").unwrap();
    assert!(
        found.hits.iter().take(3).any(|n| n == "tcolorbox"),
        "{:?}",
        found.hits
    );
    assert!(found.unknown.is_empty());
}

#[test]
fn 名前をそのまま入力すると先頭に出る() {
    let library = offline();
    for (text, name) in [
        ("framed", "framed"),
        (" TColorBox ", "tcolorbox"),
        ("longtable", "longtable"),
        ("tikz", "tikz"),
    ] {
        assert_eq!(library.search(text).unwrap().hits[0], name, "{text}");
    }
    assert!(library.search("").unwrap().hits.is_empty());
    assert!(library.search("恐竜").unwrap().hits.is_empty());
}

#[test]
fn 大分類からたどれる() {
    let library = offline();
    let categories = &library.catalog.categories;
    let boxes = categories
        .iter()
        .find(|c| c.name == "枠・ボックス・装飾")
        .unwrap();
    let topic = boxes.topics.iter().find(|t| t.key == "boxing").unwrap();
    assert!(!topic.details.is_empty());
    let tcolorbox = library.find("tcolorbox").unwrap();
    assert!(tcolorbox.topics.contains(&topic.key));
    // パッケージの無い topic は出さない
    assert!(
        categories
            .iter()
            .flat_map(|c| &c.topics)
            .all(|t| t.key != "chess")
    );
}

#[test]
fn 対応表に無い_topic_と分類の無いものはその他に入る() {
    let library = offline();
    let others = library.catalog.categories.last().unwrap();
    assert_eq!(others.name, "その他");
    let keys: Vec<_> = others.topics.iter().map(|t| t.key.as_str()).collect();
    assert!(keys.contains(&"brand-new-topic"), "{keys:?}");
    assert_eq!(*keys.last().unwrap(), "");
}

#[test]
fn 補助の表の_topic_は_ctan_にあるもの() {
    let extra: Extra = toml::from_str(include_str!("../../resources/pkg_extra.toml")).unwrap();
    let details: BTreeMap<String, String> =
        serde_json::from_str(include_str!("../../resources/ctan_topics.json")).unwrap();
    for p in &extra.package {
        for topic in &p.topics {
            assert!(details.contains_key(topic), "{}: {topic}", p.name);
        }
    }
}

#[test]
fn 使っているパッケージの代わりを出す() {
    let library = offline();
    let names = ["framed", "graphicx", "mystyle"].map(String::from);
    let used = library.alternatives(&names, false);
    assert!(used[0].alternatives.contains(&"tcolorbox".to_string()));
    assert!(used[0].alternatives.contains(&"mdframed".to_string()));
    // まとめて配布されているもの同士は出さない
    assert_eq!(used[1].package.as_deref(), Some("graphicx"));
    assert!(!used[1].alternatives.contains(&"graphics".to_string()));
    // 自作の .sty
    assert_eq!(used[2].package, None);
    assert!(used[2].alternatives.is_empty());
}

#[test]
fn usepackage_に書く名前() {
    let library = offline();
    assert_eq!(library.find("pgf").unwrap().styles[0], "tikz");
    assert_eq!(library.find("graphics").unwrap().styles[0], "graphicx");
    assert_eq!(library.find("longtable").unwrap().styles, ["longtable"]);
}

#[test]
fn ctan_の一覧を足す() {
    let item = |key: &str, caption: &str| ctan::Item {
        key: key.into(),
        name: key.into(),
        caption: caption.into(),
    };
    let online = ctan::Cached {
        packages: vec![
            item("tcolorbox", "dup"),
            item("latex-graphics", "dup"),
            item("newbox", "Frames with dinosaurs"),
            item("extpkg", "Local"),
        ],
        topics: [("boxing".to_string(), ["newbox".to_string()].into())].into(),
        updated: Some(1),
    };
    let library = library(&online);
    let count = |name: &str| {
        let packages = &library.catalog.packages;
        packages.iter().filter(|p| p.name == name).count()
    };
    assert_eq!((count("tcolorbox"), count("latex-graphics")), (1, 0));
    let new = library.find("newbox").unwrap();
    assert!(!new.installed);
    assert_eq!(new.topics, ["boxing"]);
    assert!(library.find("extpkg").unwrap().installed);
    assert_eq!(library.search("dinosaurs").unwrap().hits, ["newbox"]);
}

#[test]
fn tex_live_が無くても_ctan_だけで動く() {
    let online = ctan::Cached {
        packages: vec![ctan::Item {
            key: "newbox".into(),
            name: "newbox".into(),
            caption: "Frames".into(),
        }],
        ..Default::default()
    };
    let library = Library::build(None, &HashSet::new(), &online).unwrap();
    assert!(!library.catalog.texlive);
    assert_eq!(library.search("枠").unwrap().hits, ["newbox"]);
    // 分類はまだ取得していないので、すべて見せる
    assert_eq!(library.catalog.categories.len(), 23);
}

/// 手元の TeX Live で、検索文ごとの正解の順位を調べる。戻り値は（件数、上位 5 件に出た数）
fn evaluate(queries: &str) -> (usize, usize) {
    let cache = std::env::var("CTAN_CACHE").unwrap_or_default();
    let start = std::time::Instant::now();
    let library = Library::load(Path::new(&cache)).unwrap();
    println!("準備 {:?}", start.elapsed());
    let (mut total, mut top5, mut top10) = (0, 0, 0);
    for line in queries.lines() {
        let (text, names) = line.split_once('\t').unwrap();
        let names: Vec<&str> = names.split(',').collect();
        let found = library.search(text).unwrap();
        let rank = found.hits.iter().position(|h| names.contains(&h.as_str()));
        total += 1;
        top5 += rank.is_some_and(|r| r < 5) as usize;
        top10 += rank.is_some_and(|r| r < 10) as usize;
        println!(
            "{:>4} {text} | {} | {:?} {:?}",
            rank.map_or("-".into(), |r| (r + 1).to_string()),
            found.hits[..found.hits.len().min(6)].join(" "),
            found.words.iter().map(|w| &w.text).collect::<Vec<_>>(),
            found.unknown,
        );
    }
    println!("上位5件 {top5}/{total}、上位10件 {top10}/{total}");
    (total, top5)
}

#[test]
#[ignore = "TeX Live が必要"]
fn 手元の_tex_live_で探す_調整用() {
    let (total, top5) = evaluate(include_str!(
        "../../../tests/fixtures/packages/queries_tuning.tsv"
    ));
    assert!(top5 * 4 >= total * 3);
}

#[test]
#[ignore = "TeX Live が必要"]
fn 手元の_tex_live_で探す_検証用() {
    let (total, top5) = evaluate(include_str!(
        "../../../tests/fixtures/packages/queries_check.tsv"
    ));
    assert!(top5 * 4 >= total * 3);
}

#[test]
#[ignore = "TeX Live が必要"]
fn 受け入れ条件_オフラインで_tcolorbox_が上位5件に出る() {
    let library = Library::load(Path::new("存在しないフォルダ")).unwrap();
    let found = library.search("定理を色付きの枠で囲みたい").unwrap();
    assert!(
        found.hits.iter().take(5).any(|h| h == "tcolorbox"),
        "{:?}",
        &found.hits[..10]
    );
    let used = library.alternatives(&["framed".into()], false);
    for name in ["tcolorbox", "mdframed"] {
        assert!(used[0].alternatives.iter().any(|a| a == name), "{used:?}");
    }
}

#[test]
fn 文書クラスはおもなものを先頭にする() {
    let entry = |name: &str, classes: &[&str]| {
        let files: String = classes
            .iter()
            .map(|c| format!(" texmf-dist/tex/latex/x/{c}.cls\n"))
            .collect();
        format!("name {name}\ncategory Package\nrevision 1\nrunfiles size=1\n{files}\n")
    };
    let database = entry(
        "koma-script",
        &["koma-script-source-doc", "scrbook", "scrartcl"],
    ) + &entry("zz", &["aa", "zz"])
        + &entry("jsclasses", &["jsbook", "jsarticle", "jsbook"]);
    let library = Library::build(Some(&database), &HashSet::new(), &Default::default()).unwrap();
    let classes = |name: &str| library.find(name).unwrap().classes.clone();
    assert_eq!(classes("koma-script")[0], "scrartcl");
    assert_eq!(classes("zz"), ["zz", "aa"]);
    assert_eq!(classes("jsclasses"), ["jsarticle", "jsbook"]);
}

#[test]
fn おもな中身が文書クラスかどうか() {
    let entry = |name: &str, files: &[&str]| {
        let files: String = files
            .iter()
            .map(|f| format!(" texmf-dist/tex/latex/x/{f}\n"))
            .collect();
        format!("name {name}\ncategory Package\nrevision 1\nrunfiles size=1\n{files}\n")
    };
    let database = entry("jlreq", &["jlreq.cls", "jlreq-complements.sty"])
        + &entry("jsclasses", &["jsarticle.cls", "okumacro.sty"])
        + &entry("only", &["other.cls"])
        + &entry("both", &["both.cls", "both.sty"])
        + &entry("extra", &["demo.cls", "extra.sty"])
        + &entry("style", &["style.sty"]);
    let library = Library::build(Some(&database), &HashSet::new(), &Default::default()).unwrap();
    let found: Vec<bool> = ["jlreq", "jsclasses", "only", "both", "extra", "style"]
        .iter()
        .map(|n| library.find(n).unwrap().is_class)
        .collect();
    assert_eq!(found, [true, true, true, false, false, false]);
}

#[test]
fn 文書クラスのタブに出すもの() {
    let entry = |name: &str, topics: &str, files: &[&str]| {
        let files: String = files
            .iter()
            .map(|f| format!(" texmf-dist/tex/latex/x/{f}\n"))
            .collect();
        format!(
            "name {name}\ncategory Package\nrevision 1\nrunfiles size=1\n{files}catalogue-topics {topics}\n\n"
        )
    };
    let database = entry("jlreq", "japanese class", &["jlreq.cls", "x.sty"])
        + &entry("jsclasses", "japanese", &["jsarticle.cls", "okumacro.sty"])
        + &entry("standalone", "class", &["standalone.cls", "standalone.sty"])
        + &entry("mdframed", "boxing", &["ltxmdf.cls", "mdframed.sty"])
        + &entry("style", "class japanese", &["style.sty"]);
    let library = Library::build(Some(&database), &HashSet::new(), &Default::default()).unwrap();
    let found: Vec<bool> = ["jlreq", "jsclasses", "standalone", "mdframed", "style"]
        .iter()
        .map(|n| library.find(n).unwrap().in_class_tab)
        .collect();
    assert_eq!(found, [true, true, true, false, false]);

    let used = library.alternatives(&["jsarticle".into()], true);
    assert_eq!(used[0].package.as_deref(), Some("jsclasses"));
    assert_eq!(used[0].alternatives, ["jlreq"]);
    let used = library.alternatives(&["style".into()], false);
    assert_eq!(used[0].alternatives, ["standalone", "okumacro"]);
}
