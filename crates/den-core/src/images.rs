//! The pictures in a session's transcript, in Claude Code's order.

use std::fs::File;
use std::io::{BufRead, BufReader};
use std::ops::ControlFlow;
use std::path::Path;

use serde_json::Value;

use crate::api::ImageInfo;

/// Refuse a picture whose base64 text alone is longer than this.
const MAX_DATA: usize = 14_000_000;

/// Every picture the user gave in the transcript at `path`, in Claude Code's order, from 1. A
/// picture's `source` is its own message's `[Image: source: <path>]` text, matched to that
/// message's pictures in order.
pub fn list(transcript: &Path) -> std::io::Result<Vec<ImageInfo>> {
    let mut infos = Vec::new();
    scan(transcript, |index, picture| {
        infos.push(ImageInfo {
            index,
            media_type: picture.media_type.to_string(),
            source: picture.source.map(str::to_string),
        });
        ControlFlow::Continue(())
    })?;
    Ok(infos)
}

/// The picture at `index` (from 1) as a `data:` URL. `NotFound` when the transcript has fewer
/// pictures than `index`.
pub fn data_url(transcript: &Path, index: u32) -> std::io::Result<String> {
    let mut found = None;
    scan(transcript, |at, picture| {
        if at != index {
            return ControlFlow::Continue(());
        }
        found = Some((picture.media_type.to_string(), picture.data.to_string()));
        ControlFlow::Break(())
    })?;
    let Some((media_type, data)) = found else {
        return Err(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            format!("the transcript has no picture {index}"),
        ));
    };
    if data.len() > MAX_DATA {
        return Err(std::io::Error::other("the picture is larger than 10 MB"));
    }
    if !media_type.starts_with("image/") {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!("{media_type} is not a picture"),
        ));
    }
    Ok(format!("data:{media_type};base64,{data}"))
}

/// One picture: its media type, its base64 text, and the path its message names for it.
struct Picture<'a> {
    media_type: &'a str,
    data: &'a str,
    source: Option<&'a str>,
}

/// Calls `visit` for every picture the user gave, with its place among them (from 1). Stops when
/// `visit` breaks; reads the file one line at a time.
fn scan(
    transcript: &Path,
    mut visit: impl FnMut(u32, Picture<'_>) -> ControlFlow<()>,
) -> std::io::Result<()> {
    let reader = BufReader::new(File::open(transcript)?);
    let mut index = 0u32;
    for line in reader.lines() {
        let line = line?;
        let Ok(value) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if value.get("type").and_then(Value::as_str) != Some("user") {
            continue;
        }
        let Some(content) = message_content(&value) else {
            continue;
        };
        let sources = source_paths(content);
        let mut seen = 0;
        for block in content {
            let Some((media_type, data)) = image_source(block) else {
                continue;
            };
            index += 1;
            let source = sources.get(seen).map(String::as_str);
            seen += 1;
            if visit(
                index,
                Picture {
                    media_type,
                    data,
                    source,
                },
            )
            .is_break()
            {
                return Ok(());
            }
        }
    }
    Ok(())
}

/// The `message.content` array of a transcript line, when it is one.
fn message_content(value: &Value) -> Option<&[Value]> {
    value
        .get("message")?
        .get("content")?
        .as_array()
        .map(Vec::as_slice)
}

/// The paths named by a message's `[Image: source: <path>]` texts, in order.
fn source_paths(content: &[Value]) -> Vec<String> {
    content
        .iter()
        .filter_map(|block| source_path(block.get("text")?.as_str()?))
        .collect()
}

/// The `<path>` of a `[Image: source: <path>]` text.
fn source_path(text: &str) -> Option<String> {
    let rest = text.trim().strip_prefix("[Image: source: ")?;
    let path = rest.strip_suffix(']')?;
    Some(path.to_string())
}

/// The media type and base64 text of a picture block.
fn image_source(block: &Value) -> Option<(&str, &str)> {
    if block.get("type").and_then(Value::as_str) != Some("image") {
        return None;
    }
    let source = block.get("source")?;
    if source.get("type").and_then(Value::as_str) != Some("base64") {
        return None;
    }
    Some((
        source.get("media_type").and_then(Value::as_str)?,
        source.get("data").and_then(Value::as_str)?,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn fixture(name: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("tests")
            .join("fixtures")
            .join("images")
            .join(name)
    }

    #[test]
    fn the_list_numbers_the_pictures_and_names_their_sources() {
        let infos = list(&fixture("two-messages.jsonl")).unwrap();
        assert_eq!(infos.len(), 3);
        assert_eq!(
            infos
                .iter()
                .map(|info| (info.index, info.media_type.as_str(), info.source.as_deref()))
                .collect::<Vec<_>>(),
            vec![
                (1, "image/png", Some(r"C:\Users\alex\Pictures\orders.png")),
                (2, "image/png", None),
                (3, "image/png", None),
            ]
        );
    }

    #[test]
    fn the_second_picture_is_a_png_data_url() {
        let url = data_url(&fixture("two-messages.jsonl"), 2).unwrap();
        assert!(url.starts_with("data:image/png;base64,"), "{url}");
    }

    #[test]
    fn an_index_past_the_pictures_is_not_found() {
        let error = data_url(&fixture("two-messages.jsonl"), 9).unwrap_err();
        assert_eq!(error.kind(), std::io::ErrorKind::NotFound);
    }

    #[test]
    fn an_empty_file_has_no_pictures() {
        let path = std::env::temp_dir().join(format!(
            "den-core-images-{}-empty.jsonl",
            std::process::id()
        ));
        std::fs::write(&path, "").unwrap();
        let infos = list(&path);
        let _ = std::fs::remove_file(&path);
        assert_eq!(infos.unwrap(), Vec::new());
    }
}
