//! What a session is doing, from Claude Code's hooks and from its status reports (OSC 7501).

use serde_json::Value;

use crate::api::{NeedsRequest, SessionState};

/// A new state and a short text about it (the tool, the question, the turn's summary).
pub(crate) type Change = (SessionState, Option<String>);

/// What one hook message says about the session, if anything.
pub(crate) fn from_hook(event: &str, body: &Value) -> Option<Change> {
    let text = |key: &str| body.get(key).and_then(Value::as_str).map(str::to_string);
    match event {
        "UserPromptSubmit" => Some((SessionState::Working, None)),
        "PreToolUse" | "PostToolUse" => Some((SessionState::Working, text("tool_name"))),
        "PermissionRequest" => Some((SessionState::NeedsYou, text("tool_name"))),
        "Notification" if text("notification_type").as_deref() == Some("permission_prompt") => {
            Some((SessionState::NeedsYou, text("message")))
        }
        "Stop" => Some((SessionState::Done, None)),
        "StopFailure" => Some((SessionState::Error, None)),
        "SessionEnd" => Some((SessionState::Ended, None)),
        _ => None,
    }
}

/// What the session waits for, from the hook that announces it.
pub(crate) fn request_from_hook(event: &str, body: &Value) -> Option<NeedsRequest> {
    let tool = body.get("tool_name")?.as_str()?;
    let input = body.get("tool_input");
    let field = |key: &str| {
        input
            .and_then(|input| input.get(key))
            .and_then(Value::as_str)
            .map(str::to_string)
    };
    match event {
        "PermissionRequest" => {
            let command = match tool {
                "Bash" | "PowerShell" => field("command"),
                "Write" | "Edit" => field("file_path"),
                _ => None,
            };
            Some(NeedsRequest::Permission {
                tool: tool.to_string(),
                command,
                reason: field("description"),
            })
        }
        "PreToolUse" if tool == "AskUserQuestion" => {
            let first = input?.get("questions")?.get(0)?;
            Some(NeedsRequest::Question {
                question: first.get("question")?.as_str()?.to_string(),
                options: first
                    .get("options")?
                    .as_array()?
                    .iter()
                    .filter_map(|option| option.get("label")?.as_str().map(str::to_string))
                    .collect(),
                multi: first
                    .get("multiSelect")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
            })
        }
        _ => None,
    }
}

/// What one status report says, e.g. `state=blocked:app=claude-code:kind=permission:msg=<base64>`.
pub(crate) fn from_report(report: &str) -> Option<Change> {
    let mut state = None;
    let mut message = None;
    for field in report.split(':') {
        match field.split_once('=') {
            Some(("state", value)) => state = Some(value),
            Some(("msg", value)) => {
                message = base64(value).map(|b| String::from_utf8_lossy(&b).into_owned())
            }
            _ => {}
        }
    }
    let state = match state? {
        "idle" => SessionState::Idle,
        "working" => SessionState::Working,
        "done" => SessionState::Done,
        "blocked" => SessionState::NeedsYou,
        _ => return None,
    };
    Some((state, message))
}

fn base64(text: &str) -> Option<Vec<u8>> {
    let value = |c: u8| match c {
        b'A'..=b'Z' => Some(c - b'A'),
        b'a'..=b'z' => Some(c - b'a' + 26),
        b'0'..=b'9' => Some(c - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    };
    let text = text.trim_end_matches('=');
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    let (mut bits, mut count) = (0u32, 0);
    for c in text.bytes() {
        bits = bits << 6 | u32::from(value(c)?);
        count += 6;
        if count >= 8 {
            count -= 8;
            out.push((bits >> count) as u8);
            bits &= (1 << count) - 1;
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn hooks_give_the_states() {
        let cases = [
            (
                "UserPromptSubmit",
                json!({"prompt": "hi"}),
                Some((SessionState::Working, None)),
            ),
            (
                "PreToolUse",
                json!({"tool_name": "Write"}),
                Some((SessionState::Working, Some("Write".into()))),
            ),
            (
                "PermissionRequest",
                json!({"tool_name": "Bash"}),
                Some((SessionState::NeedsYou, Some("Bash".into()))),
            ),
            (
                "Notification",
                json!({"notification_type": "permission_prompt", "message": "Claude needs your permission to use Bash"}),
                Some((
                    SessionState::NeedsYou,
                    Some("Claude needs your permission to use Bash".into()),
                )),
            ),
            (
                "Notification",
                json!({"notification_type": "idle_prompt"}),
                None,
            ),
            ("Stop", json!({}), Some((SessionState::Done, None))),
            ("StopFailure", json!({}), Some((SessionState::Error, None))),
            (
                "SessionEnd",
                json!({"reason": "exit"}),
                Some((SessionState::Ended, None)),
            ),
            ("TaskCreated", json!({}), None),
        ];
        for (event, body, expected) in cases {
            assert_eq!(from_hook(event, &body), expected, "{event}");
        }
    }

    /// Test 3: hook messages recorded from Claude Code 2.1.329 (paths and ids replaced).
    #[test]
    fn recorded_hook_messages_give_the_states() {
        let recorded = include_str!("../tests/fixtures/hooks-permission-turn.jsonl");
        let states: Vec<Option<Change>> = recorded
            .lines()
            .map(|line| {
                let message: Value = serde_json::from_str(line).unwrap();
                from_hook(message["event"].as_str().unwrap(), &message["body"])
            })
            .collect();
        let write = || Some("Write".to_string());
        assert_eq!(
            states,
            [
                Some((SessionState::Working, None)),
                Some((SessionState::Done, None)),
                Some((SessionState::Working, None)),
                Some((SessionState::Done, None)),
                Some((SessionState::Working, None)),
                Some((SessionState::Working, write())),
                Some((SessionState::NeedsYou, write())),
                Some((SessionState::Ended, None)),
            ]
        );
    }

    #[test]
    fn status_reports_give_the_states_and_their_text() {
        assert_eq!(
            from_report("state=idle:app=claude-code"),
            Some((SessionState::Idle, None))
        );
        assert_eq!(
            from_report("state=working:app=claude-code:msg=V3JpdGluZyBkZW4tcHJvYmUudHh0"),
            Some((SessionState::Working, Some("Writing den-probe.txt".into())))
        );
        assert_eq!(
            from_report("state=blocked:app=claude-code:kind=permission:msg=YXBwcm92ZSBXcml0ZQ=="),
            Some((SessionState::NeedsYou, Some("approve Write".into())))
        );
        assert_eq!(
            from_report("state=done:app=claude-code"),
            Some((SessionState::Done, None))
        );
        assert_eq!(from_report("state=asleep:app=claude-code"), None);
        assert_eq!(from_report("app=claude-code"), None);
    }

    #[test]
    fn base64_with_and_without_padding() {
        assert_eq!(base64("aGk=").unwrap(), b"hi");
        assert_eq!(base64("aGk").unwrap(), b"hi");
        assert_eq!(base64("").unwrap(), b"");
        assert_eq!(base64("a*"), None);
    }
}
