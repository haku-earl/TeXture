//! SyncTeX（SPEC.md §4.3）。`synctex` コマンドを実行し、その出力を解析する。
//!
//! 座標の単位は bp（1/72 インチ）で、ページの左上が原点・下向きが正（synctex の座標系）。
//! PDF.js の表示座標との変換はフロントエンド（`src/lib/pdf/coords.ts`）で行う。

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::Serialize;

use crate::build::runner::detach;
use crate::project::normalize;

/// PDF 上の矩形（順方向検索の結果）
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfRect {
    /// 1 から数えたページ番号
    pub page: u32,
    pub left: f64,
    pub top: f64,
    pub width: f64,
    pub height: f64,
}

/// `synctex view` の結果 1 件。h はボックスの左端、v はベースライン、H はベースラインから上の高さ
#[derive(Debug, Default, Clone, PartialEq)]
pub struct ViewRecord {
    pub page: u32,
    pub x: f64,
    pub y: f64,
    pub h: f64,
    pub v: f64,
    pub width: f64,
    pub height: f64,
}

/// 高さが無い（または極端に小さい）ボックスを表示するときの高さ [bp]
const MIN_HEIGHT: f64 = 10.0;

impl ViewRecord {
    /// ハイライトする矩形。幅が負（右から左へ組まれた箱）でも左上と正の大きさに直す
    pub fn rect(&self) -> PdfRect {
        let (left, width) = if self.width < 0.0 {
            (self.h + self.width, -self.width)
        } else {
            (self.h, self.width)
        };
        let height = if self.height < 1.0 {
            MIN_HEIGHT
        } else {
            self.height
        };
        PdfRect {
            page: self.page,
            left,
            top: self.v - height,
            width,
            height,
        }
    }
}

/// 同じとみなす座標の差 [bp]
const SAME_EPSILON: f64 = 0.01;

/// `view` の結果から矩形を作り、同じ矩形をまとめて、多く返されたものから順に並べる（同数なら先に返されたもの）。
///
/// synctex は段落の箱に「段落を閉じた行」を記録するため、最初の結果が前の行の箱
/// （`\item` が続くときの前の項目など）になることがある。その行の文字やグルーは本来の箱に
/// 多く記録されるので、多数決で選ぶ
pub fn rank(records: &[ViewRecord]) -> Vec<PdfRect> {
    let mut groups: Vec<(PdfRect, usize)> = Vec::new();
    for rect in records.iter().map(ViewRecord::rect) {
        match groups.iter_mut().find(|(g, _)| same_rect(g, &rect)) {
            Some((_, count)) => *count += 1,
            None => groups.push((rect, 1)),
        }
    }
    // sort_by_key は安定なので、同数なら先に返された順のまま
    groups.sort_by_key(|(_, count)| std::cmp::Reverse(*count));
    groups.into_iter().map(|(rect, _)| rect).collect()
}

fn same_rect(a: &PdfRect, b: &PdfRect) -> bool {
    a.page == b.page
        && (a.left - b.left).abs() < SAME_EPSILON
        && (a.top - b.top).abs() < SAME_EPSILON
        && (a.width - b.width).abs() < SAME_EPSILON
        && (a.height - b.height).abs() < SAME_EPSILON
}

/// `synctex edit` の結果 1 件
#[derive(Debug, Clone, PartialEq)]
pub struct EditRecord {
    /// SyncTeX に記録されたファイル名（`C:/doc/./章/a.tex` のような形）
    pub input: String,
    pub line: u32,
    pub column: i32,
}

/// 逆方向検索の結果（ソースの位置）
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourcePos {
    pub file: String,
    pub line: u32,
}

/// `SyncTeX result begin` 〜 `SyncTeX result end` の間の行を、(キー, 値) にして返す
fn result_fields(output: &str) -> Vec<(&str, &str)> {
    output
        .lines()
        .map(|l| l.trim_end_matches('\r'))
        .skip_while(|l| *l != "SyncTeX result begin")
        .skip(1)
        .take_while(|l| *l != "SyncTeX result end")
        .filter_map(|l| l.split_once(':'))
        .collect()
}

/// `synctex view` の出力を解析する。`Page:` ごとに 1 件
pub fn parse_view(output: &str) -> Vec<ViewRecord> {
    let mut records = Vec::new();
    let mut current: Option<ViewRecord> = None;
    for (key, value) in result_fields(output) {
        if key == "Page" {
            records.extend(current.take());
            current = value.trim().parse().ok().map(|page| ViewRecord {
                page,
                ..ViewRecord::default()
            });
            continue;
        }
        let (Some(record), Ok(n)) = (current.as_mut(), value.trim().parse::<f64>()) else {
            continue;
        };
        match key {
            "x" => record.x = n,
            "y" => record.y = n,
            "h" => record.h = n,
            "v" => record.v = n,
            "W" => record.width = n,
            "H" => record.height = n,
            _ => {}
        }
    }
    records.extend(current);
    records
}

/// `synctex edit` の出力を解析する。`Input:` ごとに 1 件
pub fn parse_edit(output: &str) -> Vec<EditRecord> {
    let mut records = Vec::new();
    let mut current: Option<EditRecord> = None;
    for (key, value) in result_fields(output) {
        match key {
            "Input" => {
                records.extend(current.take());
                current = Some(EditRecord {
                    input: value.to_string(),
                    line: 0,
                    column: -1,
                });
            }
            "Line" => {
                if let (Some(r), Ok(n)) = (current.as_mut(), value.trim().parse()) {
                    r.line = n;
                }
            }
            "Column" => {
                if let (Some(r), Ok(n)) = (current.as_mut(), value.trim().parse()) {
                    r.column = n;
                }
            }
            _ => {}
        }
    }
    records.extend(current);
    records
}

/// SyncTeX に記録されたファイル名を実際のパスに直す（`/./` を除き、区切りを OS のものにする）。
/// 相対パスは `base`（ビルドしたフォルダ）からのものとみなす
pub fn input_path(input: &str, base: &Path) -> PathBuf {
    let path = Path::new(input);
    if path.is_absolute() {
        normalize(path)
    } else {
        normalize(&base.join(path))
    }
}

/// PDF と同じフォルダにある SyncTeX のファイル
pub fn synctex_file(pdf: &Path) -> Option<PathBuf> {
    let stem = pdf.file_stem()?.to_string_lossy();
    let dir = pdf.parent()?;
    [".synctex.gz", ".synctex"]
        .iter()
        .map(|ext| dir.join(format!("{stem}{ext}")))
        .find(|p| p.is_file())
}

/// PDF と SyncTeX のファイルがあることを確かめ、`-d` に渡すフォルダを返す
fn check_files(pdf: &Path) -> Result<PathBuf, String> {
    if !pdf.is_file() {
        return Err(format!(
            "PDF がありません。先にビルドしてください: {}",
            pdf.display()
        ));
    }
    let synctex = synctex_file(pdf).ok_or_else(|| {
        format!(
            "SyncTeX のファイル（{}.synctex.gz）がありません。-synctex=1 を付けてビルドしてください",
            pdf.file_stem().unwrap_or_default().to_string_lossy()
        )
    })?;
    Ok(synctex.parent().unwrap_or(Path::new(".")).to_path_buf())
}

/// `synctex` を実行して、標準出力と標準エラーをつなげたものを返す
fn run(args: &[String]) -> Result<String, String> {
    let mut command = Command::new("synctex");
    command.args(args).stdin(Stdio::null());
    detach(&mut command);
    let output = command.output().map_err(|e| {
        format!("synctex を起動できません（TeX Live の bin フォルダが PATH にあるか確認してください）: {e}")
    })?;
    Ok(String::from_utf8_lossy(&output.stdout).into_owned()
        + &String::from_utf8_lossy(&output.stderr))
}

/// 順方向検索（ソース → PDF）。`file` の `line` 行目（1 から）に対応する PDF 上の矩形（良いものから順。`rank` を参照）
pub fn forward(pdf: &Path, file: &Path, line: u32) -> Result<Vec<PdfRect>, String> {
    let dir = check_files(pdf)?;
    let output = run(&[
        "view".into(),
        "-i".into(),
        format!("{line}:0:{}", file.display()),
        "-o".into(),
        pdf.display().to_string(),
        "-d".into(),
        dir.display().to_string(),
    ])?;
    let records = parse_view(&output);
    if records.is_empty() && output.contains("No tag for") {
        return Err(format!(
            "{} はこの PDF に含まれていません（ルートファイルから \\input されていないか、まだビルドされていません）",
            file.file_name().unwrap_or_default().to_string_lossy()
        ));
    }
    Ok(rank(&records))
}

/// 逆方向検索（PDF → ソース）。`page`（1 から）の (x, y) [bp、左上原点] に対応するソースの位置。
/// `base` はビルドしたフォルダ（相対パスで記録されたファイル名の基準）
pub fn inverse(
    pdf: &Path,
    base: &Path,
    page: u32,
    x: f64,
    y: f64,
) -> Result<Option<SourcePos>, String> {
    let dir = check_files(pdf)?;
    let output = run(&[
        "edit".into(),
        "-o".into(),
        format!("{page}:{x:.3}:{y:.3}:{}", pdf.display()),
        "-d".into(),
        dir.display().to_string(),
    ])?;
    Ok(parse_edit(&output)
        .into_iter()
        .find(|r| r.line > 0)
        .map(|r| SourcePos {
            file: input_path(&r.input, base).to_string_lossy().into_owned(),
            line: r.line,
        }))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 実際の synctex view の出力（日本語パス、Windows）
    const VIEW_OUTPUT: &str = "This is SyncTeX command line utility, version 1.5\r\n\
SyncTeX result begin\r\n\
Output:C:\\Users\\a\\日本語 フォルダ\\main_pdf\\main.pdf\r\n\
Page:1\r\n\
x:127.210632\r\n\
y:230.608643\r\n\
h:71.936951\r\n\
v:232.822571\r\n\
W:451.401703\r\n\
H:10.320732\r\n\
before:\r\n\
offset:-1\r\n\
middle:\r\n\
after:\r\n\
SyncTeX result end\r\n";

    const EDIT_OUTPUT: &str = "This is SyncTeX command line utility, version 1.5
SyncTeX result begin
Output:C:\\Users\\a\\日本語 フォルダ\\main_pdf\\main.pdf
Input:C:/Users/a/日本語 フォルダ/./章/第1章.tex
Line:3
Column:-1
Offset:0
Context:
Output:C:\\Users\\a\\日本語 フォルダ\\main_pdf\\main.pdf
Input:C:/Users/a/日本語 フォルダ/./章/第1章.tex
Line:4
Column:-1
Offset:0
Context:
SyncTeX result end
";

    #[test]
    fn view_の出力を読む() {
        let records = parse_view(VIEW_OUTPUT);
        assert_eq!(
            records,
            vec![ViewRecord {
                page: 1,
                x: 127.210632,
                y: 230.608643,
                h: 71.936951,
                v: 232.822571,
                width: 451.401703,
                height: 10.320732,
            }]
        );
    }

    #[test]
    fn view_の複数の結果を読む() {
        let output = "SyncTeX result begin\nOutput:a.pdf\nPage:1\nx:1\ny:2\nh:3\nv:4\nW:5\nH:6\nOutput:a.pdf\nPage:2\nx:10\ny:20\nh:30\nv:40\nW:50\nH:60\nSyncTeX result end\n";
        let records = parse_view(output);
        assert_eq!(records.len(), 2);
        assert_eq!(records[1].page, 2);
        assert_eq!(records[1].v, 40.0);
        assert_eq!(records[1].height, 60.0);
    }

    #[test]
    fn 結果が無ければ空() {
        let output = "This is SyncTeX command line utility, version 1.5\nSyncTeX Warning: No tag for C:\\a\\no.tex\n";
        assert!(parse_view(output).is_empty());
        assert!(parse_edit(output).is_empty());
        assert!(parse_view("").is_empty());
    }

    #[test]
    fn 結果の外の行は読まない() {
        let output = "Page:9\nSyncTeX result begin\nPage:1\nh:1\nSyncTeX result end\nPage:5\n";
        let records = parse_view(output);
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].page, 1);
    }

    #[test]
    fn 矩形はベースラインから高さ分上() {
        let rect = parse_view(VIEW_OUTPUT)[0].rect();
        assert_eq!(rect.page, 1);
        assert_eq!(rect.left, 71.936951);
        assert!((rect.top - (232.822571 - 10.320732)).abs() < 1e-9);
        assert_eq!(rect.width, 451.401703);
        assert_eq!(rect.height, 10.320732);
    }

    #[test]
    fn 幅が負や高さが無い矩形を直す() {
        let record = ViewRecord {
            page: 2,
            h: 100.0,
            v: 50.0,
            width: -30.0,
            height: 0.0,
            ..ViewRecord::default()
        };
        assert_eq!(
            record.rect(),
            PdfRect {
                page: 2,
                left: 70.0,
                top: 40.0,
                width: 30.0,
                height: 10.0,
            }
        );
    }

    /// 利用者の文書の `\item` の行（41 行目）での synctex view の結果。
    /// 最初の結果は前の項目の箱で、本来の項目の箱が 3 回返る（2.5 番目は項目番号の箱）
    const ITEM_OUTPUT: &str = "SyncTeX result begin
Output:a.pdf
Page:2
x:0
y:0
h:89.292267
v:184.584717
W:416.691071
H:9.212264
Output:a.pdf
Page:2
h:89.292267
v:200.524948
W:416.691071
H:9.212264
Output:a.pdf
Page:2
h:89.292267
v:200.524948
W:416.691071
H:9.212264
Output:a.pdf
Page:2
h:89.292267
v:199.419495
W:23.030699
H:6.420366
Output:a.pdf
Page:2
h:89.292267
v:200.524948
W:416.691071
H:9.212264
SyncTeX result end
";

    #[test]
    fn 多く返された矩形から順に並べる() {
        let rects = rank(&parse_view(ITEM_OUTPUT));
        assert_eq!(rects.len(), 3, "同じ矩形はまとめる");
        assert!((rects[0].top - (200.524948 - 9.212264)).abs() < 1e-9);
        // 1 回ずつのものは返された順
        assert!((rects[1].top - (184.584717 - 9.212264)).abs() < 1e-9);
        assert_eq!(rects[2].width, 23.030699);
    }

    #[test]
    fn 同数なら_synctex_の順() {
        let output = "SyncTeX result begin\nPage:1\nh:1\nv:30\nW:5\nH:10\nPage:1\nh:1\nv:20\nW:5\nH:10\nSyncTeX result end\n";
        let rects = rank(&parse_view(output));
        assert_eq!(rects.len(), 2);
        assert_eq!(rects[0].top, 20.0);
        assert_eq!(rects[1].top, 10.0);
        assert!(rank(&[]).is_empty());
    }

    #[test]
    fn edit_の出力を読む() {
        let records = parse_edit(EDIT_OUTPUT);
        assert_eq!(records.len(), 2);
        assert_eq!(
            records[0],
            EditRecord {
                input: "C:/Users/a/日本語 フォルダ/./章/第1章.tex".into(),
                line: 3,
                column: -1,
            }
        );
        assert_eq!(records[1].line, 4);
    }

    #[cfg(windows)]
    #[test]
    fn 記録されたファイル名を_windows_のパスに直す() {
        assert_eq!(
            input_path(
                "C:/Users/a/日本語 フォルダ/./章/第1章.tex",
                Path::new("D:\\x")
            ),
            PathBuf::from("C:\\Users\\a\\日本語 フォルダ\\章\\第1章.tex")
        );
        assert_eq!(
            input_path("./章/../main.tex", Path::new("C:\\doc")),
            PathBuf::from("C:\\doc\\main.tex")
        );
    }

    #[test]
    fn 相対パスはビルドしたフォルダから() {
        let base = std::env::temp_dir().join("文書");
        assert_eq!(
            input_path("./章/第1章.tex", &base),
            base.join("章").join("第1章.tex")
        );
    }

    #[test]
    fn synctex_のファイルを_pdf_の隣から探す() {
        let dir = tempfile::tempdir().unwrap();
        let pdf = dir.path().join("文書.pdf");
        assert_eq!(synctex_file(&pdf), None);
        std::fs::write(dir.path().join("文書.synctex.gz"), b"").unwrap();
        assert_eq!(synctex_file(&pdf), Some(dir.path().join("文書.synctex.gz")));
    }

    #[test]
    fn pdf_や_synctex_が無ければ知らせる() {
        let dir = tempfile::tempdir().unwrap();
        let pdf = dir.path().join("main.pdf");
        let e = forward(&pdf, &dir.path().join("main.tex"), 1).unwrap_err();
        assert!(e.contains("PDF がありません"), "{e}");
        std::fs::write(&pdf, b"%PDF").unwrap();
        let e = inverse(&pdf, dir.path(), 1, 0.0, 0.0).unwrap_err();
        assert!(e.contains("main.synctex.gz"), "{e}");
    }

    /// 日本語のフォルダ名・ファイル名を含む分割文書で、双方向に行がそろうこと（TeX Live が必要）
    #[test]
    #[ignore = "TeX Live が必要"]
    fn 日本語パスの分割文書で双方向に検索できる() {
        let dir = tempfile::tempdir().unwrap();
        let root_dir = dir.path().join("日本語 フォルダ").join("分割");
        crate::testutil::copy_fixture("multi-file", &root_dir);
        let root = root_dir.join("main.tex");
        let config =
            crate::config::parse("[build]\noutdir = \"%DOCFILE%_pdf\"\nauxdir = \"out\"\n")
                .unwrap()
                .build;
        let plan = crate::build::plan(&config, &root, "", None, false).unwrap();
        let mut command = Command::new(&plan.program);
        command.args(&plan.args).current_dir(&plan.cwd);
        detach(&mut command);
        let output = command.output().unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stdout)
        );
        let pdf = plan.pdf_path().unwrap();

        // 第1章.tex の 3 行目（本文）→ PDF → ソース。
        // 和文の行は右側を指すと段落の終わりの行（4 行目）が返ることがあるので、行頭を指す
        //（フロントエンドでクリック位置の文字列から補正する。src/lib/pdf/sourceMatch.ts）
        let chapter = root_dir.join("章").join("第1章.tex");
        let rects = forward(&pdf, &chapter, 3).unwrap();
        assert!(!rects.is_empty());
        let r = &rects[0];
        assert_eq!(r.page, 1);
        let back = inverse(
            &pdf,
            &root_dir,
            r.page,
            r.left + 5.0,
            r.top + r.height / 2.0,
        )
        .unwrap()
        .unwrap();
        assert_eq!(PathBuf::from(&back.file), chapter);
        assert_eq!(back.line, 3);

        // ルートファイルの 6 行目（本文）も
        let rects = forward(&pdf, &root, 6).unwrap();
        let r = &rects[0];
        let back = inverse(
            &pdf,
            &root_dir,
            r.page,
            r.left + 5.0,
            r.top + r.height / 2.0,
        )
        .unwrap()
        .unwrap();
        assert_eq!(PathBuf::from(&back.file), root);
        assert_eq!(back.line, 6);

        // 文書に含まれないファイル
        let e = forward(&pdf, &root_dir.join("無い.tex"), 1).unwrap_err();
        assert!(e.contains("含まれていません"), "{e}");
    }
}
