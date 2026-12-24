//! ビルドのプロセスを起動し、出力を逐次送り、キャンセルする。
//! 新しいビルドを始めるときは、実行中のビルドを止めて終わるのを待ってから起動する（SPEC.md §4.2）。

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant, SystemTime};

use serde::Serialize;

use super::{Plan, join_dir, parse_dir_report};
use crate::log_parser::{self, Message, Problem};

/// 出力をまとめて送る間隔と、1 回に送る最大行数
const FLUSH_INTERVAL: Duration = Duration::from_millis(50);
const FLUSH_LINES: usize = 200;
/// キャンセルしたビルドが終わるのを待つ時間
const CANCEL_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Stream {
    Stdout,
    Stderr,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LogLine {
    pub stream: Stream,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum BuildStatus {
    /// 終了コード 0
    Success,
    /// 0 以外で終了（TeX のエラーなど）
    Failure,
    Cancelled,
    /// 起動できなかった
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildStarted {
    pub id: u64,
    pub root: String,
    pub recipe: String,
    pub command_line: String,
    pub cwd: String,
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildFinished {
    pub id: u64,
    pub status: BuildStatus,
    pub exit_code: Option<i32>,
    pub duration_ms: u64,
    /// 出力された PDF（存在すれば）
    pub pdf: Option<String>,
    /// このビルドで PDF が更新されたか
    pub pdf_updated: bool,
    /// ログから取り出したエラーと警告。キャンセルしたビルドでは空
    pub problems: Vec<Problem>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BuildEvent {
    Started(BuildStarted),
    Log { id: u64, lines: Vec<LogLine> },
    Finished(BuildFinished),
}

pub type Sink = Arc<dyn Fn(BuildEvent) + Send + Sync>;

struct Running {
    id: u64,
    pid: u32,
    cancelled: Arc<AtomicBool>,
    /// ビルドが終わる（終了イベントを送り終える）と閉じる
    done: mpsc::Receiver<()>,
}

/// 文書とビルドのしかた（フォルダと、コマンドの引数）
type DocumentKey = (PathBuf, Vec<String>);

/// 実行中のビルドを 1 つだけ持つ
#[derive(Default)]
pub struct BuildManager {
    running: Mutex<Option<Running>>,
    /// 「前のビルドを止める → 次を起動する」を同時に 2 つ走らせないための鍵
    start_lock: Mutex<()>,
    next_id: AtomicU64,
    /// 次のビルドに引き継ぐメッセージ
    kept: Mutex<HashMap<DocumentKey, Vec<Message>>>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl BuildManager {
    /// ビルドを始めて、その id を返す。実行中のビルドがあれば止めてから始める
    pub fn start(self: &Arc<Self>, root: &Path, plan: Plan, sink: Sink) -> u64 {
        let _start = lock(&self.start_lock);
        self.cancel();

        let id = self.next_id.fetch_add(1, Ordering::SeqCst) + 1;
        sink(BuildEvent::Started(BuildStarted {
            id,
            root: root.to_string_lossy().into_owned(),
            recipe: plan.recipe.clone(),
            command_line: plan.command_line(),
            cwd: plan.cwd.to_string_lossy().into_owned(),
            notes: plan.notes.clone(),
        }));

        let started = Instant::now();
        let pdf = plan.pdf_path();
        let pdf_before = pdf.as_deref().and_then(modified);
        let log_before = plan.log_path().as_deref().and_then(modified);

        let mut command = Command::new(&plan.program);
        command
            .args(&plan.args)
            .current_dir(&plan.cwd)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        detach(&mut command);
        let child = match command.spawn() {
            Ok(child) => child,
            Err(e) => {
                sink(BuildEvent::Finished(BuildFinished {
                    id,
                    status: BuildStatus::Error,
                    exit_code: None,
                    duration_ms: elapsed_ms(started),
                    pdf: None,
                    pdf_updated: false,
                    problems: Vec::new(),
                    message: Some(format!(
                        "{} を起動できません: {e}\nTeX Live がインストールされ、PATH が通っているか確認してください。",
                        plan.program
                    )),
                }));
                return id;
            }
        };

        let cancelled = Arc::new(AtomicBool::new(false));
        let (done_tx, done_rx) = mpsc::channel();
        *lock(&self.running) = Some(Running {
            id,
            pid: child.id(),
            cancelled: cancelled.clone(),
            done: done_rx,
        });

        let manager = Arc::clone(self);
        thread::spawn(move || {
            let (status, exit_code, output) = stream_until_exit(child, id, &sink, &cancelled);
            let pdf_after = pdf.as_deref().and_then(modified);
            let pdf_updated = pdf_after.is_some() && pdf_after != pdf_before;
            let key = (plan.cwd.clone(), plan.args.clone());
            let mut kept = lock(&manager.kept).remove(&key).unwrap_or_default();
            // キャンセルしたビルドは、どこまで進んだか分からないので引き継がない
            let problems = if status == BuildStatus::Cancelled {
                Vec::new()
            } else {
                let read = |p: Option<PathBuf>| p.and_then(|p| std::fs::read(p).ok());
                let log = plan.log_path();
                let build = log_parser::Build {
                    log: &read(log.clone()).unwrap_or_default(),
                    blg: &read(log.as_ref().map(|p| p.with_extension("blg"))).unwrap_or_default(),
                    output: &output,
                    failed: status != BuildStatus::Success,
                    log_updated: log.as_deref().and_then(modified) != log_before,
                    pdf_updated,
                };
                let problems = log_parser::analyze(&plan.cwd, &build, &mut kept);
                lock(&manager.kept).insert(key, kept);
                problems
            };
            sink(BuildEvent::Finished(BuildFinished {
                id,
                status,
                exit_code,
                duration_ms: elapsed_ms(started),
                pdf: pdf
                    .filter(|_| pdf_after.is_some())
                    .map(|p| p.to_string_lossy().into_owned()),
                pdf_updated,
                problems,
                message: None,
            }));
            let mut running = lock(&manager.running);
            if running.as_ref().is_some_and(|r| r.id == id) {
                *running = None;
            }
            drop(running);
            let _ = done_tx.send(());
        });
        id
    }

    /// 実行中のビルドを止め、終わるのを待つ。止めたものがあれば true
    pub fn cancel(&self) -> bool {
        let Some(running) = lock(&self.running).take() else {
            return false;
        };
        running.cancelled.store(true, Ordering::SeqCst);
        kill_tree(running.pid);
        if running.done.recv_timeout(CANCEL_TIMEOUT).is_err() {
            log::warn!("ビルド {} が止まるのを待ちきれませんでした", running.id);
        }
        true
    }

    #[cfg(test)]
    pub fn is_running(&self) -> bool {
        lock(&self.running).is_some()
    }
}

/// 子プロセスの出力を読み、まとめて送る。終了したら (状態, 終了コード, 出力の行) を返す
fn stream_until_exit(
    mut child: Child,
    id: u64,
    sink: &Sink,
    cancelled: &AtomicBool,
) -> (BuildStatus, Option<i32>, Vec<String>) {
    let (tx, rx) = mpsc::channel();
    let mut readers = Vec::new();
    if let Some(out) = child.stdout.take() {
        readers.push(spawn_reader(out, Stream::Stdout, tx.clone()));
    }
    if let Some(err) = child.stderr.take() {
        readers.push(spawn_reader(err, Stream::Stderr, tx));
    }

    let mut output = Vec::new();
    let mut batch = Vec::new();
    let mut last_flush = Instant::now();
    let flush = |batch: &mut Vec<LogLine>| {
        if !batch.is_empty() {
            sink(BuildEvent::Log {
                id,
                lines: std::mem::take(batch),
            });
        }
    };
    loop {
        match rx.recv_timeout(FLUSH_INTERVAL) {
            Ok(line) => {
                output.push(line.text.clone());
                batch.push(line);
                if batch.len() >= FLUSH_LINES || last_flush.elapsed() >= FLUSH_INTERVAL {
                    flush(&mut batch);
                    last_flush = Instant::now();
                }
            }
            Err(RecvTimeoutError::Timeout) => {
                flush(&mut batch);
                last_flush = Instant::now();
            }
            Err(RecvTimeoutError::Disconnected) => {
                flush(&mut batch);
                break;
            }
        }
    }
    for r in readers {
        let _ = r.join();
    }

    let exit = child.wait();
    if cancelled.load(Ordering::SeqCst) {
        return (BuildStatus::Cancelled, None, output);
    }
    match exit {
        Ok(status) if status.success() => (BuildStatus::Success, status.code(), output),
        Ok(status) => (BuildStatus::Failure, status.code(), output),
        Err(_) => (BuildStatus::Failure, None, output),
    }
}

fn spawn_reader(
    stream: impl Read + Send + 'static,
    kind: Stream,
    tx: mpsc::Sender<LogLine>,
) -> thread::JoinHandle<()> {
    thread::spawn(move || {
        let mut reader = BufReader::new(stream);
        let mut buf = Vec::new();
        loop {
            buf.clear();
            match reader.read_until(b'\n', &mut buf) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    let text = String::from_utf8_lossy(&buf);
                    let text = text.trim_end_matches(['\n', '\r']).to_string();
                    if tx.send(LogLine { stream: kind, text }).is_err() {
                        break;
                    }
                }
            }
        }
    })
}

fn modified(path: &Path) -> Option<SystemTime> {
    std::fs::metadata(path).and_then(|m| m.modified()).ok()
}

fn elapsed_ms(since: Instant) -> u64 {
    since.elapsed().as_millis().try_into().unwrap_or(u64::MAX)
}

/// コンソール窓を出さず、子孫ごと止められるように起動する
#[cfg(windows)]
pub(crate) fn detach(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(unix)]
pub(crate) fn detach(command: &mut Command) {
    use std::os::unix::process::CommandExt;
    command.process_group(0);
}

/// プロセスを子孫ごと止める（latexmk → perl → uplatex と孫まで起動されるため）
#[cfg(windows)]
pub(crate) fn kill_tree(pid: u32) {
    let mut command = Command::new("taskkill");
    command
        .args(["/T", "/F", "/PID", &pid.to_string()])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    detach(&mut command);
    if let Err(e) = command.status() {
        log::warn!("ビルドを止められませんでした（taskkill）: {e}");
    }
}

#[cfg(unix)]
pub(crate) fn kill_tree(pid: u32) {
    let status = Command::new("kill")
        .args(["-KILL", "--", &format!("-{pid}")])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    if let Err(e) = status {
        log::warn!("ビルドを止められませんでした（kill）: {e}");
    }
}

/// `.latexmkrc` の設定での出力先（PDF, 中間ファイル）を latexmk に問い合わせる
pub fn query_dirs(program: &str, cwd: &Path, doc: &str) -> Option<(PathBuf, PathBuf)> {
    let mut command = Command::new(program);
    command
        .args(["-dir-report-only", doc])
        .current_dir(cwd)
        .stdin(Stdio::null());
    detach(&mut command);
    let output = command.output().ok()?;
    let text = String::from_utf8_lossy(&output.stdout).into_owned()
        + &String::from_utf8_lossy(&output.stderr);
    let (aux, _, out2) = parse_dir_report(&text)?;
    Some((join_dir(cwd, &out2), join_dir(cwd, &aux)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::Receiver;

    fn channel_sink() -> (Sink, Receiver<BuildEvent>) {
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        (
            Arc::new(move |e| {
                let _ = lock(&tx).send(e);
            }),
            rx,
        )
    }

    /// 終了イベントまでの全イベントを集める
    fn collect_until_finished(rx: &Receiver<BuildEvent>, id: u64) -> Vec<BuildEvent> {
        let mut events = Vec::new();
        loop {
            let e = rx
                .recv_timeout(Duration::from_secs(120))
                .expect("ビルドが終わらない");
            let done = matches!(&e, BuildEvent::Finished(f) if f.id == id);
            events.push(e);
            if done {
                return events;
            }
        }
    }

    fn log_text(events: &[BuildEvent]) -> String {
        events
            .iter()
            .filter_map(|e| match e {
                BuildEvent::Log { lines, .. } => Some(
                    lines
                        .iter()
                        .map(|l| l.text.as_str())
                        .collect::<Vec<_>>()
                        .join("\n"),
                ),
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn finished(events: &[BuildEvent]) -> &BuildFinished {
        match events.last() {
            Some(BuildEvent::Finished(f)) => f,
            other => panic!("終了イベントが無い: {other:?}"),
        }
    }

    /// シェル経由でコマンドを動かす Plan（TeX が無い環境でも動くテスト用）
    fn shell_plan(dir: &Path, script: &str) -> Plan {
        #[cfg(windows)]
        let (program, args) = ("cmd", vec!["/C".to_string(), script.to_string()]);
        #[cfg(unix)]
        let (program, args) = ("sh", vec!["-c".to_string(), script.to_string()]);
        Plan {
            recipe: "テスト".into(),
            program: program.into(),
            args,
            cwd: dir.to_path_buf(),
            doc: "main.tex".into(),
            doc_file: "main".into(),
            pdf_dir: Some(dir.to_path_buf()),
            log_dir: Some(dir.to_path_buf()),
            notes: vec![],
        }
    }

    #[test]
    fn 出力を送り_終了コードを返す() {
        let dir = tempfile::tempdir().unwrap();
        let manager = Arc::new(BuildManager::default());
        let (sink, rx) = channel_sink();
        let id = manager.start(
            dir.path(),
            shell_plan(dir.path(), "echo one&& echo two 1>&2&& exit 3"),
            sink,
        );
        let events = collect_until_finished(&rx, id);
        assert!(matches!(&events[0], BuildEvent::Started(s) if s.id == id && s.recipe == "テスト"));
        let text = log_text(&events);
        assert!(text.contains("one") && text.contains("two"), "{text}");
        let f = finished(&events);
        assert_eq!((f.status, f.exit_code), (BuildStatus::Failure, Some(3)));
        assert_eq!(f.pdf, None);
        // 理由の分からない失敗は、出力の終わりを原文にしたエラー 1 件になる
        assert_eq!(f.problems.len(), 1);
        assert_eq!(f.problems[0].title, "ビルドに失敗しました");
        assert!(f.problems[0].raw.contains("one"));
        // 終わったことを知らせた後に片付けるので、少しだけ待つ
        let limit = Instant::now() + Duration::from_secs(5);
        while manager.is_running() && Instant::now() < limit {
            thread::sleep(Duration::from_millis(5));
        }
        assert!(!manager.is_running());
    }

    #[test]
    fn 起動できなければエラー() {
        let dir = tempfile::tempdir().unwrap();
        let manager = Arc::new(BuildManager::default());
        let (sink, rx) = channel_sink();
        let mut plan = shell_plan(dir.path(), "");
        plan.program = "存在しないコマンド-texture".into();
        let id = manager.start(dir.path(), plan, sink);
        let events = collect_until_finished(&rx, id);
        let f = finished(&events);
        assert_eq!(f.status, BuildStatus::Error);
        assert!(f.message.as_ref().unwrap().contains("PATH"));
    }

    #[test]
    fn 新しいビルドは実行中のビルドを止めてから始める() {
        let dir = tempfile::tempdir().unwrap();
        let manager = Arc::new(BuildManager::default());
        let (sink, rx) = channel_sink();
        #[cfg(windows)]
        let slow = "ping -n 30 127.0.0.1 > nul";
        #[cfg(unix)]
        let slow = "sleep 30";
        let first = manager.start(dir.path(), shell_plan(dir.path(), slow), sink.clone());
        thread::sleep(Duration::from_millis(300));
        assert!(manager.is_running());

        let begun = Instant::now();
        let second = manager.start(dir.path(), shell_plan(dir.path(), "echo done"), sink);
        assert!(
            begun.elapsed() < Duration::from_secs(10),
            "前のビルドが止まっていない"
        );

        let events = collect_until_finished(&rx, second);
        // 前のビルドのキャンセル → 次のビルドの開始 の順に届く
        let first_end = events
            .iter()
            .position(|e| matches!(e, BuildEvent::Finished(f) if f.id == first && f.status == BuildStatus::Cancelled))
            .expect("前のビルドがキャンセルされていない");
        let second_start = events
            .iter()
            .position(|e| matches!(e, BuildEvent::Started(s) if s.id == second))
            .unwrap();
        assert!(first_end < second_start);
        assert_eq!(finished(&events).status, BuildStatus::Success);
    }

    #[test]
    fn キャンセル() {
        let dir = tempfile::tempdir().unwrap();
        let manager = Arc::new(BuildManager::default());
        let (sink, rx) = channel_sink();
        #[cfg(windows)]
        let slow = "ping -n 30 127.0.0.1 > nul";
        #[cfg(unix)]
        let slow = "sleep 30";
        let id = manager.start(dir.path(), shell_plan(dir.path(), slow), sink);
        thread::sleep(Duration::from_millis(300));
        assert!(manager.cancel());
        let events = collect_until_finished(&rx, id);
        let f = finished(&events);
        assert_eq!(f.status, BuildStatus::Cancelled);
        assert!(f.problems.is_empty());
        assert!(!manager.cancel(), "止めるものはもう無い");
    }

    /// 実際に TeX Live でビルドする（TeX Live が必要なので、`cargo test -- --ignored` で実行する）
    #[test]
    #[ignore = "TeX Live が必要"]
    fn 実際に_uplatex_でビルドする() {
        let dir = tempfile::tempdir().unwrap();
        let root_dir = dir.path().join("日本語 フォルダ").join("基本");
        crate::testutil::copy_fixture("basic-jsarticle", &root_dir);
        let root = root_dir.join("main.tex");
        let config =
            crate::config::parse("[build]\noutdir = \"%DOCFILE%_pdf\"\nauxdir = \"out\"\n")
                .unwrap()
                .build;
        let plan = super::super::plan(&config, &root, "", None, false).unwrap();

        let manager = Arc::new(BuildManager::default());
        let (sink, rx) = channel_sink();
        let id = manager.start(&root, plan, sink);
        let events = collect_until_finished(&rx, id);
        let f = finished(&events);
        assert_eq!(f.status, BuildStatus::Success, "{}", log_text(&events));
        assert!(f.pdf_updated);
        assert_eq!(
            f.pdf.as_deref(),
            Some(
                root_dir
                    .join("main_pdf")
                    .join("main.pdf")
                    .to_string_lossy()
                    .as_ref()
            )
        );
        assert!(root_dir.join("main_pdf").join("main.synctex.gz").is_file());
        assert!(root_dir.join("out").join("main.log").is_file());
        assert!(log_text(&events).contains("uplatex"));
    }

    /// `.latexmkrc` の出力先を問い合わせる（TeX Live が必要）
    #[test]
    #[ignore = "TeX Live が必要"]
    fn latexmkrc_の出力先を問い合わせる() {
        let dir = tempfile::tempdir().unwrap();
        let root_dir = dir.path().join("rc付き");
        std::fs::create_dir_all(&root_dir).unwrap();
        std::fs::write(root_dir.join(".latexmkrc"), "$out_dir = '出力';\n").unwrap();
        std::fs::write(root_dir.join("main.tex"), "\\documentclass{jsarticle}\n").unwrap();
        assert_eq!(
            query_dirs("latexmk", &root_dir, "main.tex"),
            Some((root_dir.join("出力"), root_dir.join("出力")))
        );
    }
}
