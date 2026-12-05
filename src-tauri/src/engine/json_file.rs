use std::fs::File;
use std::path::Path;

use memmap2::Mmap;

use crate::engine::jsonl::ByteRange;

pub struct JsonFileBackend {
    mmap: Option<Mmap>,
    offsets: Vec<ByteRange>,
}

impl JsonFileBackend {
    pub fn open(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("Failed to open file: {e}"))?;
        let file_len = file
            .metadata()
            .map_err(|e| format!("Failed to read metadata: {e}"))?
            .len();

        if file_len == 0 {
            return Ok(Self {
                mmap: None,
                offsets: Vec::new(),
            });
        }

        let mmap =
            unsafe { Mmap::map(&file) }.map_err(|e| format!("Failed to mmap file: {e}"))?;
        let offsets = index_json_bytes(&mmap);
        Ok(Self {
            mmap: Some(mmap),
            offsets,
        })
    }

    pub fn from_mmap(mmap: Option<Mmap>) -> Self {
        let offsets = match &mmap {
            Some(m) => index_json_bytes(m),
            None => Vec::new(),
        };
        Self { mmap, offsets }
    }

    pub fn record_count(&self) -> usize {
        self.offsets.len()
    }

    pub fn read_slice(&self, index: usize) -> Option<&str> {
        let mmap = self.mmap.as_ref()?;
        let range = self.offsets.get(index)?;
        std::str::from_utf8(&mmap[range.start..range.end]).ok()
    }

    pub fn read_string(&self, index: usize) -> Result<String, String> {
        let mmap = self
            .mmap
            .as_ref()
            .ok_or_else(|| "Empty file".to_string())?;
        let range = self
            .offsets
            .get(index)
            .ok_or_else(|| format!("Record index {index} out of bounds"))?;
        Ok(String::from_utf8_lossy(&mmap[range.start..range.end]).into_owned())
    }

    pub fn byte_len(&self, index: usize) -> usize {
        self.offsets
            .get(index)
            .map(|r| r.end - r.start)
            .unwrap_or(0)
    }
}

/// Scans a JSON file without full deserialization:
/// - If top-level value is a JSON array `[...]`, indexes every element's byte range.
/// - Otherwise treats the entire trimmed content as a single record.
pub fn index_json_bytes(bytes: &[u8]) -> Vec<ByteRange> {
    let mut i = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        3
    } else {
        0
    };
    let len = bytes.len();
    while i < len && bytes[i].is_ascii_whitespace() {
        i += 1;
    }
    if i >= len {
        return Vec::new();
    }

    if bytes[i] != b'[' {
        let mut end = len;
        while end > i && bytes[end - 1].is_ascii_whitespace() {
            end -= 1;
        }
        return if i < end {
            vec![ByteRange { start: i, end }]
        } else {
            Vec::new()
        };
    }

    // Top-level JSON array: stream byte scanner
    let mut offsets = Vec::new();
    let mut depth: usize = 1;
    let mut in_string = false;
    let mut escaped = false;
    let mut elem_start: Option<usize> = None;

    i += 1; // move past '['
    while i < len {
        let b = bytes[i];
        if in_string {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
            i += 1;
            continue;
        }

        if elem_start.is_none() {
            if b.is_ascii_whitespace() || b == b',' {
                i += 1;
                continue;
            }
            if b == b']' && depth == 1 {
                break;
            }
            elem_start = Some(i);
        }

        match b {
            b'"' => {
                in_string = true;
            }
            b'{' | b'[' => {
                depth += 1;
            }
            b'}' => {
                depth = depth.saturating_sub(1);
            }
            b']' => {
                if depth == 1 {
                    if let Some(s) = elem_start.take() {
                        let mut e = i;
                        while e > s && bytes[e - 1].is_ascii_whitespace() {
                            e -= 1;
                        }
                        if s < e {
                            offsets.push(ByteRange { start: s, end: e });
                        }
                    }
                    break;
                }
                depth = depth.saturating_sub(1);
            }
            b',' if depth == 1 => {
                if let Some(s) = elem_start.take() {
                    let mut e = i;
                    while e > s && bytes[e - 1].is_ascii_whitespace() {
                        e -= 1;
                    }
                    if s < e {
                        offsets.push(ByteRange { start: s, end: e });
                    }
                }
            }
            _ => {}
        }

        i += 1;
    }

    // Handle trailing unclosed element if file was truncated
    if let Some(s) = elem_start {
        let mut e = len;
        while e > s && bytes[e - 1].is_ascii_whitespace() {
            e -= 1;
        }
        if s < e {
            offsets.push(ByteRange { start: s, end: e });
        }
    }

    offsets
}
