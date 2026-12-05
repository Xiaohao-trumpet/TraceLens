use std::fs::{self, File};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;

use arrow_array::builder::{BinaryBuilder, ListBuilder, StringBuilder, StructBuilder};
use arrow_array::{ArrayRef, Float64Array, Int64Array, RecordBatch, StringArray};
use arrow_schema::{DataType, Field, Fields, Schema};
use parquet::arrow::ArrowWriter;
use uuid::Uuid;

use crate::engine::summary::summarize_json_str;
use crate::engine::SessionManager;
use crate::models::{FileFormat, SearchMode, SearchQuery};
use crate::resolve_media_path_sync;

fn temp_file(ext: &str) -> PathBuf {
    std::env::temp_dir().join(format!("tracelens_test_{}.{ext}", Uuid::new_v4()))
}

#[test]
fn test_jsonl_open_summary_and_search() {
    let p = temp_file("jsonl");
    let data = concat!(
        "\r\n",
        "{\"id\":\"r1\",\"reward\":0.92,\"status\":\"pass\",\"messages\":[{\"role\":\"user\",\"content\":\"Hello\"},{\"role\":\"assistant\",\"content\":\"<think>ok</think>Hi\"}]}\r\n",
        "   \n",
        "{\"id\":\"r2\",\"reward\":-0.5,\"status\":\"fail\",\"messages\":[{\"role\":\"user\",\"content\":\"Solve 2+2\"}]}\n",
        "{\"id\":\"r3\",\"reward\":0.65,\"status\":\"pass\",\"instruction\":\"Sort list\",\"output\":\"sorted()\"}"
    );
    fs::write(&p, data).unwrap();

    let mgr = SessionManager::new();
    let open = mgr.open_file(p.to_str().unwrap()).unwrap();
    assert_eq!(open.format, FileFormat::Jsonl);
    assert_eq!(open.record_count, 3);

    let session = mgr.get_session(&open.tab_id).unwrap();
    let sums = session.get_summaries(0, 10, false).unwrap();
    assert_eq!(sums.len(), 3);
    assert_eq!(sums[0].index, 0);
    assert_eq!(sums[0].schema_hint, "CONV");
    assert_eq!(sums[2].schema_hint, "SFT");
    assert!(sums[0].badges.iter().any(|b| b.key == "reward" && b.tone == "success"));

    let detail = session.get_detail(1, false).unwrap();
    assert!(detail.raw_json.contains("\"r2\""));

    let res = session
        .search(&SearchQuery {
            query: "Solve".into(),
            mode: SearchMode::Keyword,
            case_sensitive: true,
        })
        .unwrap();
    assert_eq!(res.total_matches, 1);
    let filtered_sums = session.get_summaries(0, 10, true).unwrap();
    assert_eq!(filtered_sums.len(), 1);
    assert_eq!(filtered_sums[0].index, 1);
    assert_eq!(filtered_sums[0].position, 0);

    let res_field = session
        .search(&SearchQuery {
            query: "reward > 0.5 && status == pass".into(),
            mode: SearchMode::Field,
            case_sensitive: false,
        })
        .unwrap();
    assert_eq!(res_field.total_matches, 2);

    let res_re = session
        .search(&SearchQuery {
            query: "r[13]".into(),
            mode: SearchMode::Regex,
            case_sensitive: false,
        })
        .unwrap();
    assert_eq!(res_re.total_matches, 2);

    mgr.close_file(&open.tab_id);
    let _ = fs::remove_file(&p);
}

#[test]
fn test_json_array_and_single_object() {
    let p_arr = temp_file("json");
    let arr_data = "\u{feff}[\n  {\"id\": 1, \"prompt\": \"a\", \"chosen\": \"x\", \"rejected\": \"y\"},\n  {\"id\": 2, \"text\": \"hello [bracket] \\\"quoted\\\"\"}\n]\n";
    fs::write(&p_arr, arr_data).unwrap();

    let mgr = SessionManager::new();
    let open_arr = mgr.open_file(p_arr.to_str().unwrap()).unwrap();
    assert_eq!(open_arr.format, FileFormat::Json);
    assert_eq!(open_arr.record_count, 2);
    let sess = mgr.get_session(&open_arr.tab_id).unwrap();
    assert!(sess.get_detail(0, false).unwrap().raw_json.contains("\"chosen\""));
    assert!(sess.get_detail(1, false).unwrap().raw_json.contains("[bracket]"));

    let p_obj = temp_file("json");
    fs::write(&p_obj, "  {\"config\": true, \"layers\": [1, 2, 3]}  ").unwrap();
    let open_obj = mgr.open_file(p_obj.to_str().unwrap()).unwrap();
    assert_eq!(open_obj.record_count, 1);

    let _ = fs::remove_file(&p_arr);
    let _ = fs::remove_file(&p_obj);
}

#[test]
fn test_empty_file_does_not_panic() {
    let p = temp_file("jsonl");
    File::create(&p).unwrap();

    let mgr = SessionManager::new();
    let open = mgr.open_file(p.to_str().unwrap()).unwrap();
    assert_eq!(open.record_count, 0);
    let sess = mgr.get_session(&open.tab_id).unwrap();
    assert!(sess.get_summaries(0, 10, false).unwrap().is_empty());

    let _ = fs::remove_file(&p);
}

#[test]
fn test_zst_jsonl_and_json_cleanup() {
    let p_zst = temp_file("jsonl.zst");
    let raw = "{\"id\":\"z1\",\"reward\":1.0}\n{\"id\":\"z2\",\"reward\":0.2}\n";
    {
        let f = File::create(&p_zst).unwrap();
        let mut enc = zstd::stream::Encoder::new(f, 3).unwrap();
        enc.write_all(raw.as_bytes()).unwrap();
        enc.finish().unwrap();
    }

    let mgr = SessionManager::new();
    let open = mgr.open_file(p_zst.to_str().unwrap()).unwrap();
    assert_eq!(open.format, FileFormat::Zst);
    assert_eq!(open.record_count, 2);
    let sess = mgr.get_session(&open.tab_id).unwrap();
    assert!(sess.get_detail(1, false).unwrap().raw_json.contains("\"z2\""));
    mgr.close_file(&open.tab_id);

    let p_json_zst = temp_file("json.zst");
    {
        let f = File::create(&p_json_zst).unwrap();
        let mut enc = zstd::stream::Encoder::new(f, 3).unwrap();
        enc.write_all(b"[{\"a\":1},{\"a\":2},{\"a\":3}]").unwrap();
        enc.finish().unwrap();
    }
    let open2 = mgr.open_file(p_json_zst.to_str().unwrap()).unwrap();
    assert_eq!(open2.record_count, 3);
    mgr.close_file(&open2.tab_id);

    let _ = fs::remove_file(&p_zst);
    let _ = fs::remove_file(&p_json_zst);
}

#[test]
fn test_parquet_nested_messages_and_search() {
    let p = temp_file("parquet");

    let msg_fields = Fields::from(vec![
        Field::new("role", DataType::Utf8, false),
        Field::new("content", DataType::Utf8, false),
    ]);
    let item_field = Arc::new(Field::new("item", DataType::Struct(msg_fields.clone()), true));
    let schema = Arc::new(Schema::new(vec![
        Field::new("id", DataType::Utf8, false),
        Field::new("reward", DataType::Float64, false),
        Field::new("step", DataType::Int64, false),
        Field::new("status", DataType::Utf8, false),
        Field::new("messages", DataType::List(item_field), false),
    ]));

    let ids = Arc::new(StringArray::from(vec!["pq-1", "pq-2"])) as ArrayRef;
    let rewards = Arc::new(Float64Array::from(vec![0.95, 0.12])) as ArrayRef;
    let steps = Arc::new(Int64Array::from(vec![10, 20])) as ArrayRef;
    let statuses = Arc::new(StringArray::from(vec!["pass", "fail"])) as ArrayRef;

    let struct_builder = StructBuilder::from_fields(msg_fields, 4);
    let mut list_builder = ListBuilder::new(struct_builder);

    {
        let sb = list_builder.values();
        sb.field_builder::<StringBuilder>(0).unwrap().append_value("user");
        sb.field_builder::<StringBuilder>(1).unwrap().append_value("Explain Rust mmap");
        sb.append(true);
        sb.field_builder::<StringBuilder>(0).unwrap().append_value("assistant");
        sb.field_builder::<StringBuilder>(1).unwrap().append_value("<think>Thinking about OS virtual memory</think>mmap maps pages lazily.");
        sb.append(true);
        list_builder.append(true);
    }
    {
        let sb = list_builder.values();
        sb.field_builder::<StringBuilder>(0).unwrap().append_value("user");
        sb.field_builder::<StringBuilder>(1).unwrap().append_value("Bad case prompt");
        sb.append(true);
        list_builder.append(true);
    }
    let messages = Arc::new(list_builder.finish()) as ArrayRef;

    let batch = RecordBatch::try_new(schema.clone(), vec![ids, rewards, steps, statuses, messages]).unwrap();
    {
        let file = File::create(&p).unwrap();
        let mut writer = ArrowWriter::try_new(file, schema, None).unwrap();
        writer.write(&batch).unwrap();
        writer.close().unwrap();
    }

    let mgr = SessionManager::new();
    let open = mgr.open_file(p.to_str().unwrap()).unwrap();
    assert_eq!(open.format, FileFormat::Parquet);
    assert_eq!(open.record_count, 2);
    assert_eq!(open.schema_columns, vec!["id", "reward", "step", "status", "messages"]);

    let sess = mgr.get_session(&open.tab_id).unwrap();
    let detail = sess.get_detail(0, false).unwrap();
    assert!(detail.raw_json.contains("Explain Rust mmap"));

    let res = sess
        .search(&SearchQuery {
            query: "reward > 0.5 && status == pass".into(),
            mode: SearchMode::Field,
            case_sensitive: false,
        })
        .unwrap();
    assert_eq!(res.total_matches, 1);

    let _ = fs::remove_file(&p);
}

#[test]
fn test_50k_jsonl_performance_and_correctness() {
    let p = temp_file("jsonl");
    {
        let f = File::create(&p).unwrap();
        let mut w = std::io::BufWriter::with_capacity(256 * 1024, f);
        for i in 0..50_000 {
            let status = if i % 10 == 0 { "fail" } else { "pass" };
            let reward = (i % 100) as f64 / 100.0;
            writeln!(
                w,
                "{{\"id\":\"row-{i}\",\"reward\":{reward:.2},\"status\":\"{status}\",\"messages\":[{{\"role\":\"user\",\"content\":\"Question #{i}\"}},{{\"role\":\"assistant\",\"content\":\"Answer #{i}\"}}]}}"
            )
            .unwrap();
        }
        w.flush().unwrap();
    }

    let mgr = SessionManager::new();
    let t0 = Instant::now();
    let open = mgr.open_file(p.to_str().unwrap()).unwrap();
    let open_ms = t0.elapsed().as_millis();
    assert_eq!(open.record_count, 50_000);
    assert!(open_ms < 2000, "50k open took too long: {open_ms}ms");

    let sess = mgr.get_session(&open.tab_id).unwrap();
    let mid = sess.get_detail(25_000, false).unwrap();
    assert!(mid.raw_json.contains("row-25000"));

    let search_res = sess
        .search(&SearchQuery {
            query: "row-49999".into(),
            mode: SearchMode::Keyword,
            case_sensitive: true,
        })
        .unwrap();
    assert_eq!(search_res.total_matches, 1);

    let _ = fs::remove_file(&p);
}

#[test]
fn test_resolve_media_path_relative_and_root() {
    let base_dir = std::env::temp_dir().join(format!("tracelens_media_{}", Uuid::new_v4()));
    let assets_dir = base_dir.join("assets");
    let custom_root = base_dir.join("custom_media");
    fs::create_dir_all(&assets_dir).unwrap();
    fs::create_dir_all(&custom_root).unwrap();

    let jsonl_file = base_dir.join("traj.jsonl");
    let img_rel = assets_dir.join("shot.png");
    let img_custom = custom_root.join("override.webp");
    fs::write(&jsonl_file, "{}\n").unwrap();
    fs::write(&img_rel, b"\x89PNG\r\n\x1a\n").unwrap();
    fs::write(&img_custom, b"RIFF0000WEBP").unwrap();

    let res1 = resolve_media_path_sync(jsonl_file.to_str().unwrap(), None, "assets/shot.png");
    assert!(res1.exists);
    assert_eq!(res1.mime_type, "image/png");
    assert_eq!(res1.file_size, 8);

    let res2 = resolve_media_path_sync(
        jsonl_file.to_str().unwrap(),
        Some(custom_root.to_str().unwrap()),
        "override.webp",
    );
    assert!(res2.exists);
    assert_eq!(res2.mime_type, "image/webp");

    let res3 = resolve_media_path_sync(jsonl_file.to_str().unwrap(), None, "missing.mp4");
    assert!(!res3.exists);
    assert_eq!(res3.mime_type, "video/mp4");

    let _ = fs::remove_dir_all(&base_dir);
}

#[test]
fn test_summary_truncated_multimodal_fallback() {
    let huge_prefix = "{\"id\":\"gui-42\",\"reward\":1.0,\"status\":\"pass\",\"messages\":[{\"role\":\"user\",\"content\":[{\"type\":\"image_url\",\"image_url\":{\"url\":\"data:image/png;base64,";
    let padded = format!("{huge_prefix}{}", "AAAA".repeat(100));
    let sum = summarize_json_str(0, 0, &padded);
    assert_eq!(sum.schema_hint, "MM");
    assert!(sum.badges.iter().any(|b| b.key == "id" && b.value == "gui-42"));
    assert!(sum.badges.iter().any(|b| b.key == "media" && b.value == "img"));
    assert!(!sum.badges.iter().any(|b| b.key == "parse"));
}

#[test]
fn test_parquet_hf_binary_image_struct() {
    let p = temp_file("parquet");
    let img_fields = Fields::from(vec![
        Field::new("bytes", DataType::Binary, false),
        Field::new("path", DataType::Utf8, true),
    ]);
    let schema = Arc::new(Schema::new(vec![
        Field::new("id", DataType::Utf8, false),
        Field::new("image", DataType::Struct(img_fields.clone()), false),
    ]));

    let ids = Arc::new(StringArray::from(vec!["hf-01"])) as ArrayRef;
    let mut sb = StructBuilder::from_fields(img_fields, 1);
    sb.field_builder::<BinaryBuilder>(0)
        .unwrap()
        .append_value([0x89u8, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    sb.field_builder::<StringBuilder>(1)
        .unwrap()
        .append_value("frame_01.png");
    sb.append(true);
    let images = Arc::new(sb.finish()) as ArrayRef;

    let batch = RecordBatch::try_new(schema.clone(), vec![ids, images]).unwrap();
    {
        let file = File::create(&p).unwrap();
        let mut writer = ArrowWriter::try_new(file, schema, None).unwrap();
        writer.write(&batch).unwrap();
        writer.close().unwrap();
    }

    let mgr = SessionManager::new();
    let open = mgr.open_file(p.to_str().unwrap()).unwrap();
    let sess = mgr.get_session(&open.tab_id).unwrap();
    let detail = sess.get_detail(0, false).unwrap();
    println!("Parquet HF binary row JSON: {}", detail.raw_json);
    assert!(detail.raw_json.contains("frame_01.png"));
    assert!(detail.raw_json.contains("\"bytes\""));

    let _ = fs::remove_file(&p);
}

#[test]
fn test_summary_pjdata_format_skips_system_reminder_and_no_false_media() {
    let raw = r#"{
        "id": "camel--kaggle_notebook__uber__epoch0",
        "schema_version": "v0.4.20",
        "project": "agent-coding-terminal",
        "messages": [
            {"role": "system", "content": [{"type": "text", "text": "You are Claude Code."}]},
            {"role": "user", "content": [
                {"type": "text", "text": "<system-reminder>\nHuge skill reminder\n</system-reminder>"},
                {"type": "text", "text": "Analyze uber_drives.csv and train 3 models."}
            ]}
        ],
        "metadata": {
            "format": "agent_image_text_messages",
            "model": {"model_name": "deepseek/deepseek-v4.1-flash-1017"},
            "harness": {"harness_name": "claude_code"}
        }
    }"#;

    let sum = summarize_json_str(0, 0, raw);
    assert_eq!(sum.schema_hint, "CONV");
    assert!(sum.preview.contains("Analyze uber_drives.csv"));
    assert!(!sum.preview.contains("<system-reminder>"));
    assert!(!sum.badges.iter().any(|b| b.key == "media"));
    assert!(sum
        .badges
        .iter()
        .any(|b| b.key == "model" && b.value == "deepseek-v4.1-flash-1017"));
}

#[test]
fn test_real_pjdata_part01_if_present() {
    let real_path = "/Users/zhouxiaohao/Desktop/PJdata/part-01.jsonl";
    if !PathBuf::from(real_path).exists() {
        return;
    }
    let mgr = SessionManager::new();
    let open = mgr.open_file(real_path).unwrap();
    println!(
        "PJdata/part-01.jsonl opened: {} records, {} bytes, {} ms",
        open.record_count, open.file_size, open.open_time_ms
    );
    assert_eq!(open.record_count, 601);
    assert!(open.open_time_ms < 2000, "Open took {}ms", open.open_time_ms);

    let sess = mgr.get_session(&open.tab_id).unwrap();
    let sums = session_summaries_check(&sess);
    assert_eq!(sums.len(), 5);
    println!("Record #1 preview: {}", sums[0].preview);
    println!("Record #1 badges: {:?}", sums[0].badges);
    assert!(!sums[0].preview.contains("<system-reminder>"));
    assert!(!sums[0].badges.iter().any(|b| b.key == "media"));
}

fn session_summaries_check(sess: &crate::engine::FileSession) -> Vec<crate::models::RecordSummary> {
    sess.get_summaries(0, 5, false).unwrap()
}

#[test]
fn test_compact_huge_json_strings_preserves_valid_json() {
    let huge_stdout = "x".repeat(400_000);
    let raw = format!(
        "{{\"task_id\":\"demo\",\"attempts\":{{\"1\":{{\"trajectory\":{{\"steps\":[{{\"step_id\":1,\"user_content\":\"Build CLI\"}}]}}}},\"extra\":{{\"stdout\":\"{huge_stdout}\"}}}}}}"
    );
    let compacted = crate::engine::compact_huge_json_strings(&raw, 1024).unwrap();
    assert!(compacted.len() < 2048);
    let parsed: serde_json::Value = serde_json::from_str(&compacted).unwrap();
    assert_eq!(parsed["task_id"], "demo");
    assert_eq!(
        parsed["attempts"]["1"]["trajectory"]["steps"][0]["user_content"],
        "Build CLI"
    );
    assert!(parsed["attempts"]["extra"]["stdout"]
        .as_str()
        .unwrap()
        .contains("large field omitted"));
}

#[test]
fn test_actf_summary_and_custom_themes_dir() {
    let raw = r#"{
        "task_id": "data-anonymization",
        "category": "Software",
        "correct": false,
        "attempts": {
            "1": {
                "trajectory": {
                    "schema_version": "ACTF_v1.0",
                    "steps": [
                        {"step_id": 1, "user_content": "Build a CLI tool at /app/anon.py"}
                    ]
                }
            }
        }
    }"#;
    let sum = summarize_json_str(0, 0, raw);
    assert_eq!(sum.schema_hint, "ACTF");
    assert!(sum.preview.contains("Build a CLI tool"));
    assert!(sum.badges.iter().any(|b| b.key == "correct" && b.value == "false"));

    let dir = std::env::temp_dir().join(format!("tracelens_themes_{}", Uuid::new_v4()));
    let listed = crate::themes::list_custom_themes_in_dir(&dir).unwrap();
    assert!(listed.is_empty());
    assert!(dir.join("README.md").exists());
    assert!(dir.join("catppuccin-latte.example.json").exists());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn test_pulled_tb4_eval_runs_if_present() {
    let tb4_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("samples/tb4_eval");
    if !tb4_dir.exists() {
        return;
    }

    let mgr = SessionManager::new();
    let mut tested = 0usize;
    for entry in fs::read_dir(&tb4_dir).unwrap() {
        let path = entry.unwrap().path();
        if !path.is_file() {
            continue;
        }
        let open = mgr.open_file(path.to_str().unwrap()).unwrap();
        assert!(open.record_count >= 1, "{} had 0 records", path.display());
        let sess = mgr.get_session(&open.tab_id).unwrap();
        let sums = sess.get_summaries(0, 10, false).unwrap();
        assert!(!sums.is_empty());
        let detail = sess.get_detail(0, false).unwrap();
        let _: serde_json::Value = serde_json::from_str(&detail.raw_json).unwrap_or_else(|e| {
            panic!("Failed to parse compacted/detail JSON for {}: {}", path.display(), e);
        });
        println!(
            "TB4 file {} -> records={}, byteSize={}, compactedLen={}, schema={}",
            open.file_name,
            open.record_count,
            detail.byte_size,
            detail.raw_json.len(),
            sums[0].schema_hint
        );
        tested += 1;
    }
    assert!(tested >= 1);
}

#[test]
fn test_detect_claude_code_2x_log() {
    let p = temp_file("jsonl");
    let lines = [
        r#"{"type":"queue-operation","operation":"dequeue","timestamp":"2026-11-24T00:00:00Z","sessionId":"s1"}"#,
        r#"{"type":"attachment","uuid":"u1","sessionId":"s1","attachment":{}}"#,
        r#"{"type":"user","uuid":"u2","sessionId":"s1","message":{"role":"user","content":"Make a film"}}"#,
        r#"{"type":"assistant","uuid":"u3","sessionId":"s1","message":{"role":"assistant","content":"Sure!"}}"#,
    ]
    .join("\n");
    fs::write(&p, lines).unwrap();

    let mgr = SessionManager::new();
    let open = mgr.open_file(p.to_str().unwrap()).unwrap();
    assert!(open.is_claude_code_log);
    assert_eq!(open.record_count, 4);

    let _ = fs::remove_file(&p);
}

#[test]
fn test_scan_folder_sync_filters_and_sorts() {
    let root = std::env::temp_dir().join(format!("tracelens_folder_{}", Uuid::new_v4()));
    let sub = root.join("nested");
    let hidden = root.join(".git");
    fs::create_dir_all(&sub).unwrap();
    fs::create_dir_all(&hidden).unwrap();

    fs::write(root.join("b_second.jsonl"), "{}\n").unwrap();
    fs::write(root.join("a_first.json"), "{}").unwrap();
    fs::write(root.join("notes.txt"), "ignore me").unwrap();
    fs::write(sub.join("deep_data.parquet"), "PAR1").unwrap();
    fs::write(hidden.join("config.json"), "{}").unwrap();

    let scan = crate::scan_folder_sync(root.to_str().unwrap(), 4, 500).unwrap();
    assert!(!scan.truncated);
    let rels: Vec<&str> = scan.files.iter().map(|f| f.relative_path.as_str()).collect();
    assert_eq!(
        rels,
        vec!["a_first.json", "b_second.jsonl", "nested/deep_data.parquet"]
    );

    let _ = fs::remove_dir_all(&root);
}

#[test]
fn test_mcp_core_outline_jsonpath_raw_lines_and_frame() {
    let p = temp_file("jsonl");
    let rec = serde_json::json!({
        "id": "demo-video-traj",
        "reward": 1.0,
        "messages": [
            {"role": "user", "content": "Create a sunset animation"},
            {
                "role": "assistant",
                "reasoning_content": "Plan scene 1",
                "content": "Running render script.",
                "tool_calls": [
                    {"id": "c1", "type": "function", "function": {"name": "Bash", "arguments": "{\"command\":\"python render.py\"}"}},
                    {"id": "c2", "type": "function", "function": {"name": "Read", "arguments": "{\"path\":\"frame.png\"}"}}
                ]
            },
            {
                "role": "tool",
                "content": [
                    {"type": "text", "text": "Rendered frame cleanly"},
                    {"type": "image_url", "image_url": {"url": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="}}
                ]
            }
        ]
    });
    fs::write(&p, serde_json::to_string(&rec).unwrap()).unwrap();

    let mut engine = crate::mcp_core::McpEngine::new();
    let p_str = p.to_str().unwrap();

    let out = engine.call_tool("tracelens_get_trajectory_outline", &serde_json::json!({ "path": p_str }));
    assert!(!out.is_error);
    let outline_val: serde_json::Value = serde_json::from_str(out.content[0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(outline_val["stats"]["total_turns"], 3);
    assert_eq!(outline_val["stats"]["total_tool_calls"], 2);
    assert_eq!(outline_val["stats"]["total_images"], 1);
    assert_eq!(outline_val["stats"]["thinking_blocks"], 1);

    let jp = engine.call_tool("tracelens_read_jsonpath", &serde_json::json!({ "path": p_str, "jsonpath": "$.messages[1].tool_calls[0].function.name" }));
    assert!(!jp.is_error);
    assert!(jp.content[0]["text"].as_str().unwrap().contains("Bash"));

    let lines = engine.call_tool("tracelens_read_raw_lines", &serde_json::json!({ "path": p_str, "start_line": 1, "end_line": 10 }));
    assert!(!lines.is_error);
    assert!(lines.content[0]["text"].as_str().unwrap().contains("demo-video-traj"));

    let frame = engine.call_tool("tracelens_read_frame", &serde_json::json!({ "path": p_str, "frame_index": 1 }));
    assert!(!frame.is_error);
    assert_eq!(frame.content.len(), 2);
    assert_eq!(frame.content[1]["type"], "image");
    assert_eq!(frame.content[1]["mimeType"], "image/png");

    let _ = fs::remove_file(&p);
}

#[test]
fn test_mcp_core_real_samples_if_present() {
    let mut engine = crate::mcp_core::McpEngine::new();

    let s1 = "/Users/zhouxiaohao/Desktop/sample/01_deepseek-v4.1_create-blank-page_24MB.jsonl";
    if PathBuf::from(s1).exists() {
        let out = engine.call_tool(
            "tracelens_get_trajectory_outline",
            &serde_json::json!({ "path": s1, "record_index": 1, "start_turn": 1, "end_turn": 20 }),
        );
        assert!(!out.is_error);
        let v: serde_json::Value = serde_json::from_str(out.content[0]["text"].as_str().unwrap()).unwrap();
        println!("MCP real 01 stats: {}", v["stats"]);
        assert_eq!(v["stats"]["total_turns"], 428);
        assert_eq!(v["stats"]["total_images"], 100);
        assert_eq!(v["stats"]["total_tool_calls"], 209);

        let f1 = engine.call_tool(
            "tracelens_read_frame",
            &serde_json::json!({ "path": s1, "record_index": 1, "frame_index": 1 }),
        );
        assert!(!f1.is_error);
        assert_eq!(f1.content.len(), 2);
        assert_eq!(f1.content[1]["type"], "image");
    }

    let s7 = "/Users/zhouxiaohao/Desktop/sample/07_gpt-6.2-astra_openmotion-second-cut_proxy.json";
    if PathBuf::from(s7).exists() {
        let out = engine.call_tool(
            "tracelens_get_trajectory_outline",
            &serde_json::json!({ "path": s7 }),
        );
        assert!(!out.is_error);
        let v: serde_json::Value = serde_json::from_str(out.content[0]["text"].as_str().unwrap()).unwrap();
        println!("MCP real 07 schema={} stats={}", v["schema_type"], v["stats"]);
        assert_eq!(v["schema_type"], "harbor_proxy_trace");
        assert_eq!(v["stats"]["total_turns"], 60);
    }

    let tb_big = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("samples/tb4_eval/pretrain-shard-corruption_ML.json");
    if tb_big.exists() {
        let out = engine.call_tool(
            "tracelens_get_trajectory_outline",
            &serde_json::json!({ "path": tb_big.to_str().unwrap() }),
        );
        assert!(!out.is_error);
        let v: serde_json::Value = serde_json::from_str(out.content[0]["text"].as_str().unwrap()).unwrap();
        println!("MCP real 65MB ACTF stats: {}", v["stats"]);
        assert_eq!(v["schema_type"], "ACTF_v1.0");
        assert!(v["stats"]["total_turns"].as_u64().unwrap_or(0) > 10);
    }
}
