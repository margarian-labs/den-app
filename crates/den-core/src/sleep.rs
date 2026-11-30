//! The sleep rule: a Claude Code session that has been quiet long enough is stopped, and the page
//! resumes it later with `--resume`.

use std::time::Duration;

use crate::api::SessionState;

/// The reasons a quiet session must stay awake.
#[derive(Default, Clone, Copy, Debug)]
pub struct Awake {
    /// The user typed since the last Enter.
    pub unsent: bool,
    /// The last turn listed background tasks or crons.
    pub background: bool,
    /// The last submitted prompt asked for away mode.
    pub away: bool,
}

/// True when a quiet session of `state` has reached `after`, unless one of `awake` says it must
/// stay. `None` or a zero `after` turns the rule off.
pub fn due(
    state: SessionState,
    quiet_for: Duration,
    after: Option<Duration>,
    awake: Awake,
) -> bool {
    let Some(after) = after.filter(|after| !after.is_zero()) else {
        return false;
    };
    matches!(state, SessionState::Idle | SessionState::Done)
        && quiet_for >= after
        && !awake.unsent
        && !awake.background
        && !awake.away
}

/// The new "unsent" value after the user typed `bytes`. A pasted or typed run of bytes sets it;
/// Enter, Ctrl+C and Ctrl+U clear it; cursor and editing keys change nothing.
pub fn track_input(unsent: bool, bytes: &[u8]) -> bool {
    let mut unsent = unsent;
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == 0x1b {
            if bytes[i + 1..].starts_with(b"[200~") {
                let content = &bytes[i + 6..];
                let end = content.windows(6).position(|window| window == b"\x1b[201~");
                let (content, next) = match end {
                    Some(at) => (&content[..at], i + 12 + at),
                    None => (content, bytes.len()),
                };
                if !content.is_empty() {
                    unsent = true;
                }
                i = next;
                continue;
            }
            i += escape_len(&bytes[i..]);
            continue;
        }
        match bytes[i] {
            b'\r' | b'\n' | 0x03 | 0x15 => unsent = false,
            0x7f | 0x08 => {}
            byte if byte >= 0x20 => unsent = true,
            _ => {}
        }
        i += 1;
    }
    unsent
}

/// The length of the escape sequence at the start of `bytes` (which begins with 0x1b).
fn escape_len(bytes: &[u8]) -> usize {
    match bytes.get(1) {
        Some(b'[') | Some(b'O') => {
            let mut at = 2;
            while at < bytes.len() && !(0x40..=0x7e).contains(&bytes[at]) {
                at += 1;
            }
            (at + 1).min(bytes.len())
        }
        Some(_) => 2,
        None => 1,
    }
}

/// True when the first or the last whitespace-separated word of the prompt is exactly `-away`.
pub fn away_from_prompt(prompt: &str) -> bool {
    let mut words = prompt.split_whitespace();
    let first = words.next();
    let last = words.last().or(first);
    first == Some("-away") || last == Some("-away")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn awake(unsent: bool, background: bool, away: bool) -> Awake {
        Awake {
            unsent,
            background,
            away,
        }
    }

    #[test]
    fn due_is_true_only_for_quiet_idle_or_done_sessions() {
        let after = Some(Duration::from_secs(60));
        let quiet = Duration::from_secs(60);
        assert!(due(SessionState::Idle, quiet, after, Awake::default()));
        assert!(due(SessionState::Done, quiet, after, Awake::default()));
        let quiet = Duration::from_secs(61);
        assert!(due(SessionState::Idle, quiet, after, Awake::default()));
    }

    #[test]
    fn due_is_false_for_every_other_reason() {
        let after = Some(Duration::from_secs(60));
        let quiet = Duration::from_secs(60);
        let states = [
            SessionState::Starting,
            SessionState::Working,
            SessionState::NeedsYou,
            SessionState::Error,
            SessionState::Ended,
            SessionState::Asleep,
        ];
        for state in states {
            assert!(!due(state, quiet, after, Awake::default()), "{state:?}");
        }
        let short = Duration::from_secs(59);
        assert!(!due(SessionState::Idle, short, after, Awake::default()));
        assert!(!due(SessionState::Idle, quiet, None, Awake::default()));
        let off = Some(Duration::ZERO);
        assert!(!due(SessionState::Idle, quiet, off, Awake::default()));
        assert!(!due(
            SessionState::Idle,
            quiet,
            after,
            awake(true, false, false)
        ));
        assert!(!due(
            SessionState::Idle,
            quiet,
            after,
            awake(false, true, false)
        ));
        assert!(!due(
            SessionState::Idle,
            quiet,
            after,
            awake(false, false, true)
        ));
    }

    #[test]
    fn enter_ctrl_c_and_ctrl_u_clear_the_unsent_mark() {
        for bytes in [b"hi\r", b"hi\n", b"hi\x03", b"hi\x15"] {
            assert!(!track_input(true, bytes), "{bytes:?}");
        }
        assert!(!track_input(false, b"\r"));
    }

    #[test]
    fn printable_bytes_set_the_unsent_mark() {
        assert!(track_input(false, b"a"));
        assert!(track_input(false, "h\u{e9}".as_bytes()));
        assert!(track_input(false, b"hi there\t"));
        assert!(track_input(true, b""));
    }

    #[test]
    fn delete_and_backspace_change_nothing() {
        assert!(track_input(true, b"\x7f"));
        assert!(track_input(true, b"\x08"));
        assert!(!track_input(false, b"\x7f\x08"));
    }

    #[test]
    fn escape_sequences_change_nothing() {
        assert!(track_input(true, b"\x1b[A"));
        assert!(track_input(true, b"\x1bOA"));
        assert!(!track_input(false, b"\x1b[A"));
        assert!(!track_input(false, b"\x1b"));
        assert!(!track_input(false, b"\x1bc"));
        assert!(!track_input(false, b"\x1b["));
    }

    #[test]
    fn a_bracketed_paste_with_content_sets_the_mark() {
        assert!(track_input(false, b"\x1b[200~pasted\x1b[201~"));
        assert!(track_input(false, b"\x1b[200~more"));
        assert!(track_input(false, b"\x1b[200~a\rb\x1b[201~"));
        assert!(!track_input(false, b"\x1b[200~\x1b[201~"));
        assert!(track_input(true, b"\x1b[200~\x1b[201~"));
        assert!(track_input(true, b"\x1b[200~made it"));
    }

    #[test]
    fn away_is_the_first_or_last_word() {
        assert!(away_from_prompt("-away fix the tests"));
        assert!(away_from_prompt("fix the tests -away"));
        assert!(away_from_prompt("-away"));
        assert!(away_from_prompt("  -away\t"));
        assert!(!away_from_prompt("fix -away the tests"));
        assert!(!away_from_prompt("fix the tests"));
        assert!(!away_from_prompt(""));
        assert!(!away_from_prompt("-awayish"));
    }
}
