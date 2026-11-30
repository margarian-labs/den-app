//! The bytes Den types for an action, and the rule that keeps a half-typed prompt (Ctrl+S).

use std::path::Path;

use crate::api::TypedAction;

/// Why Den cannot type an action yet.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Unsupported(pub &'static str);

/// Escape.
const ESC: u8 = 0x1b;
/// Ctrl+S, Claude Code's stash (spike 24): it empties the prompt and restores it after the turn.
const STASH: u8 = 0x13;
/// Ctrl+O, Claude Code's detailed transcript.
const TRANSCRIPT: u8 = 0x0f;
/// One Shift+Tab press.
const SHIFT_TAB: &[u8] = b"\x1b[Z";
/// The start of a bracketed paste.
const PASTE_START: &[u8] = b"\x1b[200~";
/// The end of a bracketed paste.
const PASTE_END: &[u8] = b"\x1b[201~";
/// The modes Shift+Tab moves through, in order.
const CYCLE: [&str; 3] = ["default", "acceptEdits", "plan"];
/// The extensions Claude Code shows as a picture.
const PICTURES: [&str; 5] = ["png", "jpg", "jpeg", "gif", "webp"];

/// False only for `Interrupt`: Stop may type while the session is busy.
pub fn needs_idle(action: &TypedAction) -> bool {
    !matches!(action, TypedAction::Interrupt)
}

/// The bytes for `action`, typed into a session whose permission mode is `current_mode` and whose
/// prompt holds a half-typed draft when `has_draft`. The error says what is not supported.
pub fn bytes_for(
    action: &TypedAction,
    current_mode: Option<&str>,
    has_draft: bool,
) -> Result<Vec<u8>, Unsupported> {
    let mut bytes = match action {
        TypedAction::Draft { text } => return Ok(clean(text).into_bytes()),
        TypedAction::Interrupt => return Ok(vec![ESC]),
        TypedAction::Mode { mode } => mode_bytes(mode, current_mode)?,
        TypedAction::Compact { focus } => command("compact", focus.as_deref()),
        TypedAction::Clear => command("clear", None),
        TypedAction::Init => command("init", None),
        TypedAction::Goal { condition } => command("goal", condition.as_deref()),
        TypedAction::Loop { every, prompt } => loop_bytes(every.as_deref(), prompt)?,
        TypedAction::Schedule { text } => command("schedule", text.as_deref()),
        TypedAction::Fast { on } => command("fast", Some(if *on { "on" } else { "off" })),
        TypedAction::Btw { question } => {
            let question = clean(question);
            if question.is_empty() {
                return Err(Unsupported("empty question"));
            }
            command("btw", Some(&question))
        }
        TypedAction::Find { text } => find_bytes(text),
        TypedAction::Mention { paths } => mention_bytes(paths)?,
        TypedAction::Transcript => vec![TRANSCRIPT],
        TypedAction::Model { .. }
        | TypedAction::Effort { .. }
        | TypedAction::RemoteControl { .. }
        | TypedAction::HandoffWrite => {
            return Err(Unsupported(
                "Den cannot do this yet; type the command in the session",
            ));
        }
    };
    if has_draft && bytes.first() == Some(&b'/') {
        bytes.insert(0, STASH);
    }
    Ok(bytes)
}

/// `/name`, optionally with one cleaned argument, and Enter.
fn command(name: &str, arg: Option<&str>) -> Vec<u8> {
    let mut line = format!("/{name}");
    if let Some(arg) = arg {
        let arg = clean(arg);
        if !arg.is_empty() {
            line.push(' ');
            line.push_str(&arg);
        }
    }
    line.push('\r');
    line.into_bytes()
}

/// Ctrl+O, then `/` with the cleaned text, and no Enter: Claude Code's transcript search.
fn find_bytes(text: &str) -> Vec<u8> {
    let mut bytes = vec![TRANSCRIPT, b'/'];
    bytes.extend_from_slice(clean(text).as_bytes());
    bytes
}

/// One bracketed paste per file, in order.
fn mention_bytes(paths: &[String]) -> Result<Vec<u8>, Unsupported> {
    let mut bytes = Vec::new();
    for text in mention_texts(paths)? {
        bytes.extend_from_slice(PASTE_START);
        bytes.extend_from_slice(text.as_bytes());
        bytes.extend_from_slice(PASTE_END);
    }
    Ok(bytes)
}

/// Every file's mention text in order, joined and trimmed at the end: what the page copies when
/// typing is off.
pub fn mention_plain(paths: &[String]) -> Result<String, Unsupported> {
    Ok(mention_texts(paths)?.join("").trim_end().to_string())
}

/// The mention text of each file, in order, each with a trailing space.
fn mention_texts(paths: &[String]) -> Result<Vec<String>, Unsupported> {
    if paths.is_empty() {
        return Err(Unsupported("no file"));
    }
    let mut texts = Vec::with_capacity(paths.len());
    for path in paths {
        let path = strip_controls(path);
        if path.is_empty() {
            return Err(Unsupported("no file"));
        }
        texts.push(mention_text(&path));
    }
    Ok(texts)
}

/// The bare path for a picture, `@path` for any other file, either with a trailing space; a file
/// path with a space goes in double quotes, after the `@`.
fn mention_text(path: &str) -> String {
    if is_picture(path) {
        format!("{path} ")
    } else if path.contains(' ') {
        format!("@\"{path}\" ")
    } else {
        format!("@{path} ")
    }
}

/// True when `path` ends in one of Claude Code's picture extensions, any case.
fn is_picture(path: &str) -> bool {
    Path::new(path).extension().is_some_and(|extension| {
        PICTURES
            .iter()
            .any(|known| extension.eq_ignore_ascii_case(known))
    })
}

/// A path without control characters: typed as bytes, they would be keys and not taken as text.
fn strip_controls(path: &str) -> String {
    path.chars().filter(|ch| !ch.is_control()).collect()
}

/// `/loop <every> <prompt>`, or `/loop <prompt>` without `every`, and Enter.
fn loop_bytes(every: Option<&str>, prompt: &str) -> Result<Vec<u8>, Unsupported> {
    let prompt = clean(prompt);
    if prompt.is_empty() {
        return Err(Unsupported("empty prompt"));
    }
    let mut line = String::from("/loop");
    if let Some(every) = every {
        let every = clean(every);
        if !every.is_empty() {
            line.push(' ');
            line.push_str(&every);
        }
    }
    line.push(' ');
    line.push_str(&prompt);
    line.push('\r');
    Ok(line.into_bytes())
}

/// `/plan` and Enter, or the Shift+Tab presses that move `current_mode` to the target mode.
fn mode_bytes(mode: &str, current_mode: Option<&str>) -> Result<Vec<u8>, Unsupported> {
    if mode == "plan" {
        return Ok(command("plan", None));
    }
    let to = CYCLE
        .iter()
        .position(|candidate| *candidate == mode)
        .ok_or(Unsupported("mode not in the Shift+Tab cycle"))?;
    let current = current_mode.unwrap_or("default");
    let from = CYCLE
        .iter()
        .position(|candidate| *candidate == current)
        .ok_or(Unsupported("unknown current mode"))?;
    let presses = (to + CYCLE.len() - from) % CYCLE.len();
    Ok(SHIFT_TAB.repeat(presses))
}

/// Trim, turn every `\r` and `\n` into a space, and collapse runs of spaces into one.
fn clean(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut pending_space = false;
    for ch in text.trim().chars() {
        match ch {
            ' ' | '\r' | '\n' => pending_space = !out.is_empty(),
            _ => {
                if pending_space {
                    out.push(' ');
                    pending_space = false;
                }
                out.push(ch);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn typed(action: &TypedAction, current: Option<&str>, has_draft: bool) -> Vec<u8> {
        bytes_for(action, current, has_draft).expect("action must be supported")
    }

    fn unsupported(action: &TypedAction, current: Option<&str>, has_draft: bool) -> &'static str {
        bytes_for(action, current, has_draft)
            .expect_err("action must be unsupported")
            .0
    }

    #[test]
    fn only_interrupt_types_while_the_session_is_busy() {
        assert!(!needs_idle(&TypedAction::Interrupt));
        let others = [
            TypedAction::Mode {
                mode: "plan".into(),
            },
            TypedAction::Compact { focus: None },
            TypedAction::Clear,
            TypedAction::Goal { condition: None },
            TypedAction::Loop {
                every: None,
                prompt: "go".into(),
            },
            TypedAction::Schedule { text: None },
            TypedAction::Fast { on: true },
            TypedAction::Model {
                name: "opus".into(),
            },
            TypedAction::Effort {
                level: "high".into(),
            },
            TypedAction::RemoteControl { on: true },
            TypedAction::Btw {
                question: "why?".into(),
            },
            TypedAction::Init,
            TypedAction::HandoffWrite,
            TypedAction::Draft {
                text: "half typed".into(),
            },
            TypedAction::Find {
                text: "needle".into(),
            },
            TypedAction::Mention {
                paths: vec!["C:\\x.txt".into()],
            },
            TypedAction::Transcript,
        ];
        for action in others {
            assert!(needs_idle(&action), "{action:?}");
        }
    }

    #[test]
    fn shift_tab_moves_through_the_mode_cycle() {
        let mode = |mode: &str| TypedAction::Mode { mode: mode.into() };
        assert_eq!(typed(&mode("default"), None, false), b"");
        assert_eq!(typed(&mode("default"), Some("default"), false), b"");
        assert_eq!(typed(&mode("acceptEdits"), Some("acceptEdits"), false), b"");
        assert_eq!(
            typed(&mode("acceptEdits"), Some("default"), false),
            b"\x1b[Z"
        );
        assert_eq!(
            typed(&mode("default"), Some("acceptEdits"), false),
            b"\x1b[Z\x1b[Z"
        );
        assert_eq!(typed(&mode("default"), Some("plan"), false), b"\x1b[Z");
        assert_eq!(
            typed(&mode("acceptEdits"), Some("plan"), false),
            b"\x1b[Z\x1b[Z"
        );
    }

    #[test]
    fn plan_target_types_the_plan_command() {
        let plan = TypedAction::Mode {
            mode: "plan".into(),
        };
        assert_eq!(typed(&plan, None, false), b"/plan\r");
        assert_eq!(typed(&plan, Some("acceptEdits"), false), b"/plan\r");
    }

    #[test]
    fn an_unknown_current_mode_is_unsupported() {
        let mode = TypedAction::Mode {
            mode: "acceptEdits".into(),
        };
        assert_eq!(
            unsupported(&mode, Some("yolo"), false),
            "unknown current mode"
        );
        assert_eq!(unsupported(&mode, Some(""), false), "unknown current mode");
    }

    #[test]
    fn a_target_outside_the_cycle_is_unsupported() {
        let mode = TypedAction::Mode {
            mode: "bypassPermissions".into(),
        };
        assert_eq!(
            unsupported(&mode, None, false),
            "mode not in the Shift+Tab cycle"
        );
        assert_eq!(
            unsupported(&mode, Some("plan"), false),
            "mode not in the Shift+Tab cycle"
        );
    }

    #[test]
    fn compact_goal_and_schedule_take_optional_cleaned_text() {
        let compact = |focus: Option<&str>| TypedAction::Compact {
            focus: focus.map(Into::into),
        };
        assert_eq!(typed(&compact(None), None, false), b"/compact\r");
        assert_eq!(typed(&compact(Some("  ")), None, false), b"/compact\r");
        assert_eq!(
            typed(&compact(Some("the parser")), None, false),
            b"/compact the parser\r"
        );
        let goal = |condition: Option<&str>| TypedAction::Goal {
            condition: condition.map(Into::into),
        };
        assert_eq!(typed(&goal(None), None, false), b"/goal\r");
        assert_eq!(
            typed(&goal(Some("all tests\npass")), None, false),
            b"/goal all tests pass\r"
        );
        let schedule = |text: Option<&str>| TypedAction::Schedule {
            text: text.map(Into::into),
        };
        assert_eq!(typed(&schedule(None), None, false), b"/schedule\r");
        assert_eq!(
            typed(&schedule(Some("9:00 standup")), None, false),
            b"/schedule 9:00 standup\r"
        );
    }

    #[test]
    fn clear_and_init_type_their_commands() {
        assert_eq!(typed(&TypedAction::Clear, None, false), b"/clear\r");
        assert_eq!(typed(&TypedAction::Init, None, false), b"/init\r");
    }

    #[test]
    fn loop_takes_an_optional_every_and_needs_a_prompt() {
        let loop_action = |every: Option<&str>, prompt: &str| TypedAction::Loop {
            every: every.map(Into::into),
            prompt: prompt.into(),
        };
        assert_eq!(
            typed(&loop_action(None, "fix it"), None, false),
            b"/loop fix it\r"
        );
        assert_eq!(
            typed(&loop_action(Some("5m"), "check the build"), None, false),
            b"/loop 5m check the build\r"
        );
        assert_eq!(
            typed(&loop_action(Some("  "), "check"), None, false),
            b"/loop check\r"
        );
    }

    #[test]
    fn an_empty_loop_prompt_is_unsupported() {
        let loop_action = TypedAction::Loop {
            every: Some("5m".into()),
            prompt: " \n ".into(),
        };
        assert_eq!(unsupported(&loop_action, None, false), "empty prompt");
    }

    #[test]
    fn fast_types_on_or_off() {
        assert_eq!(
            typed(&TypedAction::Fast { on: true }, None, false),
            b"/fast on\r"
        );
        assert_eq!(
            typed(&TypedAction::Fast { on: false }, None, false),
            b"/fast off\r"
        );
    }

    #[test]
    fn btw_types_a_question() {
        let btw = TypedAction::Btw {
            question: "why is this?".into(),
        };
        assert_eq!(typed(&btw, None, false), b"/btw why is this?\r");
    }

    #[test]
    fn an_empty_question_is_unsupported() {
        let btw = TypedAction::Btw {
            question: "\n  ".into(),
        };
        assert_eq!(unsupported(&btw, None, false), "empty question");
    }

    #[test]
    fn draft_is_cleaned_typed_without_enter() {
        let draft = TypedAction::Draft { text: "hi".into() };
        assert_eq!(typed(&draft, None, false), b"hi");
        let multi_line = TypedAction::Draft {
            text: "one\n two".into(),
        };
        assert_eq!(typed(&multi_line, None, false), b"one two");
    }

    #[test]
    fn find_types_ctrl_o_then_the_search_line() {
        let find = |text: &str| TypedAction::Find { text: text.into() };
        assert_eq!(typed(&find("needle"), None, false), b"\x0f/needle");
        assert_eq!(
            typed(&find("  two\nwords  "), None, false),
            b"\x0f/two words"
        );
        assert_eq!(typed(&find(""), None, false), b"\x0f/");
        assert_eq!(typed(&find(" \n "), None, false), b"\x0f/");
        assert_eq!(typed(&find("needle"), None, true), b"\x0f/needle");
    }

    #[test]
    fn a_mention_wraps_a_file_in_one_bracketed_paste() {
        let mention = TypedAction::Mention {
            paths: vec![r"C:\Users\alex\src\notes.txt".into()],
        };
        assert_eq!(
            typed(&mention, None, false),
            b"\x1b[200~@C:\\Users\\alex\\src\\notes.txt \x1b[201~"
        );
        assert_eq!(
            typed(&mention, None, true),
            b"\x1b[200~@C:\\Users\\alex\\src\\notes.txt \x1b[201~"
        );
    }

    #[test]
    fn a_mention_quotes_a_path_with_a_space() {
        let mention = TypedAction::Mention {
            paths: vec![r"C:\Users\alex\my notes.txt".into()],
        };
        assert_eq!(
            typed(&mention, None, false),
            b"\x1b[200~@\"C:\\Users\\alex\\my notes.txt\" \x1b[201~"
        );
    }

    #[test]
    fn a_mention_pastes_a_picture_as_a_bare_path() {
        let mention = TypedAction::Mention {
            paths: vec![r"C:\Users\alex\Pictures\orders.PNG".into()],
        };
        assert_eq!(
            typed(&mention, None, false),
            b"\x1b[200~C:\\Users\\alex\\Pictures\\orders.PNG \x1b[201~"
        );
    }

    #[test]
    fn a_mention_pastes_every_file_in_order() {
        let mention = TypedAction::Mention {
            paths: vec![r"C:\x.txt".into(), r"C:\pic.png".into()],
        };
        assert_eq!(
            typed(&mention, None, false),
            b"\x1b[200~@C:\\x.txt \x1b[201~\x1b[200~C:\\pic.png \x1b[201~"
        );
    }

    #[test]
    fn a_mention_strips_control_characters_from_a_path() {
        let mention = TypedAction::Mention {
            paths: vec!["C:\\src\\no\u{1b}tes.txt".into()],
        };
        assert_eq!(
            typed(&mention, None, false),
            b"\x1b[200~@C:\\src\\notes.txt \x1b[201~"
        );
    }

    #[test]
    fn an_empty_mention_is_unsupported() {
        let none = TypedAction::Mention { paths: Vec::new() };
        assert_eq!(unsupported(&none, None, false), "no file");
        let blank = TypedAction::Mention {
            paths: vec!["".into()],
        };
        assert_eq!(unsupported(&blank, None, false), "no file");
        let controls_only = TypedAction::Mention {
            paths: vec!["\r\n".into()],
        };
        assert_eq!(unsupported(&controls_only, None, false), "no file");
    }

    #[test]
    fn transcript_is_a_lone_ctrl_o() {
        assert_eq!(typed(&TypedAction::Transcript, None, false), b"\x0f");
        assert_eq!(typed(&TypedAction::Transcript, None, true), b"\x0f");
    }

    #[test]
    fn interrupt_is_a_lone_escape() {
        assert_eq!(typed(&TypedAction::Interrupt, None, false), b"\x1b");
        assert_eq!(typed(&TypedAction::Interrupt, None, true), b"\x1b");
    }

    #[test]
    fn a_slash_command_gets_the_stash_when_a_draft_is_present() {
        let compact = TypedAction::Compact { focus: None };
        assert_eq!(typed(&compact, None, false), b"/compact\r");
        assert_eq!(typed(&compact, None, true), b"\x13/compact\r");
        let plan = TypedAction::Mode {
            mode: "plan".into(),
        };
        assert_eq!(typed(&plan, None, true), b"\x13/plan\r");
    }

    #[test]
    fn shift_tab_escape_and_draft_never_get_the_stash() {
        let mode = TypedAction::Mode {
            mode: "acceptEdits".into(),
        };
        assert_eq!(typed(&mode, Some("default"), true), b"\x1b[Z");
        let draft = TypedAction::Draft {
            text: "/not a command".into(),
        };
        assert_eq!(typed(&draft, None, true), b"/not a command");
        assert_eq!(typed(&TypedAction::Interrupt, None, true), b"\x1b");
    }

    #[test]
    fn clean_collapses_a_several_line_text() {
        assert_eq!(clean("  one\n\ntwo \r\n three  "), "one two three");
        assert_eq!(
            clean("line one\nline two\nline three"),
            "line one line two line three"
        );
        assert_eq!(clean("one  spaced   out"), "one spaced out");
        assert_eq!(clean("   \r\n  "), "");
        assert_eq!(clean("one line"), "one line");
    }

    #[test]
    fn unverified_actions_are_unsupported() {
        let actions = [
            TypedAction::Model {
                name: "opus".into(),
            },
            TypedAction::Effort {
                level: "high".into(),
            },
            TypedAction::RemoteControl { on: true },
            TypedAction::HandoffWrite,
        ];
        for action in actions {
            assert_eq!(
                unsupported(&action, None, false),
                "Den cannot do this yet; type the command in the session",
                "{action:?}"
            );
            assert_eq!(
                unsupported(&action, None, true),
                "Den cannot do this yet; type the command in the session",
                "{action:?}"
            );
        }
    }
}
