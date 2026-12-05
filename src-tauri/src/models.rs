use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FileFormat {
    Jsonl,
    Json,
    Parquet,
    Zst,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenFileResponse {
    pub tab_id: String,
    pub path: String,
    pub file_name: String,
    pub format: FileFormat,
    pub file_size: u64,
    pub record_count: usize,
    pub schema_columns: Vec<String>,
    pub open_time_ms: u64,
    pub is_claude_code_log: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SummaryBadge {
    pub key: String,
    pub value: String,
    pub tone: String, // "neutral" | "success" | "danger" | "warning" | "accent"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordSummary {
    /// Position in the current view (0..total or 0..matched)
    pub position: usize,
    /// Original 0-based index in the underlying file
    pub index: usize,
    pub byte_size: usize,
    pub preview: String,
    pub badges: Vec<SummaryBadge>,
    pub schema_hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordDetail {
    pub index: usize,
    pub raw_json: String,
    pub byte_size: usize,
    pub is_truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordsBatchResponse {
    pub records: Vec<RecordDetail>,
    pub total_records: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SearchMode {
    Keyword,
    Regex,
    Field,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    pub query: String,
    pub mode: SearchMode,
    pub case_sensitive: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub search_id: u64,
    pub total_matches: usize,
    pub total_records: usize,
    pub elapsed_ms: u64,
    pub cancelled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedMedia {
    pub exists: bool,
    pub resolved_path: String,
    pub mime_type: String,
    pub file_size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderFileEntry {
    pub path: String,
    pub name: String,
    pub relative_path: String,
    pub format: FileFormat,
    pub file_size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderScanResponse {
    pub path: String,
    pub name: String,
    pub files: Vec<FolderFileEntry>,
    pub truncated: bool,
}
