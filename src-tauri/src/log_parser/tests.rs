//! 実際のログ（`tests/fixtures/logs/`）での確認。
//! ログは `tests/fixtures/docs/` の文書を TeX Live 2025 でビルドしたもの。

use std::path::{Path, PathBuf};

use super::*;

/// エラーを含まない文書のログ
const NORMAL: &str = "normal";

fn fixtures() -> PathBuf {
    crate::project::normalize(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures"))
}

fn log_names() -> Vec<String> {
    let mut names: Vec<_> = std::fs::read_dir(fixtures().join("logs"))
        .unwrap()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            name.strip_suffix(".log").map(str::to_string)
        })
        .collect();
    names.sort();
    names
}

/// ログを調べる。ファイルは、ビルドしたフォルダからの相対パスにする
fn analyze_fixture(name: &str) -> Vec<Problem> {
    let read = |file: String| std::fs::read(fixtures().join("logs").join(file)).unwrap_or_default();
    let log = read(format!("{name}.log"));
    let output: Vec<String> = String::from_utf8(read(format!("{name}.stdout.txt")))
        .unwrap()
        .lines()
        .map(str::to_string)
        .collect();
    assert!(!log.is_empty(), "{name}: ログが無い");
    let folder = match name {
        NORMAL => "docs/basic-jsarticle",
        n if n.starts_with("multi-file") => "docs/errors/multi-file",
        _ => "docs/errors",
    };
    let cwd = fixtures().join(folder);
    let mut problems = analyze(&cwd, &log, &output, false);
    for p in &mut problems {
        if let Some(file) = &p.file {
            let relative = Path::new(file)
                .strip_prefix(&cwd)
                .unwrap_or_else(|_| panic!("{name}: 文書の外のファイル: {file}"));
            p.file = Some(relative.to_string_lossy().replace('\\', "/"));
        }
    }
    problems
}

#[test]
fn 実際のログのスナップショット() {
    for name in log_names() {
        insta::assert_json_snapshot!(name.as_str(), analyze_fixture(&name));
    }
}

#[test]
fn 問題の無い文書では何も出さない() {
    assert_eq!(analyze_fixture(NORMAL), []);
}

/// SPEC.md §4.6 の「最低限カバーするもの」が日本語になり、該当行が分かる
#[test]
fn 最低限の一覧() {
    let cases = [
        // Undefined control sequence
        ("undefined-command", "未定義のコマンド", 6),
        // Missing $ inserted
        ("missing-dollar", "数式モードの外", 3),
        // Missing } inserted
        ("missing-brace-math", "閉じ括弧 } が足りません", 3),
        ("missing-brace", "引数が閉じられないまま、ファイルが", 3),
        // Extra }, or forgotten $
        ("extra-brace", "余分な } がある", 5),
        // Extra alignment tab
        ("alignment", "列の区切り & が多すぎます", 4),
        // Misplaced alignment tab
        ("alignment", "& は表や数式の位置合わせの中", 8),
        // File not found（ファイル・パッケージ・画像）
        (
            "file-not-found",
            "ファイル「無いファイル.tex」が見つかりません",
            5,
        ),
        (
            "package-not-found",
            "パッケージ「nosuchpackage」が見つかりません",
            2,
        ),
        ("image-not-found", "ファイル「無い写真」が見つかりません", 6),
        // Environment undefined
        ("environment", "環境「nosuchenv」が定義されていません", 3),
        // \begin と \end の不一致
        (
            "environment",
            "7 行目の \\begin{itemize} が \\end{enumerate}",
            9,
        ),
        // Paragraph ended before ...
        ("paragraph-ended", "段落が終わりました", 7),
        // Too many }'s
        ("extra-brace", "閉じ括弧 } が多すぎます", 3),
        // Emergency stop
        ("emergency-stop", "処理を続けられず、中断しました", 3),
        ("no-end-document", "\\end{document} がありません", 3),
        // Unicode・和文フォント関連
        ("inputenc", "文字「日」（U+65E5）", 4),
        ("unicode", "フォント「nosuchfont」が見つかりません", 5),
        // Reference・Citation undefined
        ("references", "参照先のラベル「fig:none」がありません", 4),
        ("references", "文献「nokey」がありません", 4),
        // Overfull・Underfull
        ("overfull", "行が右に", 3),
        ("overfull", "文字の間隔が広く", 5),
        ("overfull", "中身が下に", 11),
        // Label multiply defined
        ("references", "ラベル「sec:a」が 2 回以上", 5),
        // Font shape undefined
        ("font-shape", "書体「OT1/cmr/bx/sc」が無いため", 5),
    ];
    for (name, title, line) in cases {
        let problems = analyze_fixture(name);
        assert!(
            problems
                .iter()
                .any(|p| p.title.contains(title) && p.line == Some(line) && p.file.is_some()),
            "{name}: {title}（{line} 行目）が無い: {problems:#?}"
        );
    }
}

#[test]
fn 見本の文書のメッセージはすべて辞書にある() {
    for name in log_names() {
        for p in analyze_fixture(&name) {
            assert!(!p.untranslated, "{name}: {}", p.title);
            // 行が分からないのは、dvipdfmx の「フォントに無い文字」だけ
            assert!(p.line.is_some() || p.source == "dvipdfmx", "{name}: {p:?}");
        }
    }
}

/// `text` だけを `.log` として調べる
fn analyze_text(text: &str) -> Vec<Problem> {
    analyze(Path::new(r"C:\無いフォルダ"), text.as_bytes(), &[], false)
}

#[test]
fn 辞書に無いエラーは原文のまま() {
    let problems = analyze_text(
        "(./main.tex\n./main.tex:3: Something strange happened.\nl.3 abc\n       def\n\n)\n",
    );
    assert_eq!(problems.len(), 1);
    let p = &problems[0];
    assert_eq!(p.title, "Something strange happened.");
    assert_eq!(
        (p.hint.as_ref(), p.untranslated, p.line),
        (None, true, Some(3))
    );
    assert_eq!(
        p.raw,
        "./main.tex:3: Something strange happened.\nl.3 abc\n       def"
    );
}

#[test]
fn file_line_error_でない形式も読む() {
    let problems = analyze_text(
        "(./main.tex (./sub.tex\n! Undefined control sequence.\nl.12 abc \\foo\n             def\n\n))\n",
    );
    assert_eq!(problems.len(), 1);
    let p = &problems[0];
    assert!(p.file.as_ref().unwrap().ends_with("sub.tex"));
    assert_eq!((p.line, p.token.as_deref()), (Some(12), Some("\\foo")));
}

#[test]
fn 空白を含むファイル名() {
    let problems = analyze_text(
        "(\"./第 1 章.tex\"\nLaTeX Warning: Reference `a' on page 1 undefined on input line 7.\n\n)\n",
    );
    assert_eq!(problems.len(), 1);
    assert!(problems[0].file.as_ref().unwrap().ends_with("第 1 章.tex"));
    assert_eq!(problems[0].line, Some(7));
}

#[test]
fn 理由の分からない失敗は_latexmk_の出力を見せる() {
    let output: Vec<String> = [
        "何かの出力",
        "Collected error summary (may duplicate other messages):",
        "  foo: Command failed",
    ]
    .map(String::from)
    .to_vec();
    let problems = analyze(Path::new("."), b"", &output, true);
    assert_eq!(problems.len(), 1);
    assert_eq!(problems[0].title, "ビルドに失敗しました");
    assert!(problems[0].raw.starts_with("Collected error summary"));
    // 成功していれば何も出さない
    assert_eq!(analyze(Path::new("."), b"", &output, false), []);
}

#[test]
fn bibtex_は最後の実行の分だけ() {
    let run = |message: &str| {
        vec![
            "Running 'pbibtex  \"main.aux\"'".to_string(),
            "Database file #1: refs.bib".to_string(),
            message.to_string(),
        ]
    };
    let output = [
        run("Repeated entry---line 3 of file refs.bib"),
        run("Warning--empty title in a"),
    ]
    .concat();
    let problems = analyze(Path::new("."), b"", &output, false);
    let titles: Vec<_> = problems.iter().map(|p| p.title.as_str()).collect();
    assert_eq!(titles, ["文献「a」に title がありません"]);
}

#[test]
fn 行の無いパッケージの警告は読み込んでいる行を示す() {
    let dir = tempfile::tempdir().unwrap();
    let source =
        "\\documentclass{jsarticle}\n% \\usepackage{siunitx}\n\\usepackage{physics, siunitx}\n";
    std::fs::write(dir.path().join("main.tex"), source).unwrap();
    let log = "(./main.tex\nPackage siunitx Warning: Detected the \"physics\" package:\n(siunitx)                omitting definition of \\qty.\n\n)\n";
    let problems = analyze(dir.path(), log.as_bytes(), &[], false);
    assert_eq!(problems.len(), 1);
    let p = &problems[0];
    assert_eq!(
        p.title,
        "physics パッケージがあるため、siunitx の「\\qty」は使えません"
    );
    assert_eq!((p.source.as_str(), p.line), ("siunitx", Some(3)));
}
