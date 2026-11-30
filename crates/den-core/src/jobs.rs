//! Background commands, one hidden console each, with the last 256 KiB of output kept.

use std::collections::VecDeque;
use std::ffi::OsString;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use den_pty::{ConptySource, Exit, OutputSink, Pty, Size, SpawnOptions};

use crate::api::JobInfo;
use crate::output::lock;

/// How much of a job's output Den keeps.
const KEEP: usize = 256 * 1024;
/// A change is reported once this many new bytes arrived since the last call.
const NOTIFY_STEP: u64 = 4 * 1024;

pub struct Jobs {
    inner: Arc<Inner>,
}

struct Inner {
    state: Mutex<State>,
    source: ConptySource,
    on_change: Box<dyn Fn(JobInfo) + Send + Sync>,
}

struct State {
    jobs: Vec<Job>,
    next_id: u32,
}

struct Job {
    info: JobInfo,
    /// `None` only while `start` is spawning, with the state lock held.
    pty: Option<Pty>,
    kept: VecDeque<u8>,
    /// `info.bytes` at the last callback.
    notified: u64,
}

impl Jobs {
    pub fn new(source: ConptySource, on_change: Box<dyn Fn(JobInfo) + Send + Sync>) -> Jobs {
        Jobs {
            inner: Arc::new(Inner {
                state: Mutex::new(State {
                    jobs: Vec::new(),
                    next_id: 1,
                }),
                source,
                on_change,
            }),
        }
    }

    /// Starts `command` in a hidden console of its own, in `cwd`; the first id is 1.
    pub fn start(&self, claude_session_id: &str, command: &str, cwd: &Path) -> io::Result<JobInfo> {
        let command = command.trim();
        if command.is_empty() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "the command is empty",
            ));
        }
        let mut state = lock(&self.inner.state);
        let id = state.next_id;
        let info = JobInfo {
            id,
            claude_session_id: claude_session_id.to_string(),
            command: command.to_string(),
            cwd: cwd.to_string_lossy().into_owned(),
            running: true,
            exit_code: None,
            started: unix_ms(),
            ended: None,
            bytes: 0,
        };
        let index = state.jobs.len();
        state.jobs.push(Job {
            info: info.clone(),
            pty: None,
            kept: VecDeque::new(),
            notified: 0,
        });
        let options = SpawnOptions {
            program: cmd_program(),
            args: vec!["/d".into(), "/c".into(), OsString::from(command)],
            cwd: cwd.to_path_buf(),
            env: std::env::vars_os().collect(),
            size: Size {
                cols: 120,
                rows: 30,
            },
            source: self.inner.source.clone(),
        };
        let sink = Sink {
            inner: self.inner.clone(),
            id,
        };
        match Pty::spawn(options, sink) {
            Ok(pty) => {
                if let Some(job) = state.jobs.get_mut(index) {
                    job.pty = Some(pty);
                }
                state.next_id += 1;
                drop(state);
                (self.inner.on_change)(info.clone());
                Ok(info)
            }
            Err(error) => {
                state.jobs.remove(index);
                Err(error)
            }
        }
    }

    /// Ends the job's console and everything it started; the exit arrives through the sink.
    pub fn stop(&self, id: u32) -> io::Result<()> {
        let info = {
            let state = lock(&self.inner.state);
            let job = state
                .jobs
                .iter()
                .find(|job| job.info.id == id)
                .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "no such job"))?;
            if let Some(pty) = &job.pty {
                pty.kill()?;
            }
            job.info.clone()
        };
        (self.inner.on_change)(info);
        Ok(())
    }

    /// The kept output as text; `None` for an unknown id.
    pub fn output(&self, id: u32) -> Option<String> {
        let mut state = lock(&self.inner.state);
        let job = state.jobs.iter_mut().find(|job| job.info.id == id)?;
        Some(strip_escapes(job.kept.make_contiguous()))
    }

    pub fn list(&self, claude_session_id: &str) -> Vec<JobInfo> {
        let state = lock(&self.inner.state);
        state
            .jobs
            .iter()
            .filter(|job| job.info.claude_session_id == claude_session_id)
            .map(|job| job.info.clone())
            .collect()
    }

    /// Stops every running job of a session, for when the session ends.
    pub fn stop_all(&self, claude_session_id: &str) {
        let mut stopped = Vec::new();
        {
            let state = lock(&self.inner.state);
            for job in state
                .jobs
                .iter()
                .filter(|job| job.info.claude_session_id == claude_session_id && job.info.running)
            {
                if let Some(pty) = &job.pty {
                    let _ = pty.kill();
                }
                stopped.push(job.info.clone());
            }
        }
        for info in stopped {
            (self.inner.on_change)(info);
        }
    }
}

struct Sink {
    inner: Arc<Inner>,
    id: u32,
}

impl OutputSink for Sink {
    fn output(&mut self, bytes: &[u8]) {
        let (info, report) = {
            let mut state = lock(&self.inner.state);
            let Some(job) = state.jobs.iter_mut().find(|job| job.info.id == self.id) else {
                return;
            };
            job.kept.extend(bytes.iter().copied());
            let excess = job.kept.len().saturating_sub(KEEP);
            job.kept.drain(..excess);
            job.info.bytes += bytes.len() as u64;
            let report = job.info.bytes - job.notified >= NOTIFY_STEP;
            if report {
                job.notified = job.info.bytes;
            }
            (job.info.clone(), report)
        };
        if report {
            (self.inner.on_change)(info);
        }
    }

    fn exited(&mut self, exit: Exit) {
        let info = {
            let mut state = lock(&self.inner.state);
            let Some(job) = state.jobs.iter_mut().find(|job| job.info.id == self.id) else {
                return;
            };
            job.info.running = false;
            job.info.exit_code = Some(exit.code);
            job.info.ended = Some(unix_ms());
            job.info.clone()
        };
        (self.inner.on_change)(info);
    }
}

fn cmd_program() -> PathBuf {
    std::env::var_os("ComSpec").map_or_else(|| PathBuf::from("cmd.exe"), PathBuf::from)
}

fn unix_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0)
}

/// The text of `bytes` without CSI (`ESC [ ...` final byte in `@`..`~`) and OSC (`ESC ] ...` BEL
/// or `ESC \`) sequences.
fn strip_escapes(bytes: &[u8]) -> String {
    let mut text = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != 0x1b {
            text.push(bytes[i]);
            i += 1;
            continue;
        }
        i += 1;
        match bytes.get(i) {
            Some(b'[') => {
                i += 1;
                while i < bytes.len() && !(0x40..=0x7e).contains(&bytes[i]) {
                    i += 1;
                }
                i += 1;
            }
            Some(b']') => {
                i += 1;
                while i < bytes.len() {
                    if bytes[i] == 0x07 {
                        i += 1;
                        break;
                    }
                    if bytes[i] == 0x1b && bytes.get(i + 1) == Some(&b'\\') {
                        i += 2;
                        break;
                    }
                    i += 1;
                }
            }
            _ => {}
        }
    }
    String::from_utf8_lossy(&text).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    const SESSION: &str = "s1";

    fn bundled() -> ConptySource {
        ConptySource::Bundled(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../vendor/conpty/x64"),
        )
    }

    fn new_jobs() -> Jobs {
        Jobs::new(bundled(), Box::new(|_| {}))
    }

    fn cwd() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
    }

    fn wait_for(jobs: &Jobs, id: u32, what: &str, done: impl Fn(&JobInfo) -> bool) -> JobInfo {
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            let info = jobs
                .list(SESSION)
                .into_iter()
                .find(|job| job.id == id)
                .expect("the job is listed");
            if done(&info) {
                return info;
            }
            assert!(Instant::now() < deadline, "timeout waiting for {what}");
            std::thread::sleep(Duration::from_millis(25));
        }
    }

    #[test]
    fn echo_hello_ends_with_exit_code_zero_and_its_output() {
        let jobs = new_jobs();
        let started = jobs.start(SESSION, "echo hello", &cwd()).unwrap();
        assert_eq!(started.id, 1);
        assert!(started.running);
        assert_eq!(started.exit_code, None);
        assert_eq!(started.ended, None);
        let ended = wait_for(&jobs, started.id, "the job to end", |info| !info.running);
        assert_eq!(ended.exit_code, Some(0));
        assert!(ended.ended.is_some());
        let text = jobs.output(started.id).unwrap();
        assert!(text.contains("hello"), "output was {text:?}");
    }

    #[test]
    fn exit_command_reports_its_code() {
        let jobs = new_jobs();
        let started = jobs.start(SESSION, "exit 3", &cwd()).unwrap();
        let ended = wait_for(&jobs, started.id, "the job to end", |info| !info.running);
        assert_eq!(ended.exit_code, Some(3));
    }

    #[test]
    fn stopping_a_long_command_ends_it() {
        let jobs = new_jobs();
        let started = jobs.start(SESSION, "ping -n 30 127.0.0.1", &cwd()).unwrap();
        let running = wait_for(&jobs, started.id, "first output", |info| info.bytes > 0);
        assert!(running.running);
        jobs.stop(started.id).unwrap();
        let ended = wait_for(&jobs, started.id, "the job to end", |info| !info.running);
        assert!(ended.ended.is_some());
    }

    #[test]
    fn output_over_256_kib_keeps_the_last_and_counts_all() {
        let jobs = new_jobs();
        let started = jobs
            .start(SESSION, "for /L %i in (1,1,30000) do @echo line %i", &cwd())
            .unwrap();
        let ended = wait_for(&jobs, started.id, "the job to end", |info| !info.running);
        assert!(ended.bytes > 256 * 1024, "bytes: {}", ended.bytes);
        let text = jobs.output(started.id).unwrap();
        assert!(text.len() <= 256 * 1024, "kept: {}", text.len());
        assert!(text.contains("line 30000"), "kept {} bytes", text.len());
    }

    #[test]
    fn escape_sequences_are_removed() {
        let raw = b"a\x1b[31mred\x1b[0m b\x1b]0;title\x07c\x1b]8;;link\x1b\\d";
        assert_eq!(strip_escapes(raw), "ared bcd");
    }

    #[test]
    fn an_empty_command_is_invalid() {
        let jobs = new_jobs();
        for command in ["", "  "] {
            let error = jobs.start(SESSION, command, &cwd()).unwrap_err();
            assert_eq!(error.kind(), io::ErrorKind::InvalidInput);
        }
    }

    #[test]
    fn stopping_an_unknown_job_is_not_found() {
        let jobs = new_jobs();
        let error = jobs.stop(7).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::NotFound);
        assert!(jobs.output(7).is_none());
    }
}
