use std::sync::atomic::{AtomicBool, Ordering};

use rayon::prelude::*;
use regex::{Regex, RegexBuilder};
use serde_json::Value;

use crate::engine::FileBackend;
use crate::models::{SearchMode, SearchQuery};

#[derive(Debug, Clone)]
enum FieldOp {
    Eq,
    Ne,
    Gt,
    Ge,
    Lt,
    Le,
    Contains,
}

#[derive(Debug, Clone)]
struct FieldClause {
    path: Vec<String>,
    op: FieldOp,
    rhs: String,
}

enum CompiledMatcher {
    Keyword {
        needle_lower: String,
        needle_exact: String,
        case_sensitive: bool,
    },
    Regex(Regex),
    Field(Vec<FieldClause>),
}

impl CompiledMatcher {
    fn compile(query: &SearchQuery) -> Result<Self, String> {
        let q = query.query.trim();
        if q.is_empty() {
            return Err("Search query cannot be empty".to_string());
        }
        match query.mode {
            SearchMode::Keyword => Ok(Self::Keyword {
                needle_lower: q.to_lowercase(),
                needle_exact: q.to_string(),
                case_sensitive: query.case_sensitive,
            }),
            SearchMode::Regex => {
                let re = RegexBuilder::new(q)
                    .case_insensitive(!query.case_sensitive)
                    .build()
                    .map_err(|e| format!("Invalid regex: {e}"))?;
                Ok(Self::Regex(re))
            }
            SearchMode::Field => {
                let clauses = parse_field_clauses(q)?;
                Ok(Self::Field(clauses))
            }
        }
    }

    #[inline]
    fn matches(&self, raw: &str, case_sensitive: bool) -> bool {
        match self {
            Self::Keyword {
                needle_lower,
                needle_exact,
                case_sensitive: cs,
            } => {
                if *cs {
                    raw.contains(needle_exact)
                } else {
                    raw.to_lowercase().contains(needle_lower)
                }
            }
            Self::Regex(re) => re.is_match(raw),
            Self::Field(clauses) => {
                let Ok(val) = serde_json::from_str::<Value>(raw) else {
                    return false;
                };
                clauses
                    .iter()
                    .all(|clause| eval_clause(&val, clause, case_sensitive))
            }
        }
    }
}

fn parse_field_clauses(input: &str) -> Result<Vec<FieldClause>, String> {
    // Split by "&&" or " AND " (case-insensitive)
    let mut parts: Vec<String> = Vec::new();
    let mut current = String::new();
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;
    let mut in_quote: Option<char> = None;

    while i < chars.len() {
        let c = chars[i];
        if let Some(q) = in_quote {
            current.push(c);
            if c == q && (i == 0 || chars[i - 1] != '\\') {
                in_quote = None;
            }
            i += 1;
            continue;
        }
        if c == '"' || c == '\'' {
            in_quote = Some(c);
            current.push(c);
            i += 1;
            continue;
        }
        if c == '&' && i + 1 < chars.len() && chars[i + 1] == '&' {
            parts.push(current.trim().to_string());
            current.clear();
            i += 2;
            continue;
        }
        // Check for " AND "
        if (c == ' ' || c == '\t') && i + 5 <= chars.len() {
            let slice: String = chars[i..i + 5].iter().collect();
            if slice.eq_ignore_ascii_case(" and ") {
                parts.push(current.trim().to_string());
                current.clear();
                i += 5;
                continue;
            }
        }
        current.push(c);
        i += 1;
    }
    if !current.trim().is_empty() {
        parts.push(current.trim().to_string());
    }

    if parts.is_empty() {
        return Err("Empty field filter expression".to_string());
    }

    let mut clauses = Vec::with_capacity(parts.len());
    for part in parts {
        clauses.push(parse_single_clause(&part)?);
    }
    Ok(clauses)
}

fn parse_single_clause(expr: &str) -> Result<FieldClause, String> {
    let ops = [
        ("==", FieldOp::Eq),
        ("!=", FieldOp::Ne),
        (">=", FieldOp::Ge),
        ("<=", FieldOp::Le),
        (">", FieldOp::Gt),
        ("<", FieldOp::Lt),
        ("~", FieldOp::Contains),
        ("=", FieldOp::Eq),
    ];

    for (sym, op) in ops {
        if let Some(pos) = expr.find(sym) {
            let lhs = expr[..pos].trim();
            let rhs_raw = expr[pos + sym.len()..].trim();
            if lhs.is_empty() || rhs_raw.is_empty() {
                return Err(format!("Invalid filter clause: '{expr}'"));
            }
            let rhs = rhs_raw
                .strip_prefix('"')
                .and_then(|s| s.strip_suffix('"'))
                .or_else(|| rhs_raw.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')))
                .unwrap_or(rhs_raw)
                .to_string();
            let path = lhs.split('.').map(|s| s.trim().to_string()).collect();
            return Ok(FieldClause { path, op, rhs });
        }
    }

    Err(format!(
        "Missing operator in filter clause '{expr}'. Try e.g.: reward > 0.5 && status == pass"
    ))
}

fn lookup_path<'a>(val: &'a Value, path: &[String]) -> Option<&'a Value> {
    let mut cur = val;
    for seg in path {
        match cur {
            Value::Object(map) => {
                cur = map.get(seg)?;
            }
            Value::Array(arr) => {
                let idx: usize = seg.parse().ok()?;
                cur = arr.get(idx)?;
            }
            _ => return None,
        }
    }
    Some(cur)
}

fn eval_clause(root: &Value, clause: &FieldClause, case_sensitive: bool) -> bool {
    let Some(target) = lookup_path(root, &clause.path) else {
        // Also check common nested containers if single-segment key isn't at top level
        if clause.path.len() == 1 {
            let key = &clause.path[0];
            for container in ["metadata", "meta", "metrics", "eval"] {
                if let Some(Value::Object(sub)) = root.get(container) {
                    if let Some(v) = sub.get(key) {
                        return compare_value(v, &clause.op, &clause.rhs, case_sensitive);
                    }
                }
            }
        }
        return false;
    };
    compare_value(target, &clause.op, &clause.rhs, case_sensitive)
}

fn compare_value(val: &Value, op: &FieldOp, rhs: &str, case_sensitive: bool) -> bool {
    if matches!(
        op,
        FieldOp::Gt | FieldOp::Ge | FieldOp::Lt | FieldOp::Le
    ) {
        let lhs_num = match val {
            Value::Number(n) => n.as_f64(),
            Value::String(s) => s.trim().parse::<f64>().ok(),
            _ => None,
        };
        let rhs_num = rhs.parse::<f64>().ok();
        if let (Some(l), Some(r)) = (lhs_num, rhs_num) {
            return match op {
                FieldOp::Gt => l > r,
                FieldOp::Ge => l >= r,
                FieldOp::Lt => l < r,
                FieldOp::Le => l <= r,
                _ => false,
            };
        }
        return false;
    }

    let val_str = match val {
        Value::String(s) => s.clone(),
        Value::Number(n) => {
            if let (Some(l), Ok(r)) = (n.as_f64(), rhs.parse::<f64>()) {
                return match op {
                    FieldOp::Eq => (l - r).abs() < 1e-12,
                    FieldOp::Ne => (l - r).abs() >= 1e-12,
                    FieldOp::Contains => n.to_string().contains(rhs),
                    _ => false,
                };
            }
            n.to_string()
        }
        Value::Bool(b) => b.to_string(),
        Value::Null => "null".to_string(),
        other => other.to_string(),
    };

    match op {
        FieldOp::Eq => {
            if case_sensitive {
                val_str == rhs
            } else {
                val_str.eq_ignore_ascii_case(rhs)
            }
        }
        FieldOp::Ne => {
            if case_sensitive {
                val_str != rhs
            } else {
                !val_str.eq_ignore_ascii_case(rhs)
            }
        }
        FieldOp::Contains => {
            if case_sensitive {
                val_str.contains(rhs)
            } else {
                val_str.to_lowercase().contains(&rhs.to_lowercase())
            }
        }
        _ => false,
    }
}

pub fn execute_search(
    backend: &FileBackend,
    query: &SearchQuery,
    cancel: &AtomicBool,
) -> Result<(Vec<usize>, bool), String> {
    let matcher = CompiledMatcher::compile(query)?;
    let total = backend.record_count();
    if total == 0 {
        return Ok((Vec::new(), false));
    }

    match backend {
        FileBackend::Parquet(pq) => {
            let num_rgs = pq.num_row_groups();
            let mut matched: Vec<usize> = (0..num_rgs)
                .into_par_iter()
                .flat_map(|rg_idx| {
                    if cancel.load(Ordering::Relaxed) {
                        return Vec::new();
                    }
                    let base = pq.row_group_start(rg_idx);
                    let Ok(rows) = pq.decode_row_group(rg_idx) else {
                        return Vec::new();
                    };
                    let mut local = Vec::new();
                    for (offset, row) in rows.iter().enumerate() {
                        if cancel.load(Ordering::Relaxed) {
                            break;
                        }
                        if matcher.matches(row, query.case_sensitive) {
                            local.push(base + offset);
                        }
                    }
                    local
                })
                .collect();
            matched.sort_unstable();
            let cancelled = cancel.load(Ordering::Relaxed);
            Ok((matched, cancelled))
        }
        _ => {
            let chunk_size = 2048usize;
            let num_chunks = (total + chunk_size - 1) / chunk_size;
            let mut matched: Vec<usize> = (0..num_chunks)
                .into_par_iter()
                .flat_map(|c_idx| {
                    if cancel.load(Ordering::Relaxed) {
                        return Vec::new();
                    }
                    let start = c_idx * chunk_size;
                    let end = (start + chunk_size).min(total);
                    let mut local = Vec::new();
                    for idx in start..end {
                        if (idx & 127) == 0 && cancel.load(Ordering::Relaxed) {
                            break;
                        }
                        if let Some(slice) = backend.read_slice(idx) {
                            if matcher.matches(slice, query.case_sensitive) {
                                local.push(idx);
                            }
                        }
                    }
                    local
                })
                .collect();
            matched.sort_unstable();
            let cancelled = cancel.load(Ordering::Relaxed);
            Ok((matched, cancelled))
        }
    }
}
