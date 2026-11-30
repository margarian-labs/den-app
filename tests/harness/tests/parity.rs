use std::fmt::Write as _;
use std::fs;
use std::path::Path;
use std::thread;
use std::time::{Duration, Instant};

use harness::*;

const NORMAL: Size = Size { cols: 80, rows: 24 };

fn ms(n: u64) -> Duration {
    Duration::from_millis(n)
}

/// What the program logged since line `from`: the bytes of each complete `<ms> <hex>` line.
fn logged_since(log: &Path, from: usize) -> (Vec<u8>, usize) {
    let text = fs::read_to_string(log).unwrap_or_default();
    let mut bytes = Vec::new();
    let mut lines = 0;
    for line in text.split_inclusive('\n').filter(|l| l.ends_with('\n')) {
        lines += 1;
        if lines > from
            && let Some((_, hex_text)) = line.split_once(' ')
        {
            bytes.extend(unhex(&hex_text.replace(char::is_whitespace, "")));
        }
    }
    (bytes, lines)
}

fn short_hex(bytes: &[u8]) -> String {
    let text = hex(bytes);
    if text.len() > 80 {
        format!("{}... ({} bytes)", &text[..80], bytes.len())
    } else {
        text
    }
}

struct Input {
    label: &'static str,
    bytes: Vec<u8>,
    must_arrive: bool,
}

fn inputs() -> Vec<Input> {
    let plain = |label, bytes: &[u8]| Input {
        label,
        bytes: bytes.to_vec(),
        must_arrive: false,
    };
    let exact = |label, bytes: &[u8]| Input {
        label,
        bytes: bytes.to_vec(),
        must_arrive: true,
    };
    vec![
        exact("a", b"a"),
        plain("Enter", b"\r"),
        plain("Shift+Enter candidate", b"\x1b\r"),
        plain("Ctrl+C", b"\x03"),
        plain("Esc", b"\x1b"),
        plain("Up", b"\x1b[A"),
        plain("Ctrl+Right", b"\x1b[1;5C"),
        plain("Alt+V", b"\x1bv"),
        plain("Ctrl+X", b"\x18"),
        plain("Ctrl+K", b"\x0b"),
        plain("Ctrl+/", b"\x1f"),
        plain("Ctrl+\\", b"\x1c"),
        exact("UTF-8 text", "\u{e9}\u{20ac}".as_bytes()),
        exact("paste 64 KiB", &vec![b'x'; 64 * 1024]),
        plain("bracketed paste", b"\x1b[200~line1\rline2\x1b[201~"),
        plain("mouse press and release", b"\x1b[<0;5;5M\x1b[<0;5;5m"),
        plain("focus in", b"\x1b[I"),
        plain("focus out", b"\x1b[O"),
        plain("Ctrl+] (ends the program)", b"\x1d"),
    ]
}

fn lost(expected: &[u8], observed: &[u8]) -> bool {
    observed != expected
        && (observed.len() <= expected.len()
            || !(observed.starts_with(expected) || observed.ends_with(expected)))
}

#[test]
fn keys_and_paste() {
    for_each_source("keys_and_paste", |name, source| {
        let log = out_dir().join(format!("keys-{name}.log"));
        let _ = fs::remove_file(&log);
        let log_arg = log.to_string_lossy().into_owned();
        let sink = TestSink::new();
        let pty = spawn(source, &["echo-bytes", &log_arg], NORMAL, sink.clone())?;
        if !sink.wait_for(b"READY", Duration::from_secs(15)) {
            return Err("READY did not arrive within 15 s".to_string());
        }

        let mut table =
            String::from("| input | input hex | observed hex | equal |\n|---|---|---|---|\n");
        let mut problems = Vec::new();
        let mut equal = 0;
        let all = inputs();
        let count = all.len();
        let mut consumed = 0;
        for (index, input) in all.iter().enumerate() {
            let last = index + 1 == count;
            if !last && sink.exit().is_some() {
                problems.push(format!("program exited before input {}", input.label));
                break;
            }
            if let Err(e) = pty.write(&input.bytes) {
                problems.push(format!("write {}: {e}", input.label));
                break;
            }
            thread::sleep(ms(300));
            let start = Instant::now();
            let (mut observed, mut lines) = logged_since(&log, consumed);
            while input.must_arrive
                && observed.len() < input.bytes.len()
                && start.elapsed() < Duration::from_secs(15)
            {
                thread::sleep(ms(50));
                (observed, lines) = logged_since(&log, consumed);
            }
            consumed = lines;
            let same = observed == input.bytes;
            equal += usize::from(same);
            let _ = writeln!(
                table,
                "| {} | {} | {} | {} |",
                input.label,
                short_hex(&input.bytes),
                short_hex(&observed),
                if same { "yes" } else { "no" }
            );
            if input.must_arrive && lost(&input.bytes, &observed) {
                problems.push(format!(
                    "{}: expected {} bytes, observed {} bytes, not complete and in order",
                    input.label,
                    input.bytes.len(),
                    observed.len()
                ));
            }
        }

        let ended = sink.wait_exit(Duration::from_secs(10));
        let bye = sink.wait_for(b"BYE", Duration::from_secs(1));
        match ended {
            None => problems.push("Ctrl+] did not end the program within 10 s".to_string()),
            Some(exit) if exit.code != 0 => problems.push(format!("exit code {}", exit.code)),
            Some(_) => {}
        }
        if !bye {
            problems.push("BYE was not printed".to_string());
        }

        let report = out_dir().join(format!("keys-{name}.md"));
        fs::write(&report, table).step("write report")?;
        if problems.is_empty() {
            Ok(format!("equal={equal}/{count} report={}", report.display()))
        } else {
            Err(problems.join("; "))
        }
    });
}

const ESC_BRACKET: &[u8] = b"\x1b[";

fn reply_of(tail: &[u8]) -> Option<Vec<u8>> {
    let marker = b"REPLY ";
    let start = find(tail, marker)? + marker.len();
    let digits = tail[start..]
        .iter()
        .take_while(|b| b.is_ascii_hexdigit())
        .count();
    if start + digits == tail.len() {
        return None;
    }
    Some(unhex(
        std::str::from_utf8(&tail[start..start + digits]).ok()?,
    ))
}

#[test]
fn queries_are_answered_once() {
    for_each_source("queries_are_answered_once", |name, source| {
        let queries: [(&str, &str, bool); 4] = [
            ("ESC [ c", "1b5b63", true),
            ("ESC [ 0 c", "1b5b3063", true),
            ("ESC [ 6 n", "1b5b366e", false),
            ("ESC [ 5 n", "1b5b356e", false),
        ];
        let mut table =
            String::from("| query | query hex | reply hex | answers |\n|---|---|---|---|\n");
        let mut problems = Vec::new();
        let mut summary = Vec::new();
        for (label, query_hex, must_answer) in queries {
            let (tail, _) = run_to_end(
                source,
                &["query", query_hex, "700"],
                &[],
                Duration::from_secs(15),
            )?;
            let reply = reply_of(&tail);
            let answers = reply
                .as_ref()
                .map_or(0, |r| r.windows(2).filter(|w| *w == ESC_BRACKET).count());
            let shown = reply
                .as_ref()
                .map_or("(no REPLY line)".to_string(), |r| short_hex(r));
            println!("REPLY {name} {label}: {shown}");
            let _ = writeln!(table, "| {label} | {query_hex} | {shown} | {answers} |");
            summary.push(format!("{query_hex}={answers}"));
            if reply.is_none() {
                problems.push(format!("{label}: no REPLY line"));
            }
            if answers > 1 {
                problems.push(format!("{label}: {answers} answers to one query"));
            }
            if must_answer && answers != 1 {
                problems.push(format!("{label}: {answers} answers, expected exactly 1"));
            }
        }
        let report = out_dir().join(format!("queries-{name}.md"));
        fs::write(&report, table).step("write report")?;
        if problems.is_empty() {
            Ok(format!("answers {}", summary.join(" ")))
        } else {
            Err(problems.join("; "))
        }
    });
}

#[test]
fn env_and_args() {
    for_each_source("env_and_args", |_, source| {
        let mut problems = Vec::new();
        let mut checked = 0;

        let (tail, _) = run_to_end(
            source,
            &["write", "48454c4c4f"],
            &[],
            Duration::from_secs(10),
        )?;
        checked += 1;
        if find(&tail, b"HELLO").is_none() {
            problems.push("write 48454c4c4f did not print HELLO".to_string());
        }

        let cases: [(&str, &str); 5] = [
            ("DEN_PLAIN", "plain-value"),
            ("DEN SPACE NAME", "spaces-value 1"),
            ("DEN \"QUOTED\" NAME", "quotes-value 2"),
            ("DEN_TRAILING_BACKSLASH\\", "backslash-value 3"),
            ("DEN \\\"MIX\\\\ \\", "mixed-value 4"),
        ];
        for (name, value) in cases {
            let (tail, _) = run_to_end(
                source,
                &["env", name],
                &[(name, value)],
                Duration::from_secs(10),
            )?;
            checked += 1;
            if find(&tail, value.as_bytes()).is_none() {
                problems.push(format!(
                    "env {name:?}: value {value:?} not in output {:?}",
                    String::from_utf8_lossy(&tail)
                ));
            }
        }

        if let Some(parent) = std::env::var_os("APPDATA") {
            let parent = parent.to_string_lossy().into_owned();
            let (tail, _) = run_to_end(source, &["env", "APPDATA"], &[], Duration::from_secs(10))?;
            checked += 1;
            if find(&tail, parent.as_bytes()).is_some() {
                problems.push("APPDATA leaked from the test process".to_string());
            }
        }

        if problems.is_empty() {
            Ok(format!("checks={checked}"))
        } else {
            Err(problems.join("; "))
        }
    });
}
