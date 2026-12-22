//! The few things the web view can't do itself: run the three tools deckhand
//! drives (osascript, ffmpeg, ffprobe) and read and write files. Everything
//! else, from reading the deck to writing the show files, is the TypeScript
//! core in src/core, which the CLI runs under node too.
//!
//! Kept small on purpose: no general shell, only those three programs, and
//! the only thing that deletes is remove_dir, for deckhand's own work folders.

use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

#[derive(Serialize)]
struct RunResult {
    code: i32,
    stdout: String,
    stderr: String,
}

/// An app started from Finder gets launchd's PATH (/usr/bin:/bin:/usr/sbin:/sbin),
/// which has no Homebrew. So ffmpeg is looked for where Homebrew and MacPorts
/// put it before the PATH.
fn locate(program: &str) -> Result<PathBuf, String> {
    match program {
        "osascript" => Ok(PathBuf::from("/usr/bin/osascript")),
        "ffmpeg" | "ffprobe" => {
            let mut dirs: Vec<PathBuf> = ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin"]
                .iter()
                .map(PathBuf::from)
                .collect();
            if let Some(path) = std::env::var_os("PATH") {
                dirs.extend(std::env::split_paths(&path));
            }
            dirs.into_iter()
                .map(|d| d.join(program))
                .find(|p| p.is_file())
                .ok_or_else(|| format!("{program} isn't installed. Install it with Homebrew: brew install ffmpeg"))
        }
        _ => Err(format!("deckhand doesn't run {program}")),
    }
}

#[tauri::command]
async fn run_tool(program: String, args: Vec<String>, stdin: Option<String>) -> Result<RunResult, String> {
    let exe = locate(&program)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut child = Command::new(exe)
            .args(&args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("{program}: {e}"))?;
        if let Some(mut pipe) = child.stdin.take() {
            pipe.write_all(stdin.unwrap_or_default().as_bytes()).map_err(|e| e.to_string())?;
        }
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        Ok(RunResult {
            code: out.status.code().unwrap_or(-1),
            stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn home() -> Result<String, String> {
    std::env::var("HOME").map_err(|_| "No home folder".into())
}

#[tauri::command]
async fn read_file(path: String) -> Result<tauri::ipc::Response, String> {
    std::fs::read(&path)
        .map(tauri::ipc::Response::new)
        .map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
async fn write_file(path: String, data: Vec<u8>) -> Result<(), String> {
    std::fs::write(&path, data).map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
async fn mkdir(path: String) -> Result<(), String> {
    std::fs::create_dir_all(&path).map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
async fn copy_file(from: String, to: String) -> Result<(), String> {
    std::fs::copy(&from, &to).map(|_| ()).map_err(|e| format!("{from} → {to}: {e}"))
}

/// Only a folder with a `deckhand` component in its path: the work folders in
/// PowerPoint's container. Anything else is refused.
#[tauri::command]
async fn remove_dir(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    let ours = p.is_absolute() && p.components().any(|c| c.as_os_str() == "deckhand") && !path.contains("..");
    if !ours {
        return Err(format!("Refusing to remove {path}: not a deckhand work folder."));
    }
    match std::fs::remove_dir_all(p) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("{path}: {e}")),
        _ => Ok(()),
    }
}

#[tauri::command]
async fn size(path: String) -> Option<u64> {
    std::fs::metadata(path).ok().filter(|m| m.is_file()).map(|m| m.len())
}

#[tauri::command]
async fn exists(path: String) -> bool {
    Path::new(&path).exists()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|_| {
            // osascript is a child of this app, so the permission is deckhand's.
            permissions::check_at_launch(&[permissions::Request::new(
                permissions::Permission::Automation {
                    bundle_id: "com.microsoft.Powerpoint".into(),
                    name: "Microsoft PowerPoint".into(),
                },
                "Without it, deckhand cannot have PowerPoint draw the slides and no deck can be exported.",
            )]);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![run_tool, home, read_file, write_file, mkdir, copy_file, remove_dir, size, exists])
        .run(tauri::generate_context!())
        .expect("error while running deckhand");
}
