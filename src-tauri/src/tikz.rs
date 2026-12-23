//! TikZ のプレビュー（SPEC.md §4.7）。図 1 つだけの文書を一時フォルダでコンパイルし、SVG にする。
//!
//! 文書の組み立て（プリアンブルの抜き出しと、座標を調べる命令の差し込み）はフロントエンドが行う。
//! プリアンブルは `mylatexformat` で先に読み込んだ形（フォーマット）にして使い回し、2 回目からを速くする。

use std::collections::BTreeMap;
use std::collections::hash_map::DefaultHasher;
use std::ffi::OsString;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant, SystemTime};

use base64::Engine as _;
use base64::prelude::BASE64_STANDARD;
use regex::{Captures, Regex};
use serde::Serialize;

use crate::build::runner::{detach, kill_tree};
use crate::log_parser::{self, Problem, Severity};

/// 一時フォルダの中のファイル名（拡張子なし）
const NAME: &str = "texture-preview";
const FORMAT: &str = "texture-format";
/// これより長くかかる図はあきらめる（無限ループなど）
const TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Engine {
    Uplatex,
    Platex,
    Latex,
    Xelatex,
    Lualatex,
}

impl Engine {
    /// レシピのコマンドや `.latexmkrc` の中身から、使う TeX を決める。分からなければ upLaTeX
    pub fn detect(text: &str) -> Engine {
        let has = |name: &str| text.contains(name);
        if has("xelatex") {
            Engine::Xelatex
        } else if has("lualatex") || has("-pdflua") {
            Engine::Lualatex
        } else if has("uplatex") {
            Engine::Uplatex
        } else if has("platex") {
            Engine::Platex
        } else if has("pdflatex") || text.split_whitespace().any(|a| a == "-pdf") {
            Engine::Latex
        } else {
            Engine::Uplatex
        }
    }

    /// DVI（XeLaTeX は XDV）を出すコマンド。dvisvgm は PDF を直接読めないため
    fn program(self) -> &'static str {
        match self {
            Engine::Uplatex => "uplatex",
            Engine::Platex => "platex",
            Engine::Latex => "latex",
            Engine::Xelatex => "xelatex",
            Engine::Lualatex => "dvilualatex",
        }
    }

    fn extension(self) -> &'static str {
        if self == Engine::Xelatex {
            "xdv"
        } else {
            "dvi"
        }
    }

    /// プリアンブルをフォーマットにできるか（XeTeX と LuaTeX は、読み込んだフォントを保存できない）
    fn can_dump(self) -> bool {
        matches!(self, Engine::Uplatex | Engine::Platex | Engine::Latex)
    }
}

#[derive(Debug, Clone)]
pub struct Request {
    pub engine: Engine,
    /// `\begin{document}` の前まで
    pub preamble: String,
    /// `\begin{document}` と `\end{document}` の間
    pub body: String,
    /// ルートファイルのフォルダ。自作の .sty や画像を探す
    pub root_dir: Option<PathBuf>,
}

/// 座標の対応を求めるための、TeX での位置。単位は pt、上が正
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Geometry {
    /// 図の範囲の左下と右上
    pub sw: [f64; 2],
    pub ne: [f64; 2],
    pub frames: BTreeMap<u32, Frame>,
}

/// 図の中のある場所での座標系（scale や shift を反映したもの）
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Frame {
    /// (0,0)
    pub o: [f64; 2],
    /// (1,0) と (0,1)
    pub x: [f64; 2],
    pub y: [f64; 2],
    /// (1cm,0) と (0,1cm)
    pub cx: [f64; 2],
    pub cy: [f64; 2],
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Outcome {
    Ok {
        svg: String,
        geometry: Option<Geometry>,
    },
    /// `problems` の `line` は body の中の行（1 から）。プリアンブルの問題なら None
    Error { problems: Vec<Problem> },
    /// 新しいプレビューが始まった
    Cancelled,
}

/// ログから、差し込んだ命令が書き出した位置（`TEXTURE-…`）を読む
pub fn parse_geometry(log: &str) -> Option<Geometry> {
    fn point(text: &str) -> Option<[f64; 2]> {
        let (x, y) = text.trim().split_once(',')?;
        let pt = |s: &str| s.strip_suffix("pt")?.parse().ok();
        Some([pt(x)?, pt(y)?])
    }
    let mut geometry = Geometry::default();
    let (mut sw, mut ne) = (None, None);
    for line in log.lines() {
        let Some(rest) = line.strip_prefix("TEXTURE-") else {
            continue;
        };
        let Some((name, value)) = rest.rsplit_once(':') else {
            continue;
        };
        let Some(value) = point(value) else { continue };
        match name.split(':').collect::<Vec<_>>()[..] {
            ["BBOX-SW"] => sw = Some(value),
            ["BBOX-NE"] => ne = Some(value),
            ["FRAME", id, axis] => {
                let Ok(id) = id.parse() else { continue };
                let frame = geometry.frames.entry(id).or_default();
                match axis {
                    "O" => frame.o = value,
                    "X" => frame.x = value,
                    "Y" => frame.y = value,
                    "CX" => frame.cx = value,
                    "CY" => frame.cy = value,
                    _ => {}
                }
            }
            _ => {}
        }
    }
    (geometry.sw, geometry.ne) = (sw?, ne?);
    // 何も描いていない図では、pgf の初期値（左下 16000pt、右上 -16000pt）のまま。大きさ 0 の図になる
    if geometry.sw[0] > geometry.ne[0] {
        geometry.sw = [0.0; 2];
        geometry.ne = [0.0; 2];
    }
    Some(geometry)
}

/// SVG が名前で参照している画像を、中身ごと埋め込む（\includegraphics の画像。パネルからはファイルを読めないため）
fn embed_images(svg: &str, root_dir: &Path) -> String {
    let reference = Regex::new(r"(<image\b[^>]*?\bhref=)'([^':]+)'").expect("正規表現の誤り");
    reference
        .replace_all(svg, |c: &Captures| {
            let name = c[2].replace("&amp;", "&");
            let extension = name.rsplit('.').next().unwrap_or("").to_lowercase();
            let kind = match extension.as_str() {
                "png" => "png",
                "jpg" | "jpeg" => "jpeg",
                _ => return c[0].to_string(),
            };
            match fs::read(root_dir.join(&name)) {
                Ok(bytes) => format!(
                    "{}'data:image/{kind};base64,{}'",
                    &c[1],
                    BASE64_STANDARD.encode(bytes)
                ),
                Err(_) => c[0].to_string(),
            }
        })
        .into_owned()
}

/// 作った（作れなかった）フォーマット
struct Format {
    key: u64,
    usable: bool,
    /// 読み込んだ利用者のファイルと、その時刻
    inputs: Vec<(PathBuf, Option<SystemTime>)>,
}

#[derive(Default)]
struct Work {
    dir: Option<PathBuf>,
    format: Option<Format>,
}

enum Exit {
    Done(bool),
    Cancelled,
}

/// プレビューは一度に 1 つだけ動かす。新しい要求が来たら、前のものは止める
#[derive(Default)]
pub struct TikzManager {
    latest: AtomicU64,
    running: Mutex<Option<u32>>,
    work: Mutex<Work>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn modified(path: &Path) -> Option<SystemTime> {
    fs::metadata(path).and_then(|m| m.modified()).ok()
}

fn read_lossy(path: &Path) -> String {
    fs::read(path)
        .map(|b| String::from_utf8_lossy(&b).into_owned())
        .unwrap_or_default()
}

impl TikzManager {
    /// 実行中のプレビューを止め、新しい番号を返す
    fn supersede(&self) -> u64 {
        let id = self.latest.fetch_add(1, Ordering::SeqCst) + 1;
        if let Some(pid) = *lock(&self.running) {
            kill_tree(pid);
        }
        id
    }

    pub fn cancel(&self) {
        self.supersede();
    }

    /// アプリの終了時。実行中のものを止め、一時フォルダを消す
    pub fn shutdown(&self) {
        self.supersede();
        if let Some(dir) = lock(&self.work).dir.take() {
            let _ = fs::remove_dir_all(dir);
        }
    }

    pub fn render(&self, request: &Request) -> Result<Outcome, String> {
        let id = self.supersede();
        // 止めた前のプレビューが終わるのを待つ
        let mut work = lock(&self.work);
        if self.latest.load(Ordering::SeqCst) != id {
            return Ok(Outcome::Cancelled);
        }
        self.compile(&mut work, request, id)
    }

    fn compile(&self, work: &mut Work, request: &Request, id: u64) -> Result<Outcome, String> {
        let dir = match &work.dir {
            Some(dir) => dir.clone(),
            None => {
                static COUNT: AtomicU64 = AtomicU64::new(0);
                let name = format!(
                    "texture-tikz-{}-{}",
                    std::process::id(),
                    COUNT.fetch_add(1, Ordering::SeqCst)
                );
                let dir = std::env::temp_dir().join(name);
                fs::create_dir_all(&dir)
                    .map_err(|e| format!("一時フォルダを作れません: {}: {e}", dir.display()))?;
                work.dir.insert(dir).clone()
            }
        };
        let file = |extension: &str| dir.join(format!("{NAME}.{extension}"));
        let engine = request.engine;
        for old in ["aux", "log", "svg", engine.extension()] {
            let _ = fs::remove_file(file(old));
        }
        let head = format!(
            "{}\n\\csname endofdump\\endcsname\n\\begin{{document}}\n",
            request.preamble
        );
        let source = format!("{head}{}\n\\end{{document}}\n", request.body);
        fs::write(file("tex"), source).map_err(|e| format!("一時ファイルを書けません: {e}"))?;

        let mut args: Vec<String> = [
            "-interaction=batchmode",
            "-file-line-error",
            "-halt-on-error",
            // カーソルを置くだけで動くので、文書から任意の命令は実行させない（画像の大きさを調べる extractbb などは使える）
            "-shell-restricted",
        ]
        .map(String::from)
        .to_vec();
        if engine == Engine::Xelatex {
            args.push("-no-pdf".into());
        }
        if engine.can_dump() {
            match self.format(work, &dir, request, &args, id)? {
                None => return Ok(Outcome::Cancelled),
                Some(true) => args.push(format!("-fmt={FORMAT}")),
                Some(false) => {}
            }
        }
        args.push(format!("{NAME}.tex"));
        match self.run(self.tex(&dir, request, &args), id)? {
            Exit::Cancelled => return Ok(Outcome::Cancelled),
            // 警告だけのときも 0 以外で終わることは無い
            Exit::Done(true) if file(engine.extension()).is_file() => {}
            Exit::Done(_) => {
                return Ok(Outcome::Error {
                    problems: problems(&dir, &file("log"), head.lines().count()),
                });
            }
        }

        let mut dvisvgm = Command::new("dvisvgm");
        dvisvgm
            .args([
                "--no-fonts",
                "--bbox=papersize",
                "--fontmap=kanjix.map",
                "--verbosity=1",
                "-o",
                &format!("{NAME}.svg"),
                &format!("{NAME}.{}", engine.extension()),
            ])
            .current_dir(&dir)
            .env("TEXINPUTS", search_path(request.root_dir.as_deref()));
        if let Exit::Cancelled = self.run(dvisvgm, id)? {
            return Ok(Outcome::Cancelled);
        }
        let svg = read_lossy(&file("svg"));
        if svg.is_empty() {
            return Err("図を SVG にできませんでした（dvisvgm）".into());
        }
        Ok(Outcome::Ok {
            svg: embed_images(&svg, request.root_dir.as_deref().unwrap_or(&dir)),
            geometry: parse_geometry(&read_lossy(&file("log"))),
        })
    }

    /// プリアンブルのフォーマットを用意する。使えなければ `Some(false)`、止められたら None
    fn format(
        &self,
        work: &mut Work,
        dir: &Path,
        request: &Request,
        args: &[String],
        id: u64,
    ) -> Result<Option<bool>, String> {
        let mut hasher = DefaultHasher::new();
        (request.engine, &request.preamble, &request.root_dir).hash(&mut hasher);
        let key = hasher.finish();
        if let Some(format) = &work.format
            && format.key == key
            && format.inputs.iter().all(|(p, time)| modified(p) == *time)
        {
            return Ok(Some(format.usable));
        }
        work.format = None;
        let target = dir.join(format!("{FORMAT}.fmt"));
        let _ = fs::remove_file(&target);
        let program = request.engine.program();
        let mut args = args.to_vec();
        args.extend([
            "-recorder".into(),
            "-ini".into(),
            format!("-jobname={FORMAT}"),
            format!("&{program}"),
            "mylatexformat.ltx".into(),
            format!("{NAME}.tex"),
        ]);
        let Exit::Done(success) = self.run(self.tex(dir, request, &args), id)? else {
            return Ok(None);
        };
        let usable = success && target.is_file();
        work.format = Some(Format {
            key,
            usable,
            inputs: recorded_inputs(dir, request.root_dir.as_deref())
                .into_iter()
                .map(|p| (p.clone(), modified(&p)))
                .collect(),
        });
        Ok(Some(usable))
    }

    fn tex(&self, dir: &Path, request: &Request, args: &[String]) -> Command {
        let mut command = Command::new(request.engine.program());
        command
            .args(args)
            .current_dir(dir)
            .env("TEXINPUTS", search_path(request.root_dir.as_deref()));
        command
    }

    /// 終わるまで待つ。成功したかを返す
    fn run(&self, mut command: Command, id: u64) -> Result<Exit, String> {
        command
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        detach(&mut command);
        let mut child = {
            let mut running = lock(&self.running);
            if self.latest.load(Ordering::SeqCst) != id {
                return Ok(Exit::Cancelled);
            }
            let child = command.spawn().map_err(|e| {
                format!(
                    "{} を起動できません: {e}\nTeX Live がインストールされ、PATH が通っているか確認してください。",
                    command.get_program().to_string_lossy()
                )
            })?;
            *running = Some(child.id());
            child
        };
        let started = Instant::now();
        let mut timed_out = false;
        let status = loop {
            match child.try_wait() {
                Ok(None) if !timed_out && started.elapsed() > TIMEOUT => {
                    timed_out = true;
                    kill_tree(child.id());
                }
                Ok(None) => thread::sleep(Duration::from_millis(10)),
                Ok(Some(status)) => break Ok(status),
                Err(e) => break Err(e),
            }
        };
        *lock(&self.running) = None;
        if self.latest.load(Ordering::SeqCst) != id {
            return Ok(Exit::Cancelled);
        }
        if timed_out {
            return Err(format!(
                "{} 秒たっても終わらないので、プレビューを止めました。\\foreach などの繰り返しが終わるか確認してください。",
                TIMEOUT.as_secs()
            ));
        }
        Ok(Exit::Done(status.is_ok_and(|s| s.success())))
    }
}

/// TeX がファイルを探すフォルダ。一時フォルダ → ルートファイルのフォルダ → 標準の場所
fn search_path(root_dir: Option<&Path>) -> OsString {
    let separator = if cfg!(windows) { ";" } else { ":" };
    let mut path = OsString::from(".");
    if let Some(dir) = root_dir {
        path.push(separator);
        path.push(dir);
    }
    path.push(separator);
    // 空の要素は標準の場所を表す
    path.push(std::env::var_os("TEXINPUTS").unwrap_or_default());
    path
}

/// フォーマットを作るときに読み込んだ、ルートファイルのフォルダのファイル
fn recorded_inputs(dir: &Path, root_dir: Option<&Path>) -> Vec<PathBuf> {
    let Some(root_dir) = root_dir else {
        return Vec::new();
    };
    let key = |p: &Path| p.to_string_lossy().replace('\\', "/").to_lowercase();
    let root = key(root_dir);
    let mut inputs: Vec<PathBuf> = read_lossy(&dir.join(format!("{FORMAT}.fls")))
        .lines()
        .filter_map(|line| line.strip_prefix("INPUT "))
        .map(PathBuf::from)
        .filter(|p| key(p).starts_with(&root))
        .collect();
    inputs.sort();
    inputs.dedup();
    inputs
}

/// ログのエラーを日本語にする。`head` は body の前の行数
fn problems(dir: &Path, log: &Path, head: usize) -> Vec<Problem> {
    let bytes = fs::read(log).unwrap_or_default();
    let build = log_parser::Build {
        log: &bytes,
        failed: true,
        log_updated: true,
        pdf_updated: true,
        ..Default::default()
    };
    let mut problems = log_parser::analyze(dir, &build, &mut Vec::new());
    problems.retain(|p| p.severity == Severity::Error);
    for problem in &mut problems {
        let preview = problem
            .file
            .take()
            .is_some_and(|f| Path::new(&f).file_stem().is_some_and(|s| s == NAME));
        problem.line = problem
            .line
            .filter(|_| preview)
            .and_then(|line| line.checked_sub(head as u32))
            .filter(|line| *line > 0);
    }
    problems
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn レシピから使う_tex_を決める() {
        let engine = |command: &str| Engine::detect(command);
        assert_eq!(
            engine("latexmk -f -pdfdvi -e $latex='uplatex' -e $bibtex='pbibtex %O %S'"),
            Engine::Uplatex
        );
        assert_eq!(engine("latexmk -xelatex"), Engine::Xelatex);
        assert_eq!(engine("latexmk -lualatex"), Engine::Lualatex);
        assert_eq!(engine("$latex = 'platex';"), Engine::Platex);
        assert_eq!(engine("latexmk -pdf main.tex"), Engine::Latex);
        assert_eq!(engine("latexmk -synctex=1"), Engine::Uplatex);
    }

    #[test]
    fn 位置をログから読む() {
        let log = "This is e-upTeX\n\
            TEXTURE-FRAME:0:O:0.0pt,0.0pt\n\
            TEXTURE-FRAME:0:X:56.9055pt,0.0pt\n\
            TEXTURE-FRAME:0:Y:0.0pt,56.9055pt\n\
            TEXTURE-FRAME:0:CX:56.9055pt,0.0pt\n\
            TEXTURE-FRAME:0:CY:0.0pt,56.9055pt\n\
            TEXTURE-FRAME:2:O:-1.5pt,3.0pt\n\
            TEXTURE-BBOX-SW:-0.2pt,-0.4pt\n\
            TEXTURE-BBOX-NE:33.5pt,85.25pt\n";
        let geometry = parse_geometry(log).unwrap();
        assert_eq!(geometry.sw, [-0.2, -0.4]);
        assert_eq!(geometry.ne, [33.5, 85.25]);
        assert_eq!(geometry.frames[&0].x, [56.9055, 0.0]);
        assert_eq!(geometry.frames[&2].o, [-1.5, 3.0]);
    }

    #[test]
    fn 空の図は原点の点とみなす() {
        let log = "TEXTURE-BBOX-SW:16000.0pt,16000.0pt\nTEXTURE-BBOX-NE:-16000.0pt,-16000.0pt\n";
        let geometry = parse_geometry(log).unwrap();
        assert_eq!((geometry.sw, geometry.ne), ([0.0; 2], [0.0; 2]));
    }

    #[test]
    fn 範囲が書き出されていなければ座標は使えない() {
        assert_eq!(parse_geometry("TEXTURE-FRAME:0:O:0.0pt,0.0pt\n"), None);
        assert_eq!(parse_geometry("TEXTURE-BBOX-SW:こわれた値\n"), None);
    }

    #[test]
    fn 画像を埋め込む() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("図 1.PNG"), b"abc").unwrap();
        let image = |name: &str| format!("<image height='60' width='120' xlink:href='{name}'/>");
        assert_eq!(
            embed_images(&image("図 1.PNG"), dir.path()),
            image("data:image/png;base64,YWJj")
        );
        for other in [
            image("無い.png"),
            image("a.svg"),
            "<use xlink:href='#g0'/>".into(),
        ] {
            assert_eq!(embed_images(&other, dir.path()), other);
        }
    }

    fn request(preamble: &str, body: &str, root_dir: Option<&Path>) -> Request {
        Request {
            engine: Engine::Uplatex,
            preamble: format!("\\documentclass[uplatex,border=2pt]{{standalone}}\n{preamble}"),
            body: body.into(),
            root_dir: root_dir.map(Path::to_path_buf),
        }
    }

    /// 日本語のフォルダにある自作の .sty を使い、書き換えたら読み直す。エラーの行は body の中の行になる
    #[test]
    #[ignore = "TeX Live が必要"]
    fn 実際に_svg_にする() {
        let root = tempfile::tempdir().unwrap();
        let root_dir = root.path().join("日本語 フォルダ");
        fs::create_dir_all(&root_dir).unwrap();
        let sty = root_dir.join("mine.sty");
        fs::write(
            &sty,
            "\\RequirePackage{tikz}\n\\newcommand{\\mine}{(1,1)}\n",
        )
        .unwrap();
        let manager = TikzManager::default();
        let good = request(
            "\\usepackage{mine}",
            "\\begin{tikzpicture}\n\\draw (0,0) -- \\mine;\n\\end{tikzpicture}",
            Some(&root_dir),
        );
        let svg = |outcome| match outcome {
            Outcome::Ok { svg, .. } => svg,
            other => panic!("{other:?}"),
        };
        let first = svg(manager.render(&good).unwrap());
        assert!(first.contains("<path"), "{first}");
        assert!(lock(&manager.work).format.as_ref().unwrap().usable);

        thread::sleep(Duration::from_millis(20));
        fs::write(
            &sty,
            "\\RequirePackage{tikz}\n\\newcommand{\\mine}{(3,1)}\n",
        )
        .unwrap();
        assert_ne!(first, svg(manager.render(&good).unwrap()));

        let bad = Request {
            body: "\\begin{tikzpicture}\n\\draw (0,0) -- (1,1);\n\\drew (0,0);\n\\end{tikzpicture}"
                .into(),
            ..good
        };
        let Outcome::Error { problems } = manager.render(&bad).unwrap() else {
            panic!("エラーになるはず");
        };
        assert_eq!(problems[0].line, Some(3), "{problems:?}");
        assert_eq!(problems[0].token.as_deref(), Some("\\drew"));

        let dir = lock(&manager.work).dir.clone().unwrap();
        manager.shutdown();
        assert!(!dir.exists());
    }

    #[test]
    #[ignore = "TeX Live が必要"]
    fn 新しい要求が来たら前のものを止める() {
        let manager = std::sync::Arc::new(TikzManager::default());
        let endless = request("", "\\def\\a{\\a}\\a", None);
        let slow = {
            let manager = manager.clone();
            thread::spawn(move || manager.render(&endless))
        };
        thread::sleep(Duration::from_secs(5));
        let started = Instant::now();
        let next = manager.render(&request("", "a", None)).unwrap();
        assert!(matches!(next, Outcome::Ok { .. }), "{next:?}");
        assert!(started.elapsed() < Duration::from_secs(30));
        assert_eq!(slow.join().unwrap().unwrap(), Outcome::Cancelled);
        manager.shutdown();
    }
}
