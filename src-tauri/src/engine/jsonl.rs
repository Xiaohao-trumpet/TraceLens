use std::fs::File;
use std::path::Path;

use memchr::memchr_iter;
use memmap2::Mmap;

#[derive(Debug, Clone, Copy)]
pub struct ByteRange {
    pub start: usize,
    pub end: usize,
}

pub struct JsonlBackend {
    mmap: Option<Mmap>,
    offsets: Vec<ByteRange>,
}

impl JsonlBackend {
    pub fn open(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("Failed to open file: {e}"))?;
        let file_len = file
            .metadata()
            .map_err(|e| format!("Failed to read file metadata: {e}"))?
            .len();

        if file_len == 0 {
            return Ok(Self {
                mmap: None,
                offsets: Vec::new(),
            });
        }

        let mmap =
            unsafe { Mmap::map(&file) }.map_err(|e| format!("Failed to mmap file: {e}"))?;
        let offsets = index_jsonl_bytes(&mmap);

        Ok(Self {
            mmap: Some(mmap),
            offsets,
        })
    }

    pub fn from_mmap(mmap: Option<Mmap>) -> Self {
        let offsets = match &mmap {
            Some(m) => index_jsonl_bytes(m),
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
        let bytes = &mmap[range.start..range.end];
        std::str::from_utf8(bytes).ok()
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
        let bytes = &mmap[range.start..range.end];
        Ok(String::from_utf8_lossy(bytes).into_owned())
    }

    pub fn byte_len(&self, index: usize) -> usize {
        self.offsets
            .get(index)
            .map(|r| r.end - r.start)
            .unwrap_or(0)
    }
}

pub fn index_jsonl_bytes(bytes: &[u8]) -> Vec<ByteRange> {
    let mut offsets = Vec::new();
    if bytes.is_empty() {
        return offsets;
    }

    // Skip UTF-8 BOM if present at start of file
    let base = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        3
    } else {
        0
    };
    let mut start = base;

    for nl in memchr_iter(b'\n', &bytes[base..]) {
        let abs_nl = base + nl;
        push_trimmed_range(bytes, start, abs_nl, &mut offsets);
        start = abs_nl + 1;
    }

    if start < bytes.len() {
        push_trimmed_range(bytes, start, bytes.len(), &mut offsets);
    }

    offsets
}

#[inline]
fn push_trimmed_range(bytes: &[u8], mut s: usize, mut e: usize, out: &mut Vec<ByteRange>) {
    while s < e && bytes[s].is_ascii_whitespace() {
        s += 1;
    }
    while e > s && bytes[e - 1].is_ascii_whitespace() {
        e -= 1;
    }
    if s < e {
        out.push(ByteRange { start: s, end: e });
    }
}
