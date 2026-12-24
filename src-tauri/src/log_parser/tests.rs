//! 実際のログ（`tests/fixtures/logs/`）での確認。
//! ログは `tests/fixtures/docs/` の文書を TeX Live 2025 でビルドしたもの。

use std::path::{Path, PathBuf};

use super::*;

/// 最初のビルドとして調べる
fn analyze(cwd: &Path, log: &[u8], output: &[String], failed: bool) -> Vec<Problem> {
    let build = Build {
        log,
        output,
        failed,
        ..Build::default()
    };
    super::analyze(cwd, &build, &mut Vec::new())
}

fn lines(text: &str) -> Vec<String> {
    text.lines().map(str::to_string).collect()
}

fn titles(problems: &[Problem]) -> Vec<&str> {
    problems.iter().map(|p| p.title.as_str()).collect()
}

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
            assert!(p.line.is_some(), "{name}: {p:?}");
        }
    }
}

/// ログに書かれたエラーを、1 つも読み落とさない
#[test]
fn エラーの行はすべて読み取る() {
    let head = regex::Regex::new(r"^(?:\./[^:]+:\d+: |! )").unwrap();
    for name in log_names() {
        let log = std::fs::read(fixtures().join("logs").join(format!("{name}.log"))).unwrap();
        let messages = tex_log::parse(&log).messages;
        for line in String::from_utf8_lossy(&log).lines() {
            if head.is_match(line) && !line.contains("==> Fatal error") {
                let found = messages.iter().any(|m| m.raw.contains(line.trim_end()));
                assert!(found, "{name}: {line}");
            }
        }
    }
}

/// 引数を書き忘れると、`Runaway argument?` のすぐ次の行がエラーになる。空行ではなく、その命令の行を示す
#[test]
fn 引数の書き忘れ() {
    let problems = analyze_fixture("missing-argument");
    let missing: Vec<_> = problems
        .iter()
        .filter(|p| p.title.contains("の引数が足りません"))
        .map(|p| (p.title.split('」').next().unwrap(), p.line))
        .collect();
    assert_eq!(
        missing,
        [
            ("「\\vspace", Some(3)),
            ("「\\setcounter", Some(5)),
            ("「\\ref", Some(7)),
            ("「\\cite", Some(9)),
            ("「\\hspace", Some(11)),
            ("「\\begin{tabular}", Some(13)),
        ]
    );
}

#[test]
fn 本文が空の文書() {
    let problems = analyze_fixture("empty-document");
    assert_eq!(
        titles(&problems),
        ["本文が空のため、PDF が作られませんでした"]
    );
    assert_eq!(problems[0].line, Some(2));
}

/// dvipdfmx は文字コードの最後の 1 バイトを落とすことがある
#[test]
fn フォントに無い文字を探す() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("main.tex"), "一\n二 😀 三\n⛏\n").unwrap();
    let find = |code: &str| {
        let output = format!(
            "dvipdfmx:warning: No character mapping available.\n CMap name: UniJIS2004-UTF16-H\n input str: <{code}>"
        );
        let problems = analyze(dir.path(), b"(./main.tex)\n", &lines(&output), false);
        (problems[0].title.clone(), problems[0].line)
    };
    let title = |c: &str| format!("文字「{c}」がフォントに無いため、PDF に出力されません");
    assert_eq!(find("d83dde"), (title("😀"), Some(2)));
    assert_eq!(find("26cf"), (title("⛏"), Some(3)));
    // 1 バイトだけでは絞れない
    assert_eq!(find("4e").1, None);
}

/// 文献の一覧（.bbl）は自動で作られるので、それを読み込む行を示す
#[test]
fn 自動で作られるファイルの中のエラー() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(
        dir.path().join("main.tex"),
        "\\cite{a}\n\\bibliography{refs}\n",
    )
    .unwrap();
    let log = "(./main.tex (out/main.bbl\nout/main.bbl:4: Misplaced alignment tab character &.\nl.4 A &\n        B\n\n))\n";
    let problems = analyze(dir.path(), log.as_bytes(), &[], true);
    assert_eq!(problems.len(), 1);
    assert!(problems[0].file.as_ref().unwrap().ends_with("main.tex"));
    assert_eq!(
        (problems[0].line, problems[0].near.as_ref()),
        (Some(2), None)
    );
}

/// ドライバの指定を忘れると、dvipdfmx の警告が大量に出る。1 つにまとめる
#[test]
fn dvipdfmx_の指定を忘れた文書() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(
        dir.path().join("main.tex"),
        "\\documentclass[uplatex]{jsarticle}\n",
    )
    .unwrap();
    let output = "dvipdfmx:warning: Unknown token \"pgfo\"\ndvipdfmx:warning: Interpreting PS code failed!!! Output might be broken!!!\ndvipdfmx:warning: >> at page=\"1\"";
    let problems = analyze(dir.path(), b"(./main.tex)\n", &lines(output), false);
    assert_eq!(
        titles(&problems),
        ["図や画像が、dvipdfmx 用に作られていません"]
    );
    assert_eq!(problems[0].line, Some(1));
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
            "This is upBibTeX, Version 0.99d-j0.36-u2.00 (utf8.euc) (TeX Live 2025)".to_string(),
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

/// latexmk が BibTeX を動かさなかったビルドでは、残っている .blg を読む
#[test]
fn 動かなかった_bibtex_の問題は_blg_から読む() {
    let blg =
        b"This is upBibTeX, Version 0.99d\nDatabase file #1: refs.bib\nWarning--empty title in a\n";
    let run = |log: &[u8], output: &str| {
        let build = Build {
            log,
            blg,
            output: &lines(output),
            ..Build::default()
        };
        let problems = super::analyze(Path::new("."), &build, &mut Vec::new());
        titles(&problems).join("、")
    };
    let log = b"(./main.tex (out/main.bb\nl))\n";
    assert_eq!(run(log, ""), "文献「a」に title がありません");
    // 動いたビルドでは、出力のほうを使う
    let ran = "This is upBibTeX, Version 0.99d\nWarning--empty year in b";
    assert_eq!(run(log, ran), "文献「b」に year がありません");
    // 文献を使わなくなったか、.bib が見つからなければ、.blg は古い
    assert_eq!(run(b"(./main.tex)\n", ""), "");
    let missing = "Bib file(s) not found in search path:\n  refs.bib";
    assert_eq!(
        run(log, missing),
        "文献ファイル「refs.bib」が見つかりません"
    );
}

/// ログを残さない道具の問題は、その道具が動かなかった間、前のビルドから引き継ぐ
#[test]
fn 動かなかった道具の問題を引き継ぐ() {
    let mut kept = Vec::new();
    let mut run = |output: &str, log_updated: bool, pdf_updated: bool| {
        let build = Build {
            output: &lines(output),
            log_updated,
            pdf_updated,
            ..Build::default()
        };
        super::analyze(Path::new("."), &build, &mut kept).len()
    };
    let both = "Bib file(s) not found in search path:\n  a.bib\ndvipdfmx:warning: Something";
    assert_eq!(run(both, true, true), 2);
    assert_eq!(run("Latexmk: All targets are up-to-date", false, false), 2);
    assert_eq!(run("Latexmk: All targets are up-to-date", false, false), 2);
    // 動いて何も言わなければ、直っている
    assert_eq!(run("", true, false), 1);
    assert_eq!(run("", true, true), 0);
    assert_eq!(run("", false, false), 0);
}

/// BibTeX の出力だけを調べる。`main.tex` は `source`
fn analyze_bibtex(source: &str, output: &str) -> Vec<(String, Option<u32>)> {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("main.tex"), source).unwrap();
    let output: Vec<String> = output.lines().map(str::to_string).collect();
    analyze(dir.path(), b"(./main.tex)\n", &output, false)
        .into_iter()
        .map(|p| {
            assert!(!p.untranslated, "{}", p.title);
            (p.title, p.line)
        })
        .collect()
}

/// .aux を読むときのエラーは、もとになった本文の行を示す
#[test]
fn bibtex_の_aux_のエラー() {
    let source = "\\cite{Yamada}\n\\cite{yamada}\n\\bibliographystyle{nosuch}\n\\bibliography{a,refs,refs}\n\\bibliography{b}\n";
    let output = r"Case mismatch error between cite keys yamada and Yamada
---line 3 of file main.aux
 : \citation{yamada
 :                 }
I'm skipping whatever remains of this command
I couldn't open style file nosuch.bst
---line 4 of file main.aux
 : \bibstyle{nosuch
 :                 }
I'm skipping whatever remains of this command
This database file appears more than once: refs.bib
---line 5 of file main.aux
 : \bibdata{a,refs,refs
 :                     }
I'm skipping whatever remains of this command
Illegal, another \bibdata command---line 6 of file main.aux
 : \bibdata
 :         {b}
I'm skipping whatever remains of this command
I found no style file---while reading file main.aux";
    let expected = [
        (
            "引用のキー「yamada」と「Yamada」が混ざっています（大文字と小文字の違い）",
            2,
        ),
        ("ファイル「nosuch.bst」が見つかりません", 3),
        ("文献ファイル「refs.bib」が 2 回以上指定されています", 4),
        (
            "\\bibliography か \\bibliographystyle が 2 回以上書かれています",
            5,
        ),
    ]
    .map(|(title, line)| (title.to_string(), Some(line)));
    assert_eq!(analyze_bibtex(source, output), expected);
}

/// 見本の文書に無いメッセージも日本語になる
#[test]
fn bibtex_のそのほかのメッセージ() {
    for (message, title) in [
        (
            "I was expecting a `{' or a `('---line 1 of file a.bib",
            "{ が必要です",
        ),
        (
            "I was expecting an \"=\"---line 1 of file a.bib",
            "= が必要です",
        ),
        (
            "You're missing an entry type---line 1 of file a.bib",
            "文献の種類が",
        ),
        (
            "You're missing a field part---line 1 of file a.bib",
            "項目の値が",
        ),
        (
            "You're missing a string name---line 1 of file a.bib",
            "@string の名前",
        ),
        (
            "\"\"\" immediately follows a field name---line 1 of file a.bib",
            "使えない文字「\"」",
        ),
        ("Unbalanced braces---line 1 of file a.bib", "{ と } の数"),
        (
            "Missing \"}\" in string command---line 1 of file a.bib",
            "@string が閉じられて",
        ),
        (
            "White space in argument---line 2 of file main.aux",
            "空白が入っています",
        ),
        (
            "I found no \\bibdata command---while reading file main.aux",
            "\\bibliography がありません",
        ),
        (
            "Warning--string name \"foo\" is used in its own definition\n--line 1 of file a.bib",
            "「foo」自身が使われて",
        ),
        (
            "Warning--you've nested cross references--entry \"a\"\nrefers to entry \"p\", which also refers to something",
            "crossref の先「p」にも",
        ),
        (
            "Warning--need editor, key, or booktitle for a to crossref p",
            "「p」を示す情報",
        ),
        (
            "Warning--empty volume in a's crossref of p",
            "先「p」に volume がありません",
        ),
        (
            "Warning--all relevant fields are empty in a",
            "「a」の中身がありません",
        ),
        (
            "Warning--there's a month but no year in a",
            "month がありますが、year が",
        ),
    ] {
        let problems = analyze_bibtex("", message);
        assert_eq!(problems.len(), 1, "{message}: {problems:?}");
        assert!(problems[0].0.contains(title), "{message}: {problems:?}");
    }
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

/// よく使うパッケージの、ありがちな間違い（`tests/fixtures/package-errors/cases.txt`）。
/// 「=== 名前」「プリアンブル」「---」「本文」の繰り返し
#[test]
#[ignore = "TeX Live が必要"]
fn よく使うパッケージのエラーは辞書にある() {
    let text = include_str!("../../../tests/fixtures/package-errors/cases.txt");
    let cases: Vec<(&str, String)> = text
        .split("=== ")
        .skip(1)
        .map(|case| {
            let (name, rest) = case.split_once('\n').unwrap();
            let (preamble, body) = rest.split_once("---\n").unwrap();
            let source = format!(
                "\\documentclass[uplatex,dvipdfmx]{{jsarticle}}\n{preamble}\\begin{{document}}\n{body}\\end{{document}}\n"
            );
            (name.trim(), source)
        })
        .collect();
    let next = std::sync::atomic::AtomicUsize::new(0);
    let failed = std::sync::Mutex::new(Vec::new());
    std::thread::scope(|scope| {
        for _ in 0..6 {
            scope.spawn(|| {
                while let Some((name, source)) =
                    cases.get(next.fetch_add(1, std::sync::atomic::Ordering::Relaxed))
                {
                    let dir = tempfile::tempdir().unwrap();
                    std::fs::write(dir.path().join("main.tex"), source).unwrap();
                    std::process::Command::new("uplatex")
                        .args(["-interaction=nonstopmode", "-file-line-error", "main.tex"])
                        .current_dir(dir.path())
                        .stdin(std::process::Stdio::null())
                        .output()
                        .unwrap();
                    let log = std::fs::read(dir.path().join("main.log")).unwrap();
                    let problems = analyze(dir.path(), &log, &[], false);
                    let list: Vec<String> = problems
                        .iter()
                        .map(|p| {
                            let mark = if p.untranslated { "未翻訳" } else { "" };
                            format!("  {mark}[{}] {} ← {}", p.source, p.title, p.raw)
                        })
                        .collect();
                    println!("{name}\n{}", list.join("\n"));
                    if problems.is_empty() || problems.iter().any(|p| p.untranslated) {
                        failed.lock().unwrap().push(name.to_string());
                    }
                }
            });
        }
    });
    let failed = failed.into_inner().unwrap();
    assert!(failed.is_empty(), "{failed:#?}");
}
