use std::fs::File;
use std::num::NonZeroUsize;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use arrow_array::RecordBatch;
use arrow_json::writer::LineDelimitedWriter;
use lru::LruCache;
use parking_lot::Mutex;
use parquet::arrow::arrow_reader::ParquetRecordBatchReaderBuilder;

#[derive(Debug, Clone)]
struct RowGroupSpan {
    rg_index: usize,
    start_row: usize,
    num_rows: usize,
}

pub struct ParquetBackend {
    path: PathBuf,
    total_rows: usize,
    schema_columns: Vec<String>,
    row_groups: Vec<RowGroupSpan>,
    cache: Mutex<LruCache<usize, Arc<Vec<String>>>>,
}

impl ParquetBackend {
    pub fn open(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("Failed to open parquet file: {e}"))?;
        let builder = ParquetRecordBatchReaderBuilder::try_new(file)
            .map_err(|e| format!("Failed to parse parquet footer: {e}"))?;

        let metadata = builder.metadata().clone();
        let schema_columns: Vec<String> = builder
            .schema()
            .fields()
            .iter()
            .map(|f| f.name().clone())
            .collect();

        let mut row_groups = Vec::with_capacity(metadata.num_row_groups());
        let mut cursor: usize = 0;
        for (rg_index, rg_meta) in metadata.row_groups().iter().enumerate() {
            let num_rows = rg_meta.num_rows().max(0) as usize;
            row_groups.push(RowGroupSpan {
                rg_index,
                start_row: cursor,
                num_rows,
            });
            cursor += num_rows;
        }

        Ok(Self {
            path: path.to_path_buf(),
            total_rows: cursor,
            schema_columns,
            row_groups,
            cache: Mutex::new(LruCache::new(NonZeroUsize::new(4).unwrap())),
        })
    }

    pub fn record_count(&self) -> usize {
        self.total_rows
    }

    pub fn schema_columns(&self) -> Vec<String> {
        self.schema_columns.clone()
    }

    pub fn num_row_groups(&self) -> usize {
        self.row_groups.len()
    }

    pub fn row_group_start(&self, rg_index: usize) -> usize {
        self.row_groups.get(rg_index).map(|s| s.start_row).unwrap_or(0)
    }

    fn find_row_group(&self, index: usize) -> Option<&RowGroupSpan> {
        if index >= self.total_rows {
            return None;
        }
        let pos = self.row_groups.partition_point(|span| span.start_row + span.num_rows <= index);
        self.row_groups.get(pos)
    }

    pub fn decode_row_group(&self, rg_index: usize) -> Result<Arc<Vec<String>>, String> {
        {
            let mut guard = self.cache.lock();
            if let Some(cached) = guard.get(&rg_index) {
                return Ok(Arc::clone(cached));
            }
        }

        let file = File::open(&self.path)
            .map_err(|e| format!("Failed to open parquet file for row group {rg_index}: {e}"))?;
        let builder = ParquetRecordBatchReaderBuilder::try_new(file)
            .map_err(|e| format!("Failed to read parquet metadata: {e}"))?;
        let reader = builder
            .with_row_groups(vec![rg_index])
            .with_batch_size(4096)
            .build()
            .map_err(|e| format!("Failed to build parquet reader: {e}"))?;

        let mut batches: Vec<RecordBatch> = Vec::new();
        for batch_res in reader {
            let batch = batch_res.map_err(|e| format!("Parquet read error: {e}"))?;
            if batch.num_rows() > 0 {
                batches.push(batch);
            }
        }

        let mut lines = Vec::new();
        if !batches.is_empty() {
            let mut buf = Vec::with_capacity(64 * 1024);
            {
                let mut writer = LineDelimitedWriter::new(&mut buf);
                let refs: Vec<&RecordBatch> = batches.iter().collect();
                writer
                    .write_batches(&refs)
                    .map_err(|e| format!("Arrow JSON serialization error: {e}"))?;
                writer
                    .finish()
                    .map_err(|e| format!("Arrow JSON finish error: {e}"))?;
            }
            let text = String::from_utf8_lossy(&buf);
            for line in text.lines() {
                if !line.is_empty() {
                    lines.push(line.to_string());
                }
            }
        }

        let arc_lines = Arc::new(lines);
        {
            let mut guard = self.cache.lock();
            guard.put(rg_index, Arc::clone(&arc_lines));
        }
        Ok(arc_lines)
    }

    pub fn read_string(&self, index: usize) -> Result<String, String> {
        let span = self
            .find_row_group(index)
            .ok_or_else(|| format!("Parquet row index {index} out of bounds"))?;
        let local_idx = index - span.start_row;
        let rows = self.decode_row_group(span.rg_index)?;
        rows.get(local_idx)
            .cloned()
            .ok_or_else(|| format!("Row {index} missing in row group {}", span.rg_index))
    }

    pub fn read_range_strings(&self, indices: &[usize]) -> Result<Vec<(usize, String)>, String> {
        let mut out = Vec::with_capacity(indices.len());
        for &idx in indices {
            out.push((idx, self.read_string(idx)?));
        }
        Ok(out)
    }
}
