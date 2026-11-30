//! The uninstaller: what Den changed in the user's Claude Code setup, undone per file and key, and
//! Den's own folder.

use std::collections::HashMap;
use std::io;
use std::path::Path;

use serde::Deserialize;
use serde_json::{Map, Value};

use crate::api::{AddedRow, UninstallFailure, UninstallInfo, UninstallResult};

/// The reason a row is left alone when its value is not the one Den wrote last.
const CHANGED: &str = "It changed after Den wrote it, so Den left it.";

/// The rows to show for the store in `dir`.
pub fn info(dir: &Path) -> io::Result<UninstallInfo> {
    let entries = read_entries(dir)?;
    let rows = entries
        .iter()
        .map(|entry| {
            let now = now_at(Path::new(&entry.file));
            let undoable = is_back(&now, &entry.key, &entry.first_before)
                || can_undo(&now, &entry.key, &entry.last_after);
            AddedRow {
                id: entry.id(),
                name: format!("{} in {}", entry.key, file_name(&entry.file)),
                detail: format!(
                    "Den set {} (it was {}). {}{}",
                    shown(&entry.last_after),
                    if entry.first_before.is_null() {
                        "not set".to_string()
                    } else {
                        shown(&entry.first_before)
                    },
                    entry.file,
                    if undoable {
                        String::new()
                    } else {
                        format!(" {CHANGED}")
                    }
                ),
                can_undo: undoable,
            }
        })
        .collect();
    Ok(UninstallInfo {
        rows,
        den_dir: dir.display().to_string(),
        den_bytes: dir_bytes(dir),
    })
}

/// Undoes the rows whose ids are in `undo`, keeps the rest, and removes Den's folder when asked
/// and nothing failed or was kept that needs its backups.
pub fn apply(dir: &Path, undo: &[String], remove_den_files: bool) -> io::Result<UninstallResult> {
    let entries = read_entries(dir)?;
    let mut undone = Vec::new();
    let mut kept = Vec::new();
    let mut failed = Vec::new();
    for entry in &entries {
        let id = entry.id();
        if !undo.contains(&id) {
            kept.push(id);
            continue;
        }
        let now = now_at(Path::new(&entry.file));
        if is_back(&now, &entry.key, &entry.first_before) {
            undone.push(id);
            continue;
        }
        if !can_undo(&now, &entry.key, &entry.last_after) {
            failed.push(UninstallFailure {
                id,
                reason: CHANGED.to_string(),
            });
            continue;
        }
        match crate::ccwrite::restore(
            Path::new(&entry.file),
            &entry.key,
            &entry.first_before,
            entry.created,
        ) {
            Ok(()) => undone.push(id),
            Err(error) => failed.push(UninstallFailure {
                id,
                reason: error.to_string(),
            }),
        }
    }
    let mut den_files_removed = false;
    if remove_den_files && failed.is_empty() && kept.is_empty() {
        den_files_removed = !dir.exists() || std::fs::remove_dir_all(dir).is_ok();
    }
    Ok(UninstallResult {
        undone,
        kept,
        failed,
        den_files_removed,
    })
}

/// One `added.json` item, as `ccwrite::record` writes it.
#[derive(Deserialize)]
struct Item {
    file: String,
    key: String,
    before: Value,
    after: Value,
    #[serde(default)]
    backup: Option<String>,
}

/// One (file, key) folded from its items: the value from before Den's first write, the value after
/// its last, and whether Den created the file.
struct Entry {
    file: String,
    key: String,
    first_before: Value,
    last_after: Value,
    created: bool,
}

impl Entry {
    fn id(&self) -> String {
        format!("{}#{}", self.file, self.key)
    }
}

/// Reads and folds `<dir>/added.json`; a missing file gives no rows, a broken one an error.
fn read_entries(dir: &Path) -> io::Result<Vec<Entry>> {
    let path = dir.join("added.json");
    let bytes = match std::fs::read(&path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let items: Vec<Item> = serde_json::from_slice(&bytes).map_err(|error| {
        io::Error::new(
            io::ErrorKind::InvalidData,
            format!("{} is not usable: {error}", path.display()),
        )
    })?;
    Ok(fold(items))
}

fn fold(items: Vec<Item>) -> Vec<Entry> {
    let mut entries: Vec<Entry> = Vec::new();
    let mut index: HashMap<(String, String), usize> = HashMap::new();
    for item in items {
        let pair = (item.file.clone(), item.key.clone());
        if let Some(&position) = index.get(&pair) {
            entries[position].last_after = item.after;
            continue;
        }
        index.insert(pair, entries.len());
        entries.push(Entry {
            file: item.file,
            key: item.key,
            first_before: item.before,
            last_after: item.after,
            created: item.backup.is_none(),
        });
    }
    entries
}

/// What the file at a path holds now.
enum Now {
    Missing,
    Broken,
    Object(Map<String, Value>),
}

fn now_at(path: &Path) -> Now {
    match std::fs::read(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Now::Missing,
        Err(_) => Now::Broken,
        Ok(bytes) => match serde_json::from_slice::<Value>(&bytes) {
            Ok(Value::Object(object)) => Now::Object(object),
            _ => Now::Broken,
        },
    }
}

/// The value at a dotted key; a missing file counts as `null`, an unreadable one as unknown.
fn value_now(now: &Now, key: &str) -> Option<Value> {
    match now {
        Now::Object(object) => Some(crate::ccwrite::value_at(object, key).unwrap_or(Value::Null)),
        Now::Missing => Some(Value::Null),
        Now::Broken => None,
    }
}

/// The value is the one it had before Den's first write: undone already, by an earlier pass or by hand.
fn is_back(now: &Now, key: &str, first_before: &Value) -> bool {
    value_now(now, key).is_some_and(|value| value == *first_before)
}

fn can_undo(now: &Now, key: &str, last_after: &Value) -> bool {
    matches!(now, Now::Object(_)) && value_now(now, key).is_some_and(|value| value == *last_after)
}

fn file_name(file: &str) -> String {
    Path::new(file)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| file.to_string())
}

/// A value as the row's text: strings without quotes, anything else as compact JSON.
fn shown(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        other => serde_json::to_string(other).unwrap_or_else(|_| "null".to_string()),
    }
}

/// The total size of the files under `dir`, recursive; files that cannot be read are ignored.
fn dir_bytes(dir: &Path) -> u64 {
    let mut total = 0;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(path) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&path) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                stack.push(entry.path());
            } else if kind.is_file()
                && let Ok(metadata) = entry.metadata()
            {
                total += metadata.len();
            }
        }
    }
    total
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU32, Ordering};

    static NEXT_DIR: AtomicU32 = AtomicU32::new(0);

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> TempDir {
            let dir = std::env::temp_dir().join(format!(
                "den-core-uninstall-{}-{}",
                std::process::id(),
                NEXT_DIR.fetch_add(1, Ordering::SeqCst)
            ));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            TempDir(dir)
        }

        fn den(&self) -> PathBuf {
            let dir = self.0.join("den");
            std::fs::create_dir_all(&dir).unwrap();
            dir
        }

        fn file(&self, name: &str, contents: &[u8]) -> PathBuf {
            let path = self.0.join(name);
            std::fs::write(&path, contents).unwrap();
            path
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn record(file: &Path, key: &str, before: Value, after: Value, backup: Option<&str>) -> Value {
        json!({
            "kind": "claudeSetting",
            "file": file.display().to_string(),
            "key": key,
            "before": before,
            "after": after,
            "backup": backup,
            "at": 1_700_000_000_000u64,
        })
    }

    fn write_added(dir: &Path, items: &[Value]) {
        std::fs::write(
            dir.join("added.json"),
            serde_json::to_string(&Value::Array(items.to_vec())).unwrap(),
        )
        .unwrap();
    }

    fn read_json(path: &Path) -> Value {
        serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
    }

    #[test]
    fn two_writes_fold_to_one_row_and_undo_removes_the_key() {
        let tmp = TempDir::new();
        let den = tmp.den();
        let settings = tmp.file(
            "settings.json",
            br#"{"outputStyle": "Explanatory", "cleanupPeriodDays": 60}"#,
        );
        write_added(
            &den,
            &[
                record(&settings, "cleanupPeriodDays", Value::Null, json!(30), None),
                record(
                    &settings,
                    "cleanupPeriodDays",
                    json!(30),
                    json!(60),
                    Some("b"),
                ),
            ],
        );

        let info = info(&den).unwrap();
        assert_eq!(info.rows.len(), 1);
        let row = &info.rows[0];
        assert_eq!(row.id, format!("{}#cleanupPeriodDays", settings.display()));
        assert_eq!(row.name, "cleanupPeriodDays in settings.json");
        assert_eq!(
            row.detail,
            format!("Den set 60 (it was not set). {}", settings.display())
        );
        assert!(row.can_undo);
        assert_eq!(info.den_dir, den.display().to_string());
        assert!(info.den_bytes > 0);

        let result = apply(&den, std::slice::from_ref(&row.id), false).unwrap();
        assert_eq!(result.undone, vec![row.id.clone()]);
        assert!(result.kept.is_empty());
        assert!(result.failed.is_empty());
        assert!(!result.den_files_removed);
        assert_eq!(
            read_json(&settings),
            json!({ "outputStyle": "Explanatory" })
        );
    }

    #[test]
    fn a_users_change_is_not_undone() {
        let tmp = TempDir::new();
        let den = tmp.den();
        let settings = tmp.file("settings.json", br#"{"cleanupPeriodDays": 45}"#);
        write_added(
            &den,
            &[record(
                &settings,
                "cleanupPeriodDays",
                Value::Null,
                json!(60),
                None,
            )],
        );

        let info = info(&den).unwrap();
        assert_eq!(info.rows.len(), 1);
        assert!(!info.rows[0].can_undo);
        assert!(info.rows[0].detail.ends_with(CHANGED));

        let before = std::fs::read(&settings).unwrap();
        let result = apply(&den, std::slice::from_ref(&info.rows[0].id), false).unwrap();
        assert!(result.undone.is_empty());
        assert!(result.kept.is_empty());
        assert_eq!(result.failed.len(), 1);
        assert_eq!(
            result.failed[0].reason,
            "It changed after Den wrote it, so Den left it."
        );
        assert_eq!(std::fs::read(&settings).unwrap(), before);
    }

    #[test]
    fn a_created_file_is_removed_when_empty_and_kept_with_other_keys() {
        let tmp = TempDir::new();
        let den = tmp.den();
        let fresh = tmp.file("fresh.json", br#"{"cleanupPeriodDays": 60}"#);
        let shared = tmp.file("shared.json", br#"{"other": 1, "cleanupPeriodDays": 60}"#);
        write_added(
            &den,
            &[
                record(&fresh, "cleanupPeriodDays", Value::Null, json!(60), None),
                record(&shared, "cleanupPeriodDays", Value::Null, json!(60), None),
            ],
        );

        let info = info(&den).unwrap();
        let ids: Vec<String> = info.rows.iter().map(|row| row.id.clone()).collect();
        let result = apply(&den, &ids, false).unwrap();
        assert_eq!(result.undone, ids);
        assert!(!fresh.exists());
        assert_eq!(read_json(&shared), json!({ "other": 1 }));
    }

    #[test]
    fn a_dotted_key_is_undone() {
        let tmp = TempDir::new();
        let den = tmp.den();
        let settings = tmp.file(
            "settings.json",
            br#"{"permissions": {"defaultMode": "acceptEdits", "allow": ["Read"]}}"#,
        );
        write_added(
            &den,
            &[record(
                &settings,
                "permissions.defaultMode",
                json!("plan"),
                json!("acceptEdits"),
                Some("b"),
            )],
        );

        let info = info(&den).unwrap();
        assert_eq!(
            info.rows[0].name,
            "permissions.defaultMode in settings.json"
        );
        assert_eq!(
            info.rows[0].detail,
            format!("Den set acceptEdits (it was plan). {}", settings.display())
        );
        assert!(info.rows[0].can_undo);

        let result = apply(&den, std::slice::from_ref(&info.rows[0].id), false).unwrap();
        assert_eq!(result.undone.len(), 1);
        assert_eq!(
            read_json(&settings),
            json!({ "permissions": { "defaultMode": "plan", "allow": ["Read"] } })
        );
    }

    #[test]
    fn kept_rows_stay_and_den_files_go_only_when_all_is_done() {
        let tmp = TempDir::new();
        let den = tmp.den();
        let first = tmp.file("first.json", br#"{"cleanupPeriodDays": 60}"#);
        let second = tmp.file(
            "second.json",
            br#"{"outputStyle": "Simple", "cleanupPeriodDays": 60}"#,
        );
        write_added(
            &den,
            &[
                record(&first, "cleanupPeriodDays", json!(30), json!(60), Some("b")),
                record(
                    &second,
                    "cleanupPeriodDays",
                    json!(30),
                    json!(60),
                    Some("b2"),
                ),
            ],
        );

        let info = info(&den).unwrap();
        let ids: Vec<String> = info.rows.iter().map(|row| row.id.clone()).collect();
        assert_eq!(ids.len(), 2);
        let result = apply(&den, &[ids[0].clone()], true).unwrap();
        assert_eq!(result.undone, vec![ids[0].clone()]);
        assert_eq!(result.kept, vec![ids[1].clone()]);
        assert!(result.failed.is_empty());
        assert!(!result.den_files_removed);
        assert!(den.join("added.json").exists());
        assert_eq!(read_json(&first), json!({ "cleanupPeriodDays": 30 }));
        assert_eq!(
            read_json(&second),
            json!({ "outputStyle": "Simple", "cleanupPeriodDays": 60 })
        );

        let result = apply(&den, &ids, true).unwrap();
        assert_eq!(result.undone.len(), 2);
        assert!(result.kept.is_empty());
        assert!(result.failed.is_empty());
        assert!(result.den_files_removed);
        assert!(!den.exists());
        assert_eq!(
            read_json(&second),
            json!({ "outputStyle": "Simple", "cleanupPeriodDays": 30 })
        );
    }

    #[test]
    fn a_second_apply_changes_nothing() {
        let tmp = TempDir::new();
        let den = tmp.den();
        let settings = tmp.file(
            "settings.json",
            br#"{"b": 1, "a": 2, "cleanupPeriodDays": 60}"#,
        );
        let fresh = tmp.file("fresh.json", br#"{"cleanupPeriodDays": 60}"#);
        write_added(
            &den,
            &[
                record(
                    &settings,
                    "cleanupPeriodDays",
                    json!(30),
                    json!(60),
                    Some("b"),
                ),
                record(&fresh, "cleanupPeriodDays", Value::Null, json!(60), None),
            ],
        );

        let info = info(&den).unwrap();
        let ids: Vec<String> = info.rows.iter().map(|row| row.id.clone()).collect();
        let first = apply(&den, &ids, false).unwrap();
        assert_eq!(first.undone, ids);
        let settings_bytes = std::fs::read(&settings).unwrap();
        let added_bytes = std::fs::read(den.join("added.json")).unwrap();

        assert!(
            super::info(&den)
                .unwrap()
                .rows
                .iter()
                .all(|row| row.can_undo)
        );
        let second = apply(&den, &ids, false).unwrap();
        assert_eq!(second.undone, ids);
        assert!(second.kept.is_empty());
        assert!(second.failed.is_empty());
        assert!(!second.den_files_removed);
        assert_eq!(std::fs::read(&settings).unwrap(), settings_bytes);
        assert_eq!(std::fs::read(den.join("added.json")).unwrap(), added_bytes);
        assert!(!fresh.exists());
    }

    #[test]
    fn a_broken_added_json_is_an_error_and_kept_as_is() {
        let tmp = TempDir::new();
        let den = tmp.den();
        let broken = b"{ not a list".to_vec();
        std::fs::write(den.join("added.json"), &broken).unwrap();

        let error = info(&den).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::InvalidData);
        let error = apply(&den, &["x".to_string()], false).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::InvalidData);
        assert_eq!(std::fs::read(den.join("added.json")).unwrap(), broken);
    }

    #[test]
    fn the_order_of_the_other_keys_is_kept() {
        let tmp = TempDir::new();
        let den = tmp.den();
        let settings = tmp.file("settings.json", br#"{"b": 1, "a": 2, "c": 3}"#);
        write_added(&den, &[record(&settings, "c", Value::Null, json!(3), None)]);

        let info = info(&den).unwrap();
        let result = apply(&den, std::slice::from_ref(&info.rows[0].id), false).unwrap();
        assert_eq!(result.undone.len(), 1);
        assert_eq!(read_json(&settings), json!({ "b": 1, "a": 2 }));
        let text = std::fs::read_to_string(&settings).unwrap();
        let b = text.find("\"b\"").unwrap();
        let a = text.find("\"a\"").unwrap();
        assert!(b < a, "order was {text}");
    }

    #[test]
    fn rows_keep_the_order_of_their_first_item() {
        let tmp = TempDir::new();
        let den = tmp.den();
        let settings = tmp.file(
            "settings.json",
            br#"{"outputStyle": "Simple", "cleanupPeriodDays": 60}"#,
        );
        write_added(
            &den,
            &[
                record(
                    &settings,
                    "cleanupPeriodDays",
                    json!(30),
                    json!(60),
                    Some("b"),
                ),
                record(
                    &settings,
                    "outputStyle",
                    json!("Explanatory"),
                    json!("Simple"),
                    Some("b2"),
                ),
            ],
        );

        let info = info(&den).unwrap();
        let keys: Vec<&str> = info
            .rows
            .iter()
            .map(|row| row.name.split(' ').next().unwrap_or(""))
            .collect();
        assert_eq!(keys, vec!["cleanupPeriodDays", "outputStyle"]);
    }
}
