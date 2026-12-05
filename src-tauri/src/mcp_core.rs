use std::collections::{BTreeMap, HashMap};

use serde_json::{json, Map, Value};

use crate::bridge::{self, LiveFocusState, NavigateRequest};
use crate::engine::{FileSession, SessionManager};
use crate::models::{SearchMode, SearchQuery};
use crate::{resolve_media_path_sync, scan_folder_sync};

#[derive(Debug, Clone)]
pub struct McpToolOutput {
    pub content: Vec<Value>,
    pub is_error: bool,
}

impl McpToolOutput {
    pub fn text(s: impl Into<String>) -> Self {
        Self {
            content: vec![json!({ "type": "text", "text": s.into() })],
            is_error: false,
        }
    }

    pub fn json_pretty(v: &Value) -> Self {
        let s = serde_json::to_string_pretty(v).unwrap_or_else(|_| v.to_string());
        Self::text(s)
    }

    pub fn err(s: impl Into<String>) -> Self {
        Self {
            content: vec![json!({ "type": "text", "text": s.into() })],
            is_error: true,
        }
    }
}

#[derive(Debug, Clone)]
struct FrameAsset {
    index: usize, // 1-based
    turn_index: usize,
    kind: String, // "image" | "video" | "audio"
    mime_type: Option<String>,
    label: Option<String>,
    data_uri: Option<String>,
    raw_ref: String,
}

#[derive(Debug, Clone)]
struct TurnToolCall {
    name: String,
    args_preview: String,
    full_args: Value,
}

#[derive(Debug, Clone)]
struct TurnToolResult {
    name: String,
    content: String,
    is_error: bool,
}

#[derive(Debug, Clone)]
struct NormalizedTurn {
    index: usize, // 1-based
    role: String,
    thinking: Vec<String>,
    content: String,
    tool_calls: Vec<TurnToolCall>,
    tool_results: Vec<TurnToolResult>,
    frame_indices: Vec<usize>,
    metric: Option<Value>,
}

#[derive(Debug, Clone)]
struct TrajectoryDoc {
    schema_type: String,
    metadata: Value,
    tools: Vec<String>,
    turns: Vec<NormalizedTurn>,
    frames: Vec<FrameAsset>,
    verifier_output: Option<String>,
    badcase_findings: Vec<Value>,
    attempt_keys: Vec<String>,
}

pub struct McpEngine {
    manager: SessionManager,
    path_to_tab: HashMap<String, String>,
}

impl Default for McpEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl McpEngine {
    pub fn new() -> Self {
        Self {
            manager: SessionManager::new(),
            path_to_tab: HashMap::new(),
        }
    }

    fn resolve_target(
        &mut self,
        explicit_path: Option<&str>,
        explicit_record_1based: Option<usize>,
    ) -> Result<(String, String, usize, Option<LiveFocusState>), String> {
        let focus = bridge::fetch_live_focus();
        let path_str = match explicit_path.map(str::trim).filter(|s| !s.is_empty()) {
            Some(p) => p.to_string(),
            None => focus
                .as_ref()
                .and_then(|f| f.active_file.clone())
                .ok_or_else(|| {
                    "No file path specified and no active file is currently open in TraceLens.app. Pass `path` explicitly or open a file in TraceLens.".to_string()
                })?,
        };

        let tab_id = if let Some(existing) = self.path_to_tab.get(&path_str) {
            existing.clone()
        } else {
            let opened = self.manager.open_file(&path_str)?;
            self.path_to_tab.insert(path_str.clone(), opened.tab_id.clone());
            self.path_to_tab
                .insert(opened.path.clone(), opened.tab_id.clone());
            opened.tab_id
        };

        let rec_1based = explicit_record_1based
            .or_else(|| focus.as_ref().and_then(|f| f.record_index))
            .unwrap_or(1)
            .max(1);

        Ok((tab_id, path_str, rec_1based, focus))
    }

    fn session(&self, tab_id: &str) -> Result<std::sync::Arc<FileSession>, String> {
        self.manager.get_session(tab_id)
    }

    pub fn call_tool(&mut self, name: &str, args: &Value) -> McpToolOutput {
        let obj = args.as_object();
        let get_str = |k: &str| -> Option<&str> {
            obj.and_then(|m| m.get(k))
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
        };
        let get_usize = |k: &str| -> Option<usize> {
            obj.and_then(|m| m.get(k))
                .and_then(|v| v.as_u64())
                .map(|n| n as usize)
        };
        let get_bool = |k: &str| -> Option<bool> {
            obj.and_then(|m| m.get(k)).and_then(|v| v.as_bool())
        };

        match name {
            "tracelens_get_active_focus" => match bridge::fetch_live_focus() {
                Some(focus) => McpToolOutput::json_pretty(&json!({
                    "bridge_connected": true,
                    "focus": focus,
                })),
                None => McpToolOutput::json_pretty(&json!({
                    "bridge_connected": false,
                    "message": "TraceLens.app live bridge (127.0.0.1:21999) is not reachable right now. You can still analyze any file directly by passing its `path` parameter to TraceLens MCP tools."
                })),
            },

            "tracelens_scan_folder" => {
                let Some(dir_path) = get_str("dir_path").or_else(|| get_str("path")) else {
                    return McpToolOutput::err("Missing required parameter: dir_path");
                };
                match scan_folder_sync(dir_path, 4, 500) {
                    Ok(res) => McpToolOutput::json_pretty(&json!(res)),
                    Err(e) => McpToolOutput::err(e),
                }
            }

            "tracelens_get_file_overview" => {
                let preview_count = get_usize("preview_count").unwrap_or(20).min(100);
                let (tab_id, file_path, _, _) =
                    match self.resolve_target(get_str("path"), get_usize("record_index")) {
                        Ok(v) => v,
                        Err(e) => return McpToolOutput::err(e),
                    };
                let sess = match self.session(&tab_id) {
                    Ok(s) => s,
                    Err(e) => return McpToolOutput::err(e),
                };
                let total = sess.backend.record_count();
                let sums = match sess.get_summaries(0, preview_count, false) {
                    Ok(s) => s,
                    Err(e) => return McpToolOutput::err(e),
                };
                let file_size = std::fs::metadata(&file_path).map(|m| m.len()).unwrap_or(0);
                let is_cc = {
                    let hits = sums
                        .iter()
                        .take(5)
                        .filter(|s| s.schema_hint == "CC")
                        .count();
                    hits >= 2
                };
                McpToolOutput::json_pretty(&json!({
                    "path": file_path,
                    "file_size_bytes": file_size,
                    "record_count": total,
                    "schema_columns": sess.backend.schema_columns(),
                    "is_claude_code_event_log": is_cc,
                    "preview_records": sums,
                }))
            }

            "tracelens_get_trajectory_outline" => {
                let attempt_key = get_str("attempt_key");
                let start_turn = get_usize("start_turn").unwrap_or(1).max(1);
                let end_turn = get_usize("end_turn").unwrap_or(start_turn + 119).max(start_turn);
                let aggregate_session = get_bool("aggregate_session").unwrap_or(false);

                let doc = match self.load_trajectory_doc(
                    get_str("path"),
                    get_usize("record_index"),
                    attempt_key,
                    aggregate_session,
                ) {
                    Ok((doc, meta)) => (doc, meta),
                    Err(e) => return McpToolOutput::err(e),
                };
                let (traj, (file_path, rec_1based, total_records, is_truncated)) = doc;

                let mut role_counts: BTreeMap<String, usize> = BTreeMap::new();
                let mut tool_counts: BTreeMap<String, usize> = BTreeMap::new();
                let mut total_tool_calls = 0usize;
                let mut total_thinking = 0usize;
                let mut error_turns: Vec<Value> = Vec::new();
                let mut image_turns: Vec<usize> = Vec::new();
                let mut outline: Vec<Value> = Vec::new();
                let mut est_chars = 0usize;

                for t in &traj.turns {
                    *role_counts.entry(t.role.clone()).or_insert(0) += 1;
                    total_thinking += t.thinking.len();
                    est_chars += t.content.len() + t.thinking.iter().map(|s| s.len()).sum::<usize>();
                    if !t.frame_indices.is_empty() {
                        image_turns.push(t.index);
                    }
                    for tc in &t.tool_calls {
                        total_tool_calls += 1;
                        *tool_counts.entry(tc.name.clone()).or_insert(0) += 1;
                    }
                    for tr in &t.tool_results {
                        est_chars += tr.content.len();
                        if tr.is_error {
                            let first_line = tr
                                .content
                                .lines()
                                .find(|l| !l.trim().is_empty())
                                .unwrap_or("")
                                .chars()
                                .take(160)
                                .collect::<String>();
                            error_turns.push(json!({
                                "turn": t.index,
                                "tool": tr.name,
                                "preview": first_line,
                            }));
                        }
                    }

                    if t.index >= start_turn && t.index <= end_turn {
                        let tools_brief: Vec<String> = t
                            .tool_calls
                            .iter()
                            .map(|c| format!("{}({})", c.name, truncate_chars(&c.args_preview, 60)))
                            .collect();
                        let res_brief: Vec<String> = t
                            .tool_results
                            .iter()
                            .map(|r| {
                                let tag = if r.is_error { "ERR:" } else { "" };
                                format!(
                                    "{}{}({} chars)",
                                    tag,
                                    r.name,
                                    r.content.chars().count()
                                )
                            })
                            .collect();

                        outline.push(json!({
                            "turn": t.index,
                            "role": t.role,
                            "preview": truncate_chars(&collapse_whitespace(&t.content), 140),
                            "thinking_blocks": t.thinking.len(),
                            "tool_calls": tools_brief,
                            "tool_results": res_brief,
                            "frames": t.frame_indices,
                            "metric": t.metric,
                        }));
                    }
                }

                let mut sorted_tools: Vec<(&String, &usize)> = tool_counts.iter().collect();
                sorted_tools.sort_by(|a, b| b.1.cmp(a.1).then_with(|| a.0.cmp(b.0)));

                let img_count = traj.frames.iter().filter(|f| f.kind == "image").count();
                let vid_count = traj.frames.iter().filter(|f| f.kind == "video").count();
                let aud_count = traj.frames.iter().filter(|f| f.kind == "audio").count();

                McpToolOutput::json_pretty(&json!({
                    "path": file_path,
                    "record_index": rec_1based,
                    "total_records_in_file": total_records,
                    "compacted_oversized_fields": is_truncated,
                    "schema_type": traj.schema_type,
                    "attempt_keys": traj.attempt_keys,
                    "metadata": traj.metadata,
                    "defined_tools": traj.tools,
                    "stats": {
                        "total_turns": traj.turns.len(),
                        "turns_by_role": role_counts,
                        "total_tool_calls": total_tool_calls,
                        "tool_call_counts": sorted_tools.into_iter().map(|(k, v)| json!({ "name": k, "count": v })).collect::<Vec<_>>(),
                        "thinking_blocks": total_thinking,
                        "total_images": img_count,
                        "total_videos": vid_count,
                        "total_audios": aud_count,
                        "image_turn_indices": image_turns,
                        "error_count": error_turns.len(),
                        "estimated_tokens": (est_chars / 3).max(1),
                    },
                    "error_turns": error_turns.into_iter().take(40).collect::<Vec<_>>(),
                    "badcase_findings": traj.badcase_findings,
                    "verifier_output_preview": traj.verifier_output.as_ref().map(|s| truncate_chars(s, 1500)),
                    "outline_range": { "start_turn": start_turn, "end_turn": end_turn.min(traj.turns.len()) },
                    "turns_outline": outline,
                }))
            }

            "tracelens_read_turns" => {
                let start_turn = get_usize("start_turn").unwrap_or(1).max(1);
                let end_turn = get_usize("end_turn").unwrap_or(start_turn + 9).max(start_turn);
                let include_thinking = get_bool("include_thinking").unwrap_or(true);
                let max_chars = get_usize("max_chars").unwrap_or(24_000).clamp(1000, 120_000);
                let aggregate_session = get_bool("aggregate_session").unwrap_or(false);

                let (traj, (file_path, rec_1based, _, _)) = match self.load_trajectory_doc(
                    get_str("path"),
                    get_usize("record_index"),
                    get_str("attempt_key"),
                    aggregate_session,
                ) {
                    Ok(v) => v,
                    Err(e) => return McpToolOutput::err(e),
                };

                let mut out_turns: Vec<Value> = Vec::new();
                let mut used_chars = 0usize;
                let mut truncated_output = false;

                for t in traj
                    .turns
                    .iter()
                    .filter(|t| t.index >= start_turn && t.index <= end_turn)
                {
                    if used_chars >= max_chars {
                        truncated_output = true;
                        break;
                    }
                    let budget = (max_chars - used_chars).min(8000);
                    let content_str = truncate_chars(&t.content, budget);
                    used_chars += content_str.len();

                    let thinking_vals: Vec<String> = if include_thinking {
                        t.thinking
                            .iter()
                            .map(|tb| {
                                let s = truncate_chars(tb, 4000);
                                used_chars += s.len();
                                s
                            })
                            .collect()
                    } else {
                        Vec::new()
                    };

                    let calls_vals: Vec<Value> = t
                        .tool_calls
                        .iter()
                        .map(|c| {
                            let clean_args = strip_base64_in_value(&c.full_args, 2500);
                            let s = serde_json::to_string(&clean_args).unwrap_or_default();
                            used_chars += s.len();
                            json!({
                                "name": c.name,
                                "arguments": clean_args,
                            })
                        })
                        .collect();

                    let results_vals: Vec<Value> = t
                        .tool_results
                        .iter()
                        .map(|r| {
                            let clean = truncate_chars(&r.content, 4000);
                            used_chars += clean.len();
                            json!({
                                "name": r.name,
                                "is_error": r.is_error,
                                "content": clean,
                            })
                        })
                        .collect();

                    let frames_vals: Vec<Value> = t
                        .frame_indices
                        .iter()
                        .filter_map(|&fi| traj.frames.get(fi - 1))
                        .map(|f| {
                            json!({
                                "frame_index": f.index,
                                "kind": f.kind,
                                "mime_type": f.mime_type,
                                "label": f.label,
                            })
                        })
                        .collect();

                    out_turns.push(json!({
                        "turn": t.index,
                        "role": t.role,
                        "thinking": thinking_vals,
                        "content": content_str,
                        "tool_calls": calls_vals,
                        "tool_results": results_vals,
                        "frames": frames_vals,
                        "metric": t.metric,
                    }));
                }

                McpToolOutput::json_pretty(&json!({
                    "path": file_path,
                    "record_index": rec_1based,
                    "total_turns": traj.turns.len(),
                    "requested_range": [start_turn, end_turn],
                    "truncated_by_char_budget": truncated_output,
                    "turns": out_turns,
                }))
            }

            "tracelens_read_jsonpath" => {
                let Some(jsonpath) = get_str("jsonpath") else {
                    return McpToolOutput::err("Missing required parameter: jsonpath (e.g. '$.turns[0].model')");
                };
                let max_depth = get_usize("max_depth").unwrap_or(4).clamp(1, 20);
                let max_chars = get_usize("max_chars").unwrap_or(20_000).clamp(500, 120_000);

                let (tab_id, file_path, rec_1based, _) =
                    match self.resolve_target(get_str("path"), get_usize("record_index")) {
                        Ok(v) => v,
                        Err(e) => return McpToolOutput::err(e),
                    };
                let sess = match self.session(&tab_id) {
                    Ok(s) => s,
                    Err(e) => return McpToolOutput::err(e),
                };
                let detail = match sess.get_detail(rec_1based - 1, false) {
                    Ok(d) => d,
                    Err(e) => return McpToolOutput::err(e),
                };
                let root: Value = match serde_json::from_str(&detail.raw_json) {
                    Ok(v) => v,
                    Err(e) => return McpToolOutput::err(format!("Record is not valid JSON: {e}")),
                };

                let target = match lookup_jsonpath(&root, jsonpath) {
                    Ok(v) => v,
                    Err(e) => return McpToolOutput::err(e),
                };

                let sanitized = sanitize_value_with_depth(target, 0, max_depth, 2000);
                let pretty = serde_json::to_string_pretty(&sanitized).unwrap_or_default();
                let final_str = truncate_chars(&pretty, max_chars);

                McpToolOutput::json_pretty(&json!({
                    "path": file_path,
                    "record_index": rec_1based,
                    "jsonpath": jsonpath,
                    "value": serde_json::from_str::<Value>(&final_str).unwrap_or(Value::String(final_str)),
                }))
            }

            "tracelens_read_raw_lines" => {
                let start_line = get_usize("start_line").unwrap_or(1).max(1);
                let end_line = get_usize("end_line").unwrap_or(start_line + 199).max(start_line);
                let pretty = get_bool("pretty").unwrap_or(true);
                let hide_base64 = get_bool("hide_base64").unwrap_or(true);

                let (tab_id, file_path, rec_1based, _) =
                    match self.resolve_target(get_str("path"), get_usize("record_index")) {
                        Ok(v) => v,
                        Err(e) => return McpToolOutput::err(e),
                    };
                let sess = match self.session(&tab_id) {
                    Ok(s) => s,
                    Err(e) => return McpToolOutput::err(e),
                };
                let detail = match sess.get_detail(rec_1based - 1, false) {
                    Ok(d) => d,
                    Err(e) => return McpToolOutput::err(e),
                };

                let mut text = if pretty {
                    if let Ok(mut parsed) = serde_json::from_str::<Value>(&detail.raw_json) {
                        if hide_base64 {
                            parsed = strip_base64_in_value(&parsed, 16_384);
                        }
                        serde_json::to_string_pretty(&parsed).unwrap_or(detail.raw_json)
                    } else {
                        detail.raw_json
                    }
                } else {
                    detail.raw_json
                };

                if !pretty && hide_base64 && text.contains("base64,") {
                    if let Ok(parsed) = serde_json::from_str::<Value>(&text) {
                        text = serde_json::to_string(&strip_base64_in_value(&parsed, 16_384))
                            .unwrap_or(text);
                    }
                }

                let lines: Vec<&str> = text.lines().collect();
                let total_lines = lines.len();
                let s_idx = (start_line - 1).min(total_lines);
                let e_idx = end_line.min(total_lines);
                let mut numbered = String::new();
                for (offset, line) in lines[s_idx..e_idx].iter().enumerate() {
                    let ln = s_idx + offset + 1;
                    numbered.push_str(&format!("{ln:>6} | {}\n", truncate_chars(line, 1200)));
                    if numbered.len() > 48_000 {
                        numbered.push_str("... [line output truncated at 48 KB]\n");
                        break;
                    }
                }

                McpToolOutput::json_pretty(&json!({
                    "path": file_path,
                    "record_index": rec_1based,
                    "pretty": pretty,
                    "total_lines": total_lines,
                    "range": [start_line, e_idx],
                    "text": numbered,
                }))
            }

            "tracelens_read_frame" => {
                let frame_index = get_usize("frame_index").unwrap_or(1).max(1);
                let aggregate_session = get_bool("aggregate_session").unwrap_or(false);

                let (traj, (file_path, rec_1based, _, _)) = match self.load_trajectory_doc(
                    get_str("path"),
                    get_usize("record_index"),
                    get_str("attempt_key"),
                    aggregate_session,
                ) {
                    Ok(v) => v,
                    Err(e) => return McpToolOutput::err(e),
                };

                let Some(frame) = traj.frames.get(frame_index - 1) else {
                    return McpToolOutput::err(format!(
                        "frame_index={frame_index} out of range (trajectory has {} multimodal assets)",
                        traj.frames.len()
                    ));
                };

                let meta = json!({
                    "path": file_path,
                    "record_index": rec_1based,
                    "frame_index": frame.index,
                    "total_frames": traj.frames.len(),
                    "turn_index": frame.turn_index,
                    "kind": frame.kind,
                    "mime_type": frame.mime_type,
                    "label": frame.label,
                    "raw_ref": truncate_chars(&frame.raw_ref, 200),
                });

                if frame.kind == "image" {
                    if let Some(ref data_uri) = frame.data_uri {
                        if let Some((mime, b64)) = split_data_uri(data_uri) {
                            return McpToolOutput {
                                content: vec![
                                    json!({
                                        "type": "text",
                                        "text": serde_json::to_string_pretty(&meta).unwrap_or_default()
                                    }),
                                    json!({
                                        "type": "image",
                                        "data": b64,
                                        "mimeType": mime
                                    }),
                                ],
                                is_error: false,
                            };
                        }
                    } else if !frame.raw_ref.starts_with("http://")
                        && !frame.raw_ref.starts_with("https://")
                    {
                        let resolved = resolve_media_path_sync(&file_path, None, &frame.raw_ref);
                        if resolved.exists && resolved.file_size <= 10 * 1024 * 1024 {
                            if let Ok(bytes) = std::fs::read(&resolved.resolved_path) {
                                let b64 = base64_encode(&bytes);
                                return McpToolOutput {
                                    content: vec![
                                        json!({
                                            "type": "text",
                                            "text": serde_json::to_string_pretty(&meta).unwrap_or_default()
                                        }),
                                        json!({
                                            "type": "image",
                                            "data": b64,
                                            "mimeType": resolved.mime_type
                                        }),
                                    ],
                                    is_error: false,
                                };
                            }
                        }
                    }
                }

                McpToolOutput::json_pretty(&meta)
            }

            "tracelens_search" => {
                let Some(query_str) = get_str("query") else {
                    return McpToolOutput::err("Missing required parameter: query");
                };
                let mode_str = get_str("mode").unwrap_or("keyword").to_lowercase();
                let mode = match mode_str.as_str() {
                    "regex" => SearchMode::Regex,
                    "field" => SearchMode::Field,
                    _ => SearchMode::Keyword,
                };
                let case_sensitive = get_bool("case_sensitive").unwrap_or(false);
                let limit = get_usize("limit").unwrap_or(50).clamp(1, 200);

                let (tab_id, file_path, _, _) =
                    match self.resolve_target(get_str("path"), None) {
                        Ok(v) => v,
                        Err(e) => return McpToolOutput::err(e),
                    };
                let sess = match self.session(&tab_id) {
                    Ok(s) => s,
                    Err(e) => return McpToolOutput::err(e),
                };

                let search_res = match sess.search(&SearchQuery {
                    query: query_str.to_string(),
                    mode,
                    case_sensitive,
                }) {
                    Ok(r) => r,
                    Err(e) => return McpToolOutput::err(e),
                };
                let matched_summaries = match sess.get_summaries(0, limit, true) {
                    Ok(s) => s,
                    Err(e) => return McpToolOutput::err(e),
                };
                sess.clear_search();

                McpToolOutput::json_pretty(&json!({
                    "path": file_path,
                    "query": query_str,
                    "mode": mode_str,
                    "total_matches": search_res.total_matches,
                    "total_records": search_res.total_records,
                    "elapsed_ms": search_res.elapsed_ms,
                    "matched_records": matched_summaries,
                }))
            }

            "tracelens_navigate_to" => {
                let req = NavigateRequest {
                    path: get_str("path").map(|s| s.to_string()),
                    record_index: get_usize("record_index"),
                    view_mode: get_str("view_mode").map(|s| s.to_string()),
                    turn_index: get_usize("turn_index"),
                    json_path: get_str("json_path").map(|s| s.to_string()),
                    annotation: get_str("annotation").map(|s| s.to_string()),
                };
                match bridge::send_navigate_request(&req) {
                    Ok(()) => McpToolOutput::json_pretty(&json!({
                        "navigated": true,
                        "request": req,
                    })),
                    Err(e) => McpToolOutput::err(e),
                }
            }

            other => McpToolOutput::err(format!("Unknown TraceLens MCP tool: {other}")),
        }
    }

    fn load_trajectory_doc(
        &mut self,
        explicit_path: Option<&str>,
        explicit_record_1based: Option<usize>,
        attempt_key: Option<&str>,
        aggregate_session: bool,
    ) -> Result<(TrajectoryDoc, (String, usize, usize, bool)), String> {
        let (tab_id, file_path, rec_1based, _) =
            self.resolve_target(explicit_path, explicit_record_1based)?;
        let sess = self.session(&tab_id)?;
        let total = sess.backend.record_count();
        if total == 0 {
            return Err(format!("File {file_path} contains 0 records"));
        }

        // Auto-aggregate Claude Code multi-event logs when requested or record_index == 0
        if aggregate_session || explicit_record_1based == Some(0) {
            let max_events = total.min(500);
            let mut events: Vec<Value> = Vec::with_capacity(max_events);
            let mut any_truncated = false;
            for i in 0..max_events {
                let d = sess.get_detail(i, false)?;
                any_truncated |= d.is_truncated;
                if let Ok(v) = serde_json::from_str::<Value>(&d.raw_json) {
                    events.push(v);
                }
            }
            if events.iter().any(looks_like_claude_code_event) {
                let doc = aggregate_claude_code_events(&events);
                return Ok((doc, (file_path, 1, total, any_truncated)));
            }
        }

        let detail = sess.get_detail(rec_1based - 1, false)?;
        let val: Value = serde_json::from_str(&detail.raw_json)
            .map_err(|e| format!("Record #{rec_1based} is not valid JSON: {e}"))?;

        let doc = extract_trajectory(&val, attempt_key);
        Ok((doc, (file_path, rec_1based, total, detail.is_truncated)))
    }
}

pub fn tool_definitions() -> Value {
    json!([
        {
            "name": "tracelens_get_active_focus",
            "description": "Get what the user is currently viewing inside TraceLens.app: active file path, 1-based record/segment index, current view mode ('tree' | 'trajectory' | 'raw'), selected JSONPath in the tree, selected turn index, open files, and open folders. Call this FIRST when the user asks about 'what I am looking at' or 'this turn/field'.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "tracelens_scan_folder",
            "description": "List all JSON, JSONL, NDJSON, Parquet, and Zst trajectory files inside a folder.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "dir_path": { "type": "string", "description": "Absolute directory path to scan." }
                },
                "required": ["dir_path"],
                "additionalProperties": false
            }
        },
        {
            "name": "tracelens_get_file_overview",
            "description": "Open/index a huge JSON/JSONL/Parquet/Zst file (up to multi-GB) via mmap and return record count, columns, and compact summaries of the first N records without loading everything into context.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Absolute file path. Optional if a file is active in TraceLens.app." },
                    "preview_count": { "type": "integer", "minimum": 1, "maximum": 100, "description": "Number of record summaries to return (default 20)." }
                },
                "additionalProperties": false
            }
        },
        {
            "name": "tracelens_get_trajectory_outline",
            "description": "Analyze a massive trajectory record cleanly: returns schema type, model/harness/reward/correct metadata, EXACT counts of tool calls grouped by tool name, image/video/audio counts, error turns, badcase findings, verifier output preview, and a compact paginated outline of turns. Base64 images and huge outputs are automatically stripped so even a 250 MB trajectory costs ~2K tokens.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Absolute file path. Omit to use current TraceLens.app active file." },
                    "record_index": { "type": "integer", "minimum": 1, "description": "1-based record/segment index (default: current TraceLens record or 1). Pass aggregate_session=true for multi-line Claude Code event logs." },
                    "attempt_key": { "type": "string", "description": "Attempt key for ACTF_v1.0 multi-attempt files (e.g. '1', '2')." },
                    "start_turn": { "type": "integer", "minimum": 1, "description": "1-based first turn in outline (default 1)." },
                    "end_turn": { "type": "integer", "minimum": 1, "description": "1-based last turn in outline (default start_turn + 119)." },
                    "aggregate_session": { "type": "boolean", "description": "Aggregate multi-line Claude Code session JSONL into one timeline." }
                },
                "additionalProperties": false
            }
        },
        {
            "name": "tracelens_read_turns",
            "description": "Read detailed thinking blocks, assistant/user text, tool calls, tool outputs, and multimodal frame pointers for a specific 1-based turn range inside a trajectory.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string" },
                    "record_index": { "type": "integer", "minimum": 1 },
                    "start_turn": { "type": "integer", "minimum": 1 },
                    "end_turn": { "type": "integer", "minimum": 1 },
                    "attempt_key": { "type": "string" },
                    "include_thinking": { "type": "boolean", "description": "Include <think>/reasoning blocks (default true)." },
                    "max_chars": { "type": "integer", "minimum": 1000, "maximum": 120000 },
                    "aggregate_session": { "type": "boolean" }
                },
                "required": ["start_turn", "end_turn"],
                "additionalProperties": false
            }
        },
        {
            "name": "tracelens_read_jsonpath",
            "description": "Inspect any exact JSONPath (e.g. '$.turns[0].conversation_messages[12]' or '$.attempts[\"1\"].extra.eval_raw_data') inside a massive JSON record, with automatic Base64 stripping and depth control.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string" },
                    "record_index": { "type": "integer", "minimum": 1 },
                    "jsonpath": { "type": "string", "description": "JSONPath starting with '$' (e.g. '$.messages[5].content')." },
                    "max_depth": { "type": "integer", "minimum": 1, "maximum": 20 },
                    "max_chars": { "type": "integer", "minimum": 500, "maximum": 120000 }
                },
                "required": ["jsonpath"],
                "additionalProperties": false
            }
        },
        {
            "name": "tracelens_read_raw_lines",
            "description": "Read an exact 1-based line range from a formatted (or compact) JSON record so you can answer 'what is on lines 120-180?' without loading the whole huge file.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string" },
                    "record_index": { "type": "integer", "minimum": 1 },
                    "start_line": { "type": "integer", "minimum": 1 },
                    "end_line": { "type": "integer", "minimum": 1 },
                    "pretty": { "type": "boolean", "description": "Pretty-print JSON before slicing lines (default true)." },
                    "hide_base64": { "type": "boolean", "description": "Strip base64 blobs before formatting (default true)." }
                },
                "required": ["start_line", "end_line"],
                "additionalProperties": false
            }
        },
        {
            "name": "tracelens_read_frame",
            "description": "Retrieve a specific 1-based screenshot/image frame from a multimodal trajectory (video generation, GUI agent, etc.) as an actual MCP image so you can visually inspect what the model generated or saw.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string" },
                    "record_index": { "type": "integer", "minimum": 1 },
                    "frame_index": { "type": "integer", "minimum": 1, "description": "1-based image/frame index reported in outline or turns." },
                    "attempt_key": { "type": "string" },
                    "aggregate_session": { "type": "boolean" }
                },
                "required": ["frame_index"],
                "additionalProperties": false
            }
        },
        {
            "name": "tracelens_search",
            "description": "Run TraceLens's parallel Rust search engine across all records in a file (supports keyword, regex, or field predicates like 'correct == false && category ~ Software').",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string" },
                    "query": { "type": "string" },
                    "mode": { "type": "string", "enum": ["keyword", "regex", "field"] },
                    "case_sensitive": { "type": "boolean" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 200 }
                },
                "required": ["query"],
                "additionalProperties": false
            }
        },
        {
            "name": "tracelens_navigate_to",
            "description": "Synchronize the user's open TraceLens.app window to a specific file, 1-based record, view mode ('tree' | 'trajectory' | 'raw'), turn_index, or json_path, and display a diagnostic annotation banner for the user.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Optional file path to open/focus." },
                    "record_index": { "type": "integer", "minimum": 1, "description": "Optional 1-based record/segment index." },
                    "view_mode": { "type": "string", "enum": ["tree", "trajectory", "raw"] },
                    "turn_index": { "type": "integer", "minimum": 1, "description": "1-based turn index to jump to in Trajectory view." },
                    "json_path": { "type": "string", "description": "JSONPath to expand & highlight in JSON Tree view." },
                    "annotation": { "type": "string", "description": "Short human-readable finding shown as a banner in TraceLens." }
                },
                "additionalProperties": false
            }
        }
    ])
}

// =========================================================================
// Unified Trajectory Normalization & Extraction Helpers
// =========================================================================

fn looks_like_claude_code_event(v: &Value) -> bool {
    let Some(obj) = v.as_object() else {
        return false;
    };
    let ev = obj.get("type").and_then(|t| t.as_str()).unwrap_or("");
    matches!(
        ev,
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
    ) && (obj.contains_key("sessionId")
        || obj.contains_key("message")
        || obj.contains_key("toolUseResult")
        || obj.contains_key("uuid"))
}

fn aggregate_claude_code_events(events: &[Value]) -> TrajectoryDoc {
    let mut turns = Vec::new();
    let mut frames = Vec::new();
    let mut session_id: Option<String> = None;
    let mut model: Option<String> = None;

    for ev in events {
        let Some(obj) = ev.as_object() else {
            continue;
        };
        if session_id.is_none() {
            session_id = obj
                .get("sessionId")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
        }
        let ev_type = obj.get("type").and_then(|v| v.as_str()).unwrap_or("event");
        if let Some(msg) = obj.get("message") {
            if model.is_none() {
                model = msg
                    .get("model")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
            }
            push_normalized_msg(msg, Some(ev_type), &mut turns, &mut frames);
        } else if let Some(res_str) = obj.get("result").and_then(|v| v.as_str()) {
            let turn_idx = turns.len() + 1;
            let (clean, think) = split_think_tags(res_str);
            turns.push(NormalizedTurn {
                index: turn_idx,
                role: "result".to_string(),
                thinking: think,
                content: clean,
                tool_calls: Vec::new(),
                tool_results: Vec::new(),
                frame_indices: Vec::new(),
                metric: None,
            });
        } else if let Some(tur) = obj.get("toolUseResult") {
            let turn_idx = turns.len() + 1;
            let txt = value_to_text_no_b64(tur, turn_idx, &mut frames, &mut Vec::new());
            if !txt.trim().is_empty() {
                let is_err = obj.get("is_error").and_then(|v| v.as_bool()).unwrap_or(false)
                    || looks_like_error(&txt);
                turns.push(NormalizedTurn {
                    index: turn_idx,
                    role: "tool".to_string(),
                    thinking: Vec::new(),
                    content: String::new(),
                    tool_calls: Vec::new(),
                    tool_results: vec![TurnToolResult {
                        name: "toolUseResult".to_string(),
                        content: txt,
                        is_error: is_err,
                    }],
                    frame_indices: Vec::new(),
                    metric: None,
                });
            }
        }
    }

    TrajectoryDoc {
        schema_type: "claude_code_session".to_string(),
        metadata: json!({
            "session_id": session_id,
            "model": model,
            "events_scanned": events.len(),
        }),
        tools: Vec::new(),
        turns,
        frames,
        verifier_output: None,
        badcase_findings: Vec::new(),
        attempt_keys: Vec::new(),
    }
}

fn extract_trajectory(val: &Value, attempt_key: Option<&str>) -> TrajectoryDoc {
    let Some(obj) = val.as_object() else {
        return TrajectoryDoc {
            schema_type: "generic_scalar".to_string(),
            metadata: json!({ "type": json_type_name(val) }),
            tools: Vec::new(),
            turns: Vec::new(),
            frames: Vec::new(),
            verifier_output: None,
            badcase_findings: Vec::new(),
            attempt_keys: Vec::new(),
        };
    };

    let mut meta = extract_metadata_map(obj);

    // 1. AgentCompass ACTF_v1.0
    if let Some(attempts_obj) = obj.get("attempts").and_then(|v| v.as_object()) {
        let mut keys: Vec<String> = attempts_obj
            .iter()
            .filter(|(_, v)| v.get("trajectory").and_then(|t| t.get("steps")).and_then(|s| s.as_array()).is_some())
            .map(|(k, _)| k.clone())
            .collect();
        keys.sort_by_key(|k| k.parse::<usize>().unwrap_or(usize::MAX));
        if !keys.is_empty() {
            let chosen = attempt_key
                .filter(|k| keys.iter().any(|x| x == k))
                .map(|s| s.to_string())
                .unwrap_or_else(|| keys[0].clone());
            if let Some(att) = attempts_obj.get(&chosen) {
                let mut doc = extract_actf_attempt(att, Some(obj), &keys, &chosen, meta);
                doc.schema_type = "ACTF_v1.0".to_string();
                return doc;
            }
        }
    }
    if obj.get("schema_version").and_then(|v| v.as_str()) == Some("ACTF_v1.0")
        && obj.get("steps").and_then(|v| v.as_array()).is_some()
    {
        return extract_actf_attempt(val, None, &[], "1", meta);
    }

    // 2. Harbor Proxy Trace (`turns[].conversation_messages` / `messages` + `response`)
    if let Some(turns_arr) = obj.get("turns").and_then(|v| v.as_array()) {
        if let Some(last) = turns_arr.last().and_then(|v| v.as_object()) {
            let msgs_opt = last
                .get("conversation_messages")
                .or_else(|| last.get("messages"))
                .and_then(|v| v.as_array());
            if let Some(msgs) = msgs_opt {
                if let Some(m) = last.get("model").and_then(|v| v.as_str()) {
                    meta.insert("model".into(), Value::String(m.to_string()));
                }
                let mut turns = Vec::new();
                let mut frames = Vec::new();
                for msg in msgs {
                    push_normalized_msg(msg, None, &mut turns, &mut frames);
                }
                if last.get("conversation_messages").is_none() {
                    if let Some(resp) = last.get("response").and_then(|v| v.as_object()) {
                        let mut synthetic = resp.clone();
                        synthetic.entry("role").or_insert(Value::String("assistant".into()));
                        push_normalized_msg(&Value::Object(synthetic), None, &mut turns, &mut frames);
                    }
                }
                if !turns.is_empty() {
                    return TrajectoryDoc {
                        schema_type: "harbor_proxy_trace".to_string(),
                        metadata: Value::Object(meta),
                        tools: extract_tool_names(last.get("tools").or_else(|| obj.get("tools"))),
                        turns,
                        frames,
                        verifier_output: None,
                        badcase_findings: Vec::new(),
                        attempt_keys: Vec::new(),
                    };
                }
            }
        }
    }

    // 3. ATIF v1.x
    if obj
        .get("schema_version")
        .and_then(|v| v.as_str())
        .is_some_and(|s| s.starts_with("ATIF"))
    {
        if let Some(steps) = obj.get("steps").and_then(|v| v.as_array()) {
            let mut turns = Vec::new();
            let mut frames = Vec::new();
            if let Some(agent) = obj.get("agent").and_then(|v| v.as_object()) {
                if let Some(m) = agent.get("model_name") {
                    meta.insert("model".into(), m.clone());
                }
                if let Some(h) = agent.get("name") {
                    meta.insert("harness".into(), h.clone());
                }
            }
            for step in steps {
                let Some(st) = step.as_object() else { continue };
                let src = st.get("source").and_then(|v| v.as_str()).unwrap_or("assistant");
                let synthetic = json!({
                    "role": if src == "agent" { "assistant" } else { src },
                    "content": st.get("message").cloned().unwrap_or(Value::String(String::new())),
                    "reasoning_content": st.get("reasoning_content"),
                    "tool_calls": st.get("tool_calls"),
                });
                push_normalized_msg(&synthetic, Some(src), &mut turns, &mut frames);
            }
            if !turns.is_empty() {
                return TrajectoryDoc {
                    schema_type: "ATIF".to_string(),
                    metadata: Value::Object(meta),
                    tools: extract_tool_names(obj.get("tools")),
                    turns,
                    frames,
                    verifier_output: None,
                    badcase_findings: Vec::new(),
                    attempt_keys: Vec::new(),
                };
            }
        }
    }

    // 4. DPO Pair
    if obj.contains_key("chosen") && obj.contains_key("rejected") {
        let mut turns = Vec::new();
        let mut frames = Vec::new();
        if let Some(p) = obj.get("prompt").or_else(|| obj.get("instruction")) {
            let t = value_to_text_no_b64(p, 1, &mut frames, &mut Vec::new());
            turns.push(NormalizedTurn {
                index: 1,
                role: "user (prompt)".to_string(),
                thinking: Vec::new(),
                content: t,
                tool_calls: Vec::new(),
                tool_results: Vec::new(),
                frame_indices: Vec::new(),
                metric: None,
            });
        }
        if let Some(arr) = obj.get("chosen").and_then(|v| v.as_array()) {
            for item in arr {
                push_normalized_msg(item, Some("chosen"), &mut turns, &mut frames);
            }
        } else if let Some(c) = obj.get("chosen") {
            push_normalized_msg(
                &json!({ "role": "chosen", "content": c }),
                Some("chosen"),
                &mut turns,
                &mut frames,
            );
        }
        if let Some(arr) = obj.get("rejected").and_then(|v| v.as_array()) {
            for item in arr {
                push_normalized_msg(item, Some("rejected"), &mut turns, &mut frames);
            }
        } else if let Some(r) = obj.get("rejected") {
            push_normalized_msg(
                &json!({ "role": "rejected", "content": r }),
                Some("rejected"),
                &mut turns,
                &mut frames,
            );
        }
        return TrajectoryDoc {
            schema_type: "DPO".to_string(),
            metadata: Value::Object(meta),
            tools: extract_tool_names(obj.get("tools")),
            turns,
            frames,
            verifier_output: None,
            badcase_findings: Vec::new(),
            attempt_keys: Vec::new(),
        };
    }

    // 5. Claude Code Single Event
    if looks_like_claude_code_event(val) {
        return aggregate_claude_code_events(std::slice::from_ref(val));
    }

    // 6. Standard Conversation Keys (`messages`, `conversations`, `trajectory`, `turns`, `steps`, ...)
    for key in [
        "messages",
        "conversations",
        "conversation",
        "trajectory",
        "turns",
        "history",
        "chat",
        "dialogue",
        "steps",
    ] {
        if let Some(raw_val) = obj.get(key) {
            let parsed_arr = if let Some(arr) = raw_val.as_array() {
                Some(arr.clone())
            } else if let Some(s) = raw_val.as_str() {
                serde_json::from_str::<Vec<Value>>(s).ok()
            } else {
                None
            };
            if let Some(arr) = parsed_arr {
                let mut turns = Vec::new();
                let mut frames = Vec::new();
                if let Some(sys) = obj.get("system").and_then(|v| v.as_str()) {
                    if !sys.trim().is_empty() {
                        turns.push(NormalizedTurn {
                            index: 1,
                            role: "system".to_string(),
                            thinking: Vec::new(),
                            content: sys.to_string(),
                            tool_calls: Vec::new(),
                            tool_results: Vec::new(),
                            frame_indices: Vec::new(),
                            metric: None,
                        });
                    }
                }
                for item in &arr {
                    push_normalized_msg(item, None, &mut turns, &mut frames);
                }
                let has_content = turns.iter().any(|t| {
                    !t.content.trim().is_empty()
                        || !t.thinking.is_empty()
                        || !t.tool_calls.is_empty()
                        || !t.tool_results.is_empty()
                        || !t.frame_indices.is_empty()
                });
                if has_content {
                    return TrajectoryDoc {
                        schema_type: "conversation".to_string(),
                        metadata: Value::Object(meta),
                        tools: extract_tool_names(obj.get("tools")),
                        turns,
                        frames,
                        verifier_output: None,
                        badcase_findings: Vec::new(),
                        attempt_keys: Vec::new(),
                    };
                }
            }
        }
    }

    // 7. Generic JSON Fallback
    let top_keys: Vec<Value> = obj
        .iter()
        .map(|(k, v)| {
            let desc = match v {
                Value::Array(a) => format!("array[{}]", a.len()),
                Value::Object(m) => format!("object{{{}}}", m.len()),
                Value::String(s) => format!("string({} chars)", s.chars().count()),
                other => other.to_string(),
            };
            json!({ "key": k, "summary": truncate_chars(&desc, 100) })
        })
        .collect();
    meta.insert("top_level_structure".into(), Value::Array(top_keys));

    TrajectoryDoc {
        schema_type: "generic_json".to_string(),
        metadata: Value::Object(meta),
        tools: Vec::new(),
        turns: Vec::new(),
        frames: Vec::new(),
        verifier_output: None,
        badcase_findings: Vec::new(),
        attempt_keys: Vec::new(),
    }
}

fn extract_actf_attempt(
    attempt_val: &Value,
    parent_obj: Option<&Map<String, Value>>,
    attempt_keys: &[String],
    chosen_key: &str,
    mut meta: Map<String, Value>,
) -> TrajectoryDoc {
    meta.insert("selected_attempt".into(), Value::String(chosen_key.to_string()));
    if let Some(att_obj) = attempt_val.as_object() {
        for k in ["status", "score", "correct", "model", "error", "final_answer"] {
            if let Some(v) = att_obj.get(k) {
                if !v.is_null() {
                    meta.entry(k).or_insert_with(|| v.clone());
                }
            }
        }
        if let Some(m) = att_obj
            .get("meta")
            .and_then(|v| v.as_object())
            .and_then(|mm| mm.get("model_name").or_else(|| mm.get("model")))
        {
            meta.entry("model").or_insert_with(|| m.clone());
        }
        if let Some(traj) = att_obj.get("trajectory").and_then(|v| v.as_object()) {
            for k in ["started_at", "finished_at"] {
                if let Some(v) = traj.get(k) {
                    if !v.is_null() {
                        meta.entry(k).or_insert_with(|| v.clone());
                    }
                }
            }
        }
        if let Some(hm) = att_obj.get("extra").and_then(|e| e.get("harness_metrics")) {
            meta.entry("harness_metrics").or_insert_with(|| hm.clone());
        }
    }
    if let Some(p_obj) = parent_obj {
        for k in ["task_id", "category", "error", "retry_count", "attempts_tried"] {
            if let Some(v) = p_obj.get(k) {
                if !v.is_null() {
                    meta.entry(k).or_insert_with(|| v.clone());
                }
            }
        }
    }

    let steps = attempt_val
        .get("trajectory")
        .and_then(|t| t.get("steps"))
        .or_else(|| attempt_val.get("steps"))
        .and_then(|s| s.as_array())
        .cloned()
        .unwrap_or_default();

    let mut turns = Vec::new();
    let mut frames = Vec::new();
    let mut last_sys = String::new();
    let mut tools = extract_tool_names(parent_obj.and_then(|p| p.get("tools")));

    for step in &steps {
        let Some(st) = step.as_object() else { continue };
        if tools.is_empty() {
            tools = extract_tool_names(st.get("tools"));
        }
        if let Some(sys) = st.get("system_prompt").and_then(|v| v.as_str()) {
            if !sys.trim().is_empty() && sys != last_sys {
                last_sys = sys.to_string();
                turns.push(NormalizedTurn {
                    index: turns.len() + 1,
                    role: "system".to_string(),
                    thinking: Vec::new(),
                    content: sys.to_string(),
                    tool_calls: Vec::new(),
                    tool_results: Vec::new(),
                    frame_indices: Vec::new(),
                    metric: None,
                });
            }
        }
        if let Some(u) = st.get("user_content") {
            let mut f_idx = Vec::new();
            let turn_num = turns.len() + 1;
            let text = value_to_text_no_b64(u, turn_num, &mut frames, &mut f_idx);
            if !text.trim().is_empty() || !f_idx.is_empty() {
                turns.push(NormalizedTurn {
                    index: turn_num,
                    role: "user".to_string(),
                    thinking: Vec::new(),
                    content: text,
                    tool_calls: Vec::new(),
                    tool_results: Vec::new(),
                    frame_indices: f_idx,
                    metric: None,
                });
            }
        }
        let metric = st.get("metric").cloned();
        if let Some(ac) = st.get("assistant_content") {
            let turn_num = turns.len() + 1;
            let mut f_idx = Vec::new();
            let mut thinking = Vec::new();
            let mut calls = Vec::new();
            let content = if let Some(s) = ac.as_str() {
                let (c, th) = split_think_tags(s);
                thinking.extend(th);
                c
            } else if let Some(ac_obj) = ac.as_object() {
                if let Some(rc) = ac_obj
                    .get("reasoning_content")
                    .or_else(|| ac_obj.get("reasoning"))
                    .and_then(|v| v.as_str())
                {
                    if !rc.trim().is_empty() {
                        thinking.push(rc.trim().to_string());
                    }
                }
                if let Some(raw_calls) = ac_obj.get("tool_calls").and_then(|v| v.as_array()) {
                    for tc in raw_calls {
                        if let Some(parsed) = parse_tool_call_item(tc) {
                            calls.push(parsed);
                        }
                    }
                }
                let raw_text = ac_obj
                    .get("content")
                    .map(|c| value_to_text_no_b64(c, turn_num, &mut frames, &mut f_idx))
                    .unwrap_or_default();
                let (c, th) = split_think_tags(&raw_text);
                thinking.extend(th);
                c
            } else {
                String::new()
            };

            let empty = content.trim().is_empty()
                && thinking.is_empty()
                && calls.is_empty()
                && f_idx.is_empty();
            if !empty {
                turns.push(NormalizedTurn {
                    index: turn_num,
                    role: "assistant".to_string(),
                    thinking,
                    content,
                    tool_calls: calls,
                    tool_results: Vec::new(),
                    frame_indices: f_idx,
                    metric: metric.clone(),
                });
            }
        }
        if let Some(obs) = st.get("observation") {
            let turn_num = turns.len() + 1;
            let mut f_idx = Vec::new();
            let mut results = Vec::new();
            if let Some(arr) = obs.as_array() {
                for item in arr {
                    if let Some(o) = item.as_object() {
                        let name = o
                            .get("name")
                            .or_else(|| o.get("tool_name"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("observation")
                            .to_string();
                        let txt = o
                            .get("content")
                            .or_else(|| o.get("output"))
                            .map(|v| value_to_text_no_b64(v, turn_num, &mut frames, &mut f_idx))
                            .unwrap_or_else(|| value_to_text_no_b64(item, turn_num, &mut frames, &mut f_idx));
                        let is_err = o.get("is_error").and_then(|v| v.as_bool()).unwrap_or(false)
                            || looks_like_error(&txt);
                        results.push(TurnToolResult {
                            name,
                            content: txt,
                            is_error: is_err,
                        });
                    } else {
                        let txt = value_to_text_no_b64(item, turn_num, &mut frames, &mut f_idx);
                        if !txt.trim().is_empty() {
                            results.push(TurnToolResult {
                                name: "observation".to_string(),
                                is_error: looks_like_error(&txt),
                                content: txt,
                            });
                        }
                    }
                }
            } else {
                let txt = value_to_text_no_b64(obs, turn_num, &mut frames, &mut f_idx);
                if !txt.trim().is_empty() {
                    results.push(TurnToolResult {
                        name: "observation".to_string(),
                        is_error: looks_like_error(&txt),
                        content: txt,
                    });
                }
            }
            if !results.is_empty() || !f_idx.is_empty() {
                turns.push(NormalizedTurn {
                    index: turn_num,
                    role: "observation".to_string(),
                    thinking: Vec::new(),
                    content: String::new(),
                    tool_calls: Vec::new(),
                    tool_results: results,
                    frame_indices: f_idx,
                    metric,
                });
            }
        }
    }

    let verifier_output = attempt_val
        .get("extra")
        .and_then(|e| {
            e.get("eval_raw_data")
                .and_then(|er| er.get("testcase_output"))
                .or_else(|| e.get("testcase_output"))
        })
        .map(|v| match v {
            Value::String(s) => s.clone(),
            other => serde_json::to_string_pretty(other).unwrap_or_default(),
        })
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            // Surface run errors / harness_metrics stderr when no testcase_output exists (e.g., _error_* files).
            let err_str = attempt_val
                .get("error")
                .or_else(|| parent_obj.and_then(|p| p.get("error")))
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let hm = attempt_val
                .get("extra")
                .and_then(|e| e.get("harness_metrics"))
                .and_then(|v| v.as_object());
            if err_str.is_none() && hm.is_none() {
                return None;
            }
            let mut parts = Vec::new();
            if let Some(e) = err_str {
                parts.push(format!("error: {e}"));
            }
            if let Some(h) = hm {
                if let Some(code) = h.get("exit_code") {
                    parts.push(format!("exit_code: {code}"));
                }
                if let Some(stderr) = h.get("stderr").and_then(|s| s.as_str()).filter(|s| !s.trim().is_empty()) {
                    parts.push(format!("stderr: {}", stderr.trim()));
                }
                if let Some(stdout) = h.get("stdout").and_then(|s| s.as_str()).filter(|s| !s.trim().is_empty()) {
                    parts.push(format!("stdout: {}", stdout.trim()));
                }
            }
            if parts.is_empty() {
                None
            } else {
                Some(parts.join("\n"))
            }
        });

    if turns.is_empty() {
        if let Some(ref vo) = verifier_output {
            turns.push(NormalizedTurn {
                index: 1,
                role: "system".to_string(),
                thinking: Vec::new(),
                content: format!("[ACTF run aborted before first step]\n{vo}"),
                tool_calls: Vec::new(),
                tool_results: Vec::new(),
                frame_indices: Vec::new(),
                metric: None,
            });
        }
    }

    let mut badcase_findings = Vec::new();
    if let Some(ar) = attempt_val.get("analysis_result").and_then(|v| v.as_object()) {
        for (analyzer, f) in ar {
            if f.get("is_badcase").and_then(|v| v.as_bool()) == Some(true) {
                badcase_findings.push(json!({
                    "analyzer": analyzer,
                    "score": f.get("score"),
                    "summary": f.get("summary").or_else(|| f.get("reason")),
                }));
            }
        }
    }

    TrajectoryDoc {
        schema_type: "ACTF_v1.0".to_string(),
        metadata: Value::Object(meta),
        tools,
        turns,
        frames,
        verifier_output,
        badcase_findings,
        attempt_keys: attempt_keys.to_vec(),
    }
}

fn push_normalized_msg(
    raw: &Value,
    fallback_role: Option<&str>,
    turns: &mut Vec<NormalizedTurn>,
    frames: &mut Vec<FrameAsset>,
) {
    let Some(obj) = raw.as_object() else { return };
    let turn_num = turns.len() + 1;
    let role_raw = obj
        .get("role")
        .or_else(|| obj.get("from"))
        .and_then(|v| v.as_str())
        .or(fallback_role)
        .unwrap_or("other");
    let role = normalize_role(role_raw);

    let mut thinking = Vec::new();
    let mut calls = Vec::new();
    let mut results = Vec::new();
    let mut f_idx = Vec::new();

    if let Some(rc) = obj
        .get("reasoning_content")
        .or_else(|| obj.get("reasoning"))
        .or_else(|| obj.get("thought"))
        .and_then(|v| v.as_str())
    {
        if !rc.trim().is_empty() {
            thinking.push(rc.trim().to_string());
        }
    }

    if let Some(tcs) = obj
        .get("tool_calls")
        .or_else(|| obj.get("function_call"))
        .and_then(|v| v.as_array())
    {
        for tc in tcs {
            if let Some(parsed) = parse_tool_call_item(tc) {
                calls.push(parsed);
            }
        }
    }

    let raw_content = obj.get("content").or_else(|| obj.get("value"));
    let mut text_parts = Vec::new();

    if let Some(Value::Array(blocks)) = raw_content {
        for blk in blocks {
            if let Some(s) = blk.as_str() {
                text_parts.push(s.to_string());
                continue;
            }
            let Some(b_obj) = blk.as_object() else { continue };
            let b_type = b_obj.get("type").and_then(|v| v.as_str()).unwrap_or("");
            match b_type {
                "thinking" => {
                    if let Some(t) = b_obj.get("thinking").and_then(|v| v.as_str()) {
                        thinking.push(t.to_string());
                    }
                }
                "tool_use" => {
                    calls.push(TurnToolCall {
                        name: b_obj
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("tool")
                            .to_string(),
                        args_preview: b_obj
                            .get("input")
                            .map(|v| serde_json::to_string(v).unwrap_or_default())
                            .unwrap_or_default(),
                        full_args: b_obj.get("input").cloned().unwrap_or(Value::Null),
                    });
                }
                "tool_result" => {
                    let mut inner_f = Vec::new();
                    let inner = b_obj
                        .get("content")
                        .map(|c| value_to_text_no_b64(c, turn_num, frames, &mut inner_f))
                        .unwrap_or_default();
                    f_idx.extend(inner_f);
                    results.push(TurnToolResult {
                        name: b_obj
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("tool_result")
                            .to_string(),
                        is_error: b_obj.get("is_error").and_then(|v| v.as_bool()).unwrap_or(false)
                            || looks_like_error(&inner),
                        content: inner,
                    });
                }
                "image" | "image_url" | "video" | "video_url" | "audio" | "input_audio" => {
                    if let Some(fi) = record_media_block(b_obj, turn_num, frames) {
                        f_idx.push(fi);
                        text_parts.push(format!("[Frame #{fi}]"));
                    }
                }
                _ => {
                    if let Some(txt) = b_obj.get("text").and_then(|v| v.as_str()) {
                        text_parts.push(txt.to_string());
                    } else if let Some(txt) = b_obj.get("content").and_then(|v| v.as_str()) {
                        text_parts.push(txt.to_string());
                    }
                }
            }
        }
    } else if let Some(c) = raw_content {
        text_parts.push(value_to_text_no_b64(c, turn_num, frames, &mut f_idx));
    }

    if role == "tool" || role == "observation" {
        if results.is_empty() && !text_parts.is_empty() {
            let joined = text_parts.join("\n");
            if !joined.trim().is_empty() {
                results.push(TurnToolResult {
                    name: obj
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or(role.as_str())
                        .to_string(),
                    is_error: looks_like_error(&joined),
                    content: joined,
                });
                text_parts.clear();
            }
        }
    }

    let joined_text = text_parts.join("\n");
    let (clean_content, think_in_text) = split_think_tags(&joined_text);
    thinking.extend(think_in_text);

    if clean_content.trim().is_empty()
        && thinking.is_empty()
        && calls.is_empty()
        && results.is_empty()
        && f_idx.is_empty()
    {
        return;
    }

    turns.push(NormalizedTurn {
        index: turn_num,
        role,
        thinking,
        content: clean_content,
        tool_calls: calls,
        tool_results: results,
        frame_indices: f_idx,
        metric: obj.get("metric").cloned(),
    });
}

fn record_media_block(
    blk: &Map<String, Value>,
    turn_num: usize,
    frames: &mut Vec<FrameAsset>,
) -> Option<usize> {
    let b_type = blk.get("type").and_then(|v| v.as_str()).unwrap_or("");
    let kind = if b_type.contains("video") {
        "video"
    } else if b_type.contains("audio") {
        "audio"
    } else {
        "image"
    };

    let mut data_uri: Option<String> = None;
    let mut mime: Option<String> = None;
    let mut raw_ref = String::new();

    if let Some(src) = blk.get("source").and_then(|v| v.as_object()) {
        if let Some(d) = src.get("data").and_then(|v| v.as_str()) {
            let m = src
                .get("media_type")
                .and_then(|v| v.as_str())
                .unwrap_or("image/png");
            mime = Some(m.to_string());
            let uri = format!("data:{m};base64,{d}");
            raw_ref = format!("(anthropic base64 {}, ~{} KB)", m, (d.len() * 3) / 4 / 1024);
            data_uri = Some(uri);
        } else if let Some(u) = src.get("url").or_else(|| src.get("path")).and_then(|v| v.as_str()) {
            raw_ref = u.to_string();
        }
    } else if let Some(iu) = blk.get("image_url").or_else(|| blk.get("video_url")) {
        let u_opt = iu
            .as_str()
            .or_else(|| iu.get("url").and_then(|v| v.as_str()));
        if let Some(u) = u_opt {
            if u.starts_with("data:") {
                mime = split_data_uri(u).map(|(m, _)| m);
                data_uri = Some(u.to_string());
                raw_ref = format!("(embedded data URI, ~{} KB)", u.len() * 3 / 4 / 1024);
            } else {
                raw_ref = u.to_string();
            }
        }
    } else if let Some(u) = blk
        .get("image")
        .or_else(|| blk.get("url"))
        .or_else(|| blk.get("path"))
        .and_then(|v| v.as_str())
    {
        if u.starts_with("data:") {
            mime = split_data_uri(u).map(|(m, _)| m);
            data_uri = Some(u.to_string());
            raw_ref = format!("(embedded data URI, ~{} KB)", u.len() * 3 / 4 / 1024);
        } else {
            raw_ref = u.to_string();
        }
    }

    if raw_ref.is_empty() && data_uri.is_none() {
        return None;
    }

    let idx = frames.len() + 1;
    frames.push(FrameAsset {
        index: idx,
        turn_index: turn_num,
        kind: kind.to_string(),
        mime_type: mime,
        label: Some(format!("Turn #{turn_num} {kind}")),
        data_uri,
        raw_ref,
    });
    Some(idx)
}

fn value_to_text_no_b64(
    v: &Value,
    turn_num: usize,
    frames: &mut Vec<FrameAsset>,
    f_idx: &mut Vec<usize>,
) -> String {
    match v {
        Value::String(s) => {
            if s.starts_with("data:image/") {
                let mime = split_data_uri(s).map(|(m, _)| m);
                let idx = frames.len() + 1;
                frames.push(FrameAsset {
                    index: idx,
                    turn_index: turn_num,
                    kind: "image".to_string(),
                    mime_type: mime,
                    label: Some(format!("Turn #{turn_num} image")),
                    data_uri: Some(s.clone()),
                    raw_ref: format!("(data URI ~{} KB)", s.len() * 3 / 4 / 1024),
                });
                f_idx.push(idx);
                format!("[Frame #{idx}]")
            } else {
                s.clone()
            }
        }
        Value::Null => String::new(),
        Value::Array(arr) => arr
            .iter()
            .filter_map(|item| {
                if let Some(o) = item.as_object() {
                    let bt = o.get("type").and_then(|t| t.as_str()).unwrap_or("");
                    if matches!(bt, "image" | "image_url" | "video" | "video_url" | "audio" | "input_audio") {
                        if let Some(fi) = record_media_block(o, turn_num, frames) {
                            f_idx.push(fi);
                            return Some(format!("[Frame #{fi}]"));
                        }
                    }
                    if let Some(t) = o.get("text").or_else(|| o.get("content")).and_then(|x| x.as_str()) {
                        return Some(t.to_string());
                    }
                }
                let txt = value_to_text_no_b64(item, turn_num, frames, f_idx);
                if txt.is_empty() { None } else { Some(txt) }
            })
            .collect::<Vec<_>>()
            .join("\n"),
        other => serde_json::to_string_pretty(&strip_base64_in_value(other, 2000)).unwrap_or_default(),
    }
}

fn parse_tool_call_item(tc: &Value) -> Option<TurnToolCall> {
    let obj = tc.as_object()?;
    if let Some(fn_obj) = obj.get("function").and_then(|v| v.as_object()) {
        let name = fn_obj
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("tool")
            .to_string();
        let raw_args = fn_obj.get("arguments").cloned().unwrap_or(Value::Null);
        let parsed = match &raw_args {
            Value::String(s) => serde_json::from_str::<Value>(s).unwrap_or(raw_args),
            other => other.clone(),
        };
        let prev = serde_json::to_string(&strip_base64_in_value(&parsed, 200)).unwrap_or_default();
        return Some(TurnToolCall {
            name,
            args_preview: prev,
            full_args: parsed,
        });
    }
    let name = obj
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("tool")
        .to_string();
    let parsed = obj
        .get("arguments")
        .or_else(|| obj.get("input"))
        .or_else(|| obj.get("args"))
        .cloned()
        .unwrap_or(Value::Null);
    let prev = serde_json::to_string(&strip_base64_in_value(&parsed, 200)).unwrap_or_default();
    Some(TurnToolCall {
        name,
        args_preview: prev,
        full_args: parsed,
    })
}

fn extract_tool_names(raw: Option<&Value>) -> Vec<String> {
    let Some(val) = raw else { return Vec::new() };
    let arr_opt = match val {
        Value::Array(a) => Some(a.clone()),
        Value::String(s) => serde_json::from_str::<Vec<Value>>(s).ok(),
        _ => None,
    };
    let Some(arr) = arr_opt else { return Vec::new() };
    arr.iter()
        .filter_map(|t| {
            t.get("function")
                .and_then(|f| f.get("name"))
                .or_else(|| t.get("name"))
                .and_then(|n| n.as_str())
                .map(|s| s.to_string())
        })
        .collect()
}

fn extract_metadata_map(obj: &Map<String, Value>) -> Map<String, Value> {
    let mut meta = Map::new();
    for k in [
        "id",
        "task_id",
        "instance_id",
        "sample_id",
        "category",
        "reward",
        "score",
        "status",
        "correct",
        "model",
        "project",
        "schema_version",
    ] {
        if let Some(v) = obj.get(k) {
            if !v.is_object() && !v.is_array() {
                meta.insert(k.to_string(), v.clone());
            }
        }
    }
    for container in ["metadata", "meta", "metrics"] {
        if let Some(sub) = obj.get(container).and_then(|v| v.as_object()) {
            for k in ["task_id", "task_label", "source", "reward", "status", "correct"] {
                if let Some(v) = sub.get(k) {
                    if !v.is_object() && !v.is_array() {
                        meta.entry(k).or_insert_with(|| v.clone());
                    }
                }
            }
            if let Some(m) = sub
                .get("model")
                .and_then(|m| m.get("model_name"))
                .or_else(|| sub.get("source_model_name"))
                .or_else(|| sub.get("model"))
            {
                if m.is_string() {
                    meta.entry("model").or_insert_with(|| m.clone());
                }
            }
            if let Some(h) = sub
                .get("harness")
                .and_then(|h| h.get("harness_name"))
                .or_else(|| sub.get("harness"))
            {
                if h.is_string() {
                    meta.entry("harness").or_insert_with(|| h.clone());
                }
            }
        }
    }
    meta
}

fn normalize_role(raw: &str) -> String {
    match raw.to_lowercase().trim() {
        "system" | "developer" => "system",
        "user" | "human" | "prompt" => "user",
        "assistant" | "gpt" | "model" | "bot" | "ai" => "assistant",
        "tool" | "function" | "tool_result" => "tool",
        "observation" | "env" | "environment" => "observation",
        "result" => "result",
        other => return other.to_string(),
    }
    .to_string()
}

fn split_think_tags(raw: &str) -> (String, Vec<String>) {
    let mut blocks = Vec::new();
    let mut clean = raw.to_string();
    for (open, close) in [("<think>", "</think>"), ("<thinking>", "</thinking>"), ("<thought>", "</thought>")] {
        while let Some(s_idx) = clean.find(open) {
            let after_open = s_idx + open.len();
            if let Some(rel_end) = clean[after_open..].find(close) {
                let inner = clean[after_open..after_open + rel_end].trim().to_string();
                if !inner.is_empty() {
                    blocks.push(inner);
                }
                clean.replace_range(s_idx..after_open + rel_end + close.len(), "");
            } else {
                let inner = clean[after_open..].trim().to_string();
                if !inner.is_empty() {
                    blocks.push(inner);
                }
                clean.truncate(s_idx);
                break;
            }
        }
    }
    (clean.trim().to_string(), blocks)
}

fn looks_like_error(text: &str) -> bool {
    text.contains("Traceback (most recent call last)")
        || text.contains("Command failed")
        || text.contains("AssertionError")
        || text.contains("exit code ")
        || text.contains("EXIT_CODE")
}

fn collapse_whitespace(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let mut chars = s.chars();
    let out: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{out}…")
    } else {
        out
    }
}

fn strip_base64_in_value(val: &Value, max_str: usize) -> Value {
    match val {
        Value::String(s) => {
            if s.starts_with("data:") && s.contains(";base64,") {
                Value::String(format!("<base64 data URI omitted · {} KB>", s.len() * 3 / 4 / 1024))
            } else if s.chars().count() > max_str {
                Value::String(format!(
                    "{}… <truncated {} chars>",
                    truncate_chars(s, max_str),
                    s.chars().count()
                ))
            } else {
                val.clone()
            }
        }
        Value::Array(arr) => Value::Array(
            arr.iter()
                .map(|item| strip_base64_in_value(item, max_str))
                .collect(),
        ),
        Value::Object(map) => {
            let mut m = Map::new();
            for (k, v) in map {
                m.insert(k.clone(), strip_base64_in_value(v, max_str));
            }
            Value::Object(m)
        }
        _ => val.clone(),
    }
}

fn sanitize_value_with_depth(val: &Value, depth: usize, max_depth: usize, max_str: usize) -> Value {
    if depth >= max_depth {
        return match val {
            Value::Array(a) => Value::String(format!("[Array({})]", a.len())),
            Value::Object(m) => Value::String(format!("{{Object({})}}", m.len())),
            _ => strip_base64_in_value(val, max_str),
        };
    }
    match val {
        Value::Array(arr) => Value::Array(
            arr.iter()
                .take(100)
                .map(|x| sanitize_value_with_depth(x, depth + 1, max_depth, max_str))
                .collect(),
        ),
        Value::Object(map) => {
            let mut m = Map::new();
            for (k, v) in map {
                m.insert(k.clone(), sanitize_value_with_depth(v, depth + 1, max_depth, max_str));
            }
            Value::Object(m)
        }
        _ => strip_base64_in_value(val, max_str),
    }
}

#[derive(Debug)]
enum PathStep {
    Key(String),
    Index(usize),
}

fn parse_jsonpath(path: &str) -> Result<Vec<PathStep>, String> {
    let trimmed = path.trim();
    if trimmed == "$" || trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let bytes = trimmed.as_bytes();
    let mut i = if bytes[0] == b'$' { 1 } else { 0 };
    let mut steps = Vec::new();

    while i < bytes.len() {
        match bytes[i] {
            b'.' => {
                i += 1;
                let start = i;
                while i < bytes.len() && bytes[i] != b'.' && bytes[i] != b'[' {
                    i += 1;
                }
                let key = &trimmed[start..i];
                if !key.is_empty() {
                    steps.push(PathStep::Key(key.to_string()));
                }
            }
            b'[' => {
                i += 1;
                if i >= bytes.len() {
                    return Err(format!("Invalid jsonpath: {path}"));
                }
                if bytes[i] == b'"' || bytes[i] == b'\'' {
                    let quote = bytes[i];
                    i += 1;
                    let mut key = String::new();
                    while i < bytes.len() && bytes[i] != quote {
                        if bytes[i] == b'\\' && i + 1 < bytes.len() {
                            i += 1;
                        }
                        key.push(bytes[i] as char);
                        i += 1;
                    }
                    if i >= bytes.len() || bytes[i] != quote {
                        return Err(format!("Unclosed quote in jsonpath: {path}"));
                    }
                    i += 1;
                    if i < bytes.len() && bytes[i] == b']' {
                        i += 1;
                    }
                    steps.push(PathStep::Key(key));
                } else {
                    let start = i;
                    while i < bytes.len() && bytes[i] != b']' {
                        i += 1;
                    }
                    let num_str = &trimmed[start..i];
                    if i < bytes.len() && bytes[i] == b']' {
                        i += 1;
                    }
                    if let Ok(idx) = num_str.parse::<usize>() {
                        steps.push(PathStep::Index(idx));
                    } else {
                        steps.push(PathStep::Key(num_str.to_string()));
                    }
                }
            }
            _ => {
                let start = i;
                while i < bytes.len() && bytes[i] != b'.' && bytes[i] != b'[' {
                    i += 1;
                }
                steps.push(PathStep::Key(trimmed[start..i].to_string()));
            }
        }
    }

    Ok(steps)
}

fn lookup_jsonpath<'a>(root: &'a Value, jsonpath: &str) -> Result<&'a Value, String> {
    let steps = parse_jsonpath(jsonpath)?;
    let mut cur = root;
    for step in steps {
        cur = match step {
            PathStep::Key(k) => cur
                .get(&k)
                .ok_or_else(|| format!("Key '{k}' not found along jsonpath {jsonpath}"))?,
            PathStep::Index(idx) => cur
                .get(idx)
                .ok_or_else(|| format!("Index [{idx}] out of bounds along jsonpath {jsonpath}"))?,
        };
    }
    Ok(cur)
}

fn split_data_uri(uri: &str) -> Option<(String, String)> {
    let rest = uri.strip_prefix("data:")?;
    let (meta, data) = rest.split_once(";base64,")?;
    let clean_b64: String = data.chars().filter(|c| !c.is_whitespace()).collect();
    Some((meta.to_string(), clean_b64))
}

fn json_type_name(v: &Value) -> &'static str {
    match v {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}
