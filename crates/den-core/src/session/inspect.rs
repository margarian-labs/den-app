//! The inspector of each session, fed by its hook messages.

use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex, Weak};

use crate::agents::Agents;
use crate::api::{BtwRow, Event, Inspector, JobInfo};
use crate::hooks::HookMessage;
use crate::inspector::Fold;
use crate::output::lock;

use super::{Inner, SessionManager, Terminal, unix_ms};

/// One Claude Code session's inspector state: its folded inspector, its agents and its BTW rows.
pub(super) struct Inspection {
    fold: Fold,
    agents: Agents,
    btw: Vec<BtwRow>,
    next_btw_id: u32,
}

impl Inspection {
    fn new(claude_session_id: &str) -> Inspection {
        Inspection {
            fold: Fold::new(claude_session_id),
            agents: Agents::new(),
            btw: Vec::new(),
            next_btw_id: 1,
        }
    }
}

/// The inspector states by Claude Code session id.
pub(super) type Inspections = Arc<Mutex<HashMap<String, Inspection>>>;

/// The inspector of one state with `rev`; `jobs` of the session are added by the caller.
fn build(state: &Inspection, rev: u64) -> Inspector {
    let mut inspector = state.fold.inspector().clone();
    inspector.rev = rev;
    inspector.agents = state.agents.rows().to_vec();
    inspector.btw = state.btw.clone();
    inspector
}

/// A job change reaches the page as the inspector of the job's session.
pub(super) fn job_changed(weak: &Weak<Inner>, info: &JobInfo) {
    let Some(inner) = weak.upgrade() else {
        return;
    };
    let mut inspector = {
        let mut states = lock(&inner.inspections);
        let id = info.claude_session_id.as_str();
        let state = states
            .entry(info.claude_session_id.clone())
            .or_insert_with(|| Inspection::new(id));
        build(state, inner.next_rev.fetch_add(1, Ordering::SeqCst))
    };
    inspector.jobs = inner.jobs.list(&info.claude_session_id);
    (inner.events)(Event::Inspector {
        inspector: Box::new(inspector),
    });
}

impl Inner {
    /// Folds one hook message into its terminal's session and sends the inspector when it changed.
    pub(super) fn feed_inspector(&self, terminal: &Arc<Terminal>, message: &HookMessage) {
        let Some(id) = lock(&terminal.claude_session_id).clone() else {
            return;
        };
        let now = unix_ms();
        let (changed, chrome) = {
            let mut states = lock(&self.inspections);
            let state = states
                .entry(id.clone())
                .or_insert_with(|| Inspection::new(&id));
            let was_chrome = state.fold.chrome();
            let folded = state.fold.apply(&message.event, &message.body, now);
            let agents = state.agents.apply(&message.event, &message.body, now);
            (folded || agents, !was_chrome && state.fold.chrome())
        };
        if changed {
            self.send_inspector(&id);
        }
        if chrome {
            self.send_terminal_row(terminal);
        }
    }

    /// Sends the current inspector of a session; nothing when Den holds no state for it.
    pub(super) fn send_inspector(&self, claude_session_id: &str) {
        let Some(inspector) = self.inspector(claude_session_id) else {
            return;
        };
        (self.events)(Event::Inspector {
            inspector: Box::new(inspector),
        });
    }

    /// The current inspector, with a fresh `rev`; `None` for a session Den has no state for.
    pub(super) fn inspector(&self, claude_session_id: &str) -> Option<Inspector> {
        let mut inspector = {
            let states = lock(&self.inspections);
            let state = states.get(claude_session_id)?;
            build(state, self.next_rev.fetch_add(1, Ordering::SeqCst))
        };
        inspector.jobs = self.jobs.list(claude_session_id);
        Some(inspector)
    }

    /// Whether the session's fold saw a Chrome tool; false when there is no state.
    pub(super) fn chrome(&self, claude_session_id: &str) -> bool {
        lock(&self.inspections)
            .get(claude_session_id)
            .is_some_and(|state| state.fold.chrome())
    }
}

impl SessionManager {
    /// The current inspector of a session, or `None` when Den holds no state for it.
    pub fn inspector(&self, claude_session_id: &str) -> Option<Inspector> {
        self.inner.inspector(claude_session_id)
    }

    /// Removes answered BTW rows.
    pub fn btw_remove(&self, claude_session_id: &str, ids: &[u32]) {
        let removed = {
            let mut states = lock(&self.inner.inspections);
            let Some(state) = states.get_mut(claude_session_id) else {
                return;
            };
            let before = state.btw.len();
            state.btw.retain(|row| !ids.contains(&row.id));
            state.btw.len() != before
        };
        if removed {
            self.inner.send_inspector(claude_session_id);
        }
    }

    /// Adds an unanswered BTW row and returns its id.
    #[allow(dead_code)] // The BTW button of a later part calls this.
    pub(crate) fn btw_asked(&self, claude_session_id: &str, question: &str) -> u32 {
        let id = {
            let mut states = lock(&self.inner.inspections);
            let state = states
                .entry(claude_session_id.to_string())
                .or_insert_with(|| Inspection::new(claude_session_id));
            let id = state.next_btw_id;
            state.next_btw_id += 1;
            state.btw.push(BtwRow {
                id,
                question: question.to_string(),
                answer: None,
                at: unix_ms(),
            });
            id
        };
        self.inner.send_inspector(claude_session_id);
        id
    }
}
