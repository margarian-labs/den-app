//! "Start with Windows": the `Den` value Windows runs at sign-in, for the current user.

#[cfg(windows)]
use windows::Win32::System::Registry::{
    HKEY_CURRENT_USER, REG_SZ, RegDeleteKeyValueW, RegSetKeyValueW,
};
#[cfg(windows)]
use windows::core::PCWSTR;

/// The `Run` key of the current user and the value Den takes there.
#[cfg(windows)]
const RUN_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
#[cfg(windows)]
const VALUE: &str = "Den";

/// Turns "start with Windows" on or off. A value that is not there when going off is fine.
pub fn apply(on: bool) {
    #[cfg(windows)]
    apply_windows(on);
    #[cfg(not(windows))]
    let _ = on;
}

/// Writes the quoted path of the running program, or removes the value. Failures are logged.
#[cfg(windows)]
fn apply_windows(on: bool) {
    use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, ERROR_SUCCESS};

    let key = wide_z(RUN_KEY);
    let name = wide_z(VALUE);
    let result = if on {
        let exe = match std::env::current_exe() {
            Ok(exe) => exe,
            Err(error) => {
                eprintln!("Den: the program path is unknown: {error}");
                return;
            }
        };
        let bytes = value_bytes(&format!("\"{}\"", exe.display()));
        let data: *const core::ffi::c_void = bytes.as_ptr().cast();
        unsafe {
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                PCWSTR(key.as_ptr()),
                PCWSTR(name.as_ptr()),
                REG_SZ.0,
                Some(data),
                bytes.len() as u32,
            )
        }
    } else {
        unsafe {
            RegDeleteKeyValueW(
                HKEY_CURRENT_USER,
                PCWSTR(key.as_ptr()),
                PCWSTR(name.as_ptr()),
            )
        }
    };
    let missing = result == ERROR_FILE_NOT_FOUND || result == ERROR_PATH_NOT_FOUND;
    let tolerated = !on && missing;
    if result != ERROR_SUCCESS && !tolerated {
        let action = if on { "written" } else { "deleted" };
        eprintln!("Den: the Run value {VALUE:?} was not {action}: {result:?}");
    }
}

/// A UTF-16, null-terminated wide string.
#[cfg(windows)]
fn wide_z(value: &str) -> Vec<u16> {
    value.encode_utf16().chain([0]).collect()
}

/// A `REG_SZ` value as the bytes Windows stores: UTF-16 and a null.
#[cfg(windows)]
fn value_bytes(value: &str) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(value.len() * 2 + 2);
    for unit in value.encode_utf16() {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    bytes.extend_from_slice(&[0, 0]);
    bytes
}

#[cfg(test)]
mod tests {
    use std::process::Command;

    use super::*;

    const QUERY: &str = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";

    /// Runs `reg query` for the value: whether it succeeded and, when it did, the value.
    fn query() -> (bool, Option<String>) {
        let output = Command::new("reg")
            .args(["query", QUERY, "/v", VALUE])
            .output()
            .expect("reg query runs");
        let text = String::from_utf8_lossy(&output.stdout);
        let value = text.lines().find_map(|line| {
            line.split_once("REG_SZ")
                .map(|(_, value)| value.trim().to_string())
        });
        (output.status.success(), value)
    }

    #[test]
    fn the_run_value_follows_apply_and_goes_away() {
        apply(true);
        let (found, written) = query();
        apply(false);
        let (still_found, _) = query();

        let exe = std::env::current_exe().expect("the program path");
        assert!(found, "reg query finds the value after apply(true)");
        assert_eq!(written, Some(format!("\"{}\"", exe.display())));
        assert!(!still_found, "reg query fails after apply(false)");
    }
}
