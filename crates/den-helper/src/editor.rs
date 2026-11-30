//! `den-helper edit <file>`: Den's editor for Claude Code's Ctrl+G prompt file.
//!
//! Claude Code runs `$VISUAL <file>` when the user presses Ctrl+G and reads the file when this
//! program exits. For a Claude prompt file the helper hands the file to Den and waits until Den
//! says it is done (a `<file>.den-done` marker). Every other file opens in the user's own editor,
//! or in Notepad when they had none.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant};

const WAIT_STEP: Duration = Duration::from_millis(150);
const LISTEN_STEP: Duration = Duration::from_secs(2);
const CONNECT_TIMEOUT: Duration = Duration::from_millis(500);

/// The Den variables an edit run can use.
struct Settings {
    url: String,
    token: String,
    user_visual: Option<String>,
}

/// The file's name starts with `claude-prompt-` and ends with `.md`, both lower case.
fn is_prompt_file(file: &Path) -> bool {
    let Some(name) = file.file_name().and_then(|name| name.to_str()) else {
        return false;
    };
    let name = name.to_ascii_lowercase();
    name.starts_with("claude-prompt-") && name.ends_with(".md")
}

/// Reads the Den variables from the environment.
fn settings_from_env() -> Settings {
    Settings {
        url: std::env::var("DEN_EDIT_URL").unwrap_or_default(),
        token: std::env::var("DEN_EDIT_TOKEN").unwrap_or_default(),
        user_visual: std::env::var("DEN_USER_VISUAL").ok(),
    }
}

/// Runs the editor for `file` and returns the exit code.
pub fn run(file: &Path) -> i32 {
    let settings = settings_from_env();
    run_with(file, &settings)
}

/// The chosen path for `file` under `settings`, testable without the process environment.
fn run_with(file: &Path, settings: &Settings) -> i32 {
    let den_ready = is_prompt_file(file) && !settings.url.is_empty() && !settings.token.is_empty();
    if den_ready && super::forward(&settings.url, &settings.token, &body_for(file)).is_ok() {
        wait_for_den(file, &settings.url);
        return 0;
    }
    run_fallback(file, settings.user_visual.as_deref())
}

/// Waits for `<file>.den-done`, giving up when Den stops listening.
fn wait_for_den(file: &Path, url: &str) {
    let done = done_path(file);
    let mut last_check = Instant::now();
    while !done.exists() {
        thread::sleep(WAIT_STEP);
        if last_check.elapsed() >= LISTEN_STEP {
            last_check = Instant::now();
            if !den_listens(url) {
                return;
            }
        }
    }
    let _ = std::fs::remove_file(&done);
}

/// The marker file Den creates when the user is done editing.
fn done_path(file: &Path) -> PathBuf {
    let mut name = file.as_os_str().to_os_string();
    name.push(".den-done");
    PathBuf::from(name)
}

/// Whether a TCP connect to the URL's loopback host and port succeeds.
fn den_listens(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("http://127.0.0.1:") else {
        return false;
    };
    let port = rest.split('/').next().unwrap_or(rest);
    let Ok(port) = port.parse::<u16>() else {
        return false;
    };
    let address = std::net::SocketAddr::from((std::net::Ipv4Addr::LOCALHOST, port));
    std::net::TcpStream::connect_timeout(&address, CONNECT_TIMEOUT).is_ok()
}

/// The JSON body naming `file` for Den's Edit hook.
fn body_for(file: &Path) -> Vec<u8> {
    format!("{{\"file_path\":{}}}", json_string(&file.to_string_lossy())).into_bytes()
}

/// `text` as a JSON string, with the escapes JSON requires.
fn json_string(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for ch in text.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Opens `file` in the user's own editor, or Notepad, and returns its exit code.
fn run_fallback(file: &Path, user_visual: Option<&str>) -> i32 {
    let status = match user_visual {
        Some(visual) => Command::new("cmd.exe")
            .args(["/d", "/c", visual])
            .arg(file)
            .status(),
        None => Command::new("notepad.exe").arg(file).status(),
    };
    status.ok().and_then(|status| status.code()).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::{Ipv4Addr, TcpListener};

    #[test]
    fn only_claude_prompt_markdown_files_are_prompt_files() {
        assert!(is_prompt_file(Path::new(r"C:\tmp\claude-prompt-1d2.md")));
        assert!(!is_prompt_file(Path::new(r"C:\tmp\COMMIT_EDITMSG")));
        assert!(is_prompt_file(Path::new(r"C:\tmp\CLAUDE-PROMPT-x.MD")));
    }

    fn test_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("den-editor-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn run_with_waits_for_the_done_marker_and_removes_it() {
        let dir = test_dir("wait");
        let file = dir.join("claude-prompt-test.md");
        std::fs::write(&file, "hello").unwrap();
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let done = done_path(&file);
        let done_for_server = done.clone();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut data = Vec::new();
            let mut chunk = [0u8; 1024];
            while !data.windows(4).any(|w| w == b"\r\n\r\n") {
                let n = stream.read(&mut chunk).unwrap();
                assert!(n > 0);
                data.extend_from_slice(&chunk[..n]);
            }
            let head_end = data.windows(4).position(|w| w == b"\r\n\r\n").unwrap() + 4;
            let head = String::from_utf8(data[..head_end].to_vec()).unwrap();
            let length: usize = head
                .lines()
                .find_map(|line| line.strip_prefix("Content-Length: "))
                .unwrap()
                .trim()
                .parse()
                .unwrap();
            while data.len() < head_end + length {
                let n = stream.read(&mut chunk).unwrap();
                assert!(n > 0);
                data.extend_from_slice(&chunk[..n]);
            }
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n")
                .unwrap();
            std::thread::sleep(Duration::from_millis(300));
            let body = String::from_utf8(data).unwrap();
            assert!(
                body.contains("POST /hook/Edit?terminal=7 HTTP/1.1"),
                "{body}"
            );
            assert!(body.contains(r#"{"file_path":"#), "{body}");
            std::fs::write(&done_for_server, b"").unwrap();
        });
        let settings = Settings {
            url: format!("http://127.0.0.1:{port}/hook/Edit?terminal=7"),
            token: "tok".to_string(),
            user_visual: Some("den-test-no-editor".to_string()),
        };
        let start = Instant::now();
        let code = run_with(&file, &settings);
        assert!(start.elapsed() < Duration::from_secs(3), "too slow");
        assert_eq!(code, 0);
        server.join().unwrap();
        assert!(!done.exists());
        assert!(file.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_wait_ends_when_nobody_listens() {
        let dir = test_dir("nolisten");
        let file = dir.join("claude-prompt-test.md");
        std::fs::write(&file, "hello").unwrap();
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        let url = format!("http://127.0.0.1:{port}/hook/Edit?terminal=7");
        let start = Instant::now();
        wait_for_den(&file, &url);
        assert!(start.elapsed() < Duration::from_secs(3), "too slow");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
