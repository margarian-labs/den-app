//! Facts from a session's transcript file: size, last title, Markdown export.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// How much of a large transcript Den reads to find its title.
const TAIL_BYTES: u64 = 2 * 1024 * 1024;

/// What Den reads from a transcript without loading all of it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Facts {
    pub bytes: u64,
    pub title: Option<String>,
}

/// The size of the transcript at `path` and its last custom title or summary.
pub fn facts(path: &Path) -> std::io::Result<Facts> {
    let bytes = std::fs::metadata(path)?.len();
    let title = title_of(path, bytes)?;
    Ok(Facts { bytes, title })
}

/// The last `custom-title` line's `customTitle`, else the last `summary` line's `summary`.
fn title_of(path: &Path, bytes: u64) -> std::io::Result<Option<String>> {
    let text = tail(path, bytes)?;
    let mut custom = None;
    let mut summary = None;
    for line in text.lines() {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        match value.get("type").and_then(|kind| kind.as_str()) {
            Some("custom-title") => {
                if let Some(title) = value.get("customTitle").and_then(|title| title.as_str()) {
                    custom = Some(title.to_string());
                }
            }
            Some("summary") => {
                if let Some(title) = value.get("summary").and_then(|title| title.as_str()) {
                    summary = Some(title.to_string());
                }
            }
            _ => {}
        }
    }
    Ok(custom.or(summary))
}

/// The last `TAIL_BYTES` bytes of the file as text. When the window starts mid-line, that first
/// partial line is dropped.
fn tail(path: &Path, bytes: u64) -> std::io::Result<String> {
    let mut file = File::open(path)?;
    let start = bytes.saturating_sub(TAIL_BYTES);
    let mut at_line_start = true;
    if start > 0 {
        file.seek(SeekFrom::Start(start - 1))?;
        let mut previous = [0u8; 1];
        file.read_exact(&mut previous)?;
        at_line_start = previous[0] == b'\n';
    }
    file.seek(SeekFrom::Start(start))?;
    let mut buffer = Vec::new();
    file.read_to_end(&mut buffer)?;
    let mut text = String::from_utf8_lossy(&buffer).into_owned();
    if !at_line_start {
        text = match text.split_once('\n') {
            Some((_, rest)) => rest.to_string(),
            None => String::new(),
        };
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn fixture(name: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("tests")
            .join("fixtures")
            .join("transcripts")
            .join(name)
    }

    fn temp_file(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "den-core-transcripts-{}-{name}",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&path);
        path
    }

    /// `before` plus filler past 2 MiB plus `after`; `before` sits outside the read window.
    fn big_transcript(before: &str, after: &str) -> String {
        let mut text = String::from(before);
        while text.len() < 2 * 1024 * 1024 + 64 * 1024 {
            text.push_str("{\"type\":\"user\",\"message\":\"filler\"}\n");
        }
        text.push_str(after);
        text
    }

    #[test]
    fn a_file_with_both_kinds_takes_the_last_custom_title() {
        let path = fixture("both-kinds.jsonl");
        let result = facts(&path).unwrap();
        assert_eq!(result.bytes, std::fs::metadata(&path).unwrap().len());
        assert_eq!(result.title.as_deref(), Some("Orders CSV export"));
    }

    #[test]
    fn a_file_with_only_summaries_takes_the_last_summary() {
        let path = fixture("summaries-only.jsonl");
        let result = facts(&path).unwrap();
        assert_eq!(result.title.as_deref(), Some("Newer orders work"));
    }

    #[test]
    fn a_file_without_titles_has_no_title() {
        let path = fixture("no-titles.jsonl");
        let result = facts(&path).unwrap();
        assert_eq!(result.bytes, std::fs::metadata(&path).unwrap().len());
        assert_eq!(result.title, None);
    }

    #[test]
    fn a_missing_file_fails() {
        assert!(facts(&temp_file("missing.jsonl")).is_err());
    }

    #[test]
    fn a_large_file_reads_only_its_last_two_mib() {
        let path = temp_file("large-old.jsonl");
        let text = big_transcript("{\"type\":\"summary\",\"summary\":\"Old title\"}\n", "");
        std::fs::write(&path, &text).unwrap();
        let result = facts(&path);
        let _ = std::fs::remove_file(&path);
        let result = result.unwrap();
        assert_eq!(result.bytes, text.len() as u64);
        assert_eq!(result.title, None);
    }

    #[test]
    fn a_large_file_still_finds_the_title_at_its_end() {
        let path = temp_file("large-tail.jsonl");
        let text = big_transcript(
            "",
            "{\"type\":\"custom-title\",\"customTitle\":\"Tail title\"}\n",
        );
        std::fs::write(&path, &text).unwrap();
        let result = facts(&path);
        let _ = std::fs::remove_file(&path);
        let result = result.unwrap();
        assert_eq!(result.bytes, text.len() as u64);
        assert_eq!(result.title.as_deref(), Some("Tail title"));
    }
}
