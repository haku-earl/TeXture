//! TeX の `.log` の解析。`-file-line-error` を前提にし、開いているファイルは括弧の対応から求める。

use std::sync::LazyLock;

use regex::Regex;

use super::{Message, Search, Severity};

/// TeX が出力を折り返す長さ（max_print_line の既定値）
const MAX_PRINT_LINE: usize = 79;
/// エラーの本文から `l.<行番号>` までに読む最大の行数
const MAX_CONTEXT_LINES: usize = 40;

macro_rules! regex {
    ($name:ident, $pattern:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($pattern).unwrap());
    };
}
// 拡張子のある名前だけをファイルとみなす（「時刻 10:20: 」などに当たらないように）
regex!(
    FILE_LINE_ERROR,
    r"^((?:[A-Za-z]:)?[^:]+\.[A-Za-z][A-Za-z0-9]*):(\d+): (.+)$"
);
regex!(CONTEXT_LINE, r"^l\.(\d+) (.*)$");
regex!(
    PREFIXED_ERROR,
    r"^(?:(LaTeX3?)(?: \w+)?|(?:Package|Class|Module) (\S+(?: \S+){0,2})) Error: (.*)$"
);
regex!(
    WARNING,
    r"^(?:(LaTeX3?)|(?:Package|Class|Module) (\S+)|(LaTeX Font)|(pdfTeX|LuaTeX|XeTeX)) [Ww]arning(?: \([^)]*\))?: (.*)$"
);
regex!(
    CONTINUATION,
    r"^(?:\([^()\s]+(?: [^()\s]+){0,2}\)\s+|\s{10,})(\S.*)$"
);
regex!(INPUT_LINE, r"\s*on input line (\d+)\.?$");
regex!(
    BOX,
    r"^((?:Overfull|Underfull) \\[hv]box \([^)]*\)) (?:in (?:paragraph|alignment) at lines (\d+)--(\d+)|detected at line (\d+)|has occurred while \\output is active)"
);
regex!(LAST_TOKEN, r"(\\(?:[\p{L}@]+|[^\p{L}\s]))\s*$");
regex!(PATH_END, r"\.[A-Za-z][A-Za-z0-9]*$");
regex!(
    INFO,
    r"^(?:LaTeX|LaTeX Font|LaTeX3|(?:Package|Class|Module) \S+) Info: "
);
regex!(IGNORED_AFTER, r"^Incomplete .* ignored after line (\d+)");
regex!(MISSING_TITLE, r"^No \\(?:title|author) given");
regex!(NOT_FOUND, r"^File [`'](.+?)' not found");
regex!(LABEL, r"^Label [`'](.+)' multiply defined");

pub struct Parsed {
    pub messages: Vec<Message>,
    /// 読み込まれた .tex ファイル（ログに書かれたまま、読み込まれた順）
    pub inputs: Vec<String>,
}

pub fn parse(log: &[u8]) -> Parsed {
    let lines = unwrap_lines(log);
    let mut parser = Parser {
        lines: &lines,
        stack: Vec::new(),
        inputs: Vec::new(),
        messages: Vec::new(),
        runaway: None,
    };
    parser.run();
    // 本文が空だと、エラーは無いのに PDF ができない
    if lines.iter().any(|l| l.starts_with("No pages of output"))
        && !parser
            .messages
            .iter()
            .any(|m| m.severity == Severity::Error)
    {
        let text = "No pages of output.";
        parser.messages.push(Message {
            severity: Severity::Error,
            source: "TeX".to_string(),
            files: Vec::new(),
            line: None,
            text: text.to_string(),
            token: None,
            near: None,
            raw: text.to_string(),
            search: Some(Search::Command("\\begin{document}")),
        });
    }
    Parsed {
        messages: parser.messages,
        inputs: parser.inputs,
    }
}

/// 79 文字で折り返された行をつなぐ。
///
/// 長さはバイト数で数える（XeTeX だけは文字数）。ファイル名の途中では和文の 1 文字の途中でも折り返されるので、
/// 文字にする前につなぐ。和文の文字の前では、次の文字が入りきらなければ 79 バイトより手前で折り返される。
/// LuaTeX は 80 バイトになることもあり、和文の文字はちょうど 79 バイトになるときも次の行に送る
fn unwrap_lines(log: &[u8]) -> Vec<String> {
    let count_chars = log.starts_with(b"This is XeTeX");
    let lua = log.starts_with(b"This is Lua");
    let width = |line: &[u8]| {
        if count_chars {
            String::from_utf8_lossy(line).chars().count()
        } else {
            line.len()
        }
    };
    let mut out: Vec<Vec<u8>> = Vec::new();
    let mut wrapped = false;
    let mut rows = log
        .split(|&b| b == b'\n')
        .map(|l| l.strip_suffix(b"\r").unwrap_or(l))
        .peekable();
    while let Some(row) = rows.next() {
        match out.last_mut() {
            Some(last) if wrapped => last.extend_from_slice(row),
            _ => out.push(row.to_vec()),
        }
        let next = rows.peek().copied().unwrap_or_default();
        let length = width(row);
        // 次の行の最初の文字（和文なら 3〜4 バイト）が入りきらなかった
        let no_room = next.first().is_some_and(|&b| b >= 0xC0)
            && !count_chars
            && length < MAX_PRINT_LINE
            && length + utf8_length(next[0]) + usize::from(lua) > MAX_PRINT_LINE;
        let full = length == MAX_PRINT_LINE || (lua && length == MAX_PRINT_LINE + 1);
        wrapped = (full || no_room) && !starts_message(next);
    }
    out.iter()
        .map(|l| String::from_utf8_lossy(l).into_owned())
        .collect()
}

fn utf8_length(first: u8) -> usize {
    match first {
        0xF0.. => 4,
        0xE0.. => 3,
        0xC0.. => 2,
        _ => 1,
    }
}

/// ちょうど 79 文字の行の次に、新しいメッセージが始まっているか。
/// 「ファイル名:行: 」は、折り返されたファイル名の続きと区別するため、`./` か `C:` で始まるものだけを見る
fn starts_message(line: &[u8]) -> bool {
    let text = String::from_utf8_lossy(line);
    text.starts_with("! ")
        || CONTEXT_LINE.is_match(&text)
        || WARNING.is_match(&text)
        || BOX.is_match(&text)
        || INFO.is_match(&text)
        || ((text.starts_with("./") || text[..text.len().min(3)].ends_with(":/"))
            && FILE_LINE_ERROR.is_match(&text))
}

struct Parser<'a> {
    lines: &'a [String],
    /// 開いている括弧。ファイル名でないものは None
    stack: Vec<Option<String>>,
    inputs: Vec<String>,
    messages: Vec<Message>,
    /// `Runaway argument?` の次の行（閉じ忘れた引数の中身）。引数が何も無ければ空
    runaway: Option<String>,
}

impl Parser<'_> {
    fn run(&mut self) {
        let mut i = 0;
        while i < self.lines.len() {
            let line = &self.lines[i];
            if line.contains(" ==> Fatal error occurred") {
                // エラーの結果の説明（「!  ==> Fatal error occurred, no output PDF file produced!」）
                i += 1;
            } else if let Some(c) = FILE_LINE_ERROR.captures(line) {
                let (file, number) = (c[1].to_string(), c[2].parse().ok());
                i = self.error(i, &c[3], Some(file), number);
            } else if let Some(text) = line.strip_prefix("! ") {
                i = self.error(i, text, None, None);
            } else if let Some(c) = WARNING.captures(line) {
                let source = [1, 2, 3, 4]
                    .iter()
                    .find_map(|&n| c.get(n))
                    .map_or("LaTeX", |m| m.as_str());
                let source = source.strip_suffix(" Font").unwrap_or(source).to_string();
                i = self.warning(i, source, &c[5]);
            } else if BOX.is_match(line) {
                i = self.layout(i);
            } else if line.starts_with("Missing character: ") {
                self.push(Severity::Warning, "TeX", line, None, line.clone());
                i += 1;
            } else if line.starts_with("Runaway ") {
                // 引数が何も無ければ、中身の行は無く、すぐにエラーが続く
                let argument = self.lines.get(i + 1).filter(|l| !is_error(l));
                i += if argument.is_some() { 2 } else { 1 };
                self.runaway = Some(argument.cloned().unwrap_or_default());
            } else if INFO.is_match(line) {
                // 説明の文章の括弧を数えない
                i += 1;
                while self.lines.get(i).is_some_and(|l| CONTINUATION.is_match(l)) {
                    i += 1;
                }
            } else {
                self.scan_files(line);
                i += 1;
            }
        }
    }

    /// 行の括弧を数えて、開いているファイルを更新する
    fn scan_files(&mut self, line: &str) {
        let mut rest = line;
        while let Some(at) = rest.find(['(', ')']) {
            let open = rest.as_bytes()[at] == b'(';
            rest = &rest[at + 1..];
            if !open {
                self.stack.pop();
                continue;
            }
            let path = match rest.strip_prefix('"') {
                // 空白を含む名前は引用符で囲まれる
                Some(quoted) => quoted.split('"').next().unwrap_or_default(),
                None => rest
                    .split(|c: char| c.is_whitespace() || c == '(' || c == ')')
                    .next()
                    .unwrap_or_default(),
            };
            if !PATH_END.is_match(path) || path.contains('=') {
                self.stack.push(None);
                continue;
            }
            if path.ends_with(".tex") && !self.inputs.iter().any(|p| p == path) {
                self.inputs.push(path.to_string());
            }
            self.stack.push(Some(path.to_string()));
            rest = &rest[path.len()..];
        }
    }

    /// 開いているファイル（外側から）
    fn open_files(&self) -> Vec<String> {
        self.stack.iter().flatten().cloned().collect()
    }

    fn push(
        &mut self,
        severity: Severity,
        source: &str,
        text: &str,
        line: Option<u32>,
        raw: String,
    ) {
        let search = LABEL
            .captures(text)
            .map(|c| Search::Label(c[1].to_string()))
            .or_else(|| {
                MISSING_TITLE
                    .is_match(text)
                    .then_some(Search::Command("\\maketitle"))
            });
        self.messages.push(Message {
            severity,
            source: source.to_string(),
            files: self.open_files(),
            line,
            text: text.trim().to_string(),
            token: None,
            near: None,
            raw,
            search,
        });
    }

    /// エラー 1 件を読み、次に読む行を返す
    fn error(
        &mut self,
        start: usize,
        first: &str,
        file: Option<String>,
        line: Option<u32>,
    ) -> usize {
        let mut text = first.trim_end().to_string();
        let mut i = start + 1;
        let mut source = "TeX".to_string();
        if let Some(c) = PREFIXED_ERROR.captures(first) {
            source = c.get(1).or(c.get(2)).unwrap().as_str().to_string();
            text = c[3].trim_end().to_string();
            // 長い説明は次の行に続く（字下げか「(パッケージ名)」で始まる）
            while let Some(c) = self.lines.get(i).and_then(|l| CONTINUATION.captures(l)) {
                text.push(' ');
                text.push_str(c[1].trim_end());
                i += 1;
            }
        }

        // 本文のすぐ下が、エラーが起きた場所（マクロの中なら、そのマクロの展開）
        let token = self
            .lines
            .get(i)
            .and_then(|l| LAST_TOKEN.captures(l))
            .map(|c| c[1].to_string());
        let mut near = None;
        let mut context_line = None;
        let mut context_file = None;
        let limit = (i + MAX_CONTEXT_LINES).min(self.lines.len());
        let mut end = i;
        while i < limit {
            let l = &self.lines[i];
            if i > start && is_error(l) {
                break;
            }
            if let Some(c) = CONTEXT_LINE.captures(l) {
                context_line = c[1].parse().ok();
                near = Some(c[2].trim_start_matches("...").to_string());
                // 次の行はエラーになったところの続き。その後の説明は空行まで
                i += 2;
                while i < self.lines.len() && !self.lines[i].trim().is_empty() {
                    i += 1;
                }
                end = i;
                break;
            }
            if let Some(name) = l.strip_prefix("<*> ") {
                // ファイルの終わりで起きたエラー（行番号は無い）
                // 次の行は読んでいた場所（空）。その後の説明は空行まで
                context_file = Some(name.trim().to_string());
                i += 2;
                while i < self.lines.len()
                    && !self.lines[i].trim().is_empty()
                    && !self.lines[i].starts_with("! ")
                {
                    i += 1;
                }
                end = i;
                break;
            }
            i += 1;
            if !l.trim().is_empty() {
                end = i;
            }
        }
        let end = end.clamp(start + 1, self.lines.len());

        let search = match NOT_FOUND.captures(&text) {
            Some(c) => Some(Search::File(c[1].to_string())),
            None => self.runaway.take().map(|argument| {
                if argument.is_empty() {
                    Search::MissingArgument
                } else {
                    Search::Argument(argument)
                }
            }),
        };
        self.runaway = None;
        let ignored_after = IGNORED_AFTER
            .captures(&text)
            .and_then(|c| c[1].parse().ok());
        let mut files = self.open_files();
        if let Some(file) = file.or(context_file)
            && files.last() != Some(&file)
        {
            files.push(file);
        }
        self.messages.push(Message {
            severity: Severity::Error,
            source,
            files,
            line: line.or(context_line).or(ignored_after),
            text,
            token,
            near: near.filter(|n| !n.trim().is_empty()),
            raw: trim_lines(&self.lines[start..end]),
            search,
        });
        end
    }

    /// 警告 1 件を読み、次に読む行を返す
    fn warning(&mut self, start: usize, source: String, first: &str) -> usize {
        let mut text = first.trim_end().to_string();
        let mut i = start + 1;
        while let Some(c) = self.lines.get(i).and_then(|l| CONTINUATION.captures(l)) {
            text.push(' ');
            text.push_str(c[1].trim_end());
            i += 1;
        }
        let line = INPUT_LINE.captures(&text).and_then(|c| c[1].parse().ok());
        let text = INPUT_LINE.replace(&text, "").into_owned();
        self.push(
            Severity::Warning,
            &source,
            &text,
            line,
            trim_lines(&self.lines[start..i]),
        );
        i
    }

    /// Overfull / Underfull 1 件を読み、次に読む行を返す
    fn layout(&mut self, start: usize) -> usize {
        let c = BOX.captures(&self.lines[start]).unwrap();
        let number = |n: usize| c.get(n).and_then(|m| m.as_str().parse::<u32>().ok());
        // 段落が前のファイルから続いていると「5--2」のようになる。今のファイルの行は後ろのほう
        let line = match (number(2), number(3)) {
            (Some(a), Some(b)) if a > b => Some(b),
            (a, _) => a.or(number(4)),
        };
        // はみ出した行の中身（括弧を含むことがある）は空行まで
        let mut i = start + 1;
        while i < self.lines.len() && !self.lines[i].trim().is_empty() {
            i += 1;
        }
        let text = c[1].to_string();
        self.push(
            Severity::Layout,
            "TeX",
            &text,
            line,
            trim_lines(&self.lines[start..i]),
        );
        i
    }
}

fn is_error(line: &str) -> bool {
    FILE_LINE_ERROR.is_match(line) || line.starts_with("! ")
}

fn trim_lines(lines: &[String]) -> String {
    lines
        .iter()
        .map(|l| l.trim_end())
        .collect::<Vec<_>>()
        .join("\n")
        .trim_end()
        .to_string()
}
