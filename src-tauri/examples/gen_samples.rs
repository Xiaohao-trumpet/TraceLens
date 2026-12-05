use std::fs::{self, File};
use std::io::Write;
use std::path::Path;
use std::sync::Arc;

use arrow_array::builder::{BinaryBuilder, ListBuilder, StringBuilder, StructBuilder};
use arrow_array::{ArrayRef, Float64Array, Int64Array, RecordBatch, StringArray};
use arrow_schema::{DataType, Field, Fields, Schema};
use parquet::arrow::ArrowWriter;

fn crc32(data: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

fn adler32(data: &[u8]) -> u32 {
    let mut a: u32 = 1;
    let mut b: u32 = 0;
    for &byte in data {
        a = (a + byte as u32) % 65521;
        b = (b + a) % 65521;
    }
    (b << 16) | a
}

fn push_png_chunk(out: &mut Vec<u8>, tag: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    let start = out.len();
    out.extend_from_slice(tag);
    out.extend_from_slice(data);
    let c = crc32(&out[start..]);
    out.extend_from_slice(&c.to_be_bytes());
}

/// Pure-Rust minimal RGBA PNG encoder (uncompressed DEFLATE stored blocks).
fn encode_rgba_png(width: u32, height: u32, rgba: &[u8]) -> Vec<u8> {
    let mut raw_scanlines = Vec::with_capacity((width as usize * 4 + 1) * height as usize);
    for y in 0..height as usize {
        raw_scanlines.push(0u8); // filter type 0
        let row_start = y * width as usize * 4;
        raw_scanlines.extend_from_slice(&rgba[row_start..row_start + width as usize * 4]);
    }

    let mut zlib = Vec::new();
    zlib.push(0x78);
    zlib.push(0x01);
    let mut pos = 0;
    while pos < raw_scanlines.len() {
        let end = (pos + 65535).min(raw_scanlines.len());
        let is_last = if end == raw_scanlines.len() { 1u8 } else { 0u8 };
        let len = (end - pos) as u16;
        zlib.push(is_last);
        zlib.extend_from_slice(&len.to_le_bytes());
        zlib.extend_from_slice(&(!len).to_le_bytes());
        zlib.extend_from_slice(&raw_scanlines[pos..end]);
        pos = end;
    }
    zlib.extend_from_slice(&adler32(&raw_scanlines).to_be_bytes());

    let mut png = Vec::new();
    png.extend_from_slice(&[137, 80, 78, 71, 13, 10, 26, 10]);
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.push(8); // bit depth
    ihdr.push(6); // color type RGBA
    ihdr.push(0);
    ihdr.push(0);
    ihdr.push(0);
    push_png_chunk(&mut png, b"IHDR", &ihdr);
    push_png_chunk(&mut png, b"IDAT", &zlib);
    push_png_chunk(&mut png, b"IEND", &[]);
    png
}

fn fill_rect(buf: &mut [u8], w: u32, h: u32, x0: u32, y0: u32, rw: u32, rh: u32, color: [u8; 4]) {
    let x1 = (x0 + rw).min(w);
    let y1 = (y0 + rh).min(h);
    for y in y0.min(h)..y1 {
        for x in x0.min(w)..x1 {
            let idx = ((y * w + x) * 4) as usize;
            buf[idx..idx + 4].copy_from_slice(&color);
        }
    }
}

fn make_gui_screen_png(step: usize) -> Vec<u8> {
    let w = 640u32;
    let h = 400u32;
    let mut buf = vec![0u8; (w * h * 4) as usize];
    // Dark desktop canvas
    fill_rect(&mut buf, w, h, 0, 0, w, h, [16, 20, 28, 255]);
    // Top macOS menu bar
    fill_rect(&mut buf, w, h, 0, 0, w, 26, [24, 30, 42, 255]);
    // App window frame
    fill_rect(&mut buf, w, h, 48, 44, 544, 326, [26, 31, 41, 255]);
    fill_rect(&mut buf, w, h, 48, 44, 544, 34, [33, 39, 52, 255]);
    // Traffic lights
    fill_rect(&mut buf, w, h, 62, 56, 10, 10, [244, 112, 103, 255]);
    fill_rect(&mut buf, w, h, 78, 56, 10, 10, [246, 157, 80, 255]);
    fill_rect(&mut buf, w, h, 94, 56, 10, 10, [87, 171, 90, 255]);
    // Sidebar
    fill_rect(&mut buf, w, h, 48, 78, 136, 292, [20, 24, 33, 255]);
    fill_rect(&mut buf, w, h, 60, 96, 112, 22, [38, 46, 62, 255]);
    fill_rect(&mut buf, w, h, 60, 126, 112, 22, [30, 36, 49, 255]);
    fill_rect(&mut buf, w, h, 60, 156, 112, 22, [30, 36, 49, 255]);

    // Step-dependent visual UI state changes
    match step {
        1 => {
            // Form card with highlighted blue "Run Eval" button at (480, 310) -> norm1000 ~(750, 775)
            fill_rect(&mut buf, w, h, 208, 102, 352, 160, [19, 23, 30, 255]);
            fill_rect(&mut buf, w, h, 224, 122, 220, 18, [56, 139, 253, 90]);
            fill_rect(&mut buf, w, h, 430, 294, 110, 36, [35, 134, 54, 255]);
        }
        2 => {
            // Modal popup opened + slider bar from x=240..480 at y=220
            fill_rect(&mut buf, w, h, 196, 94, 376, 236, [22, 28, 38, 255]);
            fill_rect(&mut buf, w, h, 240, 214, 240, 12, [45, 55, 72, 255]);
            fill_rect(&mut buf, w, h, 240, 214, 90, 12, [56, 189, 248, 255]);
            fill_rect(&mut buf, w, h, 326, 208, 14, 24, [240, 246, 252, 255]);
        }
        3 => {
            // Slider dragged to 460 + green status banner
            fill_rect(&mut buf, w, h, 196, 94, 376, 236, [22, 28, 38, 255]);
            fill_rect(&mut buf, w, h, 240, 214, 240, 12, [56, 189, 248, 255]);
            fill_rect(&mut buf, w, h, 456, 208, 14, 24, [240, 246, 252, 255]);
            fill_rect(&mut buf, w, h, 224, 260, 316, 36, [35, 134, 54, 255]);
        }
        _ => {
            // Final completed dashboard with reward green bars
            fill_rect(&mut buf, w, h, 208, 102, 352, 240, [15, 22, 30, 255]);
            fill_rect(&mut buf, w, h, 236, 230, 44, 80, [56, 189, 248, 255]);
            fill_rect(&mut buf, w, h, 298, 180, 44, 130, [99, 102, 241, 255]);
            fill_rect(&mut buf, w, h, 360, 140, 44, 170, [52, 211, 153, 255]);
            fill_rect(&mut buf, w, h, 422, 120, 44, 190, [34, 211, 238, 255]);
        }
    }
    encode_rgba_png(w, h, &buf)
}

fn make_eval_chart_png() -> Vec<u8> {
    let w = 480u32;
    let h = 280u32;
    let mut buf = vec![0u8; (w * h * 4) as usize];
    fill_rect(&mut buf, w, h, 0, 0, w, h, [14, 18, 25, 255]);
    // Grid lines
    for gy in [60, 110, 160, 210] {
        fill_rect(&mut buf, w, h, 44, gy, 400, 1, [37, 43, 54, 255]);
    }
    // Axes
    fill_rect(&mut buf, w, h, 44, 40, 2, 190, [110, 118, 129, 255]);
    fill_rect(&mut buf, w, h, 44, 230, 400, 2, [110, 118, 129, 255]);
    // 4 bars
    fill_rect(&mut buf, w, h, 80, 150, 54, 80, [244, 112, 103, 255]);
    fill_rect(&mut buf, w, h, 168, 115, 54, 115, [246, 157, 80, 255]);
    fill_rect(&mut buf, w, h, 256, 85, 54, 145, [56, 189, 248, 255]);
    fill_rect(&mut buf, w, h, 344, 58, 54, 172, [52, 211, 153, 255]);
    encode_rgba_png(w, h, &buf)
}

fn make_tone_wav() -> Vec<u8> {
    let sample_rate = 16000u32;
    let num_samples = 6400usize; // 0.4s
    let data_len = (num_samples * 2) as u32;
    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // format 1
    out.extend_from_slice(&1u16.to_le_bytes()); // mono
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&(sample_rate * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for i in 0..num_samples {
        let t = i as f32 / sample_rate as f32;
        let sample = ((t * 523.25 * std::f32::consts::TAU).sin() * 0.25 * 32767.0) as i16;
        out.extend_from_slice(&sample.to_le_bytes());
    }
    out
}

fn to_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((bytes.len() + 2) / 3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(n & 63) as usize] as char } else { '=' });
    }
    out
}

fn main() {
    let out_dir = Path::new("/Users/zhouxiaohao/Desktop/Json_Viewer/samples");
    fs::create_dir_all(out_dir).expect("create samples dir");

    // 1. demo_trajectories.jsonl (Multi-turn w/ <think>, tool_calls, long output, error trace, SFT, DPO, generic)
    let long_tree_output = (1..=65)
        .map(|i| format!("  src/module_{i:02}/handler_{i:02}.rs | {} lines", i * 17))
        .collect::<Vec<_>>()
        .join("\n");

    let rec1 = serde_json::json!({
        "id": "swe-bench-rust-042",
        "reward": 1.0,
        "step": 4,
        "status": "pass",
        "model": "deepseek-r1-agent",
        "messages": [
            {
                "role": "system",
                "content": "You are an autonomous software engineering agent. Use bash and file tools carefully."
            },
            {
                "role": "user",
                "content": "Investigate why `memmap2::Mmap::map` panics on empty `.jsonl` files and inspect project files."
            },
            {
                "role": "assistant",
                "content": "<think>\nLet's inspect the repository layout first so we know which files exist.\nI should run `find src-tauri -maxdepth 3` to list all modules, then inspect `jsonl.rs`.\n</think>\nI'll scan the `src-tauri` directory to locate the mmap implementation.",
                "tool_calls": [
                    {
                        "id": "call_01",
                        "type": "function",
                        "function": {
                            "name": "bash",
                            "arguments": "{\"command\":\"find src-tauri/src -type f | sort\"}"
                        }
                    }
                ]
            },
            {
                "role": "tool",
                "tool_call_id": "call_01",
                "name": "bash",
                "content": format!("src-tauri/src/lib.rs\nsrc-tauri/src/engine/jsonl.rs\n{long_tree_output}")
            },
            {
                "role": "assistant",
                "reasoning_content": "Now let's run cargo test to confirm the empty-file guard passes.",
                "content": "I added a `file_len == 0` guard before calling `Mmap::map(&file)`.\n\n| Check | Result | Duration |\n| :--- | :--- | :--- |\n| `test_empty_file_does_not_panic` | **PASS** | 2ms |\n| `test_50k_jsonl_performance` | **PASS** | 48ms |\n\n```rust\nif file_len == 0 {\n    return Ok(Self { mmap: None, offsets: Vec::new() });\n}\n```"
            }
        ],
        "metadata": {
            "env": "macos-arm64",
            "verified": true
        }
    });

    let rec2 = serde_json::json!({
        "id": "rl-rollout-fail-019",
        "reward": -0.45,
        "step": 2,
        "status": "fail",
        "model": "qwen-coder-32b",
        "messages": [
            { "role": "user", "content": "Run the Python migration script and verify schema." },
            {
                "role": "assistant",
                "content": "<think>Let's execute `python3 migrate.py` directly.</think>Running migration now.",
                "tool_calls": [{
                    "id": "call_err",
                    "type": "function",
                    "function": { "name": "bash", "arguments": "{\"command\":\"python3 migrate.py --check\"}" }
                }]
            },
            {
                "role": "tool",
                "tool_call_id": "call_err",
                "name": "bash",
                "is_error": true,
                "content": "Traceback (most recent call last):\n  File \"migrate.py\", line 42, in <module>\n    conn = connect(os.environ[\"DB_URL\"])\nKeyError: 'DB_URL'\nexit_code: 1"
            }
        ]
    });

    let rec3 = serde_json::json!({
        "id": "sft-sql-007",
        "score": 0.88,
        "status": "pass",
        "instruction": "Write a BigQuery SQL query to compute 7-day rolling active users.",
        "input": "Table: `events(user_id STRING, event_date DATE)`",
        "output": "<think>Use COUNT(DISTINCT) or APPROX_COUNT_DISTINCT with a 6 PRECEDING window or self-join on date range.</think>```sql\nSELECT\n  d.event_date,\n  COUNT(DISTINCT e.user_id) AS dau_7d\nFROM (SELECT DISTINCT event_date FROM events) d\nJOIN events e\n  ON e.event_date BETWEEN DATE_SUB(d.event_date, INTERVAL 6 DAY) AND d.event_date\nGROUP BY d.event_date\nORDER BY d.event_date;\n```"
    });

    let rec4 = serde_json::json!({
        "id": "eval-config-generic",
        "status": "ok",
        "cluster": "h100-pod-04",
        "hyperparams": { "lr": 1e-5, "kl_coef": 0.04, "batch_size": 512 },
        "tags": ["grpo", "math", "v2"]
    });

    let jsonl_content = format!(
        "{}\n{}\n{}\n{}\n",
        serde_json::to_string(&rec1).unwrap(),
        serde_json::to_string(&rec2).unwrap(),
        serde_json::to_string(&rec3).unwrap(),
        serde_json::to_string(&rec4).unwrap(),
    );
    fs::write(out_dir.join("demo_trajectories.jsonl"), &jsonl_content).unwrap();

    // 2. demo_trajectories.jsonl.zst
    {
        let f = File::create(out_dir.join("demo_trajectories.jsonl.zst")).unwrap();
        let mut enc = zstd::stream::Encoder::new(f, 3).unwrap();
        enc.write_all(jsonl_content.as_bytes()).unwrap();
        enc.finish().unwrap();
    }

    // 3. demo_dpo.json (Top-level JSON array of DPO pairs)
    let dpo_arr = serde_json::json!([
        {
            "id": "dpo-pair-001",
            "score_chosen": 0.94,
            "score_rejected": 0.31,
            "status": "pass",
            "system": "Be concise, accurate, and include runnable examples.",
            "prompt": "How do you safely read a multi-GB file in Rust without loading it all into RAM?",
            "chosen": "<think>Mention memmap2 and memchr for zero-copy line indexing.</think>Use `memmap2::Mmap` combined with `memchr::memchr_iter` to index byte offsets once, then read individual slices on demand:\n\n```rust\nlet file = File::open(path)?;\nlet mmap = unsafe { Mmap::map(&file)? };\nfor pos in memchr::memchr_iter(b'\\n', &mmap) {\n    // record byte offset\n}\n```",
            "rejected": "You can just call `std::fs::read_to_string(path)` and then `.lines().collect::<Vec<_>>()` to load all lines into memory."
        },
        {
            "id": "dpo-pair-002",
            "score_chosen": 0.89,
            "score_rejected": 0.40,
            "status": "pass",
            "prompt": "Summarize the difference between SFT and DPO.",
            "chosen": "- **SFT (Supervised Fine-Tuning)**: Trains the model via next-token cross-entropy on curated `(prompt, response)` demonstrations.\n- **DPO (Direct Preference Optimization)**: Optimizes directly on `(prompt, chosen, rejected)` preference pairs without needing a separate reward model.",
            "rejected": "SFT and DPO are basically the same training algorithm."
        }
    ]);
    fs::write(
        out_dir.join("demo_dpo.json"),
        serde_json::to_string_pretty(&dpo_arr).unwrap(),
    )
    .unwrap();

    // 4. demo_claude_code.jsonl (Claude Code event stream)
    let cc_events = vec![
        serde_json::json!({
            "type": "system",
            "sessionId": "cc-sess-98a1",
            "timestamp": "2026-12-01T12:00:00Z",
            "message": { "role": "system", "content": "Claude Code session initialized in /Users/dev/project" }
        }),
        serde_json::json!({
            "type": "user",
            "sessionId": "cc-sess-98a1",
            "timestamp": "2026-12-01T12:00:05Z",
            "message": { "role": "user", "content": "Check Cargo.toml dependencies and see if zstd is enabled." }
        }),
        serde_json::json!({
            "type": "assistant",
            "sessionId": "cc-sess-98a1",
            "timestamp": "2026-12-01T12:00:08Z",
            "message": {
                "role": "assistant",
                "model": "claude-sonnet-4",
                "content": [
                    { "type": "thinking", "thinking": "I should read Cargo.toml using the Read tool to verify the zstd feature flag." },
                    { "type": "tool_use", "id": "toolu_01", "name": "Read", "input": { "file_path": "src-tauri/Cargo.toml", "limit": 30 } }
                ]
            }
        }),
        serde_json::json!({
            "type": "user",
            "sessionId": "cc-sess-98a1",
            "timestamp": "2026-12-01T12:00:09Z",
            "message": {
                "role": "user",
                "content": [
                    { "type": "tool_result", "tool_use_id": "toolu_01", "content": "zstd = \"0.13\"\nparquet = { version = \"53\", features = [\"arrow\", \"snap\", \"zstd\"] }" }
                ]
            }
        }),
        serde_json::json!({
            "type": "assistant",
            "sessionId": "cc-sess-98a1",
            "timestamp": "2026-12-01T12:00:12Z",
            "message": {
                "role": "assistant",
                "model": "claude-sonnet-4",
                "content": [
                    { "type": "text", "text": "Confirmed: both `zstd = \"0.13\"` and the `zstd` feature on `parquet = \"53\"` are enabled." }
                ]
            }
        }),
        serde_json::json!({
            "type": "result",
            "sessionId": "cc-sess-98a1",
            "total_cost_usd": 0.0042,
            "duration_ms": 7120,
            "status": "success",
            "result": "Done! Verified zstd compression support in Cargo.toml."
        }),
    ];
    let cc_text = cc_events
        .iter()
        .map(|v| serde_json::to_string(v).unwrap())
        .collect::<Vec<_>>()
        .join("\n")
        + "\n";
    fs::write(out_dir.join("demo_claude_code.jsonl"), cc_text).unwrap();

    // 5. demo_dataset.parquet (Nested List<Struct<role, content>> + scalar columns)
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

    let ids = Arc::new(StringArray::from(vec!["pq-rollout-01", "pq-rollout-02", "pq-rollout-03"])) as ArrayRef;
    let rewards = Arc::new(Float64Array::from(vec![0.96, 0.72, 0.0])) as ArrayRef;
    let steps = Arc::new(Int64Array::from(vec![120, 121, 122])) as ArrayRef;
    let statuses = Arc::new(StringArray::from(vec!["pass", "pass", "fail"])) as ArrayRef;

    let struct_builder = StructBuilder::from_fields(msg_fields, 8);
    let mut list_builder = ListBuilder::new(struct_builder);

    let conversations = vec![
        vec![
            ("user", "Prove that the sum of two even integers is even."),
            ("assistant", "<think>Let a = 2k and b = 2m. Then a + b = 2(k + m).</think>Let $a = 2k$ and $b = 2m$ for integers $k, m$. Their sum is $a + b = 2(k + m)$, which is divisible by 2 and therefore even."),
        ],
        vec![
            ("user", "Convert 42 to binary."),
            ("assistant", "<think>32 + 8 + 2 = 42 => 101010</think>`42` in binary is `0b101010`."),
        ],
        vec![
            ("user", "Parse malformed JSON without error handling."),
            ("assistant", "<think>Attempted unsafe unwrap</think>Error: unexpected EOF at line 1 column 15."),
        ],
    ];

    for conv in conversations {
        let sb = list_builder.values();
        for (role, content) in conv {
            sb.field_builder::<StringBuilder>(0).unwrap().append_value(role);
            sb.field_builder::<StringBuilder>(1).unwrap().append_value(content);
            sb.append(true);
        }
        list_builder.append(true);
    }

    let messages = Arc::new(list_builder.finish()) as ArrayRef;
    let batch = RecordBatch::try_new(schema.clone(), vec![ids, rewards, steps, statuses, messages]).unwrap();

    let pq_file = File::create(out_dir.join("demo_dataset.parquet")).unwrap();
    let mut writer = ArrowWriter::try_new(pq_file, schema, None).unwrap();
    writer.write(&batch).unwrap();
    writer.close().unwrap();

    // 6. Multimodal local assets + demo_multimodal_agent.jsonl + demo_multimodal_hf.parquet
    let assets_dir = out_dir.join("assets");
    fs::create_dir_all(&assets_dir).unwrap();
    let chart_png = make_eval_chart_png();
    fs::write(assets_dir.join("eval_chart.png"), &chart_png).unwrap();
    fs::write(assets_dir.join("voice_prompt.wav"), make_tone_wav()).unwrap();

    let scr1 = format!("data:image/png;base64,{}", to_base64(&make_gui_screen_png(1)));
    let scr2 = format!("data:image/png;base64,{}", to_base64(&make_gui_screen_png(2)));
    let scr3 = format!("data:image/png;base64,{}", to_base64(&make_gui_screen_png(3)));
    let scr4 = format!("data:image/png;base64,{}", to_base64(&make_gui_screen_png(4)));

    let mm1 = serde_json::json!({
        "id": "gui-agent-osworld-088",
        "reward": 1.0,
        "step": 4,
        "status": "pass",
        "model": "ui-tars-v2-agent",
        "messages": [
            {
                "role": "system",
                "content": "You are a GUI computer-use agent. Inspect screenshots and call `computer` using normalized [0..1000] coordinates."
            },
            {
                "role": "user",
                "content": [
                    { "type": "text", "text": "Open the evaluation settings modal, drag the confidence slider to max, and run the evaluation." },
                    { "type": "image_url", "image_url": { "url": scr1 } }
                ]
            },
            {
                "role": "assistant",
                "content": "<think>The green 'Run Eval' / settings trigger button is in the bottom-right of the main panel around (758, 780) in 0-1000 space.</think>I will click the settings button to open the evaluation modal.",
                "tool_calls": [{
                    "id": "call_gui_1",
                    "type": "function",
                    "function": {
                        "name": "computer",
                        "arguments": "{\"action\":\"click\",\"coordinate\":[758,780]}"
                    }
                }]
            },
            {
                "role": "user",
                "content": [
                    {
                        "type": "tool_result",
                        "tool_use_id": "call_gui_1",
                        "content": [
                            { "type": "image", "image": scr2 },
                            { "type": "text", "text": "Clicked [758, 780]. Modal opened showing slider." }
                        ]
                    }
                ]
            },
            {
                "role": "assistant",
                "content": "<think>The slider thumb is currently at x=520, y=550 and needs to be dragged right to x=725, y=550.</think>Dragging the threshold slider to maximum.",
                "tool_calls": [{
                    "id": "call_gui_2",
                    "type": "function",
                    "function": {
                        "name": "computer",
                        "arguments": "{\"action\":\"drag\",\"start_coordinate\":[520,550],\"end_coordinate\":[725,550]}"
                    }
                }]
            },
            {
                "role": "user",
                "content": [
                    {
                        "type": "tool_result",
                        "tool_use_id": "call_gui_2",
                        "content": [
                            { "type": "image", "image": scr3 },
                            { "type": "text", "text": "Dragged slider to max. Confirm banner appeared." }
                        ]
                    }
                ]
            },
            {
                "role": "assistant",
                "content": "Highlighting the confirmation bar <box>(350,650),(844,740)</box> and clicking confirm <point>600 695</point>.",
                "tool_calls": [{
                    "id": "call_gui_3",
                    "type": "function",
                    "function": {
                        "name": "computer",
                        "arguments": "{\"action\":\"click\",\"coordinate\":[600,695],\"bbox_2d\":[350,650,844,740]}"
                    }
                }]
            },
            {
                "role": "user",
                "content": [
                    {
                        "type": "tool_result",
                        "tool_use_id": "call_gui_3",
                        "content": [
                            { "type": "image", "image": scr4 },
                            { "type": "text", "text": "Evaluation completed: reward=1.0" }
                        ]
                    }
                ]
            },
            {
                "role": "assistant",
                "content": "The evaluation modal ran successfully and all four benchmark bars rendered on the dashboard."
            }
        ]
    });

    let mm2 = serde_json::json!({
        "id": "vlm-chart-local-012",
        "score": 0.94,
        "status": "pass",
        "model": "qwen2.5-vl-72b",
        "images": ["assets/eval_chart.png"],
        "conversations": [
            { "from": "human", "value": "<image>\nSummarize the trend across the four bars in this local evaluation chart." },
            { "from": "gpt", "value": "<think>The four bars increase monotonically from left (red) to right (emerald green).</think>The chart shows steady monotonic improvement across the 4 checkpoints:\n\n| Checkpoint | Color | Relative Height |\n| :--- | :--- | :--- |\n| Step 100 | Red | Baseline |\n| Step 200 | Amber | +44% |\n| Step 300 | Cyan | +81% |\n| Step 400 | Emerald | +115% |" }
        ]
    });

    let mm3 = serde_json::json!({
        "id": "omni-audio-vision-003",
        "reward": 0.89,
        "status": "pass",
        "model": "omni-multimodal",
        "messages": [
            {
                "role": "user",
                "audio": "assets/voice_prompt.wav",
                "image": "assets/eval_chart.png",
                "content": "Listen to the attached audio prompt and inspect the chart."
            },
            {
                "role": "assistant",
                "content": "<think>Audio plays a 523.25 Hz C5 chime while the chart confirms Step 400 has the highest score.</think>Processed both the audio clip (`voice_prompt.wav`) and chart (`eval_chart.png`): Step 400 achieves the peak score."
            }
        ]
    });

    let mm_jsonl = format!(
        "{}\n{}\n{}\n",
        serde_json::to_string(&mm1).unwrap(),
        serde_json::to_string(&mm2).unwrap(),
        serde_json::to_string(&mm3).unwrap(),
    );
    fs::write(out_dir.join("demo_multimodal_agent.jsonl"), mm_jsonl).unwrap();

    // 7. HuggingFace-style Multimodal Parquet with Struct<bytes: Binary, path: Utf8>
    let hf_img_fields = Fields::from(vec![
        Field::new("bytes", DataType::Binary, false),
        Field::new("path", DataType::Utf8, true),
    ]);
    let hf_schema = Arc::new(Schema::new(vec![
        Field::new("id", DataType::Utf8, false),
        Field::new("reward", DataType::Float64, false),
        Field::new("status", DataType::Utf8, false),
        Field::new("image", DataType::Struct(hf_img_fields.clone()), false),
        Field::new("instruction", DataType::Utf8, false),
        Field::new("output", DataType::Utf8, false),
    ]));

    let hf_ids = Arc::new(StringArray::from(vec!["hf-vlm-01", "hf-vlm-02"])) as ArrayRef;
    let hf_rewards = Arc::new(Float64Array::from(vec![0.97, 0.84])) as ArrayRef;
    let hf_statuses = Arc::new(StringArray::from(vec!["pass", "pass"])) as ArrayRef;
    let mut img_sb = StructBuilder::from_fields(hf_img_fields, 2);
    img_sb.field_builder::<BinaryBuilder>(0).unwrap().append_value(&make_gui_screen_png(1));
    img_sb.field_builder::<StringBuilder>(1).unwrap().append_value("desktop_step_1.png");
    img_sb.append(true);
    img_sb.field_builder::<BinaryBuilder>(0).unwrap().append_value(&chart_png);
    img_sb.field_builder::<StringBuilder>(1).unwrap().append_value("eval_chart.png");
    img_sb.append(true);
    let hf_images = Arc::new(img_sb.finish()) as ArrayRef;
    let hf_instr = Arc::new(StringArray::from(vec![
        "Identify the primary action button on this desktop screen.",
        "Which bar has the tallest value in this benchmark plot?",
    ])) as ArrayRef;
    let hf_out = Arc::new(StringArray::from(vec![
        "<think>Scanning bottom-right action region.</think>The green primary action button is located near `[758, 780]`.",
        "<think>Comparing heights of all 4 bars.</think>The rightmost emerald bar (`Step 400`) is tallest.",
    ])) as ArrayRef;

    let hf_batch = RecordBatch::try_new(
        hf_schema.clone(),
        vec![hf_ids, hf_rewards, hf_statuses, hf_images, hf_instr, hf_out],
    )
    .unwrap();
    let hf_pq = File::create(out_dir.join("demo_multimodal_hf.parquet")).unwrap();
    let mut hf_writer = ArrowWriter::try_new(hf_pq, hf_schema, None).unwrap();
    hf_writer.write(&hf_batch).unwrap();
    hf_writer.close().unwrap();

    println!("Generated all sample datasets in {}", out_dir.display());
}
