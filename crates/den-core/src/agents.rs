//! Agent rows from the Agent tool hooks and `SubagentStart` / `SubagentStop`. Pure.

use std::collections::HashMap;

use serde_json::Value;

use crate::api::AgentRow;

/// The sub-agents and background tasks of one session, in start order.
#[derive(Default)]
pub struct Agents {
    rows: Vec<AgentRow>,
    /// The agent id Claude Code gave an async sub-agent, by tool use id.
    agents: HashMap<String, String>,
}

impl Agents {
    pub fn new() -> Agents {
        Agents::default()
    }

    /// Folds one hook message in. True when a row was added or changed.
    pub fn apply(&mut self, event: &str, body: &Value, now_ms: u64) -> bool {
        match event {
            "PreToolUse" => self.on_pre_tool_use(body, now_ms),
            "PostToolUse" => self.on_post_tool_use(body, now_ms),
            "Stop" => self.on_stop(body, now_ms),
            "UserPromptSubmit" => self.on_user_prompt(body, now_ms),
            "SubagentStart" => self.on_subagent_start(body, now_ms),
            "SubagentStop" => self.on_subagent_stop(body, now_ms),
            _ => false,
        }
    }

    /// The rows, in start order.
    pub fn rows(&self) -> &[AgentRow] {
        &self.rows
    }

    fn on_pre_tool_use(&mut self, body: &Value, now_ms: u64) -> bool {
        let Some(tool) = body.get("tool_name").and_then(Value::as_str) else {
            return false;
        };
        if tool != "Agent" && tool != "Task" {
            return false;
        }
        let Some(id) = body.get("tool_use_id").and_then(Value::as_str) else {
            return false;
        };
        if id.is_empty() || self.rows.iter().any(|row| row.id == id) {
            return false;
        }
        let input = body.get("tool_input");
        let agent_type = input
            .and_then(|input| input.get("subagent_type"))
            .and_then(Value::as_str);
        let description = input
            .and_then(|input| input.get("description"))
            .and_then(Value::as_str);
        let Some(name) = description.or(agent_type) else {
            return false;
        };
        self.rows.push(AgentRow {
            id: id.to_string(),
            kind: "subagent".into(),
            name: name.to_string(),
            model: input
                .and_then(|input| input.get("model"))
                .and_then(Value::as_str)
                .map(str::to_string),
            state: "running".into(),
            now: agent_type.map(str::to_string),
            started: now_ms,
            ended: None,
            tokens: None,
        });
        true
    }

    fn on_post_tool_use(&mut self, body: &Value, now_ms: u64) -> bool {
        let Some(id) = body.get("tool_use_id").and_then(Value::as_str) else {
            return false;
        };
        let Some(index) = self.rows.iter().position(|row| row.id == id) else {
            return false;
        };
        let response = body.get("tool_response");
        if let Some(model) = response
            .and_then(|response| response.get("resolvedModel"))
            .and_then(Value::as_str)
            && self.rows[index].model.is_none()
        {
            self.rows[index].model = Some(model.to_string());
        }
        if response.is_some_and(launched_in_background) {
            if let Some(agent_id) = response
                .and_then(|response| response.get("agentId"))
                .and_then(Value::as_str)
            {
                self.agents.insert(id.to_string(), agent_id.to_string());
            }
            return false;
        }
        let state = if response.is_some_and(is_failure) {
            "error"
        } else {
            "done"
        };
        let mut changed = set_state(&mut self.rows[index], state, now_ms);
        if let Some(tokens) = response
            .and_then(|response| response.get("usage"))
            .and_then(usage_tokens)
            && self.rows[index].tokens != Some(tokens)
        {
            self.rows[index].tokens = Some(tokens);
            changed = true;
        }
        changed
    }

    fn on_stop(&mut self, body: &Value, now_ms: u64) -> bool {
        let Some(tasks) = body.get("background_tasks").and_then(Value::as_array) else {
            return false;
        };
        let mut changed = false;
        for task in tasks {
            changed |= self.on_background_task(task, now_ms);
        }
        changed
    }

    fn on_background_task(&mut self, task: &Value, now_ms: u64) -> bool {
        let Some(id) = task.get("id").and_then(Value::as_str) else {
            return false;
        };
        let Some(state) = task
            .get("status")
            .and_then(Value::as_str)
            .and_then(status_state)
        else {
            return false;
        };
        if let Some(index) = self.find(id) {
            return set_state(&mut self.rows[index], state, now_ms);
        }
        let name = task
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or(id);
        let kind = match task.get("type").and_then(Value::as_str) {
            Some("subagent" | "agent") => "subagent",
            Some("teammate") => "teammate",
            _ => "shell",
        };
        self.rows.push(AgentRow {
            id: id.to_string(),
            kind: kind.into(),
            name: name.to_string(),
            model: None,
            state: state.into(),
            now: None,
            started: now_ms,
            ended: (state != "running").then_some(now_ms),
            tokens: None,
        });
        true
    }

    fn on_user_prompt(&mut self, body: &Value, now_ms: u64) -> bool {
        let Some(prompt) = body.get("prompt").and_then(Value::as_str) else {
            return false;
        };
        let Some(notification) = between(prompt, "<task-notification>", "</task-notification>")
        else {
            return false;
        };
        let Some(id) = tag(notification, "task-id") else {
            return false;
        };
        let Some(state) = tag(notification, "status").and_then(status_state) else {
            return false;
        };
        let Some(index) = self.find(id) else {
            return false;
        };
        let mut changed = set_state(&mut self.rows[index], state, now_ms);
        let tokens = tag(notification, "subagent_tokens").and_then(|text| text.parse::<u64>().ok());
        if let Some(tokens) = tokens
            && self.rows[index].tokens != Some(tokens)
        {
            self.rows[index].tokens = Some(tokens);
            changed = true;
        }
        changed
    }

    fn on_subagent_start(&mut self, body: &Value, now_ms: u64) -> bool {
        let Some(id) = body.get("agent_id").and_then(Value::as_str) else {
            return false;
        };
        let agent_type = body.get("agent_type").and_then(Value::as_str);
        let Some(index) = self.find(id) else {
            self.rows.push(AgentRow {
                id: id.to_string(),
                kind: "subagent".into(),
                name: agent_type.unwrap_or(id).to_string(),
                model: None,
                state: "running".into(),
                now: agent_type.map(str::to_string),
                started: now_ms,
                ended: None,
                tokens: None,
            });
            return true;
        };
        let row = &mut self.rows[index];
        let changed = row.state != "running" || row.ended.is_some();
        row.state = "running".into();
        row.ended = None;
        if let Some(agent_type) = agent_type {
            row.now = Some(agent_type.to_string());
        }
        changed
    }

    fn on_subagent_stop(&mut self, body: &Value, now_ms: u64) -> bool {
        let Some(id) = body.get("agent_id").and_then(Value::as_str) else {
            return false;
        };
        let Some(index) = self.find(id) else {
            return false;
        };
        set_state(&mut self.rows[index], "done", now_ms)
    }

    /// The row that belongs to `agent_id`, by row id or by a remembered async agent id.
    fn find(&self, agent_id: &str) -> Option<usize> {
        self.rows
            .iter()
            .position(|row| row.id == agent_id)
            .or_else(|| {
                self.rows
                    .iter()
                    .position(|row| self.agents.get(&row.id).map(String::as_str) == Some(agent_id))
            })
    }
}

fn set_state(row: &mut AgentRow, state: &str, now_ms: u64) -> bool {
    let ended = (state != "running").then_some(now_ms);
    let changed = row.state != state || row.ended != ended;
    row.state = state.to_string();
    row.ended = ended;
    if state != "running" {
        row.now = None;
    }
    changed
}

fn status_state(status: &str) -> Option<&'static str> {
    match status {
        "running" => Some("running"),
        "completed" => Some("done"),
        "failed" => Some("error"),
        _ => None,
    }
}

fn launched_in_background(response: &Value) -> bool {
    response.get("isAsync").and_then(Value::as_bool) == Some(true)
        || response.get("status").and_then(Value::as_str) == Some("async_launched")
}

fn is_failure(response: &Value) -> bool {
    response.get("is_error").and_then(Value::as_bool) == Some(true)
        || response.get("isError").and_then(Value::as_bool) == Some(true)
        || matches!(
            response.get("status").and_then(Value::as_str),
            Some("failed" | "error")
        )
}

fn usage_tokens(usage: &Value) -> Option<u64> {
    if let Some(tokens) = usage.get("subagent_tokens").and_then(Value::as_u64) {
        return Some(tokens);
    }
    let usage = usage.as_object()?;
    let mut total = 0;
    let mut found = false;
    for key in [
        "input_tokens",
        "output_tokens",
        "cache_creation_input_tokens",
        "cache_read_input_tokens",
    ] {
        if let Some(count) = usage.get(key).and_then(Value::as_u64) {
            total += count;
            found = true;
        }
    }
    found.then_some(total)
}

/// The text between the first `open` and the `close` after it.
fn between<'a>(text: &'a str, open: &str, close: &str) -> Option<&'a str> {
    let start = text.find(open)? + open.len();
    let end = text[start..].find(close)? + start;
    Some(&text[start..end])
}

fn tag<'a>(text: &'a str, name: &str) -> Option<&'a str> {
    between(text, &format!("<{name}>"), &format!("</{name}>"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Test 3: hook messages recorded from Claude Code 2.1.329 (paths and ids replaced).
    #[test]
    fn the_recorded_fixture_gives_the_explore_row() {
        let recorded = include_str!("../tests/fixtures/hooks-tasks-agents.jsonl");
        let mut agents = Agents::new();
        let mut changed_at = Vec::new();
        let mut now = 0u64;
        for (index, line) in recorded.lines().enumerate() {
            now += 1000;
            let message: Value = serde_json::from_str(line).unwrap();
            let event = message["event"].as_str().unwrap();
            if agents.apply(event, &message["body"], now) {
                changed_at.push(index + 1);
            }
        }
        assert_eq!(changed_at, [28, 36]);
        let rows = agents.rows();
        assert_eq!(rows.len(), 1);
        let row = &rows[0];
        assert_eq!(row.id, "toolu_fake_13");
        assert_eq!(row.kind, "subagent");
        assert_eq!(row.name, "List folder files");
        assert_eq!(row.model.as_deref(), Some("claude-haiku-5-5"));
        assert_eq!(row.state, "done");
        assert_eq!(row.now, None);
        assert_eq!(row.started, 28_000);
        assert_eq!(row.ended, Some(36_000));
        assert_eq!(row.tokens, Some(43_435));
    }

    #[test]
    fn a_failed_result_gives_an_error_row() {
        let mut agents = Agents::new();
        let start = json!({"tool_name": "Agent", "tool_use_id": "toolu_1",
            "tool_input": {"description": "Check", "subagent_type": "Explore"}});
        assert!(agents.apply("PreToolUse", &start, 100));
        let end = json!({"tool_use_id": "toolu_1", "tool_response": {"is_error": true}});
        assert!(agents.apply("PostToolUse", &end, 200));
        let row = &agents.rows()[0];
        assert_eq!(row.state, "error");
        assert_eq!(row.ended, Some(200));
        assert_eq!(row.now, None);
    }

    #[test]
    fn a_finished_result_carries_its_tokens() {
        let mut agents = Agents::new();
        let start = json!({"tool_name": "Task", "tool_use_id": "toolu_2",
            "tool_input": {"subagent_type": "Explore"}});
        assert!(agents.apply("PreToolUse", &start, 10));
        assert_eq!(agents.rows()[0].name, "Explore");
        let end =
            json!({"tool_use_id": "toolu_2", "tool_response": {"usage": {"subagent_tokens": 120}}});
        assert!(agents.apply("PostToolUse", &end, 20));
        assert_eq!(agents.rows()[0].tokens, Some(120));
    }

    #[test]
    fn a_background_shell_task_adds_a_shell_row() {
        let mut agents = Agents::new();
        let stop = json!({"background_tasks": [
            {"description": "Run tests", "id": "shell_1", "status": "running", "type": "shell"}
        ]});
        assert!(agents.apply("Stop", &stop, 500));
        let row = &agents.rows()[0];
        assert_eq!(row.id, "shell_1");
        assert_eq!(row.kind, "shell");
        assert_eq!(row.name, "Run tests");
        assert_eq!(row.state, "running");
        assert_eq!(row.started, 500);
        assert_eq!(row.ended, None);
        let stop = json!({"background_tasks": [
            {"description": "Run tests", "id": "shell_1", "status": "failed", "type": "shell"}
        ]});
        assert!(agents.apply("Stop", &stop, 600));
        assert_eq!(agents.rows()[0].state, "error");
        assert_eq!(agents.rows()[0].ended, Some(600));
    }

    #[test]
    fn subagent_hooks_add_and_close_a_row() {
        let mut agents = Agents::new();
        let start = json!({"agent_id": "agent_9", "agent_type": "Plan"});
        assert!(agents.apply("SubagentStart", &start, 10));
        let row = &agents.rows()[0];
        assert_eq!(row.id, "agent_9");
        assert_eq!(row.kind, "subagent");
        assert_eq!(row.name, "Plan");
        assert_eq!(row.state, "running");
        assert_eq!(row.started, 10);
        assert!(!agents.apply("SubagentStart", &start, 11));
        assert!(agents.apply("SubagentStop", &json!({"agent_id": "agent_9"}), 20));
        assert_eq!(agents.rows()[0].state, "done");
        assert_eq!(agents.rows()[0].ended, Some(20));
        assert!(agents.apply("SubagentStart", &start, 30));
        assert_eq!(agents.rows()[0].state, "running");
        assert_eq!(agents.rows()[0].ended, None);
        let other = json!({"agent_id": "agent_other"});
        assert!(!agents.apply("SubagentStop", &other, 40));
    }

    #[test]
    fn malformed_bodies_change_nothing() {
        let mut agents = Agents::new();
        let cases = [
            ("PreToolUse", json!({"tool_name": "Agent"})),
            (
                "PreToolUse",
                json!({"tool_name": "Agent", "tool_use_id": "toolu_x", "tool_input": {}}),
            ),
            (
                "PreToolUse",
                json!({"tool_name": "Bash", "tool_use_id": "toolu_x",
                    "tool_input": {"description": "ls"}}),
            ),
            ("PostToolUse", json!({})),
            (
                "PostToolUse",
                json!({"tool_use_id": "toolu_x", "tool_response": {}}),
            ),
            ("Stop", json!({"background_tasks": "no"})),
            ("Stop", json!({"background_tasks": [{"id": "shell_1"}]})),
            (
                "Stop",
                json!({"background_tasks": [{"id": "shell_1", "status": "weird",
                    "description": "x"}]}),
            ),
            ("UserPromptSubmit", json!({})),
            (
                "UserPromptSubmit",
                json!({"prompt": "<task-notification><task-id>shell_1</task-id></task-notification>"}),
            ),
            (
                "UserPromptSubmit",
                json!({"prompt": "<task-notification><task-id>shell_1</task-id>\
                    <status>weird</status></task-notification>"}),
            ),
            ("SubagentStart", json!({})),
            ("SubagentStop", json!({"agent_id": "missing"})),
            ("SessionEnd", json!({})),
        ];
        for (event, body) in cases {
            assert!(!agents.apply(event, &body, 1), "{event}");
            assert!(agents.rows().is_empty(), "{event}");
        }
    }
}
