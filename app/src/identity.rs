//! Den's Windows identity: the AppUserModelID, its name and icon for notifications, and the
//! `den://` link a notification click opens.

#[cfg(windows)]
use std::path::PathBuf;

use tauri::AppHandle;
#[cfg(windows)]
use windows::Win32::System::Registry::HKEY;
#[cfg(windows)]
use windows::core::PCWSTR;

/// The AppUserModelID Windows shows for Den's notifications; the bundle identifier.
pub const AUMID: &str = "io.github.margarian-labs.den";

/// Sets the process's AppUserModelID and registers what Windows shows for it. Called once in
/// `.setup`, before any notification.
pub fn register(_app: &AppHandle) {
    #[cfg(windows)]
    register_windows();
    #[cfg(debug_assertions)]
    test_door();
}

/// The Claude Code session id in a `den://session/<id>` argument, if one is there and well formed.
pub fn session_from_args(args: &[String]) -> Option<String> {
    let mut links = args.get(1..)?.iter().filter(|arg| arg.starts_with("den:"));
    let link = links.next()?;
    if links.next().is_some() {
        return None;
    }
    let id = link.strip_prefix("den://session/")?;
    let id = id.strip_suffix('/').unwrap_or(id);
    is_session_id(id).then(|| id.to_lowercase())
}

/// A UUID: 36 characters, hex digits and hyphens at 8, 13, 18 and 23.
fn is_session_id(id: &str) -> bool {
    id.len() == 36
        && id.char_indices().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => c == '-',
            _ => c.is_ascii_hexdigit(),
        })
}

/// Shows one notice right after registering, so the real check can follow; a debug-only door.
#[cfg(debug_assertions)]
fn test_door() {
    use den_core::notify::{Notice, NoticeKind};

    let Ok(id) = std::env::var("DEN_TOAST_TEST") else {
        return;
    };
    let id = id.trim();
    if !is_session_id(id) {
        return;
    }
    crate::toast::show_notice(&Notice {
        claude_session_id: id.to_lowercase(),
        kind: NoticeKind::Done,
        title: "Den test".into(),
        body: "Notification check".into(),
    });
}

/// The image of the largest PNG entry in an ICO file, if it has one.
fn largest_png(ico: &[u8]) -> Option<&[u8]> {
    const ENTRY: usize = 16;

    let count = u16::from_le_bytes(ico.get(4..6)?.try_into().ok()?) as usize;
    let mut best: Option<&[u8]> = None;
    for index in 0..count {
        let entry = ico.get(6 + index * ENTRY..6 + (index + 1) * ENTRY)?;
        let size = u32::from_le_bytes(entry[8..12].try_into().ok()?) as usize;
        let offset = u32::from_le_bytes(entry[12..16].try_into().ok()?) as usize;
        let image = ico.get(offset..offset.checked_add(size)?)?;
        if image.starts_with(b"\x89PNG") && best.is_none_or(|best| image.len() > best.len()) {
            best = Some(image);
        }
    }
    best
}

/// Sets the process's AppUserModelID and registers its display name, icon and protocol.
#[cfg(windows)]
fn register_windows() {
    use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;

    let aumid = wide_z(AUMID);
    if let Err(error) = unsafe { SetCurrentProcessExplicitAppUserModelID(PCWSTR(aumid.as_ptr())) } {
        eprintln!("Den: the AppUserModelID was not set: {error}");
    }
    if let Some(key) = create_key(&format!("Software\\Classes\\AppUserModelId\\{AUMID}")) {
        set_string(key, "DisplayName", "Den");
        if let Some(icon) = prepare_icon() {
            set_string(key, "IconUri", &icon.display().to_string());
        }
        close_key(key);
    }
    register_protocol();
}

/// The `den` protocol: what a click on a notification link starts.
#[cfg(windows)]
fn register_protocol() {
    if let Some(key) = create_key("Software\\Classes\\den") {
        set_string(key, "", "URL:Den");
        set_string(key, "URL Protocol", "");
        close_key(key);
    }
    if let Some(key) = create_key("Software\\Classes\\den\\shell\\open\\command") {
        match std::env::current_exe() {
            Ok(exe) => set_string(key, "", &format!("\"{}\" \"%1\"", exe.display())),
            Err(error) => eprintln!("Den: the program path is unknown: {error}"),
        }
        close_key(key);
    }
}

/// The toast icon: the largest PNG of Den's own ICO, as `%LOCALAPPDATA%\Den\den-toast.png`.
#[cfg(windows)]
fn prepare_icon() -> Option<PathBuf> {
    let png = largest_png(include_bytes!("../icons/icon.ico"))?;
    let path = local_app_data()?.join("Den").join("den-toast.png");
    let folder = path.parent()?;
    if let Err(error) = std::fs::create_dir_all(folder) {
        eprintln!("Den: the icon folder was not made: {error}");
        return None;
    }
    let same = std::fs::read(&path).is_ok_and(|current| current == png);
    if !same && let Err(error) = std::fs::write(&path, png) {
        eprintln!("Den: the toast icon was not written: {error}");
        return None;
    }
    Some(path)
}

#[cfg(windows)]
fn local_app_data() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
}

/// Creates the key, or opens it; `None` and a log line when that fails.
#[cfg(windows)]
fn create_key(path: &str) -> Option<HKEY> {
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{
        HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, REG_OPTION_NON_VOLATILE, RegCreateKeyExW,
    };

    let wide = wide_z(path);
    let mut key = HKEY::default();
    let opened = unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(wide.as_ptr()),
            None,
            None,
            REG_OPTION_NON_VOLATILE,
            KEY_READ | KEY_WRITE,
            None,
            &mut key,
            None,
        )
    };
    if opened != ERROR_SUCCESS {
        eprintln!("Den: the registry key {path:?} was not opened: {opened:?}");
        return None;
    }
    Some(key)
}

/// Writes a `REG_SZ` value only when the key does not already hold exactly that string.
#[cfg(windows)]
fn set_string(key: HKEY, name: &str, value: &str) {
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{
        REG_SZ, REG_VALUE_TYPE, RegQueryValueExW, RegSetValueExW,
    };

    let value_name = wide_z(name);
    let name = if name.is_empty() {
        PCWSTR::null()
    } else {
        PCWSTR(value_name.as_ptr())
    };
    let bytes = value_bytes(value);
    let mut kind = REG_VALUE_TYPE::default();
    let mut size = 0u32;
    let queried =
        unsafe { RegQueryValueExW(key, name, None, Some(&mut kind), None, Some(&mut size)) };
    if queried == ERROR_SUCCESS && kind == REG_SZ && size as usize == bytes.len() {
        let mut current = vec![0u8; size as usize];
        let mut read_size = size;
        let read = unsafe {
            RegQueryValueExW(
                key,
                name,
                None,
                None,
                Some(current.as_mut_ptr()),
                Some(&mut read_size),
            )
        };
        if read == ERROR_SUCCESS && current == bytes {
            return;
        }
    }
    let written = unsafe { RegSetValueExW(key, name, None, REG_SZ, Some(bytes.as_slice())) };
    if written != ERROR_SUCCESS {
        eprintln!("Den: the registry value {name:?} was not written: {written:?}");
    }
}

#[cfg(windows)]
fn close_key(key: HKEY) {
    use windows::Win32::System::Registry::RegCloseKey;

    let _ = unsafe { RegCloseKey(key) };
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
    use super::*;

    const ID: &str = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";

    fn args(link: &str) -> Vec<String> {
        vec!["den.exe".to_string(), link.to_string()]
    }

    #[test]
    fn a_plain_session_link_yields_the_id() {
        let link = format!("den://session/{ID}");
        assert_eq!(session_from_args(&args(&link)).as_deref(), Some(ID));
    }

    #[test]
    fn an_upper_case_link_yields_the_lower_case_id() {
        let link = format!("den://session/{}", ID.to_uppercase());
        assert_eq!(session_from_args(&args(&link)).as_deref(), Some(ID));
    }

    #[test]
    fn a_trailing_slash_is_allowed() {
        let link = format!("den://session/{ID}/");
        assert_eq!(session_from_args(&args(&link)).as_deref(), Some(ID));
    }

    #[test]
    fn an_extra_path_rejects() {
        let link = format!("den://session/{ID}/more");
        assert_eq!(session_from_args(&args(&link)), None);
    }

    #[test]
    fn a_query_string_rejects() {
        let link = format!("den://session/{ID}?a=1");
        assert_eq!(session_from_args(&args(&link)), None);
    }

    #[test]
    fn a_wrong_length_rejects() {
        for link in [
            format!("den://session/{}", &ID[..35]),
            format!("den://session/{ID}0"),
            "den://session/".to_string(),
        ] {
            assert_eq!(session_from_args(&args(&link)), None, "{link}");
        }
    }

    #[test]
    fn a_dot_dot_path_rejects() {
        assert_eq!(session_from_args(&args("den://session/../x")), None);
    }

    #[test]
    fn a_very_long_argument_rejects() {
        let link = format!("den://session/{}", "a".repeat(4096));
        assert_eq!(session_from_args(&args(&link)), None);
    }

    #[test]
    fn two_den_arguments_reject() {
        let args = vec![
            "den.exe".to_string(),
            format!("den://session/{ID}"),
            "den://session/1b4e28ba-2fa1-11d2-883f-0016d3cca427".to_string(),
        ];
        assert_eq!(session_from_args(&args), None);
    }

    #[test]
    fn no_argument_rejects() {
        assert_eq!(session_from_args(&[]), None);
        assert_eq!(session_from_args(&["den.exe".to_string()]), None);
    }

    /// A tiny ICO file whose entries are exactly `images`.
    fn ico_with(images: &[&[u8]]) -> Vec<u8> {
        let mut ico = vec![0u8, 0, 1, 0];
        ico.extend_from_slice(&(images.len() as u16).to_le_bytes());
        let mut offset = 6 + 16 * images.len();
        for image in images {
            let mut entry = [0u8; 16];
            entry[8..12].copy_from_slice(&(image.len() as u32).to_le_bytes());
            entry[12..16].copy_from_slice(&(offset as u32).to_le_bytes());
            ico.extend_from_slice(&entry);
            offset += image.len();
        }
        for image in images {
            ico.extend_from_slice(image);
        }
        ico
    }

    #[test]
    fn the_largest_png_entry_wins() {
        let small = [0x89, 0x50, 0x4E, 0x47, 1];
        let large = [0x89, 0x50, 0x4E, 0x47, 2, 3, 4];
        let ico = ico_with(&[&small, &large]);
        assert_eq!(largest_png(&ico), Some(&large[..]));
        assert_eq!(largest_png(&ico_with(&[&large, &small])), Some(&large[..]));
    }

    #[test]
    fn a_non_png_entry_is_skipped() {
        let bitmap = [0x42, 0x4D, 9, 9, 9];
        assert_eq!(largest_png(&ico_with(&[&bitmap])), None);
    }

    #[test]
    fn a_truncated_file_has_no_png() {
        assert_eq!(largest_png(&[]), None);
        assert_eq!(largest_png(&[0, 0, 1, 0]), None);
        assert_eq!(
            largest_png(&ico_with(&[&[0x89, 0x50, 0x4E, 0x47]])[..8]),
            None
        );
    }

    #[test]
    fn an_entry_beyond_the_file_has_no_png() {
        let mut ico = ico_with(&[&[0x89, 0x50, 0x4E, 0x47, 5]]);
        ico[6 + 12] = 0xFF;
        assert_eq!(largest_png(&ico), None);
    }
}
