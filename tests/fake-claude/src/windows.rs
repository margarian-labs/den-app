use std::ffi::c_void;
use std::fs::OpenOptions;
use std::io::{self, BufWriter, Read, Write};
use std::process::{Command, exit};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

type Handle = *mut c_void;

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Coord {
    x: i16,
    y: i16,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Rect {
    left: i16,
    top: i16,
    right: i16,
    bottom: i16,
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct ScreenInfo {
    size: Coord,
    cursor: Coord,
    attributes: u16,
    window: Rect,
    maximum_window: Coord,
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetStdHandle(which: u32) -> Handle;
    fn GetConsoleMode(handle: Handle, mode: *mut u32) -> i32;
    fn SetConsoleMode(handle: Handle, mode: u32) -> i32;
    fn GetConsoleScreenBufferInfo(handle: Handle, info: *mut ScreenInfo) -> i32;
    fn SetConsoleCtrlHandler(
        handler: Option<unsafe extern "system" fn(u32) -> i32>,
        add: i32,
    ) -> i32;
}

const STD_INPUT: u32 = -10i32 as u32;
const STD_OUTPUT: u32 = -11i32 as u32;
const COOKED: u32 = 0x1 | 0x2 | 0x4;
const VT_INPUT: u32 = 0x200;
const END: u8 = 0x1d;
const FILLER: &str = "lorem ipsum dolor sit amet ";

/// The console input as bytes, unchanged by the console; the old mode comes back on drop.
struct RawInput {
    handle: Handle,
    old: Option<u32>,
}

impl RawInput {
    fn new() -> RawInput {
        let handle = unsafe { GetStdHandle(STD_INPUT) };
        let mut mode = 0;
        let old = (unsafe { GetConsoleMode(handle, &mut mode) } != 0).then_some(mode);
        if let Some(mode) = old {
            unsafe { SetConsoleMode(handle, (mode & !COOKED) | VT_INPUT) };
        }
        RawInput { handle, old }
    }
}

impl Drop for RawInput {
    fn drop(&mut self) {
        if let Some(mode) = self.old {
            unsafe { SetConsoleMode(self.handle, mode) };
        }
    }
}

fn line(text: &str) {
    let mut out = io::stdout().lock();
    let end = if raw_output() { "\r\n" } else { "\n" };
    let _ = write!(out, "{text}{end}");
    let _ = out.flush();
}

fn raw_output() -> bool {
    let handle = unsafe { GetStdHandle(STD_OUTPUT) };
    let mut mode = 0;
    unsafe { GetConsoleMode(handle, &mut mode) != 0 }
}

fn hex(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<Vec<_>>()
        .join(" ")
}

fn unhex(text: &str) -> Vec<u8> {
    let digits: Vec<u8> = text.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    digits
        .chunks(2)
        .map(|pair| {
            let pair = std::str::from_utf8(pair).unwrap_or_else(|_| usage());
            u8::from_str_radix(pair, 16).unwrap_or_else(|_| usage())
        })
        .collect()
}

fn usage() -> ! {
    eprintln!(
        "usage: fake-claude echo-bytes LOG | flood MB | flood-forever | trickle LINES_PER_SECOND SECONDS | hang | spawn-hang | query HEX [MS] | size [SECONDS] | exit CODE [MS] | write HEX | env NAME"
    );
    exit(2);
}

fn echo_bytes(log: &str) {
    let _raw = RawInput::new();
    let mut log = OpenOptions::new()
        .create(true)
        .append(true)
        .open(log)
        .expect("log file");
    let start = Instant::now();
    line("READY");
    let mut buffer = [0u8; 4096];
    loop {
        let n = io::stdin().lock().read(&mut buffer).unwrap_or(0);
        if n == 0 {
            return;
        }
        let bytes = &buffer[..n];
        let _ = writeln!(log, "{} {}", start.elapsed().as_millis(), hex(bytes));
        let _ = log.flush();
        if bytes.contains(&END) {
            line("BYE");
            return;
        }
    }
}

fn flood_line(number: u64) -> String {
    let head = format!("F{number:08} ");
    let mut text = head + &FILLER.repeat(4);
    text.truncate(78);
    text + "\r\n"
}

fn flood(megabytes: u64) {
    let mut out = BufWriter::new(io::stdout().lock());
    let target = megabytes * 1_048_576;
    let (mut written, mut number) = (0u64, 0u64);
    while written < target {
        number += 1;
        let text = flood_line(number);
        out.write_all(text.as_bytes()).expect("stdout");
        written += text.len() as u64;
    }
    out.write_all(format!("FLOOD-END {number}\r\n").as_bytes())
        .expect("stdout");
    out.flush().expect("stdout");
}

fn trickle(per_second: u32, seconds: u64) {
    let gap = Duration::from_secs(1) / per_second.max(1);
    let until = Instant::now() + Duration::from_secs(seconds);
    let mut number = 0;
    while Instant::now() < until {
        number += 1;
        let mut out = io::stdout().lock();
        out.write_all(flood_line(number).as_bytes())
            .expect("stdout");
        out.flush().expect("stdout");
        drop(out);
        thread::sleep(gap);
    }
    line(&format!("TRICKLE-END {number}"));
}

unsafe extern "system" fn ignore(_event: u32) -> i32 {
    1
}

fn hang() -> ! {
    unsafe { SetConsoleCtrlHandler(Some(ignore), 1) };
    line(&format!("HANG {}", std::process::id()));
    loop {
        thread::sleep(Duration::from_secs(3600));
    }
}

#[expect(clippy::zombie_processes)]
fn spawn_hang() -> ! {
    let exe = std::env::current_exe().expect("current exe");
    let child = Command::new(exe).arg("hang").spawn().expect("child");
    line(&format!("CHILD {} SELF {}", child.id(), std::process::id()));
    loop {
        thread::sleep(Duration::from_secs(3600));
    }
}

fn query(sequence: &str, wait: Duration) {
    let bytes = unhex(sequence);
    let _raw = RawInput::new();
    let mut out = io::stdout().lock();
    out.write_all(&bytes).expect("stdout");
    out.flush().expect("stdout");
    drop(out);
    let reply = Arc::new(Mutex::new(Vec::new()));
    let sink = reply.clone();
    thread::spawn(move || {
        let mut buffer = [0u8; 4096];
        while let Ok(n) = io::stdin().lock().read(&mut buffer) {
            if n == 0 {
                return;
            }
            sink.lock().unwrap().extend_from_slice(&buffer[..n]);
        }
    });
    thread::sleep(wait);
    let got = reply.lock().unwrap().clone();
    drop(_raw);
    let text = hex(&got).replace(' ', "");
    line(&format!("REPLY {text}"));
}

fn columns_rows() -> (i16, i16) {
    let handle = unsafe { GetStdHandle(STD_OUTPUT) };
    let mut info = ScreenInfo::default();
    unsafe { GetConsoleScreenBufferInfo(handle, &mut info) };
    let window = info.window;
    (
        window.right - window.left + 1,
        window.bottom - window.top + 1,
    )
}

fn size(seconds: u64) {
    let mut last = columns_rows();
    line(&format!("SIZE {} {}", last.0, last.1));
    let until = Instant::now() + Duration::from_secs(seconds);
    while Instant::now() < until {
        thread::sleep(Duration::from_millis(100));
        let now = columns_rows();
        if now != last {
            last = now;
            line(&format!("SIZE {} {}", last.0, last.1));
        }
    }
}

fn number<T: std::str::FromStr>(text: Option<&String>) -> T {
    text.and_then(|t| t.parse().ok()).unwrap_or_else(|| usage())
}

pub fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(mode) = args.first() else { usage() };
    match mode.as_str() {
        "echo-bytes" => echo_bytes(args.get(1).unwrap_or_else(|| usage())),
        "flood" => flood(number(args.get(1))),
        "flood-forever" => flood(u64::MAX / 2_097_152),
        "trickle" => trickle(number(args.get(1)), number(args.get(2))),
        "hang" => hang(),
        "spawn-hang" => spawn_hang(),
        "query" => query(
            args.get(1).unwrap_or_else(|| usage()),
            Duration::from_millis(
                args.get(2)
                    .map_or(500, |t| t.parse().unwrap_or_else(|_| usage())),
            ),
        ),
        "size" => size(
            args.get(1)
                .map_or(0, |t| t.parse().unwrap_or_else(|_| usage())),
        ),
        "exit" => {
            thread::sleep(Duration::from_millis(
                args.get(2)
                    .map_or(0, |t| t.parse().unwrap_or_else(|_| usage())),
            ));
            exit(number(args.get(1)));
        }
        "write" => {
            let mut out = io::stdout().lock();
            out.write_all(&unhex(args.get(1).unwrap_or_else(|| usage())))
                .expect("stdout");
            out.flush().expect("stdout");
        }
        "env" => {
            let name = args.get(1).unwrap_or_else(|| usage());
            match std::env::var_os(name) {
                Some(value) => line(&format!("ENV {name}={}", value.to_string_lossy())),
                None => line(&format!("ENV {name} unset")),
            }
        }
        _ => usage(),
    }
}
