use std::io::{self, BufRead, Write};

use serde_json::{json, Value};
use tracelens_lib::engine::SessionManager;
use tracelens_lib::mcp_core::{tool_definitions, McpEngine};
use tracelens_lib::models::SearchQuery;
use tracelens_lib::{check_path_kind_sync, resolve_media_path_sync, scan_folder_sync, themes};

fn write_msg(out: &mut io::BufWriter<io::StdoutLock<'_>>, msg: &Value) {
    if let Ok(line) = serde_json::to_string(msg) {
        let _ = out.write_all(line.as_bytes());
        let _ = out.write_all(b"\n");
        let _ = out.flush();
    }
}

fn dispatch_rpc(mgr: &SessionManager, method: &str, params: &Value) -> Result<Value, String> {
    let str_arg = |k: &str| -> Result<String, String> {
        params
            .get(k)
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .ok_or_else(|| format!("Missing string param '{k}'"))
    };
    let usize_arg = |k: &str| -> Result<usize, String> {
        params
            .get(k)
            .and_then(|v| v.as_u64())
            .map(|n| n as usize)
            .ok_or_else(|| format!("Missing integer param '{k}'"))
    };

    match method {
        "open_file" => {
            let path = str_arg("path")?;
            serde_json::to_value(mgr.open_file(&path)?).map_err(|e| e.to_string())
        }
        "close_file" => {
            let tab_id = str_arg("tabId")?;
            mgr.close_file(&tab_id);
            Ok(Value::Null)
        }
        "get_record_summaries" => {
            let tab_id = str_arg("tabId")?;
            let start = usize_arg("start")?;
            let count = usize_arg("count")?;
            let filtered = params.get("filtered").and_then(|v| v.as_bool()).unwrap_or(false);
            let session = mgr.get_session(&tab_id)?;
            serde_json::to_value(session.get_summaries(start, count, filtered)?)
                .map_err(|e| e.to_string())
        }
        "get_record_detail" => {
            let tab_id = str_arg("tabId")?;
            let index = usize_arg("index")?;
            let force_full = params.get("forceFull").and_then(|v| v.as_bool()).unwrap_or(false);
            let session = mgr.get_session(&tab_id)?;
            serde_json::to_value(session.get_detail(index, force_full)?).map_err(|e| e.to_string())
        }
        "get_records_batch" => {
            let tab_id = str_arg("tabId")?;
            let start = usize_arg("start")?;
            let count = usize_arg("count")?;
            let session = mgr.get_session(&tab_id)?;
            serde_json::to_value(session.get_records_batch(start, count)?).map_err(|e| e.to_string())
        }
        "search_records" => {
            let tab_id = str_arg("tabId")?;
            let q_val = params.get("query").cloned().ok_or("Missing 'query'")?;
            let query: SearchQuery =
                serde_json::from_value(q_val).map_err(|e| format!("Invalid SearchQuery: {e}"))?;
            let session = mgr.get_session(&tab_id)?;
            serde_json::to_value(session.search(&query)?).map_err(|e| e.to_string())
        }
        "clear_search" => {
            let tab_id = str_arg("tabId")?;
            let session = mgr.get_session(&tab_id)?;
            session.clear_search();
            Ok(Value::Null)
        }
        "resolve_media_path" => {
            let base = str_arg("baseFilePath")?;
            let media_root = params.get("mediaRoot").and_then(|v| v.as_str());
            let raw_ref = str_arg("rawRef")?;
            serde_json::to_value(resolve_media_path_sync(&base, media_root, &raw_ref))
                .map_err(|e| e.to_string())
        }
        "scan_folder" => {
            let path = str_arg("path")?;
            serde_json::to_value(scan_folder_sync(&path, 4, 500)?).map_err(|e| e.to_string())
        }
        "check_path_kind" => {
            let path = str_arg("path")?;
            Ok(Value::String(check_path_kind_sync(&path)))
        }
        "list_custom_themes" => {
            serde_json::to_value(themes::list_custom_themes_cmd()?).map_err(|e| e.to_string())
        }
        "import_custom_theme" => {
            let source_path = str_arg("sourcePath")?;
            serde_json::to_value(themes::import_custom_theme_cmd(source_path)?)
                .map_err(|e| e.to_string())
        }
        "open_themes_folder" => {
            Ok(Value::String(themes::open_themes_folder_cmd()?))
        }
        other => Err(format!("Unknown RPC method: {other}")),
    }
}

fn run_rpc_loop() {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut writer = io::BufWriter::new(stdout.lock());
    let mgr = SessionManager::new();

    for line_res in stdin.lock().lines() {
        let Ok(line) = line_res else {
            break;
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let req: Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(err) => {
                write_msg(
                    &mut writer,
                    &json!({ "id": Value::Null, "error": format!("Invalid JSON: {err}") }),
                );
                continue;
            }
        };
        let id_val = req.get("id").cloned().unwrap_or(Value::Null);
        let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");
        let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

        match dispatch_rpc(&mgr, method, &params) {
            Ok(result) => write_msg(&mut writer, &json!({ "id": id_val, "result": result })),
            Err(error) => write_msg(&mut writer, &json!({ "id": id_val, "error": error })),
        }
    }
}

fn main() {
    if std::env::args().any(|a| a == "--rpc") {
        run_rpc_loop();
        return;
    }

    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut writer = io::BufWriter::new(stdout.lock());
    let mut engine = McpEngine::new();

    for line_res in stdin.lock().lines() {
        let Ok(line) = line_res else {
            break;
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let req: Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(err) => {
                let err_resp = json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": {
                        "code": -32700,
                        "message": format!("Parse error: {err}")
                    }
                });
                write_msg(&mut writer, &err_resp);
                continue;
            }
        };

        let id = req.get("id").cloned();
        let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");
        let params = req.get("params").cloned().unwrap_or(Value::Null);

        // Notifications (no id) do not expect a JSON-RPC response
        if id.is_none() {
            continue;
        }
        let id_val = id.unwrap_or(Value::Null);

        let response = match method {
            "initialize" => {
                let client_proto = params
                    .get("protocolVersion")
                    .and_then(|v| v.as_str())
                    .unwrap_or("2024-11-05");
                json!({
                    "jsonrpc": "2.0",
                    "id": id_val,
                    "result": {
                        "protocolVersion": client_proto,
                        "capabilities": {
                            "tools": {
                                "listChanged": false
                            }
                        },
                        "serverInfo": {
                            "name": "tracelens-mcp",
                            "version": env!("CARGO_PKG_VERSION")
                        }
                    }
                })
            }
            "ping" => {
                json!({
                    "jsonrpc": "2.0",
                    "id": id_val,
                    "result": {}
                })
            }
            "tools/list" => {
                json!({
                    "jsonrpc": "2.0",
                    "id": id_val,
                    "result": {
                        "tools": tool_definitions()
                    }
                })
            }
            "tools/call" => {
                let name = params
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let tool_args = params
                    .get("arguments")
                    .cloned()
                    .unwrap_or_else(|| json!({}));
                let output = engine.call_tool(name, &tool_args);
                json!({
                    "jsonrpc": "2.0",
                    "id": id_val,
                    "result": {
                        "content": output.content,
                        "isError": output.is_error
                    }
                })
            }
            "resources/list" => {
                json!({
                    "jsonrpc": "2.0",
                    "id": id_val,
                    "result": { "resources": [] }
                })
            }
            "prompts/list" => {
                json!({
                    "jsonrpc": "2.0",
                    "id": id_val,
                    "result": { "prompts": [] }
                })
            }
            _ => {
                json!({
                    "jsonrpc": "2.0",
                    "id": id_val,
                    "error": {
                        "code": -32601,
                        "message": format!("Method not found: {method}")
                    }
                })
            }
        };

        write_msg(&mut writer, &response);
    }
}
