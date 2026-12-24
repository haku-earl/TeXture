//! `tlmgr` でのパッケージのインストール（SPEC.md §4.9）。
//! 管理者権限の要らない利用者モードで、利用者のフォルダ（TEXMFHOME）に入れる。

use std::collections::{BTreeMap, HashSet};
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;

use serde::{Deserialize, Serialize};

use super::tlpdb;
use crate::build::runner::{detach, kill_tree};

/// 配布の終わった年版の保管庫
const ARCHIVE: &str = "https://ftp.math.utah.edu/pub/tex/historic/systems/texlive";
const TLMGR: &str = if cfg!(windows) { "tlmgr.bat" } else { "tlmgr" };
const CANCELLED: &str = "中止しました";

/// 配布元にあるパッケージ（`tlmgr info --json` の 1 件）
#[derive(Debug, Default, Clone, Deserialize)]
pub struct RemotePackage {
    name: String,
    /// CTAN での名前
    #[serde(default)]
    catalogue: Option<String>,
    #[serde(default)]
    available: bool,
    /// TEXMFHOME など、別の場所に置けるか
    #[serde(default)]
    relocated: bool,
    /// 入れた後に要る登録（フォントなど）
    #[serde(default)]
    executes: Vec<String>,
    #[serde(default)]
    depends: Vec<String>,
    #[serde(default)]
    containersize: u64,
    #[serde(default)]
    doccontainersize: u64,
    #[serde(default)]
    srccontainersize: u64,
}

impl RemotePackage {
    fn bytes(&self) -> u64 {
        self.containersize + self.doccontainersize + self.srccontainersize
    }
}

/// 配布元と、そこにあるパッケージ
pub struct Remote {
    repository: String,
    archived: bool,
    packages: BTreeMap<String, RemotePackage>,
}

/// 入れるもの
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Target {
    /// 一覧での名前。ほかのパッケージに必要なので入れるものは None
    pub requested: Option<String>,
    /// TeX Live での名前
    pub name: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Unavailable {
    pub name: String,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct InstallPlan {
    pub targets: Vec<Target>,
    pub unavailable: Vec<Unavailable>,
    /// 行き先
    pub destination: String,
    pub repository: String,
    /// 配布の終わった年版の保管庫を使うか
    pub archived: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Progress {
    pub name: String,
    /// 1 から数えた番号
    pub index: usize,
    pub total: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct InstallResult {
    pub installed: Vec<Target>,
    pub failed: Vec<Target>,
    pub cancelled: bool,
    /// 失敗したときの tlmgr の出力
    pub output: String,
}

impl Remote {
    fn find(&self, key: &str) -> Option<&RemotePackage> {
        let same = |name: &str| name.eq_ignore_ascii_case(key);
        self.packages.values().find(|p| same(&p.name)).or_else(|| {
            self.packages
                .values()
                .find(|p| p.catalogue.as_deref().is_some_and(same))
        })
    }

    /// `wanted` は (一覧での名前, CTAN での名前)、`installed` は入っている TeX Live のパッケージ
    fn plan(
        &self,
        wanted: &[(String, String)],
        installed: &HashSet<String>,
        destination: &Path,
    ) -> InstallPlan {
        let mut targets: Vec<Target> = Vec::new();
        let mut unavailable = Vec::new();
        for (name, key) in wanted {
            let found = match self.find(key) {
                Some(p) => self.with_depends(p, installed),
                None => Err("TeX Live に収録されていません".to_string()),
            };
            match found {
                Ok(packages) => {
                    for (i, p) in packages.iter().enumerate() {
                        // 先頭が頼まれたもの、残りはそれに必要なもの
                        let requested = (i == 0).then(|| name.clone());
                        match targets.iter_mut().find(|t| t.name == p.name) {
                            Some(t) => t.requested = t.requested.take().or(requested),
                            None => targets.push(Target {
                                requested,
                                name: p.name.clone(),
                                bytes: p.bytes(),
                            }),
                        }
                    }
                }
                Err(reason) => unavailable.push(Unavailable {
                    name: name.clone(),
                    reason,
                }),
            }
        }
        InstallPlan {
            targets,
            unavailable,
            destination: destination.to_string_lossy().into_owned(),
            repository: self.repository.clone(),
            archived: self.archived,
        }
    }

    /// `package` と、それに必要でまだ入っていないもの
    fn with_depends<'a>(
        &'a self,
        package: &'a RemotePackage,
        installed: &HashSet<String>,
    ) -> Result<Vec<&'a RemotePackage>, String> {
        let mut found: Vec<&RemotePackage> = vec![package];
        let mut next = 0;
        while let Some(&p) = found.get(next) {
            next += 1;
            // 個人のフォント設定などを作ると、後で TeX Live を更新しても反映されなくなるので入れない
            if !p.relocated || !p.executes.is_empty() {
                return Err(format!(
                    "実行ファイルやフォントの登録が必要です。管理者のターミナルで「tlmgr {}install {}」を実行してください",
                    if self.archived {
                        format!("--repository {} ", self.repository)
                    } else {
                        String::new()
                    },
                    package.name
                ));
            }
            for name in &p.depends {
                if installed.contains(name) || found.iter().any(|f| f.name == *name) {
                    continue;
                }
                let depend = self
                    .packages
                    .get(name)
                    .ok_or_else(|| format!("必要なパッケージ {name} が配布元にありません"))?;
                found.push(depend);
            }
        }
        Ok(found)
    }
}

/// 実行中の tlmgr
struct Running {
    pid: u32,
    /// 途中で止めても壊れない（調べているだけ）
    read_only: bool,
}

#[derive(Default)]
pub struct Installer {
    /// 配布元の一覧。取得に時間がかかるので、アプリの起動中は覚えておく
    remote: Mutex<Option<Arc<Remote>>>,
    running: Mutex<Option<Running>>,
    cancelled: AtomicBool,
    /// 同時に 2 つ動かさないための鍵
    busy: Mutex<()>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Installer {
    fn begin(&self) -> Result<MutexGuard<'_, ()>, String> {
        let guard = match self.busy.try_lock() {
            Ok(guard) => guard,
            Err(std::sync::TryLockError::Poisoned(e)) => e.into_inner(),
            Err(std::sync::TryLockError::WouldBlock) => {
                return Err("ほかのインストールが終わるのを待ってください".into());
            }
        };
        self.cancelled.store(false, Ordering::SeqCst);
        Ok(guard)
    }

    /// 入れられるものを調べる。何も変えない
    pub fn plan(
        &self,
        wanted: &[(String, String)],
        installed: &HashSet<String>,
    ) -> Result<InstallPlan, String> {
        let _busy = self.begin()?;
        self.make_plan(wanted, installed)
    }

    fn make_plan(
        &self,
        wanted: &[(String, String)],
        installed: &HashSet<String>,
    ) -> Result<InstallPlan, String> {
        let home = tlpdb::user_tree().ok_or("利用者のフォルダ（TEXMFHOME）が分かりません")?;
        Ok(self.remote()?.plan(wanted, installed, &home))
    }

    /// 入れて、終わるまで待つ
    pub fn install(
        &self,
        wanted: &[(String, String)],
        installed: &HashSet<String>,
        progress: impl Fn(Progress),
    ) -> Result<InstallResult, String> {
        let _busy = self.begin()?;
        let plan = self.make_plan(wanted, installed)?;
        let mut result = InstallResult {
            installed: Vec::new(),
            failed: Vec::new(),
            cancelled: false,
            output: String::new(),
        };
        if plan.targets.is_empty() {
            return Ok(result);
        }
        let mut output = String::new();
        if tlpdb::user_database().is_none() {
            output += &self
                .run(&["--usermode", "init-usertree"], false, |_| true)?
                .stderr;
        }
        let mut args = vec![
            "--usermode",
            "--repository",
            &plan.repository,
            "--machine-readable",
            "install",
            // 必要なものは plan で選んである。任せると、TeX Live 本体にあるものまで入れ直す
            "--no-depends-at-all",
        ];
        args.extend(plan.targets.iter().map(|t| t.name.as_str()));
        let mut index = 0;
        let run = self.run(&args, false, |line| {
            let Some(name) = started(line) else {
                return true;
            };
            // 前のパッケージの記録が終わり、次を始めるところ。止めるならここ
            if self.cancelled.load(Ordering::SeqCst) {
                return false;
            }
            index += 1;
            progress(Progress {
                name: name.to_string(),
                index,
                total: plan.targets.len(),
            });
            true
        })?;
        output += &run.stderr;

        // 出力の読み方に頼らず、データベースに入ったかどうかで決める
        let present: HashSet<String> = tlpdb::user_database()
            .and_then(|path| std::fs::read(path).ok())
            .map(|b| tlpdb::parse(&String::from_utf8_lossy(&b)))
            .unwrap_or_default()
            .into_iter()
            .map(|e| e.name)
            .collect();
        (result.installed, result.failed) = plan
            .targets
            .into_iter()
            .partition(|t| present.contains(&t.name));
        result.cancelled = self.cancelled.load(Ordering::SeqCst) && !result.failed.is_empty();
        if !result.failed.is_empty() && !result.cancelled {
            result.output = output.trim().to_string();
        }
        Ok(result)
    }

    /// 中止する。インストール中なら、今のパッケージが終わったところで止まる
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        if let Some(r) = &*lock(&self.running)
            && r.read_only
        {
            kill_tree(r.pid);
        }
    }

    /// アプリの終了時に、残さず止める
    pub fn shutdown(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        if let Some(r) = &*lock(&self.running) {
            kill_tree(r.pid);
        }
    }

    fn remote(&self) -> Result<Arc<Remote>, String> {
        if let Some(remote) = &*lock(&self.remote) {
            return Ok(Arc::clone(remote));
        }
        let database = tlpdb::locate()
            .and_then(|path| std::fs::read(path).ok())
            .ok_or("TeX Live が見つかりません")?;
        let source = source(&String::from_utf8_lossy(&database));
        let location = source.location.ok_or("TeX Live の取得元が分かりません")?;
        let found = match self.fetch(&location, false) {
            Err(e) if is_outdated(&e) => {
                let year = source.year.ok_or("TeX Live の年版が分かりません")?;
                self.fetch(&format!("{ARCHIVE}/{year}/tlnet-final"), true)
            }
            other => other,
        };
        let remote = Arc::new(found.map_err(|e| {
            if e == CANCELLED {
                e
            } else {
                format!(
                    "TeX Live の取得元を調べられません。ネットワークの接続を確認してください。\n{e}"
                )
            }
        })?);
        *lock(&self.remote) = Some(Arc::clone(&remote));
        Ok(remote)
    }

    fn fetch(&self, repository: &str, archived: bool) -> Result<Remote, String> {
        let args = [
            "--repository",
            repository,
            "info",
            "--only-remote",
            "--json",
        ];
        let mut json = String::new();
        let run = self.run(&args, true, |line| {
            json.push_str(line);
            true
        })?;
        if self.cancelled.load(Ordering::SeqCst) {
            return Err(CANCELLED.into());
        }
        let packages: Vec<RemotePackage> = serde_json::from_str(&json).map_err(|e| {
            let stderr = run.stderr.trim();
            if stderr.is_empty() {
                format!("一覧を読めません: {e}")
            } else {
                stderr.to_string()
            }
        })?;
        Ok(Remote {
            repository: repository.to_string(),
            archived,
            packages: packages
                .into_iter()
                .filter(|p| p.available)
                .map(|p| (p.name.clone(), p))
                .collect(),
        })
    }

    /// tlmgr を動かし、標準出力を 1 行ずつ `on_line` に渡す。false が返ったら止める
    fn run(
        &self,
        args: &[&str],
        read_only: bool,
        mut on_line: impl FnMut(&str) -> bool,
    ) -> Result<Output, String> {
        let mut command = Command::new(TLMGR);
        command
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        detach(&mut command);
        let mut child = command
            .spawn()
            .map_err(|e| format!("tlmgr を起動できません: {e}"))?;
        let pid = child.id();
        *lock(&self.running) = Some(Running { pid, read_only });
        let stderr = child.stderr.take().map(|mut stream| {
            thread::spawn(move || {
                let mut bytes = Vec::new();
                let _ = stream.read_to_end(&mut bytes);
                String::from_utf8_lossy(&bytes).into_owned()
            })
        });
        if let Some(stdout) = child.stdout.take() {
            let mut reader = BufReader::new(stdout);
            let mut line = Vec::new();
            while reader.read_until(b'\n', &mut line).is_ok_and(|n| n > 0) {
                if !on_line(String::from_utf8_lossy(&line).trim_end()) {
                    kill_tree(pid);
                    break;
                }
                line.clear();
            }
        }
        let _ = child.wait();
        *lock(&self.running) = None;
        Ok(Output {
            stderr: stderr.and_then(|t| t.join().ok()).unwrap_or_default(),
        })
    }
}

struct Output {
    stderr: String,
}

/// `--machine-readable` の「名前 TAB i TAB …」の行（これから入れるもの）なら、その名前
fn started(line: &str) -> Option<&str> {
    let mut fields = line.split('\t');
    let name = fields.next()?;
    (fields.next()? == "i" && fields.count() >= 3).then_some(name)
}

/// 取得元が次の年版に替わっている
fn is_outdated(error: &str) -> bool {
    error.contains("is older than remote repository")
}

#[derive(Debug, Default, PartialEq)]
struct SourceSettings {
    location: Option<String>,
    year: Option<String>,
}

/// TeX Live のデータベースに書かれている、取得元と年版
fn source(database: &str) -> SourceSettings {
    let mut found = SourceSettings::default();
    for line in database.lines() {
        if let Some(value) = line.strip_prefix("depend opt_location:") {
            found.location.get_or_insert_with(|| value.trim().into());
        } else if let Some(value) = line.strip_prefix("depend release/") {
            found.year.get_or_insert_with(|| value.trim().into());
        }
        if found.location.is_some() && found.year.is_some() {
            break;
        }
    }
    // 年は URL に入れるので、数字だけのときに限る
    found.year = found
        .year
        .filter(|y| y.len() == 4 && y.bytes().all(|b| b.is_ascii_digit()));
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn package(name: &str, depends: &[&str]) -> RemotePackage {
        RemotePackage {
            name: name.into(),
            available: true,
            relocated: true,
            depends: depends.iter().map(|d| d.to_string()).collect(),
            containersize: 100,
            doccontainersize: 20,
            srccontainersize: 3,
            ..RemotePackage::default()
        }
    }

    fn remote(packages: Vec<RemotePackage>) -> Remote {
        Remote {
            repository: "https://example.org/tlnet".into(),
            archived: false,
            packages: packages.into_iter().map(|p| (p.name.clone(), p)).collect(),
        }
    }

    fn plan(remote: &Remote, wanted: &[&str], installed: &[&str]) -> InstallPlan {
        let wanted: Vec<_> = wanted
            .iter()
            .map(|w| (w.to_string(), w.to_string()))
            .collect();
        let installed = installed.iter().map(|i| i.to_string()).collect();
        remote.plan(&wanted, &installed, Path::new("C:/利用者/texmf"))
    }

    fn names(plan: &InstallPlan) -> Vec<(&str, Option<&str>)> {
        plan.targets
            .iter()
            .map(|t| (t.name.as_str(), t.requested.as_deref()))
            .collect()
    }

    #[test]
    fn 必要なものも入れるが_入っているものは入れ直さない() {
        let remote = remote(vec![
            package("a", &["b", "have"]),
            package("b", &["c", "a"]),
            package("c", &[]),
            package("have", &[]),
        ]);
        let found = plan(&remote, &["a", "c"], &["have"]);
        assert_eq!(
            names(&found),
            [("a", Some("a")), ("b", None), ("c", Some("c"))]
        );
        assert_eq!(found.targets[0].bytes, 123);
        assert!(found.unavailable.is_empty());
        assert_eq!(found.destination, "C:/利用者/texmf");
    }

    #[test]
    fn ctan_での名前でも見つける() {
        let mut renamed = package("tlname", &[]);
        renamed.catalogue = Some("CTAN-name".into());
        let remote = remote(vec![renamed]);
        assert_eq!(
            names(&plan(&remote, &["ctan-name"], &[])),
            [("tlname", Some("ctan-name"))]
        );
    }

    #[test]
    fn 入れられないものは理由を付けて外す() {
        let mut font = package("font", &[]);
        font.executes = vec!["addMap font.map".into()];
        let mut binary = package("binary", &["binary.ARCH"]);
        binary.relocated = false;
        let remote = remote(vec![
            font,
            binary,
            package("uses-font", &["font"]),
            package("broken", &["nowhere"]),
            package("ok", &[]),
        ]);
        let found = plan(
            &remote,
            &["font", "binary", "uses-font", "broken", "unknown", "ok"],
            &[],
        );
        assert_eq!(names(&found), [("ok", Some("ok"))]);
        let reasons: Vec<_> = found
            .unavailable
            .iter()
            .map(|u| (u.name.as_str(), u.reason.as_str()))
            .collect();
        assert!(reasons[0].1.contains("tlmgr install font"));
        assert!(reasons[1].1.contains("tlmgr install binary"));
        assert!(reasons[2].1.contains("tlmgr install uses-font"));
        assert!(reasons[3].1.contains("nowhere"));
        assert_eq!(reasons[4], ("unknown", "TeX Live に収録されていません"));
    }

    #[test]
    fn 取得元と年版を読む() {
        let text = "name 00texlive.config\r\ndepend release/2025\r\n\r\nname 00texlive.installation\r\ndepend opt_location:https://example.org/tlnet\r\n";
        assert_eq!(
            source(text),
            SourceSettings {
                location: Some("https://example.org/tlnet".into()),
                year: Some("2025".into())
            }
        );
        assert_eq!(source("depend release/../x\n").year, None);
    }

    #[test]
    fn 進み具合の行を読む() {
        assert_eq!(
            started("beamer-varbox\ti\t-\t76296\t3084\t00:01\t00:01\t-\t-\t-"),
            Some("beamer-varbox")
        );
        assert_eq!(started("total-bytes\t64416"), None);
        assert_eq!(started("location-url\thttps://example.org"), None);
        assert_eq!(started("end-of-header"), None);
    }

    /// 行き先を変えるため、環境変数 TEXMFHOME・TEXMFVAR・TEXMFCONFIG を一時フォルダにして実行する
    #[test]
    #[ignore = "TeX Live とネットワークが必要。TEXMFHOME を一時フォルダにして実行する"]
    fn 実際に入れる() {
        let Ok(home) = std::env::var("TEXMFHOME") else {
            eprintln!("TEXMFHOME が無いので飛ばします");
            return;
        };
        let installer = Installer::default();
        let wanted: Vec<_> = ["beamer-varbox", "fontawesome7", "no-such-package"]
            .map(|n| (n.to_string(), n.to_string()))
            .into();
        let plan = installer.plan(&wanted, &HashSet::new()).unwrap();
        println!("{plan:#?}");
        assert_eq!(plan.unavailable.len(), 2);
        let seen = Mutex::new(Vec::new());
        let result = installer
            .install(&wanted, &HashSet::new(), |p| {
                lock(&seen).push((p.name, p.index, p.total))
            })
            .unwrap();
        println!("{result:#?}");
        assert_eq!(result.installed.len(), 1);
        assert!(result.failed.is_empty());
        assert_eq!(*lock(&seen), [("beamer-varbox".to_string(), 1, 1)]);
        assert!(
            Path::new(&home)
                .join("tex/latex/beamer-varbox/beamer-varbox.sty")
                .is_file()
        );
    }
}
