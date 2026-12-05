pub mod json_file;
pub mod jsonl;
pub mod parquet_file;
pub mod search;
pub mod summary;
pub mod zst_file;

#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Instant;

use parking_lot::RwLock;
use uuid::Uuid;

use crate::engine::json_file::JsonFileBackend;
use crate::engine::jsonl::JsonlBackend;
use crate::engine::parquet_file::ParquetBackend;
use crate::engine::summary::summarize_json_str;
use crate::engine::zst_file::ZstBackend;
use crate::models::{
    FileFormat, OpenFileResponse, RecordDetail, RecordSummary, RecordsBatchResponse, SearchQuery,
    SearchResponse,
};

const MAX_RECORD_DETAIL_BYTES: usize = 20 * 1024 * 1024; // 20 MB
const TRUNCATED_PREVIEW_BYTES: usize = 512 * 1024; // 512 KB
const COMPACT_STRING_THRESHOLD: usize = 256 * 1024; // 256 KB

/// Fast byte-level JSON string value compactor for huge single-object evaluation files
/// (e.g. 247 MB AgentCompass files where `extra.harness_metrics.stdout` is 245 MB).
/// Replaces string values > `max_string_bytes` with a compact placeholder while keeping
/// valid JSON structure and all trajectory steps intact.
pub fn compact_huge_json_strings(raw: &str, max_string_bytes: usize) -> Option<String> {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len().min(4 * 1024 * 1024));
    let mut i = 0usize;
    let len = bytes.len();

    while i < len {
        let Some(rel_q) = memchr::memchr(b'"', &bytes[i..]) else {
            out.extend_from_slice(&bytes[i..]);
            break;
        };
        let q_start = i + rel_q;
        out.extend_from_slice(&bytes[i..q_start]);

        // Scan to matching unescaped closing quote
        let mut j = q_start + 1;
        while j < len {
            let Some(next_interesting) = memchr::memchr2(b'"', b'\\', &bytes[j..]) else {
                j = len;
                break;
            };
            j += next_interesting;
            if bytes[j] == b'\\' {
                j += 2; // skip escaped char
                continue;
            }
            break;
        }

        if j >= len {
            // Unclosed quote; abort compaction
            return None;
        }

        let str_inner_len = j - (q_start + 1);
        let mut lookahead = j + 1;
        while lookahead < len && bytes[lookahead].is_ascii_whitespace() {
            lookahead += 1;
        }
        let is_key = lookahead < len && bytes[lookahead] == b':';

        if !is_key && str_inner_len > max_string_bytes {
            let mb = str_inner_len as f64 / (1024.0 * 1024.0);
            let placeholder = format!(
                "\"<large field omitted: {mb:.2} MB — click Load Full Record to inspect>\""
            );
            out.extend_from_slice(placeholder.as_bytes());
        } else {
            out.extend_from_slice(&bytes[q_start..=j]);
        }

        if out.len() > 25 * 1024 * 1024 {
            return None;
        }
        i = j + 1;
    }

    String::from_utf8(out).ok()
}

pub enum FileBackend {
    Jsonl(JsonlBackend),
    Json(JsonFileBackend),
    Parquet(ParquetBackend),
    Zst(ZstBackend),
}

impl FileBackend {
    pub fn record_count(&self) -> usize {
        match self {
            Self::Jsonl(b) => b.record_count(),
            Self::Json(b) => b.record_count(),
            Self::Parquet(b) => b.record_count(),
            Self::Zst(b) => b.record_count(),
        }
    }

    pub fn read_slice(&self, index: usize) -> Option<&str> {
        match self {
            Self::Jsonl(b) => b.read_slice(index),
            Self::Json(b) => b.read_slice(index),
            Self::Zst(b) => b.read_slice(index),
            Self::Parquet(_) => None,
        }
    }

    pub fn read_string(&self, index: usize) -> Result<String, String> {
        match self {
            Self::Jsonl(b) => b.read_string(index),
            Self::Json(b) => b.read_string(index),
            Self::Parquet(b) => b.read_string(index),
            Self::Zst(b) => b.read_string(index),
        }
    }

    pub fn byte_len(&self, index: usize) -> usize {
        match self {
            Self::Jsonl(b) => b.byte_len(index),
            Self::Json(b) => b.byte_len(index),
            Self::Zst(b) => b.byte_len(index),
            Self::Parquet(b) => b.read_string(index).map(|s| s.len()).unwrap_or(0),
        }
    }

    pub fn schema_columns(&self) -> Vec<String> {
        match self {
            Self::Parquet(b) => b.schema_columns(),
            _ => Vec::new(),
        }
    }
}

pub struct ActiveSearch {
    pub search_id: u64,
    pub cancel: Arc<AtomicBool>,
    pub matched_indices: Vec<usize>,
    pub has_filter: bool,
}

impl Default for ActiveSearch {
    fn default() -> Self {
        Self {
            search_id: 0,
            cancel: Arc::new(AtomicBool::new(false)),
            matched_indices: Vec::new(),
            has_filter: false,
        }
    }
}

pub struct FileSession {
    pub backend: FileBackend,
    pub search_counter: AtomicU64,
    pub search_state: RwLock<ActiveSearch>,
}

impl FileSession {
    pub fn get_summaries(
        &self,
        start: usize,
        count: usize,
        filtered: bool,
    ) -> Result<Vec<RecordSummary>, String> {
        let total = self.backend.record_count();
        if count == 0 {
            return Ok(Vec::new());
        }

        if filtered {
            let guard = self.search_state.read();
            let matched = &guard.matched_indices;
            if start >= matched.len() {
                return Ok(Vec::new());
            }
            let end = (start + count).min(matched.len());
            let mut out = Vec::with_capacity(end - start);
            for (pos_offset, &orig_idx) in matched[start..end].iter().enumerate() {
                let raw = self.read_raw_for_summary(orig_idx)?;
                let mut summary = summarize_json_str(start + pos_offset, orig_idx, &raw);
                summary.byte_size = self.backend.byte_len(orig_idx);
                out.push(summary);
            }
            Ok(out)
        } else {
            if start >= total {
                return Ok(Vec::new());
            }
            let end = (start + count).min(total);
            let mut out = Vec::with_capacity(end - start);
            for idx in start..end {
                let raw = self.read_raw_for_summary(idx)?;
                let mut summary = summarize_json_str(idx, idx, &raw);
                summary.byte_size = self.backend.byte_len(idx);
                out.push(summary);
            }
            Ok(out)
        }
    }

    fn read_raw_for_summary(&self, index: usize) -> Result<String, String> {
        if let Some(slice) = self.backend.read_slice(index) {
            // Avoid copying multi-MB single records just to compute a sidebar summary
            if slice.len() > 256 * 1024 {
                let mut end = 256 * 1024;
                while end > 0 && !slice.is_char_boundary(end) {
                    end -= 1;
                }
                return Ok(slice[..end].to_string());
            }
            return Ok(slice.to_string());
        }
        self.backend.read_string(index)
    }

    pub fn get_detail(&self, index: usize, force_full: bool) -> Result<RecordDetail, String> {
        if index >= self.backend.record_count() {
            return Err(format!("Record index {index} out of bounds"));
        }

        if let Some(slice) = self.backend.read_slice(index) {
            let byte_size = slice.len();
            if !force_full && byte_size > MAX_RECORD_DETAIL_BYTES {
                if let Some(compacted) = compact_huge_json_strings(slice, COMPACT_STRING_THRESHOLD)
                {
                    return Ok(RecordDetail {
                        index,
                        raw_json: compacted,
                        byte_size,
                        is_truncated: true,
                    });
                }
                let mut cut = TRUNCATED_PREVIEW_BYTES.min(byte_size);
                while cut > 0 && !slice.is_char_boundary(cut) {
                    cut -= 1;
                }
                return Ok(RecordDetail {
                    index,
                    raw_json: slice[..cut].to_string(),
                    byte_size,
                    is_truncated: true,
                });
            }
            return Ok(RecordDetail {
                index,
                raw_json: slice.to_string(),
                byte_size,
                is_truncated: false,
            });
        }

        let full = self.backend.read_string(index)?;
        let byte_size = full.len();
        if !force_full && byte_size > MAX_RECORD_DETAIL_BYTES {
            if let Some(compacted) = compact_huge_json_strings(&full, COMPACT_STRING_THRESHOLD) {
                return Ok(RecordDetail {
                    index,
                    raw_json: compacted,
                    byte_size,
                    is_truncated: true,
                });
            }
            let mut cut = TRUNCATED_PREVIEW_BYTES.min(byte_size);
            while cut > 0 && !full.is_char_boundary(cut) {
                cut -= 1;
            }
            return Ok(RecordDetail {
                index,
                raw_json: full[..cut].to_string(),
                byte_size,
                is_truncated: true,
            });
        }
        Ok(RecordDetail {
            index,
            raw_json: full,
            byte_size,
            is_truncated: false,
        })
    }

    pub fn get_records_batch(
        &self,
        start: usize,
        count: usize,
    ) -> Result<RecordsBatchResponse, String> {
        let total_records = self.backend.record_count();
        if start >= total_records || count == 0 {
            return Ok(RecordsBatchResponse {
                records: Vec::new(),
                total_records,
            });
        }

        let capped_count = count.min(2000);
        let end = (start + capped_count).min(total_records);
        let mut records = Vec::with_capacity(end - start);
        let mut total_bytes = 0usize;
        const BATCH_BYTE_LIMIT: usize = 15 * 1024 * 1024;

        for idx in start..end {
            let detail = self.get_detail(idx, false)?;
            total_bytes += detail.raw_json.len();
            records.push(detail);
            if total_bytes >= BATCH_BYTE_LIMIT {
                break;
            }
        }

        Ok(RecordsBatchResponse {
            records,
            total_records,
        })
    }

    pub fn search(&self, query: &SearchQuery) -> Result<SearchResponse, String> {
        let t0 = Instant::now();
        let search_id = self.search_counter.fetch_add(1, Ordering::SeqCst) + 1;
        let cancel = Arc::new(AtomicBool::new(false));

        // Cancel any previous running search
        {
            let guard = self.search_state.read();
            guard.cancel.store(true, Ordering::Relaxed);
        }

        let (matched, cancelled) = search::execute_search(&self.backend, query, &cancel)?;
        let total_matches = matched.len();
        let total_records = self.backend.record_count();

        if !cancelled {
            let mut guard = self.search_state.write();
            if search_id >= guard.search_id {
                guard.search_id = search_id;
                guard.cancel = cancel;
                guard.matched_indices = matched;
                guard.has_filter = true;
            }
        }

        Ok(SearchResponse {
            search_id,
            total_matches,
            total_records,
            elapsed_ms: t0.elapsed().as_millis() as u64,
            cancelled,
        })
    }

    pub fn clear_search(&self) {
        let mut guard = self.search_state.write();
        guard.cancel.store(true, Ordering::Relaxed);
        guard.matched_indices.clear();
        guard.has_filter = false;
    }
}

pub struct SessionManager {
    sessions: RwLock<HashMap<String, Arc<FileSession>>>,
}

impl Default for SessionManager {
    fn default() -> Self {
        Self::new()
    }
}

impl SessionManager {
    pub fn new() -> Self {
        Self {
            sessions: RwLock::new(HashMap::new()),
        }
    }

    pub fn open_file(&self, path_str: &str) -> Result<OpenFileResponse, String> {
        let t0 = Instant::now();
        let path = Path::new(path_str);
        if !path.exists() {
            return Err(format!("File does not exist: {path_str}"));
        }
        if !path.is_file() {
            return Err(format!("Path is not a file: {path_str}"));
        }

        let file_size = std::fs::metadata(path)
            .map_err(|e| format!("Failed to read metadata: {e}"))?
            .len();
        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(path_str)
            .to_string();

        let format = detect_format(path);
        let backend = match format {
            FileFormat::Jsonl => FileBackend::Jsonl(JsonlBackend::open(path)?),
            FileFormat::Json => FileBackend::Json(JsonFileBackend::open(path)?),
            FileFormat::Parquet => FileBackend::Parquet(ParquetBackend::open(path)?),
            FileFormat::Zst => FileBackend::Zst(ZstBackend::open(path)?),
        };

        let record_count = backend.record_count();
        let schema_columns = backend.schema_columns();
        let is_claude_code_log = detect_claude_code_log(&backend);

        let tab_id = Uuid::new_v4().to_string();
        let session = Arc::new(FileSession {
            backend,
            search_counter: AtomicU64::new(0),
            search_state: RwLock::new(ActiveSearch::default()),
        });

        self.sessions.write().insert(tab_id.clone(), session);

        Ok(OpenFileResponse {
            tab_id,
            path: path
                .canonicalize()
                .unwrap_or_else(|_| path.to_path_buf())
                .to_string_lossy()
                .into_owned(),
            file_name,
            format,
            file_size,
            record_count,
            schema_columns,
            open_time_ms: t0.elapsed().as_millis() as u64,
            is_claude_code_log,
        })
    }

    pub fn get_session(&self, tab_id: &str) -> Result<Arc<FileSession>, String> {
        self.sessions
            .read()
            .get(tab_id)
            .cloned()
            .ok_or_else(|| format!("Unknown tab session: {tab_id}"))
    }

    pub fn close_file(&self, tab_id: &str) {
        self.sessions.write().remove(tab_id);
    }
}

pub fn detect_format(path: &Path) -> FileFormat {
    let lower = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();

    if lower.ends_with(".zst") || lower.ends_with(".zstd") {
        FileFormat::Zst
    } else if lower.ends_with(".parquet") || lower.ends_with(".pq") {
        FileFormat::Parquet
    } else if lower.ends_with(".json") {
        FileFormat::Json
    } else {
        FileFormat::Jsonl
    }
}

fn detect_claude_code_log(backend: &FileBackend) -> bool {
    let sample_n = backend.record_count().min(12);
    if sample_n < 2 {
        return false;
    }
    let mut cc_hits = 0usize;
    for i in 0..sample_n {
        if let Ok(raw) = backend.read_string(i) {
            if let Ok(serde_json::Value::Object(obj)) = serde_json::from_str(&raw) {
                let has_cc_type = matches!(
                    obj.get("type").and_then(|v| v.as_str()),
                    Some(
                        "user"
                            | "assistant"
                            | "system"
                            | "result"
                            | "progress"
                            | "summary"
                            | "queue-operation"
                            | "attachment"
                            | "ai-title"
                            | "last-prompt"
                    )
                );
                let has_cc_fields = obj.contains_key("sessionId")
                    || obj.contains_key("message")
                    || obj.contains_key("toolUseResult")
                    || obj.contains_key("uuid");
                if has_cc_type && has_cc_fields {
                    cc_hits += 1;
                }
            }
        }
    }
    cc_hits >= 2
}
