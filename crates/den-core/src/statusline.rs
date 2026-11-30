//! What Claude Code's status line input says about a session.

use serde_json::Value;

use crate::api::StatusLine;

const USAGE_KEYS: [&str; 4] = [
    "input_tokens",
    "output_tokens",
    "cache_creation_input_tokens",
    "cache_read_input_tokens",
];

/// Reads the fields Den shows out of the JSON Claude Code posts to the status line command.
pub fn parse(input: &Value) -> StatusLine {
    StatusLine {
        fast: None,
        model: string(&input["model"]["display_name"]),
        effort: string(&input["effort"]["level"]),
        context_limit: input["context_window"]["context_window_size"].as_u64(),
        context_tokens: usage(&input["context_window"]["current_usage"]),
        cost_usd: input["cost"]["total_cost_usd"].as_f64(),
        permission_mode: None,
        branch: None,
    }
}

fn string(value: &Value) -> Option<String> {
    value.as_str().map(str::to_string)
}

/// The sum of the usage counters. `None` unless `current_usage` is an object.
fn usage(current_usage: &Value) -> Option<u64> {
    let usage = current_usage.as_object()?;
    Some(
        USAGE_KEYS
            .iter()
            .map(|key| usage.get(*key).and_then(Value::as_u64).unwrap_or(0))
            .sum(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn every_field_parses() {
        let input = json!({
            "model": { "display_name": "Opus 5.5" },
            "effort": { "level": "xhigh" },
            "context_window": {
                "context_window_size": 1_000_000,
                "current_usage": {
                    "input_tokens": 1200,
                    "output_tokens": 300,
                    "cache_creation_input_tokens": 4000,
                    "cache_read_input_tokens": 80000
                }
            },
            "cost": { "total_cost_usd": 1.42 }
        });
        let status = parse(&input);
        assert_eq!(status.model.as_deref(), Some("Opus 5.5"));
        assert_eq!(status.effort.as_deref(), Some("xhigh"));
        assert_eq!(status.context_limit, Some(1_000_000));
        assert_eq!(status.context_tokens, Some(85_500));
        assert_eq!(status.cost_usd, Some(1.42));
        assert_eq!(status.permission_mode, None);
        assert_eq!(status.branch, None);
    }

    #[test]
    fn an_empty_input_gives_the_default() {
        assert_eq!(parse(&json!({})), StatusLine::default());
    }

    #[test]
    fn a_null_current_usage_gives_no_token_count() {
        let input = json!({
            "context_window": {
                "context_window_size": 1_000_000,
                "current_usage": null
            }
        });
        let status = parse(&input);
        assert_eq!(status.context_tokens, None);
        assert_eq!(status.context_limit, Some(1_000_000));
    }
}
