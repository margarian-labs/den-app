//! The git branch of a folder, the folders of each workspace root, and the files under one.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};

use crate::api::FolderInfo;

/// Folders `files_list` never walks into.
const SKIPPED_FOLDERS: [&str; 4] = [".git", "node_modules", "target", "vendor"];
/// `files_list` stops at this many results.
const MAX_FILES: usize = 50;
/// `files_list` stops after this many entries looked at.
const MAX_ENTRIES: usize = 5000;

/// The branch checked out in the git repo at `dir`, or `None` when there is none.
pub fn branch(dir: &Path) -> Option<String> {
    let head = std::fs::read_to_string(git_dir(dir)?.join("HEAD")).ok()?;
    let head = head.trim();
    if let Some(name) = head.strip_prefix("ref: refs/heads/") {
        return Some(name.to_string());
    }
    if head.len() == 40 && head.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Some(head[..7].to_string());
    }
    None
}

/// The git folder of the repo at `dir`: `.git` itself, or the path a worktree's `.git` file names.
fn git_dir(dir: &Path) -> Option<PathBuf> {
    let dot = dir.join(".git");
    if dot.is_dir() {
        return Some(dot);
    }
    let text = std::fs::read_to_string(dot).ok()?;
    let line = text.lines().next()?.trim();
    let target = PathBuf::from(line.strip_prefix("gitdir: ")?);
    Some(if target.is_absolute() {
        target
    } else {
        dir.join(target)
    })
}

/// One entry per root that is itself a repo, else one per repo directly under it, in root order.
/// Subfolder entries are sorted by name, ignoring case.
pub fn list(roots: &[PathBuf]) -> Vec<FolderInfo> {
    let mut folders = Vec::new();
    for root in roots {
        if has_git(root) {
            folders.push(info(root.clone()));
        } else {
            folders.extend(sub_folders(root));
        }
    }
    folders
}

fn has_git(dir: &Path) -> bool {
    dir.join(".git").exists()
}

fn sub_folders(root: &Path) -> Vec<FolderInfo> {
    let Ok(entries) = std::fs::read_dir(root) else {
        return Vec::new();
    };
    let mut repos: Vec<PathBuf> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_dir() && has_git(path))
        .collect();
    repos.sort_by_key(|path| {
        path.file_name()
            .map(|name| name.to_string_lossy().to_lowercase())
    });
    repos.into_iter().map(info).collect()
}

/// File paths under `cwd`, relative with `\`, whose relative path contains `query` (ignoring
/// case; an empty query matches all). Breadth first, skipping `SKIPPED_FOLDERS`, at most
/// `MAX_FILES` results and `MAX_ENTRIES` entries. `.` separators the OS gives are turned to `\`.
pub fn files_list(cwd: &Path, query: &str) -> Vec<String> {
    let needle = query.to_lowercase();
    let mut files = Vec::new();
    let mut queue = VecDeque::from([cwd.to_path_buf()]);
    let mut looked_at = 0usize;
    while let Some(dir) = queue.pop_front() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            if files.len() >= MAX_FILES || looked_at >= MAX_ENTRIES {
                return files;
            }
            looked_at += 1;
            let path = entry.path();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                let name = entry.file_name();
                if !SKIPPED_FOLDERS.iter().any(|skip| name == *skip) {
                    queue.push_back(path);
                }
            } else {
                let Some(relative) = path.strip_prefix(cwd).ok() else {
                    continue;
                };
                let relative = relative.to_string_lossy().replace('/', "\\");
                if relative.to_lowercase().contains(&needle) {
                    files.push(relative);
                }
            }
        }
    }
    files
}

fn info(path: PathBuf) -> FolderInfo {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    FolderInfo {
        has_claude_md: path.join("CLAUDE.md").exists(),
        path: path.display().to_string(),
        name,
        branch: branch(&path),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU32, Ordering};

    static NEXT_DIR: AtomicU32 = AtomicU32::new(0);

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> TempDir {
            let dir = std::env::temp_dir().join(format!(
                "den-core-folders-{}-{}",
                std::process::id(),
                NEXT_DIR.fetch_add(1, Ordering::SeqCst)
            ));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            TempDir(dir)
        }

        fn dir(&self, relative: &str) -> PathBuf {
            let path = self.0.join(relative);
            fs::create_dir_all(&path).unwrap();
            path
        }

        fn write(&self, relative: &str, text: &str) -> PathBuf {
            let path = self.0.join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, text).unwrap();
            path
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// A repo whose `.git` is a folder and whose HEAD is on `main`.
    fn repo(temp: &TempDir, name: &str) -> PathBuf {
        let path = temp.dir(name);
        temp.write(&format!("{name}/.git/HEAD"), "ref: refs/heads/main\n");
        path
    }

    #[test]
    fn a_normal_repo_reports_its_branch() {
        let temp = TempDir::new();
        let path = temp.dir("repo");
        temp.write(
            "repo/.git/HEAD",
            "ref: refs/heads/feature/NW-1482-csv-export\n",
        );
        assert_eq!(branch(&path).as_deref(), Some("feature/NW-1482-csv-export"));
    }

    #[test]
    fn a_detached_head_reports_seven_characters() {
        let temp = TempDir::new();
        let path = temp.dir("repo");
        temp.write(
            "repo/.git/HEAD",
            "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678\n",
        );
        assert_eq!(branch(&path).as_deref(), Some("a1b2c3d"));
    }

    #[test]
    fn a_worktree_git_file_points_to_the_git_folder() {
        let temp = TempDir::new();
        let store = temp.dir("store");
        temp.write("store/HEAD", "ref: refs/heads/worktree-branch\n");
        let worktree = temp.dir("checkout");
        temp.write("checkout/.git", "gitdir: ../store\n");
        assert_eq!(branch(&worktree).as_deref(), Some("worktree-branch"));
        temp.write("checkout/.git", &format!("gitdir: {}\n", store.display()));
        assert_eq!(branch(&worktree).as_deref(), Some("worktree-branch"));
    }

    #[test]
    fn a_root_without_git_lists_repo_subfolders_sorted() {
        let temp = TempDir::new();
        repo(&temp, "root/BetaRepo");
        repo(&temp, "root/alpha");
        temp.dir("root/plain");
        let root = temp.dir("root");
        let folders = list(std::slice::from_ref(&root));
        let names: Vec<&str> = folders.iter().map(|folder| folder.name.as_str()).collect();
        assert_eq!(names, vec!["alpha", "BetaRepo"]);
        assert_eq!(folders[0].path, root.join("alpha").display().to_string());
        assert_eq!(folders[0].branch.as_deref(), Some("main"));
        assert_eq!(folders[1].path, root.join("BetaRepo").display().to_string());
        assert_eq!(folders[1].branch.as_deref(), Some("main"));
    }

    #[test]
    fn a_folder_without_git_has_no_branch() {
        let temp = TempDir::new();
        let path = temp.dir("plain");
        assert_eq!(branch(&path), None);
    }

    #[test]
    fn info_reports_a_claude_md_file() {
        let temp = TempDir::new();
        let with = temp.dir("with");
        temp.write("with/CLAUDE.md", "# Notes\n");
        let without = temp.dir("without");
        assert!(info(with).has_claude_md);
        assert!(!info(without).has_claude_md);
    }

    #[test]
    fn files_list_finds_files_by_query_ignoring_case() {
        let temp = TempDir::new();
        temp.write("src/orders.csv", "a,b\n");
        temp.write("src/OrdersExport.ts", "export {}\n");
        temp.write("src/readme.md", "# hi\n");
        let found = files_list(&temp.0, "orders");
        assert!(found.contains(&r"src\orders.csv".to_string()));
        assert!(found.contains(&r"src\OrdersExport.ts".to_string()));
        assert!(!found.contains(&r"src\readme.md".to_string()));
    }

    #[test]
    fn files_list_with_an_empty_query_lists_everything_but_the_skipped_folders() {
        let temp = TempDir::new();
        temp.write("src/orders.csv", "a,b\n");
        temp.write("node_modules/pkg/index.js", "module\n");
        temp.write("target/debug/den.exe", "bin\n");
        temp.write(".git/HEAD", "ref: refs/heads/main\n");
        temp.write("vendor/lib.rs", "lib\n");
        temp.write("a/deep/thing.txt", "text\n");
        let mut found = files_list(&temp.0, "");
        found.sort();
        assert_eq!(
            found,
            vec![
                r"a\deep\thing.txt".to_string(),
                r"src\orders.csv".to_string()
            ]
        );
    }

    #[test]
    fn files_list_gives_forward_slashes_as_backslashes() {
        let temp = TempDir::new();
        temp.write("one/two/notes.txt", "n\n");
        let found = files_list(&temp.0, "notes");
        assert_eq!(found, vec![r"one\two\notes.txt".to_string()]);
    }

    #[test]
    fn files_list_stops_at_fifty_results() {
        let temp = TempDir::new();
        for index in 0..60 {
            temp.write(&format!("many/file-{index:02}.txt"), "x\n");
        }
        assert_eq!(files_list(&temp.0, "file-").len(), 50);
    }

    #[test]
    fn files_list_stops_after_five_thousand_entries() {
        let temp = TempDir::new();
        temp.write("deep/match/found.txt", "m\n");
        temp.write("zzz/first.txt", "x\n");
        for index in 0..5100 {
            temp.write(&format!("zzz/filler-{index:04}.txt"), "x\n");
        }
        let found = files_list(&temp.0, "found");
        assert!(found.is_empty());
    }
}
