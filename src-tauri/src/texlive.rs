//! TeX Live に入っているパッケージとクラスの名前（SPEC.md §4.4）。
//! ファイル名データベース `ls-R` から取り出す。初回だけ走査し、アプリの起動中は覚えておく。

use std::collections::BTreeSet;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::Mutex;

use serde::Serialize;

use crate::build::runner::detach;
use crate::packages::tlpdb;

static CACHE: Mutex<Option<Installed>> = Mutex::new(None);

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize)]
pub struct Installed {
    /// `.sty` の名前（拡張子なし、名前順）
    pub packages: Vec<String>,
    /// `.cls` の名前
    pub classes: Vec<String>,
}

/// ls-R の本文から、`tex/` の下（TeX が読む場所）にある .sty と .cls を取り出す。
/// ls-R は「`./フォルダ:` の行と、その中の名前の行」の繰り返し
fn parse(ls_r: &str, packages: &mut BTreeSet<String>, classes: &mut BTreeSet<String>) {
    let mut in_tex = false;
    for line in ls_r.lines() {
        if let Some(dir) = line.strip_suffix(':') {
            in_tex = dir == "./tex" || dir.starts_with("./tex/");
        } else if in_tex {
            if let Some(name) = line.strip_suffix(".sty") {
                packages.insert(name.to_string());
            } else if let Some(name) = line.strip_suffix(".cls") {
                classes.insert(name.to_string());
            }
        }
    }
}

/// 利用者のフォルダ（TEXMFHOME）には ls-R が無いので、たどって探す
fn walk(dir: &Path, packages: &mut BTreeSet<String>, classes: &mut BTreeSet<String>) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        // リンクはたどらない（輪になっていることがある）
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() {
            walk(&entry.path(), packages, classes);
        } else if let Some(name) = entry.file_name().to_str() {
            if let Some(name) = name.strip_suffix(".sty") {
                packages.insert(name.to_string());
            } else if let Some(name) = name.strip_suffix(".cls") {
                classes.insert(name.to_string());
            }
        }
    }
}

fn scan() -> Option<Installed> {
    let mut command = Command::new("kpsewhich");
    command.args(["--all", "ls-R"]).stdin(Stdio::null());
    detach(&mut command);
    let output = command.output().ok()?;
    let (mut packages, mut classes) = (BTreeSet::new(), BTreeSet::new());
    for path in String::from_utf8_lossy(&output.stdout).lines() {
        if let Ok(bytes) = std::fs::read(path.trim()) {
            parse(
                &String::from_utf8_lossy(&bytes),
                &mut packages,
                &mut classes,
            );
        }
    }
    if packages.is_empty() {
        return None;
    }
    if let Some(home) = tlpdb::user_tree() {
        walk(&home.join("tex"), &mut packages, &mut classes);
    }
    Some(Installed {
        packages: packages.into_iter().collect(),
        classes: classes.into_iter().collect(),
    })
}

/// 入っているパッケージとクラス。TeX Live が見つからなければ空（次に呼ばれたときに探し直す）
pub fn installed() -> Installed {
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if cache.is_none() {
        *cache = scan();
    }
    cache.clone().unwrap_or_default()
}

/// パッケージを入れたので、次に使うときに調べ直す
pub fn forget() {
    *CACHE.lock().unwrap_or_else(|e| e.into_inner()) = None;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tex_の下の_sty_と_cls_だけを取り出す() {
        let text = "% ls-R -- filename database for kpathsea; do not change this line.\n\n./:\ntex\nroot.sty\n\n./doc/latex/foo:\ndoc.sty\n\n./tex/latex/foo:\nfoo.sty\nfoo.cls\nfoo.sty.bak\nREADME\n\n./tex/platex/bar:\nbar.sty\nfoo.sty\n\n./tex4ht/x:\nno.sty\n";
        let (mut packages, mut classes) = (BTreeSet::new(), BTreeSet::new());
        parse(text, &mut packages, &mut classes);
        assert_eq!(packages.into_iter().collect::<Vec<_>>(), ["bar", "foo"]);
        assert_eq!(classes.into_iter().collect::<Vec<_>>(), ["foo"]);
    }

    #[test]
    fn 利用者のフォルダをたどる() {
        let dir = tempfile::tempdir().unwrap();
        let deep = dir.path().join("latex/日本語");
        std::fs::create_dir_all(&deep).unwrap();
        for name in ["my.sty", "my.cls", "note.txt"] {
            std::fs::write(deep.join(name), "").unwrap();
        }
        let (mut packages, mut classes) = (BTreeSet::new(), BTreeSet::new());
        walk(dir.path(), &mut packages, &mut classes);
        walk(&dir.path().join("none"), &mut packages, &mut classes);
        assert_eq!(packages.into_iter().collect::<Vec<_>>(), ["my"]);
        assert_eq!(classes.into_iter().collect::<Vec<_>>(), ["my"]);
    }

    #[test]
    #[ignore = "TeX Live が必要"]
    fn 手元の_tex_live_から取り出す() {
        let found = installed();
        for name in ["amsmath", "tcolorbox", "siunitx", "tikz"] {
            assert!(found.packages.iter().any(|p| p == name), "{name}");
        }
        assert!(found.classes.iter().any(|c| c == "jsarticle"));
    }
}
