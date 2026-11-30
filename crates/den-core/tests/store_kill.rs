//! Test 6: Den killed in the middle of a save must never leave a broken `sessions.json`.

use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use den_core::store::{SessionRecord, SessionsFile, Store};

/// The endless saver. Runs only when the test starts it with `DEN_STORE_WRITER=1`.
#[test]
fn writer_child() {
    if std::env::var("DEN_STORE_WRITER").as_deref() != Ok("1") {
        return;
    }
    let home = std::env::var_os("DEN_HOME").expect("DEN_HOME");
    let store = Store::at(PathBuf::from(home)).unwrap();
    let mut count = 0usize;
    loop {
        count += 1;
        let sessions = SessionsFile {
            sessions: (0..count)
                .map(|k| SessionRecord {
                    id: format!("s{k}"),
                    name: Some("x".repeat(2000)),
                    cwd: PathBuf::from(r"C:\Users\alex\project"),
                    ..SessionRecord::default()
                })
                .collect(),
            ..SessionsFile::default()
        };
        store.save_sessions(&sessions).unwrap();
    }
}

fn xorshift(state: &mut u64) -> u64 {
    let mut value = *state;
    value ^= value << 13;
    value ^= value >> 7;
    value ^= value << 17;
    *state = value;
    value
}

fn broken_files(dir: &Path) -> Vec<String> {
    std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|name| name.contains(".broken-"))
        .collect()
}

fn start_writer(home: &Path) -> Child {
    Command::new(std::env::current_exe().unwrap())
        .args(["writer_child", "--exact", "--nocapture"])
        .env("DEN_STORE_WRITER", "1")
        .env("DEN_HOME", home)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap()
}

#[test]
fn kill_during_save_never_breaks_the_file() {
    let home = std::env::temp_dir().join(format!("den-store-kill-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&home);
    let store = Store::at(home.clone()).unwrap();
    let mut seed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos() as u64
        | 1;

    for round in 0..200 {
        let mut child = start_writer(&home);
        let wait = 5 + xorshift(&mut seed) % 56;
        std::thread::sleep(Duration::from_millis(wait));
        let _ = child.kill();
        child.wait().unwrap();

        let sessions = store.load_sessions();
        assert!(
            broken_files(&home).is_empty(),
            "round {round}: broken file left behind: {:?}",
            broken_files(&home)
        );
        let ids: Vec<String> = sessions.sessions.iter().map(|r| r.id.clone()).collect();
        let expected: Vec<String> = (0..ids.len()).map(|k| format!("s{k}")).collect();
        assert_eq!(ids, expected, "round {round} after {wait} ms");
    }
    let _ = std::fs::remove_dir_all(&home);
}
