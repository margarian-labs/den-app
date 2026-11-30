//! The hand-off: the folder and start line in a Stop message, and the hand-off question. Pure.

use crate::api::Handoff;

/// The last line of `message` that hands off, or `None`. A hand-off line reads
/// `continue <job> from <path>` and its `<path>` names a `HANDOFF.md` file; the line may sit in
/// backticks or a code block and the path may use `\` or `/`.
pub fn start_line(message: &str) -> Option<Handoff> {
    message.lines().rev().find_map(parse_line)
}

fn parse_line(raw: &str) -> Option<Handoff> {
    let line = raw.trim_matches(|c: char| c.is_whitespace() || c == '`');
    let rest = line.strip_prefix("continue ")?;
    let (job, path) = rest.split_once(" from ")?;
    if job.is_empty() {
        return None;
    }
    Some(Handoff {
        folder: strip_handoff(path)?.to_string(),
        start_line: line.to_string(),
    })
}

/// `path` without its final `HANDOFF.md` (any case) and its separator.
fn strip_handoff(path: &str) -> Option<&str> {
    let bytes = path.as_bytes();
    if bytes.len() < "HANDOFF.md".len() {
        return None;
    }
    let (head, name) = bytes.split_at(bytes.len() - "HANDOFF.md".len());
    if !name.eq_ignore_ascii_case(b"HANDOFF.md") {
        return None;
    }
    match head.last().copied() {
        Some(b'\\' | b'/') => path.get(..head.len() - 1),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LINE: &str =
        r"continue csv-export from C:\Users\alex\.claude\handoffs\2026-11-29-csv-export\HANDOFF.md";
    const FOLDER: &str = r"C:\Users\alex\.claude\handoffs\2026-11-29-csv-export";

    fn handoff(folder: &str, start_line: &str) -> Handoff {
        Handoff {
            folder: folder.to_string(),
            start_line: start_line.to_string(),
        }
    }

    #[test]
    fn a_plain_line_gives_the_folder_and_the_line() {
        assert_eq!(start_line(LINE), Some(handoff(FOLDER, LINE)));
    }

    #[test]
    fn backticks_are_trimmed() {
        let message = format!("All done.\n`{LINE}`\n");
        assert_eq!(start_line(&message), Some(handoff(FOLDER, LINE)));
    }

    #[test]
    fn a_fenced_block_gives_the_line() {
        let message = format!("The next part:\n\n```\n{LINE}\n```\n");
        assert_eq!(start_line(&message), Some(handoff(FOLDER, LINE)));
    }

    #[test]
    fn forward_slashes_keep_the_folder() {
        let line = "continue csv-export from C:/Users/alex/.claude/handoffs/2026-11-29-csv-export/HANDOFF.md";
        assert_eq!(
            start_line(line),
            Some(handoff(
                "C:/Users/alex/.claude/handoffs/2026-11-29-csv-export",
                line
            ))
        );
    }

    #[test]
    fn an_upper_case_file_name_matches() {
        let line = r"continue csv-export from C:\Users\alex\.claude\handoffs\2026-11-29-csv-export\handoff.md";
        assert_eq!(start_line(line), Some(handoff(FOLDER, line)));
    }

    #[test]
    fn a_path_containing_from_still_matches() {
        let line = r"continue csv-export from C:\notes from 2026-11-29\HANDOFF.md";
        assert_eq!(
            start_line(line),
            Some(handoff(r"C:\notes from 2026-11-29", line))
        );
    }

    #[test]
    fn the_last_candidate_wins() {
        let message = concat!(
            r"continue one from C:\tmp\one\HANDOFF.md",
            "\n",
            "notes about the first hand-off\n",
            r"continue two from C:\tmp\two\HANDOFF.md",
        );
        assert_eq!(
            start_line(message),
            Some(handoff(
                r"C:\tmp\two",
                r"continue two from C:\tmp\two\HANDOFF.md"
            ))
        );
    }

    #[test]
    fn a_line_that_ends_in_another_file_does_not_match() {
        let line = r"continue csv-export from C:\Users\alex\.claude\handoffs\2026-11-29-csv-export\NOTES.md";
        assert_eq!(start_line(line), None);
        assert_eq!(start_line("continue csv-export from HANDOFF.md"), None);
    }

    #[test]
    fn no_handoff_line_gives_nothing() {
        assert_eq!(start_line("The build is clean. Nothing else to do."), None);
        assert_eq!(
            start_line("Do not continue csv-export from C:\\x\\HANDOFF.md"),
            None
        );
    }

    #[test]
    fn an_empty_message_gives_nothing() {
        assert_eq!(start_line(""), None);
    }
}
