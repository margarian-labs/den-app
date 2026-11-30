//! Writes one allow-listed key into one Claude Code settings file, on the user's click: a parse
//! that refuses broken files, a timestamped backup of the exact old bytes in Den's own folder, a
//! temp file next to the target, a re-read just before the rename, and a record in `added.json`.

use std::io::{self, Write};
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

/// The keys Den may write, dotted for nested ones.
pub const ALLOWED: &[&str] = &[
    "autoCompactWindow",
    "idleCompaction",
    "cleanupPeriodDays",
    "autoContinueAtUsageLimit",
    "autoMemoryEnabled",
    "env.CLAUDE_CODE_SUBAGENT_MODEL",
    "outputStyle",
    "remoteControlAtStartup",
];

/// Where backups and the record of changes go.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Den {
    /// `%APPDATA%\Den\backups`.
    pub backups: PathBuf,
    /// `%APPDATA%\Den\added.json`.
    pub added: PathBuf,
}

/// Sets `key` to `value` in `target` (`null` removes it) and returns the backup's path; `None`
/// when the file did not exist, so there was nothing to back up.
pub fn write(target: &Path, key: &str, value: &Value, den: &Den) -> io::Result<Option<PathBuf>> {
    write_checked(target, key, value, den, &mut || {})
}

fn write_checked(
    target: &Path,
    key: &str,
    value: &Value,
    den: &Den,
    before_rename: &mut dyn FnMut(),
) -> io::Result<Option<PathBuf>> {
    let (backup, before) = write_through(target, key, value, Some(den), false, before_rename)?;
    record(
        den,
        target,
        key,
        before.as_ref(),
        value,
        backup.as_deref(),
        unix_ms(),
    )?;
    Ok(backup)
}

/// Sets `key` to `value` in `target` the way `write` does, without a backup or a record: the
/// uninstaller putting back what was there before Den wrote. `remove_if_empty` deletes a file
/// that this leaves as `{}` instead (the file Den created for that one key).
pub(crate) fn restore(
    target: &Path,
    key: &str,
    value: &Value,
    remove_if_empty: bool,
) -> io::Result<()> {
    write_through(target, key, value, None, remove_if_empty, &mut || {}).map(|_| ())
}

fn write_through(
    target: &Path,
    key: &str,
    value: &Value,
    den: Option<&Den>,
    remove_empty: bool,
    before_rename: &mut dyn FnMut(),
) -> io::Result<(Option<PathBuf>, Option<Value>)> {
    let mut attempt = 0;
    loop {
        attempt += 1;
        let TargetFile {
            mut object,
            bytes: old_bytes,
        } = read_target(target)?;
        let before = value_at(&object, key);
        set_key(&mut object, key, value)?;
        let remove = remove_empty && object.is_empty();
        let backup = match (&old_bytes, den) {
            (Some(old), Some(den)) => Some(write_backup(target, old, den)?),
            _ => None,
        };
        let temp = if remove {
            None
        } else {
            Some(write_temp(target, &object)?)
        };
        before_rename();
        let changed = match &old_bytes {
            Some(old) => std::fs::read(target).map_or(true, |bytes| bytes != *old),
            None => target.exists(),
        };
        if changed {
            if let Some(temp) = &temp {
                let _ = std::fs::remove_file(temp);
            }
            if attempt >= 2 {
                return Err(io::Error::other(format!(
                    "{} changed while Den was writing it; try again",
                    target.display()
                )));
            }
            continue;
        }
        match temp {
            Some(temp) => {
                if let Err(error) = std::fs::rename(&temp, target) {
                    let _ = std::fs::remove_file(&temp);
                    return Err(error);
                }
            }
            None => {
                if old_bytes.is_some() {
                    std::fs::remove_file(target)?;
                }
            }
        }
        break Ok((backup, before));
    }
}

fn unix_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0)
}

fn file_name(target: &Path) -> String {
    target
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// The target's parsed object and its exact bytes; no bytes when the file is missing.
struct TargetFile {
    object: Map<String, Value>,
    bytes: Option<Vec<u8>>,
}

fn read_target(target: &Path) -> io::Result<TargetFile> {
    let metadata = match std::fs::symlink_metadata(target) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Ok(TargetFile {
                object: Map::new(),
                bytes: None,
            });
        }
        Err(error) => return Err(error),
    };
    if metadata.file_type().is_symlink() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!(
                "{} is a symlink; Den will not write through it",
                target.display()
            ),
        ));
    }
    let bytes = std::fs::read(target)?;
    let value: Value = serde_json::from_slice(&bytes).map_err(|error| {
        io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("{} is not valid JSON: {error}", target.display()),
        )
    })?;
    let object = match value {
        Value::Object(object) => object,
        _ => {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("{} does not hold a JSON object", target.display()),
            ));
        }
    };
    Ok(TargetFile {
        object,
        bytes: Some(bytes),
    })
}

pub(crate) fn value_at(object: &Map<String, Value>, key: &str) -> Option<Value> {
    match key.split_once('.') {
        None => object.get(key).cloned(),
        Some((outer, inner)) => object
            .get(outer)
            .and_then(Value::as_object)
            .and_then(|nested| nested.get(inner))
            .cloned(),
    }
}

pub(crate) fn set_key(object: &mut Map<String, Value>, key: &str, value: &Value) -> io::Result<()> {
    match key.split_once('.') {
        None => {
            put(object, key, value);
            Ok(())
        }
        Some((outer, inner)) => match object
            .entry(outer.to_string())
            .or_insert_with(|| Value::Object(Map::new()))
        {
            Value::Object(nested) => {
                put(nested, inner, value);
                Ok(())
            }
            _ => Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("{outer} is not a JSON object, so {key} cannot be set"),
            )),
        },
    }
}

fn put(object: &mut Map<String, Value>, key: &str, value: &Value) {
    if value.is_null() {
        object.remove(key);
    } else {
        object.insert(key.to_string(), value.clone());
    }
}

/// Writes the old bytes to a fresh name under `den.backups`; never overwrites a backup.
fn write_backup(target: &Path, bytes: &[u8], den: &Den) -> io::Result<PathBuf> {
    std::fs::create_dir_all(&den.backups)?;
    let name = file_name(target);
    let millis = unix_ms();
    let mut index = 0u64;
    loop {
        let suffix = if index == 0 {
            String::new()
        } else {
            format!("-{index}")
        };
        let path = den.backups.join(format!("{name}.{millis}{suffix}.json"));
        if !path.exists() {
            std::fs::write(&path, bytes)?;
            return Ok(path);
        }
        index += 1;
    }
}

fn write_temp(target: &Path, object: &Map<String, Value>) -> io::Result<PathBuf> {
    let parent = target.parent().unwrap_or(Path::new(""));
    std::fs::create_dir_all(parent)?;
    let temp = parent.join(format!(
        ".{}.den-{}-{}.tmp",
        file_name(target),
        std::process::id(),
        unix_ms()
    ));
    let bytes = serde_json::to_string_pretty(object).map_err(io::Error::other)?;
    let mut file = std::fs::File::create(&temp)?;
    file.write_all(bytes.as_bytes())?;
    file.write_all(b"\n")?;
    file.flush()?;
    file.sync_all()?;
    Ok(temp)
}

/// Appends one entry for the change to `den.added`, through a temp file and a rename.
fn record(
    den: &Den,
    target: &Path,
    key: &str,
    before: Option<&Value>,
    value: &Value,
    backup: Option<&Path>,
    at: u64,
) -> io::Result<()> {
    let mut items = match std::fs::read(&den.added) {
        Ok(bytes) => match serde_json::from_slice::<Value>(&bytes) {
            Ok(Value::Array(items)) => items,
            Ok(_) => {
                return Err(not_recorded(
                    target,
                    den,
                    "it does not hold a JSON array".to_string(),
                ));
            }
            Err(error) => {
                return Err(not_recorded(
                    target,
                    den,
                    format!("it is not valid JSON: {error}"),
                ));
            }
        },
        Err(error) if error.kind() == io::ErrorKind::NotFound => Vec::new(),
        Err(error) => {
            return Err(not_recorded(
                target,
                den,
                format!("it could not be read: {error}"),
            ));
        }
    };
    items.push(serde_json::json!({
        "kind": "claudeSetting",
        "file": target.display().to_string(),
        "key": key,
        "before": before.cloned().unwrap_or(Value::Null),
        "after": value,
        "backup": backup.map(|path| path.display().to_string()),
        "at": at,
    }));
    write_json_atomic(&den.added, &Value::Array(items))
}

fn not_recorded(target: &Path, den: &Den, why: String) -> io::Error {
    io::Error::other(format!(
        "{} was changed but not recorded: {} {why}",
        target.display(),
        den.added.display()
    ))
}

fn write_json_atomic(path: &Path, value: &Value) -> io::Result<()> {
    let parent = path.parent().unwrap_or(Path::new(""));
    std::fs::create_dir_all(parent)?;
    let temp = parent.join(format!(
        ".{}.den-{}-{}.tmp",
        file_name(path),
        std::process::id(),
        unix_ms()
    ));
    let bytes = serde_json::to_string_pretty(value).map_err(io::Error::other)?;
    let mut file = std::fs::File::create(&temp)?;
    file.write_all(bytes.as_bytes())?;
    file.write_all(b"\n")?;
    file.sync_all()?;
    drop(file);
    match std::fs::rename(&temp, path) {
        Ok(()) => Ok(()),
        Err(error) => {
            let _ = std::fs::remove_file(&temp);
            Err(error)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> TempDir {
            let dir =
                std::env::temp_dir().join(format!("den-ccwrite-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            TempDir(dir)
        }

        fn den(&self) -> Den {
            Den {
                backups: self.0.join("backups"),
                added: self.0.join("added.json"),
            }
        }

        fn names(&self) -> Vec<String> {
            std::fs::read_dir(&self.0)
                .unwrap()
                .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
                .collect()
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn read_json(path: &Path) -> Value {
        serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
    }

    fn backups(tmp: &TempDir) -> Vec<PathBuf> {
        let mut paths: Vec<PathBuf> = std::fs::read_dir(tmp.0.join("backups"))
            .map(|entries| entries.map(|entry| entry.unwrap().path()).collect())
            .unwrap_or_default();
        paths.sort();
        paths
    }

    #[test]
    fn backup_holds_the_old_bytes_and_the_new_file_changes_one_key() {
        let tmp = TempDir::new("one-key");
        let target = tmp.0.join("settings.json");
        let old = b"{\n  \"outputStyle\": \"Explanatory\",\n  \"cleanupPeriodDays\": 30\n}\n";
        std::fs::write(&target, old).unwrap();

        let backup = write(&target, "cleanupPeriodDays", &json!(60), &tmp.den())
            .unwrap()
            .unwrap();

        assert_eq!(std::fs::read(&backup).unwrap(), old);
        let mut expected: Value = serde_json::from_slice(old).unwrap();
        expected["cleanupPeriodDays"] = json!(60);
        assert_eq!(read_json(&target), expected);
    }

    #[test]
    fn key_order_is_kept() {
        let tmp = TempDir::new("key-order");
        let target = tmp.0.join("settings.json");
        std::fs::write(&target, b"{\"b\":1,\"a\":2}").unwrap();

        write(&target, "c", &json!(3), &tmp.den()).unwrap();

        let text = std::fs::read_to_string(&target).unwrap();
        let b = text.find("\"b\"").unwrap();
        let a = text.find("\"a\"").unwrap();
        let c = text.find("\"c\"").unwrap();
        assert!(b < a && a < c, "order was {text}");
    }

    #[test]
    fn a_second_write_keeps_the_first_backup_and_makes_a_second() {
        let tmp = TempDir::new("two-writes");
        let target = tmp.0.join("settings.json");
        let old = b"{\"outputStyle\": \"Explanatory\"}";
        std::fs::write(&target, old).unwrap();

        let first = write(&target, "outputStyle", &json!("Simple"), &tmp.den())
            .unwrap()
            .unwrap();
        let after_first = std::fs::read(&target).unwrap();
        let second = write(&target, "outputStyle", &json!("Learning"), &tmp.den())
            .unwrap()
            .unwrap();

        assert_ne!(first, second);
        assert_eq!(std::fs::read(&first).unwrap(), old);
        assert_eq!(std::fs::read(&second).unwrap(), after_first);
        assert_eq!(backups(&tmp).len(), 2);
    }

    #[test]
    fn null_removes_the_key() {
        let tmp = TempDir::new("null-removes");
        let target = tmp.0.join("settings.json");
        std::fs::write(&target, b"{\"a\":1,\"b\":2}").unwrap();

        let backup = write(&target, "a", &Value::Null, &tmp.den())
            .unwrap()
            .unwrap();

        assert_eq!(read_json(&target), json!({ "b": 2 }));
        assert_eq!(std::fs::read(&backup).unwrap(), b"{\"a\":1,\"b\":2}");
    }

    #[test]
    fn nested_env_key_is_set_and_other_env_keys_kept() {
        let tmp = TempDir::new("env-set");
        let target = tmp.0.join("settings.json");
        std::fs::write(
            &target,
            b"{\"env\":{\"KEEP\":\"1\",\"CLAUDE_CODE_SUBAGENT_MODEL\":\"old\"}}",
        )
        .unwrap();

        write(
            &target,
            "env.CLAUDE_CODE_SUBAGENT_MODEL",
            &json!("claude-opus-4-6"),
            &tmp.den(),
        )
        .unwrap();

        assert_eq!(
            read_json(&target),
            json!({ "env": {
                "KEEP": "1",
                "CLAUDE_CODE_SUBAGENT_MODEL": "claude-opus-4-6"
            } })
        );
    }

    #[test]
    fn env_that_is_not_an_object_is_refused_and_the_file_is_unchanged() {
        let tmp = TempDir::new("env-refused");
        let target = tmp.0.join("settings.json");
        let old = b"{\"env\":\"oops\"}";
        std::fs::write(&target, old).unwrap();

        let error = write(
            &target,
            "env.CLAUDE_CODE_SUBAGENT_MODEL",
            &json!("model"),
            &tmp.den(),
        )
        .unwrap_err();

        assert_eq!(error.kind(), io::ErrorKind::InvalidInput);
        assert_eq!(std::fs::read(&target).unwrap(), old);
        assert!(backups(&tmp).is_empty());
    }

    #[test]
    fn broken_json_is_refused_and_nothing_changes() {
        let tmp = TempDir::new("broken-json");
        let target = tmp.0.join("settings.json");
        let old = b"{ not json";
        std::fs::write(&target, old).unwrap();

        let error = write(&target, "outputStyle", &json!("Simple"), &tmp.den()).unwrap_err();

        assert_eq!(error.kind(), io::ErrorKind::InvalidInput);
        assert!(error.to_string().contains("not valid JSON"));
        assert!(error.to_string().contains("settings.json"));
        assert_eq!(std::fs::read(&target).unwrap(), old);
        assert!(!tmp.den().backups.exists());
    }

    #[test]
    fn a_json_array_is_refused() {
        let tmp = TempDir::new("array-refused");
        let target = tmp.0.join("settings.json");
        std::fs::write(&target, b"[1,2]").unwrap();

        let error = write(&target, "outputStyle", &json!("Simple"), &tmp.den()).unwrap_err();

        assert_eq!(error.kind(), io::ErrorKind::InvalidInput);
        assert_eq!(std::fs::read(&target).unwrap(), b"[1,2]");
    }

    #[test]
    fn a_missing_file_in_a_missing_folder_is_created() {
        let tmp = TempDir::new("missing-file");
        let target = tmp.0.join("fresh").join("settings.json");

        let backup = write(&target, "cleanupPeriodDays", &json!(30), &tmp.den()).unwrap();

        assert_eq!(backup, None);
        assert_eq!(read_json(&target), json!({ "cleanupPeriodDays": 30 }));
        assert!(backups(&tmp).is_empty());
    }

    #[test]
    fn added_json_holds_two_entries_with_before_and_after() {
        let tmp = TempDir::new("added-two");
        let target = tmp.0.join("settings.json");
        std::fs::write(&target, b"{}").unwrap();

        let first = write(&target, "cleanupPeriodDays", &json!(30), &tmp.den())
            .unwrap()
            .unwrap();
        let second = write(&target, "cleanupPeriodDays", &json!(60), &tmp.den())
            .unwrap()
            .unwrap();

        let added = read_json(&tmp.0.join("added.json"));
        let items = added.as_array().unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0]["kind"], json!("claudeSetting"));
        assert_eq!(items[0]["file"], json!(target.display().to_string()));
        assert_eq!(items[0]["key"], json!("cleanupPeriodDays"));
        assert_eq!(items[0]["before"], Value::Null);
        assert_eq!(items[0]["after"], json!(30));
        assert_eq!(items[0]["backup"], json!(first.display().to_string()));
        assert_eq!(items[1]["before"], json!(30));
        assert_eq!(items[1]["after"], json!(60));
        assert_eq!(items[1]["backup"], json!(second.display().to_string()));
        assert!(items[1]["at"].is_u64());
    }

    #[test]
    fn one_change_during_the_write_is_handled() {
        let tmp = TempDir::new("changed-once");
        let target = tmp.0.join("settings.json");
        std::fs::write(&target, b"{\"a\":1}").unwrap();
        let den = tmp.den();
        let mut calls = 0;

        let backup = write_checked(&target, "b", &json!(2), &den, &mut || {
            calls += 1;
            if calls == 1 {
                std::fs::write(&target, b"{\"other\":9}").unwrap();
            }
        })
        .unwrap();

        assert!(backup.is_some());
        assert_eq!(read_json(&target), json!({ "other": 9, "b": 2 }));
        assert_eq!(backups(&tmp).len(), 2);
    }

    #[test]
    fn a_change_on_every_attempt_is_an_error() {
        let tmp = TempDir::new("changed-always");
        let target = tmp.0.join("settings.json");
        std::fs::write(&target, b"{\"a\":1}").unwrap();
        let den = tmp.den();
        let mut calls = 0;

        let error = write_checked(&target, "b", &json!(2), &den, &mut || {
            calls += 1;
            std::fs::write(&target, format!("{{\"busy\":{calls}}}")).unwrap();
        })
        .unwrap_err();

        assert_eq!(error.kind(), io::ErrorKind::Other);
        assert!(
            error
                .to_string()
                .contains("changed while Den was writing it")
        );
        assert_eq!(
            std::fs::read(&target).unwrap(),
            format!("{{\"busy\":{calls}}}").into_bytes()
        );
        assert!(
            tmp.names().iter().all(|name| !name.ends_with(".tmp")),
            "left behind {:?}",
            tmp.names()
        );
    }
}
