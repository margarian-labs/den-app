#![cfg(windows)]

use std::ffi::OsString;
use std::io;
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError, RwLock};
use std::time::{Duration, Instant};

use den_pty::{ConptySource, Exit, OutputSink, Pty, Size, SpawnOptions};
use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
use windows::Win32::System::Console::SetConsoleCtrlHandler;
use windows::Win32::System::Threading::{
    GetCurrentProcess, GetProcessHandleCount, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    PROCESS_SYNCHRONIZE, WaitForSingleObject,
};

const WAIT: Duration = Duration::from_secs(30);
const CMD: &str = r"C:\Windows\System32\cmd.exe";
const POWERSHELL: &str = r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe";
const PING: &str = r"C:\Windows\System32\PING.EXE";
const LOOP: &str = "for /L %i in (1,1,100000) do @echo %i";

const _: fn() = || {
    fn is_send_and_sync<T: Send + Sync>() {}
    is_send_and_sync::<Pty>();
};

/// Tests that count handles or memory take this exclusively; all others share it.
static EXCLUSIVE: RwLock<()> = RwLock::new(());

fn bundled() -> ConptySource {
    ConptySource::Bundled(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../vendor/conpty/x64"))
}

fn small_env() -> Vec<(OsString, OsString)> {
    [
        "SystemRoot",
        "PATH",
        "TEMP",
        "USERPROFILE",
        "ComSpec",
        "PATHEXT",
    ]
    .into_iter()
    .map(|name| (name.into(), std::env::var_os(name).expect(name)))
    .collect()
}

#[derive(Default)]
struct State {
    output: Vec<u8>,
    chunks: usize,
    smallest_chunk: usize,
    largest_chunk: usize,
    exits: Vec<Exit>,
    output_after_exit: bool,
    output_len_at_exit: usize,
}

#[derive(Default)]
struct Watch {
    state: Mutex<State>,
    changed: Condvar,
}

#[derive(Clone, Default)]
struct Probe(Arc<Watch>);

impl Probe {
    fn state(&self) -> MutexGuard<'_, State> {
        self.0.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn wait_until(&self, what: &str, done: impl Fn(&State) -> bool) {
        let deadline = Instant::now() + WAIT;
        let mut state = self.state();
        while !done(&state) {
            let left = deadline.saturating_duration_since(Instant::now());
            assert!(
                !left.is_zero(),
                "timeout waiting for {what}; output so far: {:?}",
                tail(&state)
            );
            state = self
                .0
                .changed
                .wait_timeout(state, left)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
    }

    fn wait_text(&self, what: &str, done: impl Fn(&str) -> bool) {
        self.wait_until(what, |s| done(&plain(&s.output)));
    }

    fn wait_exit(&self) -> Exit {
        self.wait_until("exited", |s| !s.exits.is_empty());
        let state = self.state();
        assert_eq!(state.exits.len(), 1, "exited must be called exactly once");
        assert!(!state.output_after_exit, "output came after exited");
        assert_eq!(state.output_len_at_exit, state.output.len());
        state.exits[0]
    }

    fn text(&self) -> String {
        plain(&self.state().output)
    }
}

fn tail(state: &State) -> String {
    let text = String::from_utf8_lossy(&state.output);
    text.chars()
        .rev()
        .take(300)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect()
}

/// The output as text without escape sequences.
fn plain(bytes: &[u8]) -> String {
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != 0x1b {
            out.push(bytes[i]);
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
                while i < bytes.len()
                    && bytes[i] != 0x07
                    && !(bytes[i] == b'\\' && bytes[i - 1] == 0x1b)
                {
                    i += 1;
                }
                i += 1;
            }
            _ => i += 1,
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[derive(Clone, Default)]
struct Gate(Arc<(Mutex<(bool, bool)>, Condvar)>);

impl Gate {
    /// Blocks the caller until `open`, at most 15 s so that a broken test cannot hang.
    fn block(&self) {
        let (lock, changed) = &*self.0;
        let mut state = lock.lock().unwrap();
        state.0 = true;
        changed.notify_all();
        let deadline = Instant::now() + Duration::from_secs(15);
        while !state.1 {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return;
            }
            state = changed.wait_timeout(state, left).unwrap().0;
        }
    }

    fn wait_blocked(&self) {
        let (lock, changed) = &*self.0;
        let deadline = Instant::now() + WAIT;
        let mut state = lock.lock().unwrap();
        while !state.0 {
            let left = deadline.saturating_duration_since(Instant::now());
            assert!(!left.is_zero(), "the sink never received output");
            state = changed.wait_timeout(state, left).unwrap().0;
        }
    }

    fn open(&self) {
        let (lock, changed) = &*self.0;
        lock.lock().unwrap().1 = true;
        changed.notify_all();
    }
}

struct TestSink {
    probe: Probe,
    gate: Option<Gate>,
}

impl OutputSink for TestSink {
    fn output(&mut self, bytes: &[u8]) {
        {
            let mut state = self.probe.state();
            if !state.exits.is_empty() {
                state.output_after_exit = true;
            }
            state.output.extend_from_slice(bytes);
            state.chunks += 1;
            state.smallest_chunk = if state.chunks == 1 {
                bytes.len()
            } else {
                state.smallest_chunk.min(bytes.len())
            };
            state.largest_chunk = state.largest_chunk.max(bytes.len());
            self.probe.0.changed.notify_all();
        }
        if let Some(gate) = self.gate.take() {
            gate.block();
        }
    }

    fn exited(&mut self, exit: Exit) {
        let mut state = self.probe.state();
        state.output_len_at_exit = state.output.len();
        state.exits.push(exit);
        self.probe.0.changed.notify_all();
    }
}

struct Run<'a> {
    source: &'a ConptySource,
    program: &'a str,
    args: &'a [&'a str],
    env: Vec<(OsString, OsString)>,
    cwd: PathBuf,
    gate: Option<Gate>,
}

impl<'a> Run<'a> {
    fn new(source: &'a ConptySource, program: &'a str, args: &'a [&'a str]) -> Self {
        Run {
            source,
            program,
            args,
            env: small_env(),
            cwd: PathBuf::from(r"C:\Windows"),
            gate: None,
        }
    }

    fn start(self) -> (Pty, Probe) {
        let probe = Probe::default();
        let pty = Pty::spawn(
            SpawnOptions {
                program: self.program.into(),
                args: self.args.iter().map(OsString::from).collect(),
                cwd: self.cwd,
                env: self.env,
                size: Size { cols: 80, rows: 25 },
                source: self.source.clone(),
            },
            TestSink {
                probe: probe.clone(),
                gate: self.gate,
            },
        )
        .expect("spawn");
        (pty, probe)
    }
}

fn start(source: &ConptySource, program: &str, args: &[&str]) -> (Pty, Probe) {
    Run::new(source, program, args).start()
}

struct Process(HANDLE);

impl Process {
    fn open(pid: u32) -> Process {
        Process(
            unsafe {
                OpenProcess(
                    PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION,
                    false,
                    pid,
                )
            }
            .expect("OpenProcess"),
        )
    }

    fn ended_within(&self, wait: Duration) -> bool {
        unsafe { WaitForSingleObject(self.0, wait.as_millis() as u32) == WAIT_OBJECT_0 }
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

fn handle_count() -> u32 {
    let mut count = 0;
    unsafe { GetProcessHandleCount(GetCurrentProcess(), &mut count) }.unwrap();
    count
}

#[repr(C)]
struct MemoryCounters {
    cb: u32,
    page_fault_count: u32,
    peak_working_set: usize,
    working_set: usize,
    quota_peak_paged_pool: usize,
    quota_paged_pool: usize,
    quota_peak_non_paged_pool: usize,
    quota_non_paged_pool: usize,
    pagefile_usage: usize,
    peak_pagefile_usage: usize,
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn K32GetProcessMemoryInfo(process: HANDLE, counters: *mut MemoryCounters, cb: u32) -> i32;
}

fn committed_bytes() -> usize {
    let mut counters = MemoryCounters {
        cb: size_of::<MemoryCounters>() as u32,
        page_fault_count: 0,
        peak_working_set: 0,
        working_set: 0,
        quota_peak_paged_pool: 0,
        quota_paged_pool: 0,
        quota_peak_non_paged_pool: 0,
        quota_non_paged_pool: 0,
        pagefile_usage: 0,
        peak_pagefile_usage: 0,
    };
    assert_ne!(
        unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut counters, counters.cb) },
        0
    );
    counters.pagefile_usage
}

fn number_after(text: &str, label: &str) -> Option<u32> {
    let rest = &text[text.rfind(label)? + label.len()..];
    let digits: String = rest
        .trim_start()
        .chars()
        .take_while(char::is_ascii_digit)
        .collect();
    let complete = rest.trim_start().len() > digits.len();
    if complete { digits.parse().ok() } else { None }
}

fn elapsed(f: impl FnOnce()) -> Duration {
    let start = Instant::now();
    f();
    start.elapsed()
}

macro_rules! both {
    ($shared:ident: $($name:ident),+ $(,)?) => {
        $(
            mod $name {
                #[test]
                fn bundled() {
                    let _guard = super::EXCLUSIVE.$shared().unwrap_or_else(std::sync::PoisonError::into_inner);
                    super::$name(super::bundled());
                }

                #[test]
                fn system() {
                    let _guard = super::EXCLUSIVE.$shared().unwrap_or_else(std::sync::PoisonError::into_inner);
                    super::$name(super::ConptySource::System);
                }
            }
        )+
    };
}

both!(read: echo_output_and_exit, exit_code, environment_and_cwd_are_exactly_as_given, interactive_write_and_resize,
    ctrl_c_ends_a_program_even_when_the_parent_ignores_it, write_after_exit_and_kill, write_queue_is_bounded, kill_while_sink_is_blocked, drop_while_sink_is_blocked,
    kill_ends_children, device_attributes_query_is_answered, spawn_errors, blocked_sink_loses_nothing_from_a_for_loop,
    resize_and_write_do_not_wait_for_a_blocked_sink);
both!(write: blocked_sink_pauses_the_program, no_handle_leak);

fn echo_output_and_exit(source: ConptySource) {
    for round in 0..20 {
        let (pty, probe) = start(&source, CMD, &["/c", "echo hello"]);
        let exit = probe.wait_exit();
        assert_eq!(exit.code, 0, "round {round}");
        assert!(
            probe.text().contains("hello"),
            "round {round}: {:?}",
            probe.text()
        );
        drop(pty);
    }
    let (_pty, probe) = start(&source, CMD, &["/c", "echo hello"]);
    probe.wait_exit();
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(probe.state().exits.len(), 1);
}

fn exit_code(source: ConptySource) {
    let (_pty, probe) = start(&source, CMD, &["/c", "exit 7"]);
    assert_eq!(probe.wait_exit(), Exit { code: 7 });
}

fn environment_and_cwd_are_exactly_as_given(source: ConptySource) {
    let mut run = Run::new(&source, CMD, &["/c", "set & cd"]);
    run.env.push(("Den_Test_Var".into(), "given value".into()));
    run.cwd = std::env::temp_dir();
    let cwd = run.cwd.clone();
    let mut expected: Vec<String> = run
        .env
        .iter()
        .map(|(n, _)| n.to_string_lossy().to_lowercase())
        .collect();
    expected.push("prompt".into());
    let (_pty, probe) = run.start();
    probe.wait_exit();
    let text = probe.text();
    assert!(text.contains("Den_Test_Var=given value"), "{text:?}");
    assert!(
        text.to_lowercase().contains(
            &cwd.to_string_lossy()
                .to_lowercase()
                .trim_end_matches('\\')
                .to_string()
        ),
        "{text:?}"
    );
    let names: Vec<String> = text
        .lines()
        .filter_map(|line| line.split_once('='))
        .map(|(name, _)| name.trim().to_lowercase())
        .filter(|name| !name.is_empty() && !name.contains(' '))
        .collect();
    for name in &names {
        assert!(
            expected.contains(name),
            "unexpected variable {name} in {text:?}"
        );
    }
    for name in &expected {
        assert!(names.contains(name), "missing variable {name} in {text:?}");
    }
    for inherited in ["COMPUTERNAME=", "CARGO_MANIFEST_DIR=", "USERDOMAIN=", "OS="] {
        assert!(
            !text.contains(inherited),
            "{inherited} leaked into {text:?}"
        );
    }
}

fn interactive_write_and_resize(source: ConptySource) {
    let (pty, probe) = start(&source, CMD, &[]);
    probe.wait_text("the prompt", |t| t.contains(r"C:\Windows>"));
    pty.write(b"echo ab").unwrap();
    pty.write(b"c\r").unwrap();
    pty.write(b"echo xyz\r").unwrap();
    probe.wait_text("both echoes", |t| {
        t.matches("abc").count() >= 2 && t.matches("xyz").count() >= 2
    });
    let text = probe.text();
    assert!(
        text.rfind("abc").unwrap() < text.rfind("xyz").unwrap(),
        "{text:?}"
    );

    pty.resize(Size {
        cols: 100,
        rows: 30,
    })
    .unwrap();
    pty.write(b"mode con\r").unwrap();
    probe.wait_text("the new size", |t| {
        number_after(t, "Columns:") == Some(100) && number_after(t, "Lines:") == Some(30)
    });
    assert!(pty.resize(Size { cols: 0, rows: 30 }).is_err());

    pty.write(b"exit 3\r").unwrap();
    assert_eq!(probe.wait_exit().code, 3);
    assert!(
        !probe.text().contains("61;6;7;21"),
        "the reply to a query was typed into the program"
    );
}

fn ctrl_c_ends_a_program_even_when_the_parent_ignores_it(source: ConptySource) {
    unsafe { SetConsoleCtrlHandler(None, true) }.unwrap();
    let (pty, probe) = start(&source, PING, &["-n", "60", "127.0.0.1"]);
    probe.wait_text("a reply", |t| t.contains("TTL"));
    pty.write(b"\x03").unwrap();
    probe.wait_exit();
}

fn write_after_exit_and_kill(source: ConptySource) {
    let (pty, probe) = start(&source, CMD, &["/c", "exit"]);
    probe.wait_exit();
    assert_eq!(
        pty.write(b"x").unwrap_err().kind(),
        io::ErrorKind::BrokenPipe
    );
    pty.kill().expect("kill after exit");
    drop(pty);

    let (pty, probe) = start(&source, CMD, &[]);
    probe.wait_text("the prompt", |t| t.contains(r"C:\Windows>"));
    pty.kill().unwrap();
    assert_eq!(
        pty.write(b"x").unwrap_err().kind(),
        io::ErrorKind::BrokenPipe
    );
    probe.wait_exit();
    pty.kill().expect("a second kill");
}

fn write_queue_is_bounded(source: ConptySource) {
    let (pty, _probe) = start(&source, CMD, &["/c", "ping -n 20 127.0.0.1 >nul"]);
    let too_big = vec![b'a'; 1024 * 1024 + 1];
    assert_eq!(
        pty.write(&too_big).unwrap_err().kind(),
        io::ErrorKind::WouldBlock
    );
    pty.write(&vec![b'a'; 1024 * 1024]).unwrap();
    pty.write(b"").unwrap();
    let deadline = Instant::now() + WAIT;
    while let Err(e) = pty.write(b"a") {
        assert_eq!(e.kind(), io::ErrorKind::WouldBlock);
        assert!(Instant::now() < deadline, "the queue never drained");
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn blocked(source: &ConptySource, command: &str) -> (Pty, Probe, Gate) {
    let gate = Gate::default();
    let args = ["/c", command];
    let mut run = Run::new(source, CMD, &args);
    run.cwd = PathBuf::from(env!("CARGO_TARGET_TMPDIR"));
    run.gate = Some(gate.clone());
    let (pty, probe) = run.start();
    gate.wait_blocked();
    (pty, probe, gate)
}

fn numbered_lines(text: &str) -> Vec<u32> {
    text.lines()
        .filter_map(|line| line.get(..6)?.trim().parse().ok())
        .collect()
}

fn kill_while_sink_is_blocked(source: ConptySource) {
    let (pty, probe, gate) = blocked(&source, LOOP);
    let took = elapsed(|| pty.kill().unwrap());
    assert!(took < Duration::from_secs(1), "kill took {took:?}");
    gate.open();
    probe.wait_exit();
}

fn resize_and_write_do_not_wait_for_a_blocked_sink(source: ConptySource) {
    let (pty, probe, gate) = blocked(&source, LOOP);
    std::thread::sleep(Duration::from_millis(500));
    let took = elapsed(|| {
        pty.resize(Size {
            cols: 100,
            rows: 30,
        })
        .unwrap();
        pty.write(b"x").unwrap();
    });
    assert!(
        took < Duration::from_secs(1),
        "resize and write took {took:?}"
    );
    drop(pty);
    gate.open();
    probe.wait_exit();
}

fn drop_while_sink_is_blocked(source: ConptySource) {
    let (pty, probe, gate) = blocked(&source, LOOP);
    let took = elapsed(|| drop(pty));
    assert!(took < Duration::from_secs(1), "drop took {took:?}");
    gate.open();
    probe.wait_exit();
}

/// Through a console `for /L` writes only about 10,000 lines a second and `type` about 1 MB a
/// second, so this test uses `type` on a file that takes the program about 1.7 s unblocked.
fn blocked_sink_pauses_the_program(source: ConptySource) {
    const LINES: u32 = 60000;
    let text: String = (1..=LINES)
        .map(|i| format!("{i:06} the quick brown fox\r\n"))
        .collect();
    std::fs::write(
        PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("lines.txt"),
        text,
    )
    .unwrap();

    let (pty, probe, gate) = blocked(&source, "type lines.txt");
    let program = Process::open(pty.pid());
    let before = committed_bytes();
    std::thread::sleep(Duration::from_millis(2300));
    assert!(
        !program.ended_within(Duration::ZERO),
        "the program ran to its end while nobody read its output"
    );
    let grown = committed_bytes().saturating_sub(before);
    assert!(
        grown < 4 * 1024 * 1024,
        "memory grew by {grown} bytes while blocked"
    );

    gate.open();
    assert_eq!(probe.wait_exit().code, 0);
    let state = probe.state();
    assert!(
        state.smallest_chunk >= 1 && state.largest_chunk <= 65536,
        "{} {}",
        state.smallest_chunk,
        state.largest_chunk
    );
    let numbers = numbered_lines(&plain(&state.output));
    assert_eq!(
        numbers.len(),
        LINES as usize,
        "lines lost; first {:?} last {:?}",
        numbers.first(),
        numbers.last()
    );
    assert!(
        numbers.windows(2).all(|w| w[0] + 1 == w[1]),
        "lines out of order or missing"
    );
}

fn blocked_sink_loses_nothing_from_a_for_loop(source: ConptySource) {
    let (_pty, probe, gate) = blocked(&source, "for /L %i in (1,1,20000) do @echo %i");
    std::thread::sleep(Duration::from_secs(2));
    gate.open();
    assert_eq!(probe.wait_exit().code, 0);
    let numbers: Vec<u32> = probe
        .text()
        .lines()
        .filter_map(|line| line.trim().parse().ok())
        .collect();
    assert_eq!(
        numbers.len(),
        20000,
        "first {:?} last {:?}",
        numbers.first(),
        numbers.last()
    );
    assert!(
        numbers.windows(2).all(|w| w[0] + 1 == w[1]),
        "lines out of order or missing"
    );
}

fn kill_ends_children(source: ConptySource) {
    let script = "$p = Start-Process cmd -ArgumentList '/k' -WindowStyle Hidden -PassThru; 'CHILD=' + $p.Id; Start-Sleep 60";
    let (pty, probe) = start(&source, POWERSHELL, &["-NoProfile", "-Command", script]);
    probe.wait_text("the child pid", |t| number_after(t, "CHILD=").is_some());
    let child = Process::open(number_after(&probe.text(), "CHILD=").unwrap());
    let parent = Process::open(pty.pid());
    assert!(
        !child.ended_within(Duration::ZERO),
        "the child is not running before the kill"
    );
    pty.kill().unwrap();
    assert!(
        child.ended_within(Duration::from_secs(5)),
        "the child survived the kill"
    );
    assert!(parent.ended_within(Duration::from_secs(5)));
    probe.wait_exit();
}

fn device_attributes_query_is_answered(source: ConptySource) {
    let script = "Start-Sleep -Milliseconds 1500; 'EARLY=' + [Console]::KeyAvailable; [Console]::Write([char]27 + '[c'); $s = ''; while ($true) { $k = [Console]::ReadKey($true); $s += $k.KeyChar; if ($k.KeyChar -eq 'c') { break } }; 'REPLY=' + ($s -replace [char]27, 'ESC') + '='";
    let (_pty, probe) = start(&source, POWERSHELL, &["-NoProfile", "-Command", script]);
    probe.wait_exit();
    let text = probe.text();
    assert!(
        text.contains("EARLY=False"),
        "stray input at startup: {text:?}"
    );
    assert!(
        text.contains("REPLY=ESC[?61;6;7;21;22;23;24;28;32;42c="),
        "{text:?}"
    );
    assert!(
        !probe.state().output.windows(3).any(|w| w == b"\x1b[c"),
        "the query reached the sink"
    );
}

fn spawn_errors(source: ConptySource) {
    let sink = || TestSink {
        probe: Probe::default(),
        gate: None,
    };
    let options = |program: &str, size: Size| SpawnOptions {
        program: program.into(),
        args: vec![],
        cwd: r"C:\Windows".into(),
        env: small_env(),
        size,
        source: source.clone(),
    };
    let ok = Size { cols: 80, rows: 25 };
    assert!(Pty::spawn(options(r"C:\no\such\program.exe", ok), sink()).is_err());
    assert!(Pty::spawn(options(CMD, Size { cols: 0, rows: 25 }), sink()).is_err());
    let mut bad_cwd = options(CMD, ok);
    bad_cwd.cwd = r"C:\no\such\folder".into();
    assert!(Pty::spawn(bad_cwd, sink()).is_err());
}

fn failing_spawn(source: &ConptySource) {
    let options = SpawnOptions {
        program: r"C:\no\such\program.exe".into(),
        args: vec![],
        cwd: r"C:\Windows".into(),
        env: small_env(),
        size: Size { cols: 80, rows: 25 },
        source: source.clone(),
    };
    let sink = TestSink {
        probe: Probe::default(),
        gate: None,
    };
    assert!(Pty::spawn(options, sink).is_err());
}

fn no_handle_leak(source: ConptySource) {
    let (pty, probe) = start(&source, CMD, &["/c", "echo warm up"]);
    probe.wait_exit();
    drop(pty);
    // The first error of the process loads the error-info library once: about 15 handles.
    failing_spawn(&source);
    std::thread::sleep(Duration::from_millis(300));
    let before = handle_count();
    for _ in 0..10 {
        failing_spawn(&source);
    }
    let probes: Vec<Probe> = std::thread::scope(|scope| {
        let workers: Vec<_> = (0..20)
            .map(|i| {
                let source = &source;
                scope.spawn(move || {
                    let (pty, probe) = start(source, CMD, &[]);
                    if i % 2 == 0 {
                        probe.wait_text("the prompt", |t| t.contains(r"C:\Windows>"));
                    }
                    drop(pty);
                    probe
                })
            })
            .collect();
        workers.into_iter().map(|w| w.join().unwrap()).collect()
    });
    for probe in &probes {
        probe.wait_exit();
    }
    let deadline = Instant::now() + Duration::from_secs(5);
    let mut after = handle_count();
    while after > before + 10 && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(100));
        after = handle_count();
    }
    assert!(
        after <= before + 10,
        "handles before {before}, after {after}"
    );
    println!("handles before {before}, after {after}");
}
