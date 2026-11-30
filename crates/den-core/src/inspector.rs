//! Folds hook messages into one session's inspector: plan, activity, files, Chrome. Pure.

use serde_json::Value;

use crate::api::{ActivityRow, FileRow, Inspector, Plan, PlanStep};

const MAX_ACTIVITY: usize = 200;
const MAX_TITLE: usize = 80;
const CHROME: &str = "mcp__claude-in-chrome__";

/// One session's inspector, folded from the hook messages Claude Code posts.
pub struct Fold {
    inspector: Inspector,
    chrome: bool,
    next_activity_id: u64,
}

impl Fold {
    pub fn new(claude_session_id: &str) -> Fold {
        Fold {
            inspector: Inspector {
                claude_session_id: claude_session_id.to_string(),
                ..Inspector::default()
            },
            chrome: false,
            next_activity_id: 1,
        }
    }

    pub fn inspector(&self) -> &Inspector {
        &self.inspector
    }

    pub fn chrome(&self) -> bool {
        self.chrome
    }

    /// Folds one hook message in; true when anything changed.
    pub fn apply(&mut self, event: &str, body: &Value, now_ms: u64) -> bool {
        let mut changed = false;
        if !self.chrome && text(body, "tool_name").is_some_and(|tool| tool.starts_with(CHROME)) {
            self.chrome = true;
            changed = true;
        }
        changed |= match event {
            "UserPromptSubmit" => self.prompt(body, now_ms),
            "PostToolUse" => self.post_tool(body, now_ms),
            "Stop" => self.push("turn", "Turn finished", None, now_ms),
            "StopFailure" => self.failure(body, now_ms),
            _ => false,
        };
        if changed {
            self.inspector.rev += 1;
        }
        changed
    }

    fn prompt(&mut self, body: &Value, now_ms: u64) -> bool {
        let Some(prompt) = text(body, "prompt") else {
            return false;
        };
        self.push("prompt", &cut(first_line(prompt)), None, now_ms)
    }

    fn post_tool(&mut self, body: &Value, now_ms: u64) -> bool {
        let tool = text(body, "tool_name").unwrap_or_default();
        if tool.is_empty() {
            return false;
        }
        match tool {
            "TaskCreate" => self.task_create(body),
            "TaskUpdate" => self.task_update(body, now_ms),
            "TaskList" | "TaskGet" | "ToolSearch" => false,
            _ => {
                let files = self.file_row(body, tool);
                let activity = self.activity_row(body, tool, now_ms);
                files || activity
            }
        }
    }

    fn failure(&mut self, body: &Value, now_ms: u64) -> bool {
        let error = text(body, "error_details")
            .or_else(|| text(body, "error"))
            .unwrap_or("Turn failed");
        self.push("error", error, None, now_ms)
    }

    fn task_create(&mut self, body: &Value) -> bool {
        let input = &body["tool_input"];
        let (Some(id), Some(subject)) = (
            text(&body["tool_response"]["task"], "id"),
            text(input, "subject"),
        ) else {
            return false;
        };
        let plan = self.inspector.plan.get_or_insert_with(|| Plan {
            name: None,
            steps: Vec::new(),
        });
        plan.steps.push(PlanStep {
            id: id.to_string(),
            text: subject.to_string(),
            status: "pending".to_string(),
            started: None,
            ended: None,
        });
        true
    }

    fn task_update(&mut self, body: &Value, now_ms: u64) -> bool {
        let input = &body["tool_input"];
        let (Some(task), Some(status)) = (text(input, "taskId"), text(input, "status")) else {
            return false;
        };
        let Some(plan) = self.inspector.plan.as_mut() else {
            return false;
        };
        let Some(at) = plan.steps.iter().position(|step| step.id == task) else {
            return false;
        };
        if status == "deleted" {
            plan.steps.remove(at);
            return true;
        }
        let step = &mut plan.steps[at];
        step.status = status.to_string();
        if status == "in_progress" && step.started.is_none() {
            step.started = Some(now_ms);
        }
        if status == "completed" {
            if step.started.is_none() {
                step.started = Some(now_ms);
            }
            step.ended = Some(now_ms);
        }
        true
    }

    fn file_row(&mut self, body: &Value, tool: &str) -> bool {
        let input = &body["tool_input"];
        let Some(path) = text(input, "file_path") else {
            return false;
        };
        let (added, removed) = match tool {
            "Write" => (input["content"].as_str().map(lines).unwrap_or(0), 0),
            "Edit" => (
                input["new_string"].as_str().map(lines).unwrap_or(0),
                input["old_string"].as_str().map(lines).unwrap_or(0),
            ),
            _ => return false,
        };
        let path = self.shown_path(body, path);
        match self.inspector.files.iter_mut().find(|row| row.path == path) {
            Some(row) => {
                row.added = row.added.saturating_add(added);
                row.removed = row.removed.saturating_add(removed);
            }
            None => self.inspector.files.push(FileRow {
                path,
                added,
                removed,
            }),
        }
        self.inspector.files.sort_by(|a, b| a.path.cmp(&b.path));
        true
    }

    fn activity_row(&mut self, body: &Value, tool: &str, now_ms: u64) -> bool {
        let input = &body["tool_input"];
        let file = text(input, "file_path");
        let command = text(input, "command");
        let kind = match tool {
            "Write" | "Edit" | "MultiEdit" | "NotebookEdit" => "edit",
            _ => "tool",
        };
        let subject = match tool {
            "Bash" => {
                let Some(command) = command else { return false };
                cut(first_line(command))
            }
            "Write" | "Edit" | "Read" => {
                let Some(file) = file else { return false };
                name(file)
            }
            _ => String::new(),
        };
        let detail = command
            .map(|command| first_line(command).to_string())
            .or_else(|| file.map(str::to_string));
        let title = if subject.is_empty() {
            tool.to_string()
        } else {
            format!("{tool} {subject}")
        };
        self.push(kind, &title, detail, now_ms)
    }

    fn push(&mut self, kind: &str, title: &str, detail: Option<String>, now_ms: u64) -> bool {
        let id = self.next_activity_id;
        self.next_activity_id += 1;
        self.inspector.activity.push(ActivityRow {
            id,
            at: now_ms,
            kind: kind.to_string(),
            title: title.to_string(),
            detail,
        });
        if self.inspector.activity.len() > MAX_ACTIVITY {
            self.inspector.activity.remove(0);
        }
        true
    }

    fn shown_path(&self, body: &Value, path: &str) -> String {
        let cwd = text(body, "cwd").unwrap_or_default();
        if cwd.is_empty() {
            return path.to_string();
        }
        let prefix = format!("{}\\", cwd.trim_end_matches('\\'));
        match path.strip_prefix(&prefix) {
            Some(rest) if !rest.is_empty() => rest.to_string(),
            _ => path.to_string(),
        }
    }
}

fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}
fn first_line(text: &str) -> &str {
    text.lines().next().unwrap_or("")
}

fn cut(text: &str) -> String {
    text.chars().take(MAX_TITLE).collect()
}

fn name(path: &str) -> String {
    path.rsplit(['\\', '/']).next().unwrap_or(path).to_string()
}

fn lines(text: &str) -> u32 {
    text.lines().count() as u32
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const RECORDED: &str = include_str!("../tests/fixtures/hooks-tasks-agents.jsonl");

    fn replay() -> Fold {
        let mut fold = Fold::new("session-1");
        for (index, line) in RECORDED.lines().enumerate() {
            let message: Value = serde_json::from_str(line).unwrap();
            fold.apply(
                message["event"].as_str().unwrap(),
                &message["body"],
                (index as u64 + 1) * 1000,
            );
        }
        fold
    }

    #[test]
    fn the_recorded_session_gives_the_plan_in_order() {
        let fold = replay();
        let plan = fold.inspector().plan.as_ref().unwrap();
        assert_eq!(plan.name, None);
        let steps: Vec<(&str, &str, &str)> = plan
            .steps
            .iter()
            .map(|step| (step.id.as_str(), step.text.as_str(), step.status.as_str()))
            .collect();
        assert_eq!(
            steps,
            [
                ("1", "Write notes.txt", "completed"),
                ("2", "Add a second line to notes.txt", "completed"),
                ("3", "Reply DONE1", "completed"),
            ]
        );
        let times: Vec<(Option<u64>, Option<u64>)> = plan
            .steps
            .iter()
            .map(|step| (step.started, step.ended))
            .collect();
        assert_eq!(
            times,
            [
                (Some(11_000), Some(16_000)),
                (Some(17_000), Some(22_000)),
                (Some(23_000), Some(25_000)),
            ]
        );
    }

    #[test]
    fn the_recorded_session_gives_the_file_row() {
        let fold = replay();
        let files: Vec<(&str, u32, u32)> = fold
            .inspector()
            .files
            .iter()
            .map(|row| (row.path.as_str(), row.added, row.removed))
            .collect();
        assert_eq!(files, [("notes.txt", 3, 1)]);
    }

    #[test]
    fn the_recorded_session_gives_the_activity() {
        let fold = replay();
        let rows: Vec<(&str, &str, Option<&str>)> = fold
            .inspector()
            .activity
            .iter()
            .map(|row| (row.kind.as_str(), row.title.as_str(), row.detail.as_deref()))
            .collect();
        let ls = "ls -la \"C:\\Users\\alex\\Projects\\api-server\"";
        let notes = "C:\\Users\\alex\\Projects\\api-server\\notes.txt";
        assert_eq!(
            rows,
            [
                (
                    "prompt",
                    "Use the TaskCreate tool to create a plan of three tasks: write notes.txt, add a ",
                    None
                ),
                ("edit", "Write notes.txt", Some(notes)),
                ("edit", "Edit notes.txt", Some(notes)),
                ("turn", "Turn finished", None),
                (
                    "prompt",
                    "Use the Agent tool to start one subagent (subagent_type Explore) that lists the ",
                    None
                ),
                ("tool", "Agent", None),
                ("turn", "Turn finished", None),
                (
                    "tool",
                    "Bash ls -la \"C:\\Users\\alex\\Projects\\api-server\"",
                    Some(ls)
                ),
                (
                    "prompt",
                    "Run the shell command \"echo den\" with the Bash tool, then reply exactly DONE3.",
                    None
                ),
                ("tool", "Bash echo den", Some("echo den")),
                ("prompt", "<task-notification>", None),
                ("turn", "Turn finished", None),
            ]
        );
        for (index, row) in fold.inspector().activity.iter().enumerate() {
            assert_eq!(row.id, index as u64 + 1);
        }
        let times: Vec<u64> = fold.inspector().activity.iter().map(|row| row.at).collect();
        assert_eq!(
            times,
            [
                1000, 13000, 19000, 26000, 27000, 29000, 31000, 32000, 33000, 35000, 36000, 37000
            ]
        );
        assert_eq!(fold.inspector().rev, 21);
        assert!(!fold.chrome());
    }

    #[test]
    fn the_recorded_session_has_no_task_rows() {
        let fold = replay();
        let activity = &fold.inspector().activity;
        assert_eq!(
            activity.iter().filter(|row| row.kind == "prompt").count(),
            4
        );
        assert_eq!(activity.iter().filter(|row| row.kind == "turn").count(), 3);
        let silent = [
            "TaskCreate",
            "TaskUpdate",
            "TaskList",
            "TaskGet",
            "ToolSearch",
        ];
        assert!(
            !activity
                .iter()
                .any(|row| silent.iter().any(|tool| row.title.starts_with(tool)))
        );
    }

    #[test]
    fn a_deleted_task_leaves_the_plan() {
        let mut fold = Fold::new("s");
        assert!(fold.apply(
            "PostToolUse",
            &json!({
                "tool_name": "TaskCreate",
                "tool_input": {"subject": "One"},
                "tool_response": {"task": {"id": "7"}}
            }),
            100
        ));
        assert!(fold.apply(
            "PostToolUse",
            &json!({"tool_name": "TaskUpdate", "tool_input": {"taskId": "7", "status": "deleted"}}),
            200
        ));
        assert!(fold.inspector().plan.as_ref().unwrap().steps.is_empty());
        assert_eq!(fold.inspector().rev, 2);
    }

    #[test]
    fn a_chrome_tool_sets_chrome() {
        let mut fold = Fold::new("s");
        assert!(!fold.chrome());
        assert!(!fold.apply("PreToolUse", &json!({"tool_name": "Read"}), 100));
        assert!(fold.apply(
            "PostToolUse",
            &json!({"tool_name": "mcp__claude-in-chrome__navigate", "tool_input": {}}),
            200
        ));
        assert!(fold.chrome());
        assert_eq!(fold.inspector().rev, 1);
        assert_eq!(
            fold.inspector().activity[0].title,
            "mcp__claude-in-chrome__navigate"
        );
    }

    #[test]
    fn malformed_and_unknown_change_nothing() {
        let mut fold = Fold::new("s");
        assert!(!fold.apply("PostToolUse", &json!({}), 100));
        assert!(!fold.apply("PostToolUse", &json!({"tool_name": "Write"}), 100));
        assert!(!fold.apply(
            "PostToolUse",
            &json!({"tool_name": "TaskCreate", "tool_input": {"subject": "x"}}),
            100
        ));
        assert!(!fold.apply("PostToolUse", &json!({"tool_name": 7}), 100));
        assert!(!fold.apply("SomethingElse", &json!({"prompt": "hi"}), 100));
        assert!(!fold.apply("UserPromptSubmit", &json!({"prompt": 7}), 100));
        assert_eq!(fold.inspector().rev, 0);
        assert!(fold.inspector().activity.is_empty());
        assert!(fold.inspector().plan.is_none());
        assert!(fold.inspector().files.is_empty());
    }

    #[test]
    fn activity_keeps_at_most_two_hundred_rows() {
        let mut fold = Fold::new("s");
        for now in 1..=205 {
            fold.apply("Stop", &json!({}), now);
        }
        let activity = &fold.inspector().activity;
        assert_eq!(activity.len(), 200);
        assert_eq!(activity.first().unwrap().id, 6);
        assert_eq!(activity.last().unwrap().id, 205);
    }

    #[test]
    fn a_title_cuts_at_eighty_characters() {
        let mut fold = Fold::new("s");
        let prompt = format!("{}étail", "a".repeat(79));
        assert!(fold.apply("UserPromptSubmit", &json!({"prompt": prompt}), 100));
        let title = &fold.inspector().activity[0].title;
        assert_eq!(title.chars().count(), 80);
        assert!(title.ends_with('é'));
    }

    #[test]
    fn files_sorts_and_shows_paths_under_cwd() {
        let mut fold = Fold::new("s");
        let write = |path: &str| {
            json!({
                "cwd": "C:\\work",
                "tool_name": "Write",
                "tool_input": {"file_path": path, "content": "a\n"}
            })
        };
        assert!(fold.apply("PostToolUse", &write("C:\\work\\b.txt"), 100));
        assert!(fold.apply("PostToolUse", &write("C:\\other\\a.txt"), 200));
        let files: Vec<(&str, u32)> = fold
            .inspector()
            .files
            .iter()
            .map(|row| (row.path.as_str(), row.added))
            .collect();
        assert_eq!(files, [("C:\\other\\a.txt", 1), ("b.txt", 1)]);
    }

    #[test]
    fn an_edit_counts_its_lines_once() {
        let mut fold = Fold::new("s");
        assert!(fold.apply(
            "PostToolUse",
            &json!({
                "cwd": "C:\\work",
                "tool_name": "Edit",
                "tool_input": {
                    "file_path": "C:\\work\\notes.txt",
                    "new_string": "a\nb\n",
                    "old_string": "x\n",
                    "replace_all": true
                }
            }),
            100
        ));
        let files = &fold.inspector().files;
        assert_eq!(files[0].path, "notes.txt");
        assert_eq!((files[0].added, files[0].removed), (2, 1));
    }

    #[test]
    fn a_stop_failure_gives_the_error_row() {
        let mut fold = Fold::new("s");
        assert!(fold.apply(
            "StopFailure",
            &json!({"error": "rate_limit", "error_details": "rate limited"}),
            100
        ));
        let row = fold.inspector().activity.last().unwrap();
        assert_eq!(row.kind, "error");
        assert_eq!(row.title, "rate limited");
        assert!(fold.apply("StopFailure", &json!({}), 200));
        assert_eq!(
            fold.inspector().activity.last().unwrap().title,
            "Turn failed"
        );
    }
}
