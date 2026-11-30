//! Windows notifications for session changes, through `den_core::notify::Notifier`.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use den_core::api::SessionInfo;
use den_core::notify::{Notice, Notifier, NotifyOptions};

#[cfg(windows)]
use crate::identity::AUMID;

/// How often the ticker looks for notices whose wait is over.
const TICK: Duration = Duration::from_millis(100);

/// The notifier, the front id the page last reported, and whether the ticker runs.
struct State {
    notifier: Notifier,
    front: Option<String>,
    ticker: bool,
}

/// Built on the first session event; also read by the ticker thread.
static STATE: Mutex<Option<State>> = Mutex::new(None);

/// Runs `look` on the state, building it on the first call.
fn with_state<R>(look: impl FnOnce(&mut State) -> R) -> R {
    let mut state = STATE.lock().unwrap_or_else(PoisonError::into_inner);
    let state = state.get_or_insert_with(|| State {
        notifier: Notifier::new(NotifyOptions::default()),
        front: None,
        ticker: false,
    });
    look(state)
}

/// Whether Den's window has the keyboard focus, from the window's own events.
static FOCUSED: AtomicBool = AtomicBool::new(true);

pub fn window_focused(focused: bool) {
    FOCUSED.store(focused, Ordering::SeqCst);
}

/// Every `Session` event the core sends passes here, on the core's thread.
pub fn session_changed(session: &SessionInfo) {
    let focused = FOCUSED.load(Ordering::SeqCst);
    let (notices, started) = with_state(|state| {
        let front = if focused { state.front.clone() } else { None };
        state.notifier.set_front(front);
        let notices = state.notifier.row(session, Instant::now());
        let started = !state.ticker;
        state.ticker = true;
        (notices, started)
    });
    for notice in &notices {
        show_notice(notice);
    }
    if started {
        start_ticker();
    }
}

/// The page says which session's tab is selected; `None` on the start page.
pub fn set_front(claude_session_id: Option<String>) {
    with_state(|state| state.front = claude_session_id);
}

/// Looks for notices whose wait is over; one thread, started on the first session event.
fn start_ticker() {
    let spawned = thread::Builder::new().name("den-toast".into()).spawn(|| {
        loop {
            thread::sleep(TICK);
            let notices = with_state(|state| state.notifier.tick(Instant::now()));
            for notice in &notices {
                show_notice(notice);
            }
        }
    });
    if let Err(error) = spawned {
        eprintln!("Den: the toast ticker did not start: {error}");
        with_state(|state| state.ticker = false);
    }
}

/// The toast markup; both links carry the session id.
fn toast_xml(notice: &Notice) -> String {
    let url = format!("den://session/{}", notice.claude_session_id);
    format!(
        "<toast launch=\"{url}\" activationType=\"protocol\"><visual><binding template=\"ToastGeneric\"><text>{title}</text><text>{body}</text></binding></visual><actions><action content=\"Open\" activationType=\"protocol\" arguments=\"{url}\"/></actions></toast>",
        title = escape(&notice.title),
        body = escape(&notice.body),
    )
}

/// Keeps the five markup characters out of the toast text.
fn escape(text: &str) -> String {
    let mut escaped = String::with_capacity(text.len());
    for character in text.chars() {
        match character {
            '&' => escaped.push_str("&amp;"),
            '<' => escaped.push_str("&lt;"),
            '>' => escaped.push_str("&gt;"),
            '"' => escaped.push_str("&quot;"),
            '\'' => escaped.push_str("&apos;"),
            _ => escaped.push(character),
        }
    }
    escaped
}

/// One notice as a WinRT toast; errors only log, a toast never breaks the core.
#[cfg(windows)]
pub(crate) fn show_notice(notice: &Notice) {
    use windows::Data::Xml::Dom::XmlDocument;
    use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};
    use windows::core::HSTRING;

    let document = match XmlDocument::new() {
        Ok(document) => document,
        Err(error) => {
            eprintln!("Den: the toast document was not made: {error}");
            return;
        }
    };
    if let Err(error) = document.LoadXml(&HSTRING::from(toast_xml(notice))) {
        eprintln!("Den: the toast markup was not loaded: {error}");
        return;
    }
    let toast = match ToastNotification::CreateToastNotification(&document) {
        Ok(toast) => toast,
        Err(error) => {
            eprintln!("Den: the toast was not made: {error}");
            return;
        }
    };
    // The same tag replaces the notice a newer one for the same session.
    let tag: String = notice.claude_session_id.chars().take(16).collect();
    if let Err(error) = toast.SetTag(&HSTRING::from(tag)) {
        eprintln!("Den: the toast tag was not set: {error}");
    }
    if let Err(error) = toast.SetGroup(&HSTRING::from("den")) {
        eprintln!("Den: the toast group was not set: {error}");
    }
    let notifier = match ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(AUMID))
    {
        Ok(notifier) => notifier,
        Err(error) => {
            eprintln!("Den: the toast notifier was not made: {error}");
            return;
        }
    };
    if let Err(error) = notifier.Show(&toast) {
        eprintln!("Den: the toast was not shown: {error}");
    }
}

/// A notice has nowhere to show off Windows; keep the callers compiling.
#[cfg(not(windows))]
pub(crate) fn show_notice(_notice: &Notice) {}

#[cfg(test)]
mod tests {
    use super::*;
    use den_core::notify::NoticeKind;

    const ID: &str = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";

    fn notice(title: &str, body: &str) -> Notice {
        Notice {
            claude_session_id: ID.into(),
            kind: NoticeKind::Done,
            title: title.into(),
            body: body.into(),
        }
    }

    #[test]
    fn the_markup_carries_the_id_twice_and_the_text() {
        let xml = toast_xml(&notice("Den test", "Notification check"));
        assert!(xml.contains(&format!("launch=\"den://session/{ID}\"")));
        assert!(xml.contains(&format!("arguments=\"den://session/{ID}\"")));
        assert!(xml.contains("<text>Den test</text>"));
        assert!(xml.contains("<text>Notification check</text>"));
    }

    #[test]
    fn the_markup_escapes_the_five_characters() {
        assert_eq!(
            escape("<a> & \"b\" 'c'"),
            "&lt;a&gt; &amp; &quot;b&quot; &apos;c&apos;"
        );
        let xml = toast_xml(&notice("A & B <tag>", "it's \"done\""));
        assert!(xml.contains("<text>A &amp; B &lt;tag&gt;</text>"));
        assert!(xml.contains("<text>it&apos;s &quot;done&quot;</text>"));
    }
}
