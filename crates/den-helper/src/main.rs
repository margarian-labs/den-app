//! Den's helper. `den-helper hook <url> <token>` forwards stdin to `<url>`. `den-helper
//! statusline <url> <token> [-- <program> <args>...]` sends Claude Code's status line JSON to
//! `<url>` and runs the user's status line command on the same input, passing its output through.
//! `den-helper edit <file>` (or `den-helper <file>` with `DEN_EDIT_URL` set) is the editor Claude
//! Code runs for Ctrl+G. `SessionStart` takes only command hooks, and their stdout lands in
//! Claude's context, so this program stays silent and exits 0 whatever happens.

mod editor;

use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::Path;
use std::time::Duration;

const MAX_BODY: u64 = 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(2);

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("hook") if args.len() == 4 => {
            if let Some(body) = read_stdin() {
                let _ = forward(&args[2], &args[3], &body);
            }
        }
        Some("statusline") if args.len() >= 4 => {
            if let Some(body) = read_stdin() {
                if let Some((program, program_args)) = statusline_program(&args) {
                    run_user_statusline(program, program_args, &body);
                }
                let _ = forward(&args[2], &args[3], &body);
            }
        }
        _ => {
            if let Some(file) = edit_file(&args) {
                std::process::exit(editor::run(Path::new(file)));
            }
        }
    }
}

/// The file named by the arguments when they ask for edit mode.
fn edit_file(args: &[String]) -> Option<&str> {
    match args.get(1).map(String::as_str) {
        Some("edit") if args.len() == 3 => Some(args[2].as_str()),
        Some(mode) if args.len() == 2 && !matches!(mode, "hook" | "statusline" | "edit") => {
            std::env::var_os("DEN_EDIT_URL")?;
            Some(args[1].as_str())
        }
        _ => None,
    }
}

/// The bytes written to stdin, up to `MAX_BODY`; `None` when the read fails.
fn read_stdin() -> Option<Vec<u8>> {
    let mut body = Vec::new();
    std::io::stdin()
        .lock()
        .take(MAX_BODY)
        .read_to_end(&mut body)
        .ok()?;
    Some(body)
}

/// The program after `--` and its arguments, when the caller gave one.
fn statusline_program(args: &[String]) -> Option<(&str, &[String])> {
    if args.get(4)?.as_str() != "--" {
        return None;
    }
    Some((args.get(5).map(String::as_str)?, &args[6..]))
}

/// Runs the user's status line command with `body` on its stdin and writes its stdout through.
fn run_user_statusline(program: &str, args: &[String], body: &[u8]) {
    let Ok(mut child) = std::process::Command::new(program)
        .args(args)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
    else {
        return;
    };
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(body);
    }
    let Ok(output) = child.wait_with_output() else {
        return;
    };
    if output.status.success() {
        let mut stdout = std::io::stdout();
        let _ = stdout.write_all(&output.stdout);
        let _ = stdout.flush();
    }
}

/// Posts `body` to the loopback `http://127.0.0.1:<port>/<path>?<query>` URL and drops the answer.
fn forward(url: &str, token: &str, body: &[u8]) -> std::io::Result<()> {
    let rest = url
        .strip_prefix("http://127.0.0.1:")
        .ok_or_else(|| std::io::Error::other("not a loopback URL"))?;
    let (port, target) = match rest.split_once('/') {
        Some((port, rest)) => (port, format!("/{rest}")),
        None => (rest, "/".to_string()),
    };
    let port: u16 = port.parse().map_err(std::io::Error::other)?;
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let mut stream = TcpStream::connect_timeout(&address, TIMEOUT)?;
    stream.set_read_timeout(Some(TIMEOUT))?;
    stream.set_write_timeout(Some(TIMEOUT))?;
    let head = format!(
        "POST {target} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-Den-Token: {token}\r\n\
         Content-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(body)?;
    stream.read_to_end(&mut Vec::new())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    fn args(texts: &[&str]) -> Vec<String> {
        texts.iter().map(|text| text.to_string()).collect()
    }

    #[test]
    fn statusline_program_reads_the_program_after_the_separator() {
        assert_eq!(
            statusline_program(&args(&["den-helper", "statusline", "u", "t"])),
            None
        );
        assert_eq!(
            statusline_program(&args(&["den-helper", "statusline", "u", "t", "--"])),
            None
        );
        let args = args(&[
            "den-helper",
            "statusline",
            "u",
            "t",
            "--",
            "bash",
            "/c/x.sh",
        ]);
        assert_eq!(statusline_program(&args), Some(("bash", &args[6..])));
    }

    #[test]
    fn forward_posts_the_body_with_the_token() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let received = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut data = Vec::new();
            let mut chunk = [0u8; 1024];
            while !data.windows(4).any(|w| w == b"\r\n\r\n") {
                let n = stream.read(&mut chunk).unwrap();
                assert!(n > 0);
                data.extend_from_slice(&chunk[..n]);
            }
            let at = data.windows(4).position(|w| w == b"\r\n\r\n").unwrap() + 4;
            while data.len() < at + 7 {
                let n = stream.read(&mut chunk).unwrap();
                assert!(n > 0);
                data.extend_from_slice(&chunk[..n]);
            }
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n")
                .unwrap();
            data
        });
        forward(
            &format!("http://127.0.0.1:{port}/hook/SessionStart?terminal=1"),
            "tok",
            b"{\"a\":1}",
        )
        .unwrap();
        let data = received.join().unwrap();
        let text = String::from_utf8(data).unwrap();
        assert!(
            text.starts_with("POST /hook/SessionStart?terminal=1 HTTP/1.1\r\n"),
            "{text}"
        );
        assert!(text.contains("\r\nX-Den-Token: tok\r\n"), "{text}");
        assert!(text.contains("\r\nContent-Length: 7\r\n"), "{text}");
        assert!(text.ends_with("\r\n\r\n{\"a\":1}"), "{text}");
    }
}
