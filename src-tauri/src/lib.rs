pub mod bridge;
pub mod engine;
pub mod mcp_core;
pub mod models;
pub mod themes;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::{Emitter, Manager, State};

use crate::engine::{detect_format, SessionManager};
use crate::models::{
    FolderFileEntry, FolderScanResponse, OpenFileResponse, RecordDetail, RecordSummary,
    RecordsBatchResponse, ResolvedMedia, SearchQuery, SearchResponse,
};

pub struct PendingFiles(pub Mutex<Vec<String>>);

#[tauri::command]
async fn open_file(
    path: String,
    manager: State<'_, SessionManager>,
) -> Result<OpenFileResponse, String> {
    let mgr = manager.inner();
    mgr.open_file(&path)
}

#[tauri::command]
async fn close_file(tab_id: String, manager: State<'_, SessionManager>) -> Result<(), String> {
    manager.close_file(&tab_id);
    Ok(())
}

#[tauri::command]
async fn get_record_summaries(
    tab_id: String,
    start: usize,
    count: usize,
    filtered: bool,
    manager: State<'_, SessionManager>,
) -> Result<Vec<RecordSummary>, String> {
    let session = manager.get_session(&tab_id)?;
    session.get_summaries(start, count, filtered)
}

#[tauri::command]
async fn get_record_detail(
    tab_id: String,
    index: usize,
    force_full: Option<bool>,
    manager: State<'_, SessionManager>,
) -> Result<RecordDetail, String> {
    let session = manager.get_session(&tab_id)?;
    session.get_detail(index, force_full.unwrap_or(false))
}

#[tauri::command]
async fn get_records_batch(
    tab_id: String,
    start: usize,
    count: usize,
    manager: State<'_, SessionManager>,
) -> Result<RecordsBatchResponse, String> {
    let session = manager.get_session(&tab_id)?;
    session.get_records_batch(start, count)
}

#[tauri::command]
async fn search_records(
    tab_id: String,
    query: SearchQuery,
    manager: State<'_, SessionManager>,
) -> Result<SearchResponse, String> {
    let session = manager.get_session(&tab_id)?;
    session.search(&query)
}

#[tauri::command]
async fn clear_search(tab_id: String, manager: State<'_, SessionManager>) -> Result<(), String> {
    let session = manager.get_session(&tab_id)?;
    session.clear_search();
    Ok(())
}

#[tauri::command]
async fn take_pending_files(pending: State<'_, PendingFiles>) -> Result<Vec<String>, String> {
    let mut guard = pending.0.lock().map_err(|e| e.to_string())?;
    let files = guard.drain(..).collect();
    Ok(files)
}

pub fn infer_mime_type(path: &Path) -> String {
    match path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        "ogg" | "opus" => "audio/ogg",
        "flac" => "audio/flac",
        "m4a" | "aac" => "audio/mp4",
        _ => "application/octet-stream",
    }
    .to_string()
}

pub fn resolve_media_path_sync(
    base_file_path: &str,
    media_root: Option<&str>,
    raw_ref: &str,
) -> ResolvedMedia {
    let trimmed = raw_ref.trim();
    let stripped = if trimmed.starts_with("file://") {
        if let Ok(parsed) = url::Url::parse(trimmed) {
            parsed
                .to_file_path()
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_else(|_| trimmed.trim_start_matches("file://").to_string())
        } else {
            trimmed.trim_start_matches("file://").to_string()
        }
    } else {
        trimmed.to_string()
    };

    let ref_path = Path::new(&stripped);
    let mut candidates: Vec<PathBuf> = Vec::new();

    if ref_path.is_absolute() {
        candidates.push(ref_path.to_path_buf());
        if let (Some(root), Some(fname)) = (media_root, ref_path.file_name()) {
            candidates.push(Path::new(root).join(fname));
        }
    } else {
        if let Some(root) = media_root {
            candidates.push(Path::new(root).join(ref_path));
        }
        if let Some(parent) = Path::new(base_file_path).parent() {
            candidates.push(parent.join(ref_path));
            if let Some(grand) = parent.parent() {
                candidates.push(grand.join(ref_path));
            }
        }
    }

    for cand in &candidates {
        if cand.exists() && cand.is_file() {
            let canonical = cand.canonicalize().unwrap_or_else(|_| cand.clone());
            let file_size = std::fs::metadata(&canonical).map(|m| m.len()).unwrap_or(0);
            let mime_type = infer_mime_type(&canonical);
            return ResolvedMedia {
                exists: true,
                resolved_path: canonical.to_string_lossy().into_owned(),
                mime_type,
                file_size,
            };
        }
    }

    let fallback = candidates
        .into_iter()
        .next()
        .unwrap_or_else(|| PathBuf::from(&stripped));
    ResolvedMedia {
        exists: false,
        resolved_path: fallback.to_string_lossy().into_owned(),
        mime_type: infer_mime_type(ref_path),
        file_size: 0,
    }
}

#[tauri::command]
async fn resolve_media_path(
    base_file_path: String,
    media_root: Option<String>,
    raw_ref: String,
) -> Result<ResolvedMedia, String> {
    Ok(resolve_media_path_sync(
        &base_file_path,
        media_root.as_deref(),
        &raw_ref,
    ))
}

fn collect_cli_file_args() -> Vec<String> {
    let cwd = std::env::current_dir().ok();
    let mut paths = Vec::new();
    for arg in std::env::args().skip(1) {
        if arg.starts_with('-') {
            continue;
        }
        let p = PathBuf::from(&arg);
        let resolved = if p.is_absolute() {
            p
        } else if let Some(ref dir) = cwd {
            dir.join(p)
        } else {
            p
        };
        if resolved.exists() && (resolved.is_file() || resolved.is_dir()) {
            paths.push(
                resolved
                    .canonicalize()
                    .unwrap_or(resolved)
                    .to_string_lossy()
                    .into_owned(),
            );
        }
    }
    paths
}

fn is_supported_trace_file(path: &Path) -> bool {
    let lower = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    [".jsonl", ".ndjson", ".json", ".parquet", ".pq", ".zst", ".zstd"]
        .iter()
        .any(|ext| lower.ends_with(ext))
}

pub fn scan_folder_sync(
    dir_path: &str,
    max_depth: usize,
    max_files: usize,
) -> Result<FolderScanResponse, String> {
    let raw = Path::new(dir_path);
    if !raw.exists() || !raw.is_dir() {
        return Err(format!("Not a directory: {dir_path}"));
    }
    let root = raw.canonicalize().unwrap_or_else(|_| raw.to_path_buf());
    let folder_name = root
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(dir_path)
        .to_string();

    let mut files: Vec<FolderFileEntry> = Vec::new();
    let mut truncated = false;
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.clone(), 0)];

    while let Some((dir, depth)) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        let mut child_dirs: Vec<PathBuf> = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if path.is_dir() {
                if depth < max_depth
                    && !name.starts_with('.')
                    && !matches!(name.as_str(), "node_modules" | "target" | "__pycache__")
                {
                    child_dirs.push(path);
                }
            } else if path.is_file() && !name.starts_with('.') && is_supported_trace_file(&path) {
                if files.len() >= max_files {
                    truncated = true;
                    break;
                }
                let rel = path
                    .strip_prefix(&root)
                    .unwrap_or(&path)
                    .to_string_lossy()
                    .into_owned();
                let file_size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                files.push(FolderFileEntry {
                    path: path.to_string_lossy().into_owned(),
                    name,
                    relative_path: rel,
                    format: detect_format(&path),
                    file_size,
                });
            }
        }
        if truncated {
            break;
        }
        for cd in child_dirs.into_iter().rev() {
            stack.push((cd, depth + 1));
        }
    }

    files.sort_by(|a, b| {
        let a_depth = a.relative_path.matches('/').count();
        let b_depth = b.relative_path.matches('/').count();
        a_depth
            .cmp(&b_depth)
            .then_with(|| a.relative_path.to_lowercase().cmp(&b.relative_path.to_lowercase()))
    });

    Ok(FolderScanResponse {
        path: root.to_string_lossy().into_owned(),
        name: folder_name,
        files,
        truncated,
    })
}

#[tauri::command]
async fn scan_folder(path: String) -> Result<FolderScanResponse, String> {
    scan_folder_sync(&path, 4, 500)
}

pub fn check_path_kind_sync(path: &str) -> String {
    let p = Path::new(path);
    if !p.exists() {
        "missing".to_string()
    } else if p.is_dir() {
        "dir".to_string()
    } else {
        "file".to_string()
    }
}

#[tauri::command]
async fn check_path_kind(path: String) -> Result<String, String> {
    Ok(check_path_kind_sync(&path))
}

#[tauri::command]
async fn list_custom_themes() -> Result<Vec<themes::CustomThemePayload>, String> {
    themes::list_custom_themes_cmd()
}

#[tauri::command]
async fn import_custom_theme(source_path: String) -> Result<themes::CustomThemePayload, String> {
    themes::import_custom_theme_cmd(source_path)
}

#[tauri::command]
async fn open_themes_folder() -> Result<String, String> {
    themes::open_themes_folder_cmd()
}

#[tauri::command]
async fn update_live_focus(
    mut focus: bridge::LiveFocusState,
    state: State<'_, bridge::SharedFocusState>,
) -> Result<(), String> {
    focus.updated_at_ms = bridge::now_ms();
    *state.0.write() = focus;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_files = collect_cli_file_args();
    let focus_state = bridge::SharedFocusState::default();
    let focus_for_setup = std::sync::Arc::clone(&focus_state.0);

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(SessionManager::new())
        .manage(PendingFiles(Mutex::new(initial_files)))
        .manage(focus_state)
        .setup(move |app| {
            bridge::start_bridge_server(focus_for_setup, app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_file,
            close_file,
            get_record_summaries,
            get_record_detail,
            get_records_batch,
            search_records,
            clear_search,
            take_pending_files,
            resolve_media_path,
            list_custom_themes,
            import_custom_theme,
            open_themes_folder,
            scan_folder,
            check_path_kind,
            update_live_focus
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = event {
            let mut opened_paths = Vec::new();
            for url in urls {
                if let Ok(path) = url.to_file_path() {
                    if path.exists() && (path.is_file() || path.is_dir()) {
                        opened_paths.push(path.to_string_lossy().into_owned());
                    }
                }
            }
            if !opened_paths.is_empty() {
                if let Some(pending) = app_handle.try_state::<PendingFiles>() {
                    if let Ok(mut guard) = pending.0.lock() {
                        guard.extend(opened_paths.clone());
                    }
                }
                let _ = app_handle.emit("open-files", opened_paths);
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app_handle, event);
    });
}
