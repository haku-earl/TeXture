//! ファイル操作のコマンド（フォルダ一覧・テキストの読み書き・フォルダ監視）。
//!
//! テキストは UTF-8 のみ扱う。フロントエンドには「BOM なし・改行は LF」に正規化して渡し、
//! 保存時に元の改行コードと BOM の有無へ戻す（CodeMirror は内部で LF を使うため）。

use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::project::{self, WatchState};

const UTF8_BOM: &[u8] = b"\xEF\xBB\xBF";

/// 一覧に出さない名前
const HIDDEN_NAMES: &[&str] = &[".git"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Eol {
    Lf,
    Crlf,
}

/// 正規化済みのテキストと、保存時に復元するための書式情報
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct TextFile {
    pub text: String,
    pub eol: Eol,
    pub bom: bool,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

/// バイト列を UTF-8 として解釈し、BOM を除いて改行を LF に揃える。
pub fn decode_text(bytes: &[u8]) -> Result<TextFile, String> {
    let (bom, body) = match bytes.strip_prefix(UTF8_BOM) {
        Some(rest) => (true, rest),
        None => (false, bytes),
    };
    let raw = std::str::from_utf8(body).map_err(|_| {
        "UTF-8 として読み込めません（Shift_JIS などの文字コードには対応していません）".to_string()
    })?;

    let crlf = raw.matches("\r\n").count();
    let lf_only = raw.matches('\n').count() - crlf;
    let eol = if crlf > lf_only { Eol::Crlf } else { Eol::Lf };

    let text = raw.replace("\r\n", "\n").replace('\r', "\n");
    Ok(TextFile { text, eol, bom })
}

/// LF のテキストを、指定の改行コードと BOM の有無でバイト列にする。
pub fn encode_text(text: &str, eol: Eol, bom: bool) -> Vec<u8> {
    let body = match eol {
        Eol::Lf => text.to_string(),
        Eol::Crlf => text.replace("\r\n", "\n").replace('\n', "\r\n"),
    };
    let mut out = Vec::with_capacity(body.len() + 3);
    if bom {
        out.extend_from_slice(UTF8_BOM);
    }
    out.extend_from_slice(body.as_bytes());
    out
}

/// フォルダ直下の項目を「フォルダが先・名前順（大文字小文字を区別しない）」で返す。
pub fn list_dir(dir: &Path) -> std::io::Result<Vec<DirEntry>> {
    let mut entries = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if HIDDEN_NAMES.contains(&name.as_str()) {
            continue;
        }
        // シンボリックリンクはリンク先の種類で判定する
        let is_dir = fs::metadata(entry.path())
            .map(|m| m.is_dir())
            .unwrap_or(false);
        entries.push(DirEntry {
            name,
            path: entry.path().to_string_lossy().into_owned(),
            is_dir,
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(entries)
}

#[tauri::command]
pub async fn read_dir(path: String) -> Result<Vec<DirEntry>, String> {
    list_dir(Path::new(&path)).map_err(|e| format!("フォルダを読み込めません: {path}: {e}"))
}

#[tauri::command]
pub async fn read_text_file(path: String) -> Result<TextFile, String> {
    let bytes = fs::read(&path).map_err(|e| format!("ファイルを開けません: {path}: {e}"))?;
    decode_text(&bytes).map_err(|e| format!("{path}: {e}"))
}

/// バイナリファイル（PDF）を読む。JSON を経由せず ArrayBuffer のまま渡す
#[tauri::command]
pub async fn read_binary_file(path: String) -> Result<tauri::ipc::Response, String> {
    fs::read(&path)
        .map(tauri::ipc::Response::new)
        .map_err(|e| format!("ファイルを開けません: {path}: {e}"))
}

#[tauri::command]
pub async fn write_text_file(
    path: String,
    text: String,
    eol: Eol,
    bom: bool,
) -> Result<(), String> {
    fs::write(&path, encode_text(&text, eol, bom))
        .map_err(|e| format!("ファイルを保存できません: {path}: {e}"))
}

/// フォルダ以下の変更監視を始める（前のフォルダの監視は止める）。
/// 変更は `fs-change` イベントでフロントエンドへ送る。
#[tauri::command]
pub async fn watch_folder(
    app: AppHandle,
    state: State<'_, WatchState>,
    path: String,
) -> Result<(), String> {
    let watcher = project::watch(Path::new(&path), move |change| {
        if let Err(e) = app.emit("fs-change", change) {
            log::warn!("fs-change を送れませんでした: {e}");
        }
    })
    .map_err(|e| format!("フォルダを監視できません: {path}: {e}"))?;
    state.replace(Some(watcher));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lfのテキストはそのまま() {
        let f = decode_text("a\nb\n".as_bytes()).unwrap();
        assert_eq!(
            f,
            TextFile {
                text: "a\nb\n".into(),
                eol: Eol::Lf,
                bom: false
            }
        );
    }

    #[test]
    fn crlfはlfに揃えて改行コードを覚える() {
        let f = decode_text("\\section{はじめに}\r\n本文\r\n".as_bytes()).unwrap();
        assert_eq!(f.text, "\\section{はじめに}\n本文\n");
        assert_eq!(f.eol, Eol::Crlf);
    }

    #[test]
    fn 混在した改行は多い方を採用する() {
        assert_eq!(decode_text(b"a\r\nb\r\nc\n").unwrap().eol, Eol::Crlf);
        assert_eq!(decode_text(b"a\nb\nc\r\n").unwrap().eol, Eol::Lf);
    }

    #[test]
    fn 単独のcrも改行として扱う() {
        assert_eq!(decode_text(b"a\rb").unwrap().text, "a\nb");
    }

    #[test]
    fn 改行が無ければlf() {
        assert_eq!(decode_text(b"abc").unwrap().eol, Eol::Lf);
        assert_eq!(decode_text(b"").unwrap().text, "");
    }

    #[test]
    fn bomを取り除いて覚える() {
        let f = decode_text(b"\xEF\xBB\xBF\\documentclass{jsarticle}").unwrap();
        assert!(f.bom);
        assert_eq!(f.text, "\\documentclass{jsarticle}");
    }

    #[test]
    fn utf8でなければエラー() {
        // 「あ」の Shift_JIS 表現
        let err = decode_text(b"\x82\xa0").unwrap_err();
        assert!(err.contains("UTF-8"));
    }

    #[test]
    fn 保存時に改行とbomを戻す() {
        assert_eq!(encode_text("a\nb\n", Eol::Lf, false), b"a\nb\n");
        assert_eq!(encode_text("a\nb\n", Eol::Crlf, false), b"a\r\nb\r\n");
        assert_eq!(encode_text("a", Eol::Lf, true), b"\xEF\xBB\xBFa");
    }

    #[test]
    fn crlfで保存してもcrが重ならない() {
        assert_eq!(encode_text("a\r\nb", Eol::Crlf, false), b"a\r\nb");
    }

    #[test]
    fn 読んで書くと元のバイト列に戻る() {
        let cases: [&[u8]; 4] = [
            b"a\nb\n",
            b"a\r\nb\r\n",
            b"\xEF\xBB\xBFa\r\n",
            "日本語\r\n".as_bytes(),
        ];
        for original in cases {
            let f = decode_text(original).unwrap();
            assert_eq!(encode_text(&f.text, f.eol, f.bom), original);
        }
    }

    #[test]
    fn 一覧はフォルダが先で名前順_日本語名を含む() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir(root.join("図")).unwrap();
        fs::create_dir(root.join("out")).unwrap();
        fs::create_dir(root.join(".git")).unwrap();
        fs::write(root.join("メイン.tex"), "").unwrap();
        fs::write(root.join("B.bib"), "").unwrap();
        fs::write(root.join("a.sty"), "").unwrap();
        fs::write(root.join(".latexmkrc"), "").unwrap();

        let names: Vec<_> = list_dir(root)
            .unwrap()
            .into_iter()
            .map(|e| (e.name, e.is_dir))
            .collect();
        assert_eq!(
            names,
            vec![
                ("out".to_string(), true),
                ("図".to_string(), true),
                (".latexmkrc".to_string(), false),
                ("a.sty".to_string(), false),
                ("B.bib".to_string(), false),
                ("メイン.tex".to_string(), false),
            ]
        );
    }

    #[test]
    fn 日本語パスのファイルを読み書きできる() {
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("レポート");
        fs::create_dir(&sub).unwrap();
        let path = sub.join("第1章.tex");
        fs::write(&path, encode_text("本文\n", Eol::Crlf, false)).unwrap();

        let f = decode_text(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(f.text, "本文\n");
        assert_eq!(f.eol, Eol::Crlf);
    }
}
