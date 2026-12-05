use std::fs::File;
use std::io::{BufWriter, Read, Write};
use std::path::{Path, PathBuf};

use memmap2::Mmap;
use uuid::Uuid;

use crate::engine::json_file::JsonFileBackend;
use crate::engine::jsonl::JsonlBackend;

enum ZstInner {
    Jsonl(JsonlBackend),
    Json(JsonFileBackend),
}

pub struct ZstBackend {
    inner: ZstInner,
    temp_path: Option<PathBuf>,
}

impl Drop for ZstBackend {
    fn drop(&mut self) {
        if let Some(path) = self.temp_path.take() {
            let _ = std::fs::remove_file(path);
        }
    }
}

impl ZstBackend {
    pub fn open(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("Failed to open zst file: {e}"))?;
        let mut decoder = zstd::stream::Decoder::new(file)
            .map_err(|e| format!("Failed to initialize zstd decoder: {e}"))?;

        let temp_dir = std::env::temp_dir();
        let temp_path = temp_dir.join(format!("tracelens_zst_{}.cache", Uuid::new_v4()));

        let out_file = File::create(&temp_path)
            .map_err(|e| format!("Failed to create zst cache file: {e}"))?;
        let mut writer = BufWriter::with_capacity(256 * 1024, out_file);

        let mut buf = vec![0u8; 256 * 1024];
        let mut total_written: u64 = 0;
        loop {
            let n = decoder
                .read(&mut buf)
                .map_err(|e| format!("Zstd decompression error: {e}"))?;
            if n == 0 {
                break;
            }
            writer
                .write_all(&buf[..n])
                .map_err(|e| format!("Failed writing zst cache: {e}"))?;
            total_written += n as u64;
        }
        writer
            .flush()
            .map_err(|e| format!("Failed flushing zst cache: {e}"))?;
        drop(writer);

        if total_written == 0 {
            return Ok(Self {
                inner: ZstInner::Jsonl(JsonlBackend::from_mmap(None)),
                temp_path: Some(temp_path),
            });
        }

        let cache_file = File::open(&temp_path)
            .map_err(|e| format!("Failed to reopen zst cache: {e}"))?;
        let mmap = unsafe { Mmap::map(&cache_file) }
            .map_err(|e| format!("Failed to mmap zst cache: {e}"))?;

        let name_lower = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_lowercase();

        let is_jsonl = if name_lower.ends_with(".jsonl.zst") || name_lower.ends_with(".ndjson.zst") {
            true
        } else if name_lower.ends_with(".json.zst") {
            false
        } else {
            detect_is_jsonl(&mmap)
        };

        let inner = if is_jsonl {
            ZstInner::Jsonl(JsonlBackend::from_mmap(Some(mmap)))
        } else {
            ZstInner::Json(JsonFileBackend::from_mmap(Some(mmap)))
        };

        Ok(Self {
            inner,
            temp_path: Some(temp_path),
        })
    }

    pub fn record_count(&self) -> usize {
        match &self.inner {
            ZstInner::Jsonl(b) => b.record_count(),
            ZstInner::Json(b) => b.record_count(),
        }
    }

    pub fn read_slice(&self, index: usize) -> Option<&str> {
        match &self.inner {
            ZstInner::Jsonl(b) => b.read_slice(index),
            ZstInner::Json(b) => b.read_slice(index),
        }
    }

    pub fn read_string(&self, index: usize) -> Result<String, String> {
        match &self.inner {
            ZstInner::Jsonl(b) => b.read_string(index),
            ZstInner::Json(b) => b.read_string(index),
        }
    }

    pub fn byte_len(&self, index: usize) -> usize {
        match &self.inner {
            ZstInner::Jsonl(b) => b.byte_len(index),
            ZstInner::Json(b) => b.byte_len(index),
        }
    }
}

fn detect_is_jsonl(bytes: &[u8]) -> bool {
    let mut i = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        3
    } else {
        0
    };
    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    if i >= bytes.len() {
        return true;
    }
    if bytes[i] == b'[' {
        return false;
    }
    // Check if there are multiple JSON lines (e.g. a newline followed by '{')
    if let Some(nl) = memchr::memchr(b'\n', &bytes[i..bytes.len().min(i + 65536)]) {
        let mut j = i + nl + 1;
        while j < bytes.len() && bytes[j].is_ascii_whitespace() {
            j += 1;
        }
        if j < bytes.len() && (bytes[j] == b'{' || bytes[j] == b'[') {
            return true;
        }
    }
    false
}
