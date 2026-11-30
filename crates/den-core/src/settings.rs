//! Den's own options: lenient reading of `den.json` `options`, patches from the page, and what
//! they add to each new session's `--settings` and environment.

use serde::{Deserialize, Deserializer};
use serde_json::{Map, Value};

use crate::store::DenOptions;

/// Reads `options` so that one wrong value falls back to that field's default instead of failing
/// the whole file.
pub fn lenient_options<'de, D>(deserializer: D) -> Result<DenOptions, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Value::deserialize(deserializer)?;
    Ok(read(value))
}

/// The options in `value`, keeping every field that reads and defaulting the rest.
pub fn read(value: Value) -> DenOptions {
    let Value::Object(value) = value else {
        return DenOptions::default();
    };
    let Ok(Value::Object(default)) = serde_json::to_value(DenOptions::default()) else {
        return DenOptions::default();
    };
    let mut object = default.clone();
    for (key, new) in value {
        match (default.get(&key).cloned(), new) {
            (Some(Value::Object(old_inner)), Value::Object(new_inner)) => {
                let mut inner = old_inner;
                for (inner_key, inner_value) in new_inner {
                    let mut candidate = inner.clone();
                    candidate.insert(inner_key, inner_value);
                    if reads_with(&object, &key, &candidate) {
                        inner = candidate;
                    }
                }
                object.insert(key, Value::Object(inner));
            }
            (_, new) => {
                let mut candidate = object.clone();
                candidate.insert(key, new);
                if reads(&candidate) {
                    object = candidate;
                }
            }
        }
    }
    serde_json::from_value(Value::Object(object)).unwrap_or_default()
}

/// Whether `object` reads whole as `DenOptions`.
fn reads(object: &Map<String, Value>) -> bool {
    serde_json::from_value::<DenOptions>(Value::Object(object.clone())).is_ok()
}

/// Whether `object` reads whole as `DenOptions` with `key` holding `inner`.
fn reads_with(object: &Map<String, Value>, key: &str, inner: &Map<String, Value>) -> bool {
    let mut candidate = object.clone();
    candidate.insert(key.to_string(), Value::Object(inner.clone()));
    reads(&candidate)
}

/// `options` with `patch` merged in (objects merge key by key, anything else replaces).
pub fn apply_patch(options: &DenOptions, patch: &Value) -> DenOptions {
    let Ok(base) = serde_json::to_value(options) else {
        return options.clone();
    };
    read(merge(&base, patch))
}

/// `new` over `old`: two objects merge key by key, any other value (a `null` too) replaces.
fn merge(old: &Value, new: &Value) -> Value {
    match (old, new) {
        (Value::Object(old), Value::Object(new)) => {
            let mut merged = old.clone();
            for (key, value) in new {
                let next = match merged.get(key) {
                    Some(old) => merge(old, value),
                    None => value.clone(),
                };
                merged.insert(key.clone(), next);
            }
            Value::Object(merged)
        }
        (_, new) => new.clone(),
    }
}

/// Adds what the options ask of a new session to its `--settings` object (`tui`, `theme`, the
/// `env` key for the task list tools). Keys the user's own `--settings` already set are kept.
pub fn add_to_session_settings(options: &DenOptions, settings: &mut Map<String, Value>) {
    if options.terminal.fullscreen {
        set_once(settings, "tui", "fullscreen");
    }
    if let Some(theme) = &options.terminal.claude_theme {
        set_once(settings, "theme", theme);
    }
    if let Some(model) = &options.new_sessions.model {
        set_once(settings, "model", model);
    }
    if let Some(mode) = &options.new_sessions.permission_mode {
        set_nested_once(settings, "permissions", "defaultMode", mode);
    }
    if options.new_sessions.task_tools {
        set_nested_once(settings, "env", "CLAUDE_CODE_ENABLE_TODO_TOOLS", "1");
    }
}

/// Sets `key` only when the object does not have it yet.
fn set_once(settings: &mut Map<String, Value>, key: &str, value: &str) {
    settings
        .entry(key.to_string())
        .or_insert_with(|| Value::String(value.to_string()));
}

/// Sets `outer[inner]` when `outer` is missing (then created as an object) or an object without
/// `inner`; an `outer` of another kind, and an `inner` already there, are left alone.
fn set_nested_once(settings: &mut Map<String, Value>, outer: &str, inner: &str, value: &str) {
    if let Value::Object(object) = settings
        .entry(outer.to_string())
        .or_insert_with(|| Value::Object(Map::new()))
    {
        object
            .entry(inner.to_string())
            .or_insert_with(|| Value::String(value.to_string()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::notify::NotifyOptions;
    use crate::store::NewSessionOptions;

    fn settings_object(value: Value) -> Map<String, Value> {
        value.as_object().unwrap().clone()
    }

    #[test]
    fn a_wrong_sleep_minutes_keeps_the_fields_that_read() {
        let options = read(serde_json::json!({
            "sleepMinutes": "soon",
            "closeToTray": false,
            "newSessions": { "model": "haiku" },
        }));
        assert_eq!(options.sleep_minutes, 75);
        assert!(!options.close_to_tray);
        assert_eq!(options.new_sessions.model.as_deref(), Some("haiku"));
    }

    #[test]
    fn a_wrong_inner_value_keeps_its_neighbours() {
        let options = read(serde_json::json!({
            "newSessions": { "taskTools": "yes", "model": "haiku" },
        }));
        assert!(!options.new_sessions.task_tools);
        assert_eq!(options.new_sessions.model.as_deref(), Some("haiku"));
    }

    #[test]
    fn an_unknown_key_survives_a_round_trip() {
        let options = read(serde_json::json!({
            "futureOption": { "when": "later" },
            "unknownFlag": true,
        }));
        assert_eq!(
            options.extra.get("futureOption"),
            Some(&serde_json::json!({ "when": "later" }))
        );
        assert_eq!(
            options.extra.get("unknownFlag"),
            Some(&serde_json::json!(true))
        );
        let again = read(serde_json::to_value(&options).unwrap());
        assert_eq!(again, options);
    }

    #[test]
    fn a_patch_changes_only_the_key_it_names() {
        let expected = DenOptions {
            notify: NotifyOptions {
                done: false,
                ..NotifyOptions::default()
            },
            ..DenOptions::default()
        };
        let after = apply_patch(
            &DenOptions::default(),
            &serde_json::json!({ "notify": { "done": false } }),
        );
        assert_eq!(after, expected);
    }

    #[test]
    fn a_null_model_in_a_patch_clears_it() {
        let before = DenOptions {
            new_sessions: NewSessionOptions {
                model: Some("haiku".to_string()),
                ..NewSessionOptions::default()
            },
            ..DenOptions::default()
        };
        let after = apply_patch(
            &before,
            &serde_json::json!({ "newSessions": { "model": null } }),
        );
        assert_eq!(after, DenOptions::default());
    }

    #[test]
    fn the_defaults_add_only_the_fullscreen_tui() {
        let mut settings = Map::new();
        add_to_session_settings(&DenOptions::default(), &mut settings);
        assert_eq!(
            Value::Object(settings),
            serde_json::json!({ "tui": "fullscreen" })
        );
    }

    #[test]
    fn task_tools_add_the_env_key() {
        let options = DenOptions {
            new_sessions: NewSessionOptions {
                task_tools: true,
                ..NewSessionOptions::default()
            },
            ..DenOptions::default()
        };
        let mut settings = Map::new();
        add_to_session_settings(&options, &mut settings);
        assert_eq!(settings["env"]["CLAUDE_CODE_ENABLE_TODO_TOOLS"], "1");
    }

    #[test]
    fn an_existing_tui_is_kept() {
        let mut settings = settings_object(serde_json::json!({ "tui": "default" }));
        add_to_session_settings(&DenOptions::default(), &mut settings);
        assert_eq!(settings["tui"], "default");
    }

    #[test]
    fn a_permission_mode_joins_existing_permissions() {
        let options = DenOptions {
            new_sessions: NewSessionOptions {
                permission_mode: Some("acceptEdits".to_string()),
                ..NewSessionOptions::default()
            },
            ..DenOptions::default()
        };
        let mut settings =
            settings_object(serde_json::json!({ "permissions": { "allow": ["Bash"] } }));
        add_to_session_settings(&options, &mut settings);
        assert_eq!(settings["permissions"]["defaultMode"], "acceptEdits");
        assert_eq!(
            settings["permissions"]["allow"],
            serde_json::json!(["Bash"])
        );
    }
}
