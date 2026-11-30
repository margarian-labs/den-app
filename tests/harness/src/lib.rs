//! Stress and parity tests of den-pty against a fake program. Run with `cargo test -p harness`.
//! Build the program first: `cargo build -p fake-claude`.

use std::any::Any;
use std::collections::HashMap;
use std::ffi::OsString;
use std::fmt::Display;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::PathBuf;
use std::process::Command;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, Instant};

pub use den_pty::{ConptySource, Exit, OutputSink, Pty, Size, SpawnOptions};

const TAIL_BYTES: usize = 64 * 1024;

pub trait Step<T> {
    fn step(self, what: &str) -> Result<T, String>;
}

impl<T, E: Display> Step<T> for Result<T, E> {
    fn step(self, what: &str) -> Result<T, String> {
        self.map_err(|e| format!("{what}: {e}"))
    }
}

impl<T> Step<T> for Option<T> {
    fn step(self, what: &str) -> Result<T, String> {
        self.ok_or_else(|| format!("{what}: did not happen"))
    }
}

pub struct SinkState {
    pub tail: Vec<u8>,
    pub total: u64,
    pub calls: u64,
    pub max_chunk: usize,
    pub bad_chunks: u64,
    pub exit: Option<Exit>,
    pub exit_calls: u32,
    pub output_after_exit: bool,
    pub blocked: bool,
    block_after: Option<u64>,
    released: bool,
    discard: bool,
}

struct Shared {
    state: Mutex<SinkState>,
    changed: Condvar,
}

/// Keeps the last 64 KiB of output and counts everything; a clone is the test's handle.
#[derive(Clone)]
pub struct TestSink(Arc<Shared>);

impl Default for TestSink {
    fn default() -> Self {
        Self::new()
    }
}

impl TestSink {
    pub fn new() -> TestSink {
        TestSink(Arc::new(Shared {
            state: Mutex::new(SinkState {
                tail: Vec::new(),
                total: 0,
                calls: 0,
                max_chunk: 0,
                bad_chunks: 0,
                exit: None,
                exit_calls: 0,
                output_after_exit: false,
                blocked: false,
                block_after: None,
                released: false,
                discard: false,
            }),
            changed: Condvar::new(),
        }))
    }

    /// Counts the output and keeps nothing; never blocks.
    pub fn discarding(self) -> TestSink {
        self.lock().discard = true;
        self
    }

    /// Blocks inside `output` once the total reaches `bytes`, until `release`.
    pub fn blocking_after(self, bytes: u64) -> TestSink {
        self.lock().block_after = Some(bytes);
        self
    }

    fn lock(&self) -> MutexGuard<'_, SinkState> {
        self.0.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn release(&self) {
        self.lock().released = true;
        self.0.changed.notify_all();
    }

    pub fn wait_until(&self, timeout: Duration, mut done: impl FnMut(&SinkState) -> bool) -> bool {
        let deadline = Instant::now() + timeout;
        let mut state = self.lock();
        loop {
            if done(&state) {
                return true;
            }
            let now = Instant::now();
            if now >= deadline {
                return false;
            }
            state = self
                .0
                .changed
                .wait_timeout(state, deadline - now)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
    }

    pub fn wait_for(&self, needle: &[u8], timeout: Duration) -> bool {
        self.wait_until(timeout, |s| find(&s.tail, needle).is_some())
    }

    pub fn wait_exit(&self, timeout: Duration) -> Option<Exit> {
        self.wait_until(timeout, |s| s.exit.is_some());
        self.lock().exit
    }

    pub fn wait_blocked(&self, timeout: Duration) -> bool {
        self.wait_until(timeout, |s| s.blocked)
    }

    pub fn total(&self) -> u64 {
        self.lock().total
    }

    pub fn calls(&self) -> u64 {
        self.lock().calls
    }

    pub fn max_chunk(&self) -> usize {
        self.lock().max_chunk
    }

    pub fn tail(&self) -> Vec<u8> {
        self.lock().tail.clone()
    }

    pub fn exit(&self) -> Option<Exit> {
        self.lock().exit
    }

    /// Contract violations seen so far: chunks outside 1..=65536, `exited` not exactly once,
    /// output after `exited`.
    pub fn contract_problems(&self) -> Vec<String> {
        let s = self.lock();
        let mut problems = Vec::new();
        if s.bad_chunks > 0 {
            problems.push(format!(
                "{} chunks outside 1..=65536 (max {})",
                s.bad_chunks, s.max_chunk
            ));
        }
        if s.exit.is_some() && s.exit_calls != 1 {
            problems.push(format!("exited called {} times", s.exit_calls));
        }
        if s.output_after_exit {
            problems.push("output after exited".to_string());
        }
        problems
    }
}

impl OutputSink for TestSink {
    fn output(&mut self, bytes: &[u8]) {
        let mut state = self.lock();
        state.calls += 1;
        state.total += bytes.len() as u64;
        state.max_chunk = state.max_chunk.max(bytes.len());
        if bytes.is_empty() || bytes.len() > 65_536 {
            state.bad_chunks += 1;
        }
        if state.exit.is_some() {
            state.output_after_exit = true;
        }
        if !state.discard {
            state.tail.extend_from_slice(bytes);
            if state.tail.len() > TAIL_BYTES {
                let cut = state.tail.len() - TAIL_BYTES;
                state.tail.drain(..cut);
            }
        }
        self.0.changed.notify_all();
        if state.block_after.is_some_and(|n| state.total >= n) && !state.released {
            state.blocked = true;
            self.0.changed.notify_all();
            while !state.released {
                state = self
                    .0
                    .changed
                    .wait(state)
                    .unwrap_or_else(PoisonError::into_inner);
            }
            state.blocked = false;
        }
    }

    fn exited(&mut self, exit: Exit) {
        let mut state = self.lock();
        state.exit = Some(exit);
        state.exit_calls += 1;
        self.0.changed.notify_all();
    }
}

pub fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() {
        return Some(0);
    }
    hay.windows(needle.len()).position(|w| w == needle)
}

/// The decimal number right after the first `marker`; it must be followed by a non-digit so a
/// half-arrived number is never read.
pub fn number_after(hay: &[u8], marker: &[u8]) -> Option<u32> {
    let start = find(hay, marker)? + marker.len();
    parse_number(&hay[start..]).map(|(n, _)| n)
}

fn parse_number(bytes: &[u8]) -> Option<(u32, usize)> {
    let digits = bytes.iter().take_while(|b| b.is_ascii_digit()).count();
    if digits == 0 || digits == bytes.len() {
        return None;
    }
    let text = std::str::from_utf8(&bytes[..digits]).ok()?;
    Some((text.parse().ok()?, digits))
}

/// The last `SIZE <cols> <rows>` line in the output.
pub fn last_size(hay: &[u8]) -> Option<(u16, u16)> {
    let marker = b"SIZE ";
    let mut found = None;
    let mut from = 0;
    while let Some(at) = find(&hay[from..], marker) {
        let start = from + at + marker.len();
        from = start;
        let Some((cols, used)) = parse_number(&hay[start..]) else {
            continue;
        };
        if hay.get(start + used) != Some(&b' ') {
            continue;
        }
        if let Some((rows, _)) = parse_number(&hay[start + used + 1..]) {
            found = Some((cols as u16, rows as u16));
        }
    }
    found
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn unhex(text: &str) -> Vec<u8> {
    (0..text.len() / 2)
        .filter_map(|i| u8::from_str_radix(&text[i * 2..i * 2 + 2], 16).ok())
        .collect()
}

pub struct Lcg(u64);

impl Lcg {
    pub fn new(seed: u64) -> Lcg {
        Lcg(seed)
    }

    pub fn advance(&mut self) -> u32 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) as u32
    }

    pub fn between(&mut self, low: u32, high: u32) -> u32 {
        low + self.advance() % (high - low + 1)
    }
}

pub fn sources() -> Vec<(&'static str, ConptySource)> {
    let bundled = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../vendor/conpty/x64");
    vec![
        ("system", ConptySource::System),
        ("bundled", ConptySource::Bundled(bundled)),
    ]
}

/// Runs `run` once per console source, prints `PASS/FAIL <test> <source> <text>` for each, and
/// fails the test at the end if any source failed (a panic inside `run` counts as a failure).
pub fn for_each_source(test: &str, run: impl Fn(&str, &ConptySource) -> Result<String, String>) {
    let mut failed = Vec::new();
    for (name, source) in sources() {
        let outcome = catch_unwind(AssertUnwindSafe(|| run(name, &source)));
        let (ok, text) = match outcome {
            Ok(Ok(text)) => (true, text),
            Ok(Err(text)) => (false, text),
            Err(payload) => (false, format!("panic: {}", panic_text(payload.as_ref()))),
        };
        println!("{} {test} {name} {text}", if ok { "PASS" } else { "FAIL" });
        if !ok {
            failed.push(name);
        }
    }
    assert!(failed.is_empty(), "{test} failed for: {failed:?}");
}

fn panic_text(payload: &dyn Any) -> String {
    payload
        .downcast_ref::<String>()
        .cloned()
        .or_else(|| payload.downcast_ref::<&str>().map(|s| s.to_string()))
        .unwrap_or_else(|| "unknown".to_string())
}

pub fn fake_claude() -> PathBuf {
    static PATH: OnceLock<PathBuf> = OnceLock::new();
    PATH.get_or_init(|| {
        if let Some(path) = std::env::var_os("FAKE_CLAUDE") {
            return PathBuf::from(path);
        }
        let exe = std::env::current_exe().expect("current_exe");
        let dir = exe
            .ancestors()
            .find(|p| {
                p.file_name()
                    .is_some_and(|n| n == "debug" || n == "release")
            })
            .expect("no debug or release folder above the test exe; set FAKE_CLAUDE");
        let path = dir.join("fake-claude.exe");
        assert!(
            path.exists(),
            "{} is missing; run `cargo build -p fake-claude` or set FAKE_CLAUDE",
            path.display()
        );
        path
    })
    .clone()
}

pub fn out_dir() -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("out");
    std::fs::create_dir_all(&dir).expect("create tests/harness/out");
    dir
}

pub fn spawn(
    source: &ConptySource,
    args: &[&str],
    size: Size,
    sink: TestSink,
) -> Result<Pty, String> {
    spawn_with_env(source, args, size, &[], sink)
}

pub fn spawn_with_env(
    source: &ConptySource,
    args: &[&str],
    size: Size,
    extra_env: &[(&str, &str)],
    sink: TestSink,
) -> Result<Pty, String> {
    let options = SpawnOptions {
        program: fake_claude(),
        args: args.iter().map(OsString::from).collect(),
        cwd: std::env::temp_dir(),
        env: env(extra_env),
        size,
        source: source.clone(),
    };
    Pty::spawn(options, sink).step("spawn")
}

/// Runs a short program to its end and returns its last 64 KiB of output and its exit.
pub fn run_to_end(
    source: &ConptySource,
    args: &[&str],
    extra_env: &[(&str, &str)],
    timeout: Duration,
) -> Result<(Vec<u8>, Exit), String> {
    let sink = TestSink::new();
    let _pty = spawn_with_env(
        source,
        args,
        Size {
            cols: 120,
            rows: 30,
        },
        extra_env,
        sink.clone(),
    )?;
    let exit = sink
        .wait_exit(timeout)
        .step(&format!("{args:?} ends within {timeout:?}"))?;
    Ok((sink.tail(), exit))
}

/// The complete environment handed to the program; extra entries replace same-named ones.
pub fn env(extra: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
    let system_root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
    let mut path = PathBuf::from(&system_root);
    path.push("System32");
    let mut vars: HashMap<String, OsString> = HashMap::new();
    vars.insert("SystemRoot".into(), system_root);
    vars.insert("PATH".into(), path.into_os_string());
    for name in ["TEMP", "TMP", "USERPROFILE", "ComSpec", "PATHEXT"] {
        if let Some(value) = std::env::var_os(name) {
            vars.insert(name.into(), value);
        }
    }
    for (name, value) in extra {
        vars.retain(|k, _| !k.eq_ignore_ascii_case(name));
        vars.insert((*name).into(), (*value).into());
    }
    vars.into_iter()
        .map(|(k, v)| (OsString::from(k), v))
        .collect()
}

pub fn pid_alive(pid: u32) -> Result<bool, String> {
    let output = Command::new("tasklist")
        .args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"])
        .output()
        .step("run tasklist")?;
    let text = String::from_utf8_lossy(&output.stdout);
    let wanted = pid.to_string();
    Ok(text.lines().any(|line| {
        line.split(',')
            .nth(1)
            .is_some_and(|f| f.trim_matches('"') == wanted)
    }))
}

/// How long it took until `pid` was no longer listed; an error if it still is after `timeout`.
pub fn wait_pid_gone(pid: u32, timeout: Duration) -> Result<Duration, String> {
    let start = Instant::now();
    loop {
        if !pid_alive(pid)? {
            return Ok(start.elapsed());
        }
        if start.elapsed() >= timeout {
            return Err(format!("pid {pid} still alive after {timeout:?}"));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// Ends the program by dropping it.
pub fn end_program(_pty: Pty) {}

pub fn secs(duration: Duration) -> String {
    format!("{:.2}s", duration.as_secs_f64())
}
