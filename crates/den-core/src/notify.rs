//! When a session's change becomes a Windows notification. Pure: no threads, no clock of its own.

use std::collections::HashMap;
use std::collections::hash_map::Entry;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::api::{NeedsRequest, SessionInfo, SessionState};

/// A NeedsYou row must hold this long before its notice fires.
const NEEDS_YOU_WAIT: Duration = Duration::from_millis(500);
/// The longest body text before "..." takes over.
const BODY_LIMIT: usize = 120;

/// Which kinds of change notify; each is a setting in `den.json`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotifyOptions {
    #[serde(default = "yes")]
    pub needs_you: bool,
    #[serde(default = "yes")]
    pub done: bool,
    #[serde(default = "yes")]
    pub error: bool,
}

fn yes() -> bool {
    true
}

impl Default for NotifyOptions {
    fn default() -> Self {
        NotifyOptions {
            needs_you: true,
            done: true,
            error: true,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NoticeKind {
    NeedsYou,
    Done,
    Error,
}

/// One notification to show.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Notice {
    pub claude_session_id: String,
    pub kind: NoticeKind,
    /// The session's name, or its folder's last part when it has none.
    pub title: String,
    /// What it needs, or the turn's summary.
    pub body: String,
}

/// A NeedsYou notice waiting out its 500 ms.
struct Pending {
    deadline: Instant,
    title: String,
    body: String,
}

/// What Den last saw for one session id.
struct Seen {
    state: SessionState,
    /// The state before `state`; Done notifies only after Working.
    was: SessionState,
    pending: Option<Pending>,
}

pub struct Notifier {
    options: NotifyOptions,
    front: Option<String>,
    seen: HashMap<String, Seen>,
}

impl Notifier {
    pub fn new(options: NotifyOptions) -> Notifier {
        Notifier {
            options,
            front: None,
            seen: HashMap::new(),
        }
    }

    pub fn set_options(&mut self, options: NotifyOptions) {
        self.options = options;
    }

    /// The session the user is looking at right now (selected tab in a focused window), if any.
    pub fn set_front(&mut self, claude_session_id: Option<String>) {
        self.front = claude_session_id;
    }

    /// Feeds every session row Den sends; returns the notices due at once.
    pub fn row(&mut self, row: &SessionInfo, now: Instant) -> Vec<Notice> {
        let id = row.claude_session_id.as_str();
        match self.seen.entry(row.claude_session_id.clone()) {
            Entry::Vacant(entry) => {
                entry.insert(Seen {
                    state: row.state,
                    was: row.state,
                    pending: None,
                });
                Vec::new()
            }
            Entry::Occupied(mut entry) => {
                let seen = entry.get_mut();
                seen.was = seen.state;
                seen.state = row.state;
                if row.terminal.is_none() || self.front.as_deref() == Some(id) {
                    return Vec::new();
                }
                match row.state {
                    SessionState::NeedsYou => {
                        if seen.was != SessionState::NeedsYou && self.options.needs_you {
                            let waiting = notice(row, NoticeKind::NeedsYou);
                            seen.pending = Some(Pending {
                                deadline: now + NEEDS_YOU_WAIT,
                                title: waiting.title,
                                body: waiting.body,
                            });
                        }
                        Vec::new()
                    }
                    SessionState::Done => {
                        if self.options.done
                            && seen.was == SessionState::Working
                            && seen.pending.is_none()
                        {
                            vec![notice(row, NoticeKind::Done)]
                        } else {
                            Vec::new()
                        }
                    }
                    SessionState::Error => {
                        if self.options.error && seen.was != SessionState::Error {
                            vec![notice(row, NoticeKind::Error)]
                        } else {
                            Vec::new()
                        }
                    }
                    _ => Vec::new(),
                }
            }
        }
    }

    /// Called about every 100 ms; returns the notices whose wait is over.
    pub fn tick(&mut self, now: Instant) -> Vec<Notice> {
        let mut due = Vec::new();
        for (id, seen) in self.seen.iter_mut() {
            let Some(pending) = seen.pending.take() else {
                continue;
            };
            let drop = !self.options.needs_you
                || seen.state != SessionState::NeedsYou
                || self.front.as_deref() == Some(id.as_str());
            if drop {
                continue;
            }
            if pending.deadline > now {
                seen.pending = Some(pending);
                continue;
            }
            due.push(Notice {
                claude_session_id: id.clone(),
                kind: NoticeKind::NeedsYou,
                title: pending.title,
                body: pending.body,
            });
        }
        due
    }
}

/// The notice for a row that fires at once.
fn notice(row: &SessionInfo, kind: NoticeKind) -> Notice {
    let body = match kind {
        NoticeKind::NeedsYou => needs_you_body(row),
        NoticeKind::Done => row.detail.clone().unwrap_or_else(|| "Finished".to_string()),
        NoticeKind::Error => row
            .detail
            .clone()
            .unwrap_or_else(|| "Stopped with an error".to_string()),
    };
    Notice {
        claude_session_id: row.claude_session_id.clone(),
        kind,
        title: title(row),
        body,
    }
}

/// The row's name, or the last part of its folder, or the app's name.
fn title(row: &SessionInfo) -> String {
    if let Some(name) = row.name.as_deref().filter(|name| !name.is_empty()) {
        return name.to_string();
    }
    row.cwd
        .split(['\\', '/'])
        .rfind(|part| !part.is_empty())
        .unwrap_or("Claude Code")
        .to_string()
}

fn needs_you_body(row: &SessionInfo) -> String {
    match &row.request {
        Some(NeedsRequest::Permission {
            tool,
            command: Some(command),
            ..
        }) => format!("{tool} wants to run {}", cut(command)),
        Some(NeedsRequest::Permission {
            tool,
            command: None,
            ..
        }) => format!("{tool} needs your OK"),
        Some(NeedsRequest::Question { question, .. }) => cut(question),
        Some(NeedsRequest::Handoff { .. }) => "Hand off to a fresh session?".to_string(),
        None => row
            .detail
            .clone()
            .unwrap_or_else(|| "Needs you".to_string()),
    }
}

/// Cut a text to `BODY_LIMIT` characters, adding "..." when it was longer.
fn cut(text: &str) -> String {
    if text.chars().count() <= BODY_LIMIT {
        return text.to_string();
    }
    let mut out: String = text.chars().take(BODY_LIMIT).collect();
    out.push_str("...");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(id: &str, state: SessionState) -> SessionInfo {
        SessionInfo {
            claude_session_id: id.to_string(),
            terminal: Some(1),
            name: None,
            cwd: "C:\\work\\proj".to_string(),
            workspace: "general".to_string(),
            state,
            detail: None,
            request: None,
            created: 0,
            last_active: 0,
            seen: false,
            status: None,
            rev: 0,
            chain: None,
            chrome: false,
            transcript_bytes: None,
            last_context_tokens: None,
            handoff: None,
            pending: None,
            remote_control: None,
        }
    }

    fn ms(millis: u64) -> Duration {
        Duration::from_millis(millis)
    }

    #[test]
    fn first_row_is_silent_and_leaves_no_pending() {
        let t0 = Instant::now();
        let mut n = Notifier::new(NotifyOptions::default());
        assert!(n.row(&row("a", SessionState::Working), t0).is_empty());
        assert!(
            n.row(&row("b", SessionState::NeedsYou), t0 + ms(10))
                .is_empty()
        );
        assert!(n.tick(t0 + ms(600)).is_empty());
    }

    #[test]
    fn terminal_none_rows_never_notify() {
        let t0 = Instant::now();
        let mut n = Notifier::new(NotifyOptions::default());
        let _ = n.row(&row("a", SessionState::Working), t0);
        let stored = |state| SessionInfo {
            terminal: None,
            ..row("a", state)
        };
        assert!(n.row(&stored(SessionState::Done), t0).is_empty());
        assert!(n.row(&stored(SessionState::Error), t0).is_empty());
        let _ = n.row(&stored(SessionState::Working), t0 + ms(10));
        let _ = n.row(&stored(SessionState::NeedsYou), t0 + ms(20));
        assert!(n.tick(t0 + ms(600)).is_empty());
    }

    #[test]
    fn needs_you_fires_once_after_500_ms() {
        let t0 = Instant::now();
        let mut n = Notifier::new(NotifyOptions::default());
        let _ = n.row(&row("a", SessionState::Working), t0);
        let _ = n.row(&row("a", SessionState::NeedsYou), t0 + ms(10));
        let mut more = row("a", SessionState::NeedsYou);
        more.rev = 1;
        assert!(n.row(&more, t0 + ms(300)).is_empty());
        assert!(n.tick(t0 + ms(509)).is_empty());
        let due = n.tick(t0 + ms(510));
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].kind, NoticeKind::NeedsYou);
        assert_eq!(due[0].claude_session_id, "a");
        assert!(n.tick(t0 + ms(600)).is_empty());
        let mut more = row("a", SessionState::NeedsYou);
        more.rev = 2;
        assert!(n.row(&more, t0 + ms(700)).is_empty());
        assert!(n.tick(t0 + ms(900)).is_empty());
    }

    #[test]
    fn needs_you_inside_500_ms_is_dropped() {
        let t0 = Instant::now();
        let mut n = Notifier::new(NotifyOptions::default());
        let _ = n.row(&row("a", SessionState::Working), t0);
        let _ = n.row(&row("a", SessionState::NeedsYou), t0 + ms(10));
        let _ = n.row(&row("a", SessionState::Working), t0 + ms(300));
        assert!(n.tick(t0 + ms(600)).is_empty());
    }

    #[test]
    fn needs_you_again_after_leaving_waits_again() {
        let t0 = Instant::now();
        let mut n = Notifier::new(NotifyOptions::default());
        let _ = n.row(&row("a", SessionState::Working), t0);
        let _ = n.row(&row("a", SessionState::NeedsYou), t0 + ms(10));
        let _ = n.row(&row("a", SessionState::Working), t0 + ms(100));
        let _ = n.row(&row("a", SessionState::NeedsYou), t0 + ms(200));
        assert!(n.tick(t0 + ms(400)).is_empty());
        let due = n.tick(t0 + ms(700));
        assert_eq!(due.len(), 1);
    }

    #[test]
    fn done_needs_working_before_it() {
        let t0 = Instant::now();
        let mut n = Notifier::new(NotifyOptions::default());
        let _ = n.row(&row("a", SessionState::Idle), t0);
        assert!(n.row(&row("a", SessionState::Done), t0 + ms(10)).is_empty());
        let _ = n.row(&row("a", SessionState::Working), t0 + ms(20));
        let due = n.row(&row("a", SessionState::Done), t0 + ms(30));
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].kind, NoticeKind::Done);
        assert_eq!(due[0].body, "Finished");

        let mut finished = row("a", SessionState::Done);
        finished.detail = Some("ran 3 tests".to_string());
        let _ = n.row(&row("a", SessionState::Working), t0 + ms(40));
        let due = n.row(&finished, t0 + ms(50));
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].body, "ran 3 tests");
    }

    #[test]
    fn done_is_silent_while_needs_you_is_pending() {
        let t0 = Instant::now();
        let mut n = Notifier::new(NotifyOptions::default());
        let _ = n.row(&row("a", SessionState::Working), t0);
        let _ = n.row(&row("a", SessionState::NeedsYou), t0 + ms(10));
        let _ = n.row(&row("a", SessionState::Working), t0 + ms(100));
        assert!(
            n.row(&row("a", SessionState::Done), t0 + ms(150))
                .is_empty()
        );
        assert!(n.tick(t0 + ms(200)).is_empty());
    }

    #[test]
    fn error_fires_on_a_change_to_error() {
        let t0 = Instant::now();
        let mut n = Notifier::new(NotifyOptions::default());
        let _ = n.row(&row("a", SessionState::Working), t0);
        let due = n.row(&row("a", SessionState::Error), t0 + ms(10));
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].kind, NoticeKind::Error);
        assert_eq!(due[0].body, "Stopped with an error");
        assert!(
            n.row(&row("a", SessionState::Error), t0 + ms(20))
                .is_empty()
        );
        let _ = n.row(&row("a", SessionState::Working), t0 + ms(30));
        let mut failed = row("a", SessionState::Error);
        failed.detail = Some("permission denied".to_string());
        let due = n.row(&failed, t0 + ms(40));
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].body, "permission denied");
    }

    #[test]
    fn a_kind_turned_off_never_notifies() {
        let t0 = Instant::now();
        let options = NotifyOptions {
            needs_you: false,
            ..NotifyOptions::default()
        };
        let mut n = Notifier::new(options);
        let _ = n.row(&row("a", SessionState::Working), t0);
        let _ = n.row(&row("a", SessionState::NeedsYou), t0 + ms(10));
        assert!(n.tick(t0 + ms(700)).is_empty());

        let options = NotifyOptions {
            done: false,
            ..NotifyOptions::default()
        };
        let mut n = Notifier::new(options);
        let _ = n.row(&row("a", SessionState::Working), t0);
        assert!(n.row(&row("a", SessionState::Done), t0 + ms(10)).is_empty());

        let options = NotifyOptions {
            error: false,
            ..NotifyOptions::default()
        };
        let mut n = Notifier::new(options);
        let _ = n.row(&row("a", SessionState::Working), t0);
        assert!(
            n.row(&row("a", SessionState::Error), t0 + ms(10))
                .is_empty()
        );
    }

    #[test]
    fn turning_needs_you_off_drops_a_pending() {
        let t0 = Instant::now();
        let mut n = Notifier::new(NotifyOptions::default());
        let _ = n.row(&row("a", SessionState::Working), t0);
        let _ = n.row(&row("a", SessionState::NeedsYou), t0 + ms(10));
        n.set_options(NotifyOptions {
            needs_you: false,
            ..NotifyOptions::default()
        });
        assert!(n.tick(t0 + ms(600)).is_empty());
    }

    #[test]
    fn front_rows_are_silent_and_drop_the_pending() {
        let t0 = Instant::now();
        let mut n = Notifier::new(NotifyOptions::default());
        n.set_front(Some("a".to_string()));
        let _ = n.row(&row("a", SessionState::Working), t0);
        assert!(n.row(&row("a", SessionState::Done), t0 + ms(10)).is_empty());
        assert!(
            n.row(&row("a", SessionState::Error), t0 + ms(20))
                .is_empty()
        );
        let _ = n.row(&row("a", SessionState::NeedsYou), t0 + ms(30));
        assert!(n.tick(t0 + ms(600)).is_empty());
    }

    #[test]
    fn front_at_tick_drops_the_pending() {
        let t0 = Instant::now();
        let mut n = Notifier::new(NotifyOptions::default());
        let _ = n.row(&row("a", SessionState::Working), t0);
        let _ = n.row(&row("a", SessionState::NeedsYou), t0 + ms(10));
        n.set_front(Some("a".to_string()));
        assert!(n.tick(t0 + ms(600)).is_empty());
        n.set_front(Some("b".to_string()));
        assert!(n.tick(t0 + ms(700)).is_empty());
    }

    #[test]
    fn title_prefers_the_name_then_the_folder_then_the_app() {
        let t0 = Instant::now();
        let mut n = Notifier::new(NotifyOptions::default());
        let _ = n.row(&row("a", SessionState::Working), t0);

        let mut named = row("a", SessionState::Done);
        named.name = Some("Atlas".to_string());
        let due = n.row(&named, t0 + ms(10));
        assert_eq!(due[0].title, "Atlas");

        let _ = n.row(&row("a", SessionState::Working), t0 + ms(20));
        let mut folder = row("a", SessionState::Done);
        folder.name = Some(String::new());
        folder.cwd = "C:\\work\\den/tabs".to_string();
        let due = n.row(&folder, t0 + ms(30));
        assert_eq!(due[0].title, "tabs");

        let _ = n.row(&row("a", SessionState::Working), t0 + ms(40));
        let mut root = row("a", SessionState::Done);
        root.cwd = String::new();
        let due = n.row(&root, t0 + ms(50));
        assert_eq!(due[0].title, "Claude Code");
    }

    #[test]
    fn needs_you_body_from_the_request() {
        let t0 = Instant::now();
        let mut n = Notifier::new(NotifyOptions::default());
        let _ = n.row(&row("a", SessionState::Working), t0);
        let mut asking = row("a", SessionState::NeedsYou);
        asking.request = Some(NeedsRequest::Permission {
            tool: "Bash".to_string(),
            command: Some("cargo test".to_string()),
            reason: None,
        });
        let _ = n.row(&asking, t0 + ms(10));
        let due = n.tick(t0 + ms(600));
        assert_eq!(due[0].title, "proj");
        assert_eq!(due[0].body, "Bash wants to run cargo test");

        let _ = n.row(&row("a", SessionState::Working), t0 + ms(700));
        let mut asking = row("a", SessionState::NeedsYou);
        asking.request = Some(NeedsRequest::Permission {
            tool: "Write".to_string(),
            command: None,
            reason: None,
        });
        let _ = n.row(&asking, t0 + ms(710));
        let due = n.tick(t0 + ms(1300));
        assert_eq!(due[0].body, "Write needs your OK");

        let _ = n.row(&row("a", SessionState::Working), t0 + ms(1400));
        let mut asking = row("a", SessionState::NeedsYou);
        asking.request = Some(NeedsRequest::Question {
            question: "Which branch?".to_string(),
            options: vec!["main".to_string()],
            multi: false,
        });
        let _ = n.row(&asking, t0 + ms(1410));
        let due = n.tick(t0 + ms(2000));
        assert_eq!(due[0].body, "Which branch?");

        let _ = n.row(&row("a", SessionState::Working), t0 + ms(2100));
        let mut asking = row("a", SessionState::NeedsYou);
        asking.detail = Some("waiting on Bash".to_string());
        let _ = n.row(&asking, t0 + ms(2110));
        let due = n.tick(t0 + ms(2700));
        assert_eq!(due[0].body, "waiting on Bash");

        let _ = n.row(&row("a", SessionState::Working), t0 + ms(2800));
        let _ = n.row(&row("a", SessionState::NeedsYou), t0 + ms(2810));
        let due = n.tick(t0 + ms(3400));
        assert_eq!(due[0].body, "Needs you");
    }

    #[test]
    fn bodies_cut_at_120_characters_not_bytes() {
        let long = "a".repeat(130);
        let mut asking = row("a", SessionState::NeedsYou);
        asking.request = Some(NeedsRequest::Permission {
            tool: "Bash".to_string(),
            command: Some(long),
            reason: None,
        });
        assert_eq!(
            needs_you_body(&asking),
            format!("Bash wants to run {}...", "a".repeat(120))
        );

        let two_byte_100: String = "\u{e9}".repeat(100);
        let mut asking = row("a", SessionState::NeedsYou);
        asking.request = Some(NeedsRequest::Question {
            question: two_byte_100.clone(),
            options: Vec::new(),
            multi: false,
        });
        assert_eq!(needs_you_body(&asking), two_byte_100);

        let edge: String = "\u{e9}".repeat(119) + "\u{4e16}";
        let mut asking = row("a", SessionState::NeedsYou);
        asking.request = Some(NeedsRequest::Question {
            question: edge.clone(),
            options: Vec::new(),
            multi: false,
        });
        assert_eq!(needs_you_body(&asking), edge);

        let over: String = "\u{e9}".repeat(119) + "\u{4e16}\u{754c}";
        let mut asking = row("a", SessionState::NeedsYou);
        asking.request = Some(NeedsRequest::Question {
            question: over,
            options: Vec::new(),
            multi: false,
        });
        assert_eq!(
            needs_you_body(&asking),
            format!("{}...", "\u{e9}".repeat(119) + "\u{4e16}")
        );

        let exact = "d".repeat(120);
        let mut asking = row("a", SessionState::NeedsYou);
        asking.request = Some(NeedsRequest::Question {
            question: exact.clone(),
            options: Vec::new(),
            multi: false,
        });
        assert_eq!(needs_you_body(&asking), exact);
    }
}
