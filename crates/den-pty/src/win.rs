//! The Windows side: handles, the console functions of both sources, the program start.

use std::ffi::{OsStr, OsString, c_void};
use std::io;
use std::mem::{size_of, size_of_val, transmute_copy};
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::ptr;
use std::sync::Mutex;

use windows::Win32::Foundation::{CloseHandle, HANDLE, HMODULE, INVALID_HANDLE_VALUE};
use windows::Win32::System::Console::{COORD, HPCON, SetConsoleCtrlHandler};
use windows::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOBOBJECT_BASIC_LIMIT_INFORMATION, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JobObjectExtendedLimitInformation, SetInformationJobObject,
};
use windows::Win32::System::LibraryLoader::{
    GetModuleHandleW, GetProcAddress, LOAD_WITH_ALTERED_SEARCH_PATH, LoadLibraryExW,
};
use windows::Win32::System::Pipes::CreatePipe;
use windows::Win32::System::Threading::{
    CREATE_SUSPENDED, CREATE_UNICODE_ENVIRONMENT, CreateProcessW, DeleteProcThreadAttributeList,
    EXTENDED_STARTUPINFO_PRESENT, InitializeProcThreadAttributeList, LPPROC_THREAD_ATTRIBUTE_LIST,
    PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, PROCESS_INFORMATION, STARTF_USESTDHANDLES, STARTUPINFOEXW,
    STARTUPINFOW, TerminateProcess, UpdateProcThreadAttribute,
};
use windows::core::{HRESULT, PCSTR, PCWSTR, PWSTR, s, w};

use crate::{ConptySource, Size, SpawnOptions};

/// Both pipes of a console are this big, so one read can fill a whole 64 KiB chunk.
const PIPE_BUFFER: u32 = 64 * 1024;

pub(crate) fn io_err(e: windows::core::Error) -> io::Error {
    let code = e.code().0;
    if code as u32 >> 16 == 0x8007 {
        io::Error::from_raw_os_error(code & 0xFFFF)
    } else {
        io::Error::other(e.message())
    }
}

pub(crate) struct Handle(pub(crate) HANDLE);

// A kernel handle is usable from any thread.
unsafe impl Send for Handle {}
unsafe impl Sync for Handle {}

impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

type CreateFn = unsafe extern "system" fn(COORD, HANDLE, HANDLE, u32, *mut HPCON) -> HRESULT;
type ResizeFn = unsafe extern "system" fn(HPCON, COORD) -> HRESULT;
type CloseFn = unsafe extern "system" fn(HPCON);

#[derive(Clone, Copy)]
pub(crate) struct Console {
    create: CreateFn,
    resize: ResizeFn,
    close: CloseFn,
}

// The bundled library is never unloaded: its functions are called from threads that outlive `Pty`.
static BUNDLED: Mutex<Vec<(PathBuf, Console)>> = Mutex::new(Vec::new());

unsafe fn symbol<T: Copy>(module: HMODULE, name: PCSTR) -> io::Result<T> {
    match unsafe { GetProcAddress(module, name) } {
        Some(function) => Ok(unsafe { transmute_copy(&function) }),
        None => Err(io::Error::last_os_error()),
    }
}

impl Console {
    pub(crate) fn load(source: &ConptySource) -> io::Result<Console> {
        match source {
            ConptySource::System => unsafe {
                let kernel32 = GetModuleHandleW(w!("kernel32.dll")).map_err(io_err)?;
                Ok(Console {
                    create: symbol(kernel32, s!("CreatePseudoConsole"))?,
                    resize: symbol(kernel32, s!("ResizePseudoConsole"))?,
                    close: symbol(kernel32, s!("ClosePseudoConsole"))?,
                })
            },
            ConptySource::Bundled(folder) => {
                let dll = std::path::absolute(folder.join("conpty.dll"))?;
                let mut loaded = BUNDLED.lock().unwrap();
                if let Some((_, console)) = loaded.iter().find(|(path, _)| *path == dll) {
                    return Ok(*console);
                }
                let wide = wide_z(dll.as_os_str())?;
                let console = unsafe {
                    let module =
                        LoadLibraryExW(PCWSTR(wide.as_ptr()), None, LOAD_WITH_ALTERED_SEARCH_PATH)
                            .map_err(io_err)?;
                    Console {
                        create: symbol(module, s!("ConptyCreatePseudoConsole"))?,
                        resize: symbol(module, s!("ConptyResizePseudoConsole"))?,
                        close: symbol(module, s!("ConptyClosePseudoConsole"))?,
                    }
                };
                loaded.push((dll, console));
                Ok(console)
            }
        }
    }
}

/// Closing it ends the console host; on some Windows versions that blocks until the output pipe
/// has been drained, so it must never run on the thread that drains.
pub(crate) struct PseudoConsole {
    hpc: HPCON,
    console: Console,
}

impl PseudoConsole {
    fn new(console: Console, size: COORD, input: &Handle, output: &Handle) -> io::Result<Self> {
        let mut hpc = HPCON::default();
        unsafe { (console.create)(size, input.0, output.0, 0, &mut hpc) }
            .ok()
            .map_err(io_err)?;
        Ok(PseudoConsole { hpc, console })
    }

    pub(crate) fn resize(&self, size: Size) -> io::Result<()> {
        unsafe { (self.console.resize)(self.hpc, coord(size)?) }
            .ok()
            .map_err(io_err)
    }
}

impl Drop for PseudoConsole {
    fn drop(&mut self) {
        unsafe { (self.console.close)(self.hpc) }
    }
}

fn coord(size: Size) -> io::Result<COORD> {
    match (i16::try_from(size.cols), i16::try_from(size.rows)) {
        (Ok(x @ 1..), Ok(y @ 1..)) => Ok(COORD { X: x, Y: y }),
        _ => Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "size must be 1 to 32767",
        )),
    }
}

fn units(text: &OsStr) -> io::Result<Vec<u16>> {
    let units: Vec<u16> = text.encode_wide().collect();
    if units.contains(&0) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "text contains a NUL",
        ));
    }
    Ok(units)
}

fn wide_z(text: &OsStr) -> io::Result<Vec<u16>> {
    let mut wide = units(text)?;
    wide.push(0);
    Ok(wide)
}

fn push_arg(out: &mut Vec<u16>, arg: &OsStr, always_quote: bool) -> io::Result<()> {
    let arg = units(arg)?;
    let special = |&u: &u16| matches!(u, 0x20 | 0x09 | 0x0A | 0x0B | 0x22);
    if !always_quote && !arg.is_empty() && !arg.iter().any(special) {
        out.extend(arg);
        return Ok(());
    }
    let (quote, backslash) = (u16::from(b'"'), u16::from(b'\\'));
    out.push(quote);
    let mut backslashes = 0;
    for u in arg {
        if u == backslash {
            backslashes += 1;
            continue;
        }
        let escaped = if u == quote {
            backslashes * 2 + 1
        } else {
            backslashes
        };
        out.extend(std::iter::repeat_n(backslash, escaped));
        out.push(u);
        backslashes = 0;
    }
    out.extend(std::iter::repeat_n(backslash, backslashes * 2));
    out.push(quote);
    Ok(())
}

fn command_line(program: &Path, args: &[OsString]) -> io::Result<Vec<u16>> {
    let mut line = Vec::new();
    push_arg(&mut line, program.as_os_str(), true)?;
    for arg in args {
        line.push(u16::from(b' '));
        push_arg(&mut line, arg, false)?;
    }
    line.push(0);
    Ok(line)
}

fn upper(unit: u16) -> u16 {
    let Some(c) = char::from_u32(u32::from(unit)) else {
        return unit;
    };
    let mut upper = c.to_uppercase();
    match (upper.next(), upper.next()) {
        (Some(c), None) => u16::try_from(u32::from(c)).unwrap_or(unit),
        _ => unit,
    }
}

fn env_block(env: &[(OsString, OsString)]) -> io::Result<Vec<u16>> {
    let equals = u16::from(b'=');
    let mut vars = Vec::with_capacity(env.len());
    for (name, value) in env {
        let (name, value) = (units(name)?, units(value)?);
        if name.is_empty() || name[1..].contains(&equals) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "bad variable name",
            ));
        }
        vars.push((name, value));
    }
    vars.sort_by_cached_key(|(name, _)| name.iter().map(|&u| upper(u)).collect::<Vec<_>>());
    let mut block = Vec::new();
    for (name, value) in vars {
        block.extend(name);
        block.push(equals);
        block.extend(value);
        block.push(0);
    }
    block.push(0);
    if block.len() == 1 {
        block.push(0);
    }
    Ok(block)
}

fn pipe() -> io::Result<(Handle, Handle)> {
    let (mut read, mut write) = (HANDLE::default(), HANDLE::default());
    unsafe { CreatePipe(&mut read, &mut write, None, PIPE_BUFFER) }.map_err(io_err)?;
    Ok((Handle(read), Handle(write)))
}

fn new_job() -> io::Result<Handle> {
    let job = Handle(unsafe { CreateJobObjectW(None, PCWSTR::null()) }.map_err(io_err)?);
    let info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
        BasicLimitInformation: JOBOBJECT_BASIC_LIMIT_INFORMATION {
            LimitFlags: JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
            ..Default::default()
        },
        ..Default::default()
    };
    unsafe {
        SetInformationJobObject(
            job.0,
            JobObjectExtendedLimitInformation,
            ptr::from_ref(&info).cast(),
            size_of_val(&info) as u32,
        )
    }
    .map_err(io_err)?;
    Ok(job)
}

struct AttributeList {
    list: LPPROC_THREAD_ATTRIBUTE_LIST,
    _storage: Vec<u64>,
}

impl AttributeList {
    fn with_pseudo_console(hpc: HPCON) -> io::Result<Self> {
        let mut bytes = 0;
        // The first call only reports the size and is expected to fail.
        let _ = unsafe { InitializeProcThreadAttributeList(None, 1, None, &mut bytes) };
        let mut storage = vec![0u64; bytes.div_ceil(size_of::<u64>())];
        let list = LPPROC_THREAD_ATTRIBUTE_LIST(storage.as_mut_ptr().cast());
        unsafe { InitializeProcThreadAttributeList(Some(list), 1, None, &mut bytes) }
            .map_err(io_err)?;
        let attributes = AttributeList {
            list,
            _storage: storage,
        };
        unsafe {
            UpdateProcThreadAttribute(
                list,
                0,
                PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE as usize,
                Some(hpc.0 as *const c_void),
                size_of::<HPCON>(),
                None,
                None,
            )
        }
        .map_err(io_err)?;
        Ok(attributes)
    }
}

impl Drop for AttributeList {
    fn drop(&mut self) {
        unsafe { DeleteProcThreadAttributeList(self.list) }
    }
}

/// A program that is in its job, attached to its pseudo console and not yet running.
/// Field order is drop order: the job goes first and kills the program, then the console closes.
pub(crate) struct Launched {
    pub(crate) job: Handle,
    pub(crate) pseudo_console: PseudoConsole,
    pub(crate) process: Handle,
    pub(crate) main_thread: Handle,
    pub(crate) pid: u32,
    /// Write end of the program's input.
    pub(crate) input: Handle,
    /// Read end of the program's output.
    pub(crate) output: Handle,
}

pub(crate) fn launch(options: &SpawnOptions) -> io::Result<Launched> {
    let console = Console::load(&options.source)?;
    let size = coord(options.size)?;
    let program = wide_z(options.program.as_os_str())?;
    let cwd = wide_z(options.cwd.as_os_str())?;
    let mut command_line = command_line(&options.program, &options.args)?;
    let env = env_block(&options.env)?;

    let (input_read, input) = pipe()?;
    let (output, output_write) = pipe()?;
    let job = new_job()?;
    let pseudo_console = PseudoConsole::new(console, size, &input_read, &output_write)?;
    drop((input_read, output_write));

    let attributes = AttributeList::with_pseudo_console(pseudo_console.hpc)?;
    // Without these, a program started by a process with redirected standard handles writes to
    // those instead of to the console.
    let startup = STARTUPINFOEXW {
        StartupInfo: STARTUPINFOW {
            cb: size_of::<STARTUPINFOEXW>() as u32,
            dwFlags: STARTF_USESTDHANDLES,
            hStdInput: INVALID_HANDLE_VALUE,
            hStdOutput: INVALID_HANDLE_VALUE,
            hStdError: INVALID_HANDLE_VALUE,
            ..Default::default()
        },
        lpAttributeList: attributes.list,
    };
    // A process that was started with Ctrl+C switched off (as some launchers do) hands that on to
    // its children, and then Ctrl+C would do nothing in the terminal.
    unsafe { SetConsoleCtrlHandler(None, false) }.map_err(io_err)?;
    let mut info = PROCESS_INFORMATION::default();
    unsafe {
        CreateProcessW(
            PCWSTR(program.as_ptr()),
            Some(PWSTR(command_line.as_mut_ptr())),
            None,
            None,
            false,
            CREATE_UNICODE_ENVIRONMENT | EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED,
            Some(env.as_ptr().cast()),
            PCWSTR(cwd.as_ptr()),
            ptr::from_ref(&startup).cast(),
            &mut info,
        )
    }
    .map_err(io_err)?;
    let (process, main_thread) = (Handle(info.hProcess), Handle(info.hThread));
    drop(attributes);

    // Until the program is in the job, closing the job would not end it.
    if let Err(e) = unsafe { AssignProcessToJobObject(job.0, process.0) } {
        unsafe {
            let _ = TerminateProcess(process.0, 1);
        }
        return Err(io_err(e));
    }
    Ok(Launched {
        job,
        pseudo_console,
        process,
        main_thread,
        pid: info.dwProcessId,
        input,
        output,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn quoted(program: &str, args: &[&str]) -> String {
        let args: Vec<OsString> = args.iter().map(OsString::from).collect();
        let line = command_line(Path::new(program), &args).unwrap();
        String::from_utf16(&line[..line.len() - 1]).unwrap()
    }

    #[test]
    fn command_line_quoting() {
        assert_eq!(quoted(r"C:\a b\x.exe", &[]), r#""C:\a b\x.exe""#);
        assert_eq!(quoted("p", &["a", "b c", ""]), r#""p" a "b c" """#);
        assert_eq!(quoted("p", &[r#"say "hi""#]), r#""p" "say \"hi\"""#);
        assert_eq!(
            quoted("p", &[r"C:\dir\", r"C:\a b\"]),
            r#""p" C:\dir\ "C:\a b\\""#
        );
        assert_eq!(quoted("p", &[r#"a\"b"#]), r#""p" "a\\\"b""#);
        assert_eq!(quoted("p", &["tab\there"]), "\"p\" \"tab\there\"");
    }

    #[test]
    fn env_block_is_sorted_without_regard_to_case() {
        let env: Vec<(OsString, OsString)> = [
            ("b", "1"),
            ("=C:", "x"),
            ("A", "2"),
            ("a_", "3"),
            ("Zed", "4"),
        ]
        .map(|(n, v)| (n.into(), v.into()))
        .to_vec();
        let block = env_block(&env).unwrap();
        let text = String::from_utf16(&block).unwrap();
        assert_eq!(text, "=C:=x\0A=2\0a_=3\0b=1\0Zed=4\0\0");
    }

    #[test]
    fn empty_env_block_has_two_terminators() {
        assert_eq!(env_block(&[]).unwrap(), [0, 0]);
    }

    #[test]
    fn bad_input_is_refused() {
        let bad = |n: &str, v: &str| env_block(&[(n.into(), v.into())]).unwrap_err().kind();
        assert_eq!(bad("", "v"), io::ErrorKind::InvalidInput);
        assert_eq!(bad("a=b", "v"), io::ErrorKind::InvalidInput);
        assert_eq!(bad("a\0", "v"), io::ErrorKind::InvalidInput);
        assert_eq!(bad("a", "v\0"), io::ErrorKind::InvalidInput);
        assert_eq!(
            coord(Size { cols: 0, rows: 5 }).unwrap_err().kind(),
            io::ErrorKind::InvalidInput
        );
        assert_eq!(
            coord(Size {
                cols: 5,
                rows: 40000
            })
            .unwrap_err()
            .kind(),
            io::ErrorKind::InvalidInput
        );
    }
}
