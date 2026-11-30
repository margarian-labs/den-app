//! Den's console module: one program in a Windows pseudo console, raw bytes in and out, one Job
//! Object per program. Knows nothing of Claude Code and nothing of the window.

mod query;
mod win;

use std::collections::VecDeque;
use std::ffi::OsString;
use std::io;
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex};
use std::thread;

use windows::Win32::Foundation::HANDLE;
use windows::Win32::Storage::FileSystem::{ReadFile, WriteFile};
use windows::Win32::System::JobObjects::TerminateJobObject;
use windows::Win32::System::Threading::{
    GetExitCodeProcess, INFINITE, ResumeThread, WaitForSingleObject,
};

use query::{Filter, REPLY};
use win::{Handle, Launched, PseudoConsole, io_err};

const CHUNK: usize = 64 * 1024;
const INPUT_CAPACITY: usize = 1024 * 1024;
const KILLED_EXIT_CODE: u32 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Size {
    pub cols: u16,
    pub rows: u16,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ConptySource {
    /// A folder with `conpty.dll` and `OpenConsole.exe` side by side.
    Bundled(PathBuf),
    System,
}

#[derive(Clone, Debug)]
pub struct SpawnOptions {
    /// Full path of an `.exe`.
    pub program: PathBuf,
    pub args: Vec<OsString>,
    pub cwd: PathBuf,
    /// The complete environment of the program. Nothing is inherited.
    pub env: Vec<(OsString, OsString)>,
    pub size: Size,
    pub source: ConptySource,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Exit {
    pub code: u32,
}

/// Receives what the program writes.
pub trait OutputSink: Send + 'static {
    /// Called on the reader thread, in order, with 1 to 65,536 bytes. It may block: nobody then
    /// reads the console's output pipe, so the program is paused and nothing is lost.
    fn output(&mut self, bytes: &[u8]);

    /// Called once, after the last `output` call, when the program is gone and the pipe is empty.
    fn exited(&mut self, exit: Exit);
}

/// A running program. Dropping it ends the program and everything the program started.
pub struct Pty {
    shared: Arc<Shared>,
}

impl Pty {
    /// Starts the program. Output that is ready before this returns is not lost.
    pub fn spawn(options: SpawnOptions, sink: impl OutputSink) -> io::Result<Pty> {
        let Launched {
            job,
            pseudo_console,
            process,
            main_thread,
            pid,
            input,
            output,
        } = win::launch(&options)?;
        let shared = Arc::new(Shared {
            job,
            process,
            pid,
            pseudo_console: Mutex::new(Some(pseudo_console)),
            input: Mutex::new(Input::default()),
            input_ready: Condvar::new(),
        });
        let pty = Pty { shared };
        if let Err(e) = pty.shared.start(output, input, main_thread, sink) {
            let _ = pty.kill();
            pty.shared.close_pseudo_console();
            return Err(e);
        }
        Ok(pty)
    }

    pub fn pid(&self) -> u32 {
        self.shared.pid
    }

    /// Queues bytes for the program's input and returns at once. The queue holds 1 MiB; when it is
    /// full the call fails with `ErrorKind::WouldBlock` and nothing is queued. Bytes are written in
    /// order and never changed.
    pub fn write(&self, bytes: &[u8]) -> io::Result<()> {
        self.shared.write(bytes)
    }

    pub fn resize(&self, size: Size) -> io::Result<()> {
        match &*self.shared.pseudo_console.lock().unwrap() {
            Some(pseudo_console) => pseudo_console.resize(size),
            None => Err(io::ErrorKind::BrokenPipe.into()),
        }
    }

    /// Ends the program and all its children at once.
    pub fn kill(&self) -> io::Result<()> {
        self.shared.close_input();
        unsafe { TerminateJobObject(self.shared.job.0, KILLED_EXIT_CODE) }.map_err(io_err)
    }
}

impl Drop for Pty {
    fn drop(&mut self) {
        let _ = self.kill();
    }
}

#[derive(Default)]
struct Input {
    queue: VecDeque<Vec<u8>>,
    /// Bytes queued or being written: a chunk leaves the count only once it is in the pipe.
    bytes: usize,
    closed: bool,
}

/// What the `Pty` and its three threads share. The threads end on their own after the program is
/// gone, so the last owner of this is usually the reader thread.
struct Shared {
    job: Handle,
    process: Handle,
    pid: u32,
    /// Taken out and closed exactly once, outside the lock.
    pseudo_console: Mutex<Option<PseudoConsole>>,
    input: Mutex<Input>,
    input_ready: Condvar,
}

impl Shared {
    /// The reader must be running before the program is, so none of its output is lost. When a
    /// thread cannot be started the caller ends the program and closes the console, which also
    /// ends the threads that did start.
    fn start(
        self: &Arc<Self>,
        output: Handle,
        input: Handle,
        main_thread: Handle,
        sink: impl OutputSink,
    ) -> io::Result<()> {
        let shared = self.clone();
        thread::Builder::new()
            .name("den-pty-read".into())
            .spawn(move || shared.read_loop(output, sink))?;
        let shared = self.clone();
        thread::Builder::new()
            .name("den-pty-write".into())
            .spawn(move || shared.write_loop(input))?;
        let shared = self.clone();
        thread::Builder::new()
            .name("den-pty-wait".into())
            .spawn(move || shared.wait_loop())?;
        if unsafe { ResumeThread(main_thread.0) } == u32::MAX {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    fn read_loop(&self, output: Handle, mut sink: impl OutputSink) {
        let mut filter = Filter::default();
        let mut raw = vec![0u8; CHUNK];
        // A held-back prefix of up to 3 bytes can come in front of a full read.
        let mut cooked = Vec::with_capacity(CHUNK + 3);
        loop {
            let mut read = 0;
            if unsafe { ReadFile(output.0, Some(&mut raw), Some(&mut read), None) }.is_err()
                || read == 0
            {
                break;
            }
            cooked.clear();
            for _ in 0..filter.feed(&raw[..read as usize], &mut cooked) {
                let _ = self.write(REPLY);
            }
            cooked.chunks(CHUNK).for_each(|chunk| sink.output(chunk));
        }
        cooked.clear();
        filter.finish(&mut cooked);
        cooked.chunks(CHUNK).for_each(|chunk| sink.output(chunk));
        sink.exited(Exit {
            code: self.exit_code(),
        });
    }

    fn exit_code(&self) -> u32 {
        let mut code = 0;
        unsafe {
            WaitForSingleObject(self.process.0, INFINITE);
            let _ = GetExitCodeProcess(self.process.0, &mut code);
        }
        code
    }

    fn write_loop(&self, pipe: Handle) {
        loop {
            let chunk = {
                let mut input = self.input.lock().unwrap();
                loop {
                    if input.closed {
                        return;
                    }
                    if let Some(chunk) = input.queue.pop_front() {
                        break chunk;
                    }
                    input = self.input_ready.wait(input).unwrap();
                }
            };
            if write_all(pipe.0, &chunk).is_err() {
                self.close_input();
                return;
            }
            let mut input = self.input.lock().unwrap();
            input.bytes = input.bytes.saturating_sub(chunk.len());
        }
    }

    /// The pseudo console may only be closed after the program is gone, and on some Windows
    /// versions the close waits until the reader has drained the output pipe. Here it runs on a
    /// thread of its own, so a reader that is blocked in the sink can never deadlock it, and
    /// `kill` never waits for it.
    fn wait_loop(&self) {
        unsafe { WaitForSingleObject(self.process.0, INFINITE) };
        self.close_input();
        self.close_pseudo_console();
    }

    fn close_pseudo_console(&self) {
        let pseudo_console = self.pseudo_console.lock().unwrap().take();
        drop(pseudo_console);
    }

    fn write(&self, bytes: &[u8]) -> io::Result<()> {
        let mut input = self.input.lock().unwrap();
        if input.closed {
            return Err(io::ErrorKind::BrokenPipe.into());
        }
        if input.bytes + bytes.len() > INPUT_CAPACITY {
            return Err(io::ErrorKind::WouldBlock.into());
        }
        if !bytes.is_empty() {
            input.bytes += bytes.len();
            input.queue.push_back(bytes.to_vec());
            self.input_ready.notify_one();
        }
        Ok(())
    }

    fn close_input(&self) {
        let mut input = self.input.lock().unwrap();
        input.closed = true;
        input.queue.clear();
        input.bytes = 0;
        self.input_ready.notify_all();
    }
}

fn write_all(pipe: HANDLE, mut bytes: &[u8]) -> io::Result<()> {
    while !bytes.is_empty() {
        let mut written = 0;
        unsafe { WriteFile(pipe, Some(bytes), Some(&mut written), None) }.map_err(io_err)?;
        if written == 0 {
            return Err(io::ErrorKind::WriteZero.into());
        }
        bytes = &bytes[written as usize..];
    }
    Ok(())
}
