use serde_json::Value;

use crate::models::{RecordSummary, SummaryBadge};

const PRIORITY_BADGE_KEYS: &[&str] = &[
    "reward",
    "score",
    "correct",
    "status",
    "category",
    "step",
    "label",
    "id",
    "task_id",
    "instance_id",
    "model",
];

fn truncate_str(s: &str, max_chars: usize) -> String {
    let mut out = String::new();
    let mut count = 0;
    for ch in s.chars() {
        let c = if ch == '\n' || ch == '\r' || ch == '\t' {
            ' '
        } else {
            ch
        };
        if count >= max_chars {
            out.push('…');
            break;
        }
        out.push(c);
        count += 1;
    }
    out
}

fn scalar_to_string(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(truncate_str(s, 32)),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

fn badge_tone(key: &str, val: &Value) -> String {
    let kl = key.to_lowercase();
    match val {
        Value::Number(n) => {
            if let Some(f) = n.as_f64() {
                if kl == "reward" || kl == "score" {
                    if f >= 0.7 {
                        return "success".to_string();
                    } else if f <= 0.0 {
                        return "danger".to_string();
                    } else {
                        return "warning".to_string();
                    }
                }
            }
            "neutral".to_string()
        }
        Value::Bool(b) => {
            if kl == "success" || kl == "passed" || kl == "correct" || kl == "is_correct" {
                return if *b { "success" } else { "danger" }.to_string();
            }
            if kl == "is_error" || kl == "error" {
                return if *b { "danger" } else { "success" }.to_string();
            }
            "neutral".to_string()
        }
        Value::String(s) => {
            let sl = s.to_lowercase();
            if sl == "pass"
                || sl == "passed"
                || sl == "success"
                || sl == "completed"
                || sl == "ok"
                || sl == "true"
            {
                return "success".to_string();
            }
            if sl == "fail"
                || sl == "failed"
                || sl == "error"
                || sl == "timeout"
                || sl == "rejected"
            {
                return "danger".to_string();
            }
            if kl == "id" || kl == "task_id" || kl == "instance_id" || kl == "step" {
                return "accent".to_string();
            }
            "neutral".to_string()
        }
        _ => "neutral".to_string(),
    }
}

fn detect_schema_hint(obj: &serde_json::Map<String, Value>) -> String {
    if obj.contains_key("attempts") && obj.contains_key("task_id") {
        return "ACTF".to_string();
    }
    if obj.contains_key("chosen") && obj.contains_key("rejected") {
        return "DPO".to_string();
    }
    if let Some(Value::String(t)) = obj.get("type") {
        if matches!(
            t.as_str(),
            "user" | "assistant" | "system" | "result" | "progress" | "summary"
        ) && (obj.contains_key("message")
            || obj.contains_key("sessionId")
            || obj.contains_key("toolUseResult"))
        {
            return "CC".to_string();
        }
    }
    for key in [
        "messages",
        "conversations",
        "conversation",
        "trajectory",
        "turns",
        "history",
        "chat",
        "steps",
    ] {
        if obj.contains_key(key) {
            return "CONV".to_string();
        }
    }
    if (obj.contains_key("instruction") || obj.contains_key("prompt") || obj.contains_key("question"))
        && (obj.contains_key("output")
            || obj.contains_key("response")
            || obj.contains_key("answer")
            || obj.contains_key("completion"))
    {
        return "SFT".to_string();
    }
    "JSON".to_string()
}

fn extract_preview_from_obj(obj: &serde_json::Map<String, Value>) -> String {
    // AgentCompass ACTF_v1.0 evaluation format
    if let Some(Value::Object(attempts)) = obj.get("attempts") {
        if let Some(first_attempt) = attempts.get("1").or_else(|| attempts.values().next()) {
            if let Some(steps) = first_attempt
                .get("trajectory")
                .and_then(|t| t.get("steps"))
                .and_then(|s| s.as_array())
            {
                for st in steps.iter().take(5) {
                    if let Some(u) = st.get("user_content").and_then(|v| v.as_str()) {
                        let clean = u.trim();
                        if !clean.is_empty() {
                            return format!("[{} steps] {}", steps.len(), truncate_str(clean, 100));
                        }
                    }
                }
                return format!("[ACTF · {} steps]", steps.len());
            }
        }
    }

    // Try conversation arrays first
    for key in [
        "messages",
        "conversations",
        "conversation",
        "trajectory",
        "turns",
        "history",
        "chat",
        "steps",
    ] {
        if let Some(val) = obj.get(key) {
            let parsed_arr;
            let arr_opt = match val {
                Value::Array(a) => Some(a),
                Value::String(s) if s.trim_start().starts_with('[') => {
                    parsed_arr = serde_json::from_str::<Vec<Value>>(s).ok();
                    parsed_arr.as_ref()
                }
                _ => None,
            };
            if let Some(arr) = arr_opt {
                // Find first user message, or first message with content/value
                let mut fallback: Option<String> = None;
                for item in arr.iter().take(6) {
                    if let Value::Object(m) = item {
                        let role = m
                            .get("role")
                            .or_else(|| m.get("from"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        let text = m
                            .get("content")
                            .or_else(|| m.get("value"))
                            .or_else(|| m.get("text"))
                            .or_else(|| m.get("thought"))
                            .and_then(|v| match v {
                                Value::String(s) => {
                                    let trimmed = s.trim();
                                    if trimmed.starts_with("<system-reminder>") {
                                        None
                                    } else {
                                        Some(trimmed.to_string())
                                    }
                                }
                                Value::Array(blocks) => blocks.iter().find_map(|b| {
                                    b.get("text")
                                        .or_else(|| b.get("content"))
                                        .and_then(|t| t.as_str())
                                        .map(|s| s.trim())
                                        .filter(|s| !s.is_empty() && !s.starts_with("<system-reminder>"))
                                        .map(|s| s.to_string())
                                }),
                                _ => None,
                            });
                        if let Some(t) = text {
                            let clean = t.trim();
                            if !clean.is_empty() {
                                if role == "user" || role == "human" {
                                    return format!(
                                        "[{} turns] {}",
                                        arr.len(),
                                        truncate_str(clean, 100)
                                    );
                                }
                                if fallback.is_none() {
                                    fallback = Some(clean.to_string());
                                }
                            }
                        }
                    }
                }
                if let Some(fb) = fallback {
                    return format!("[{} turns] {}", arr.len(), truncate_str(&fb, 100));
                }
                return format!("[{} items in {}]", arr.len(), key);
            }
        }
    }

    // Claude Code event
    if let Some(Value::String(ev_type)) = obj.get("type") {
        if let Some(Value::Object(msg)) = obj.get("message") {
            if let Some(content) = msg.get("content") {
                let text = match content {
                    Value::String(s) => Some(s.clone()),
                    Value::Array(blocks) => blocks.iter().find_map(|b| {
                        if let Some(t) = b.get("text").and_then(|x| x.as_str()) {
                            Some(t.to_string())
                        } else if let Some(name) = b.get("name").and_then(|x| x.as_str()) {
                            Some(format!("tool_use: {}", name))
                        } else if let Some(t) = b.get("thinking").and_then(|x| x.as_str()) {
                            Some(format!("thinking: {}", t))
                        } else {
                            b.get("content").and_then(|x| x.as_str()).map(|s| s.to_string())
                        }
                    }),
                    _ => None,
                };
                if let Some(t) = text {
                    return format!("[{}] {}", ev_type, truncate_str(t.trim(), 100));
                }
            }
        }
        if let Some(res) = obj.get("result").and_then(|v| v.as_str()) {
            return format!("[{}] {}", ev_type, truncate_str(res.trim(), 100));
        }
    }

    // SFT / DPO / Prompt
    for key in [
        "instruction",
        "prompt",
        "question",
        "query",
        "input",
        "text",
        "content",
        "title",
        "name",
    ] {
        if let Some(Value::String(s)) = obj.get(key) {
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                return truncate_str(trimmed, 110);
            }
        }
    }

    // Fallback: first few keys
    let keys: Vec<&str> = obj.keys().take(4).map(|k| k.as_str()).collect();
    format!("{{ {} }}", keys.join(", "))
}

fn detect_media_flags(raw: &str) -> (bool, bool, bool) {
    let has_img = raw.contains("\"image_url\"")
        || raw.contains("data:image/")
        || raw.contains("\"type\":\"image\"")
        || raw.contains("\"type\": \"image\"")
        || raw.contains("\"screenshot\":")
        || raw.contains("\"images\":[")
        || raw.contains("\"images\": [")
        || raw.contains("\"bytes\":\"");
    let has_vid = raw.contains("\"video_url\"")
        || raw.contains("data:video/")
        || raw.contains("\"type\":\"video\"")
        || raw.contains("\"type\": \"video\"")
        || raw.contains("\"videos\":[")
        || raw.contains("\"videos\": [");
    let has_aud = raw.contains("\"input_audio\"")
        || raw.contains("data:audio/")
        || raw.contains("\"type\":\"audio\"")
        || raw.contains("\"type\": \"audio\"")
        || raw.contains("\"audios\":[")
        || raw.contains("\"audios\": [");
    (has_img, has_vid, has_aud)
}

fn push_media_badges(badges: &mut Vec<SummaryBadge>, raw: &str) {
    let (has_img, has_vid, has_aud) = detect_media_flags(raw);
    if has_img && !badges.iter().any(|b| b.key == "media" && b.value == "img") {
        badges.push(SummaryBadge {
            key: "media".to_string(),
            value: "img".to_string(),
            tone: "accent".to_string(),
        });
    }
    if has_vid {
        badges.push(SummaryBadge {
            key: "media".to_string(),
            value: "vid".to_string(),
            tone: "accent".to_string(),
        });
    }
    if has_aud {
        badges.push(SummaryBadge {
            key: "media".to_string(),
            value: "aud".to_string(),
            tone: "accent".to_string(),
        });
    }
}

fn extract_json_field_quick(raw: &str, key: &str) -> Option<String> {
    let pat = format!("\"{key}\"");
    let pos = raw.find(&pat)?;
    let rest = raw[pos + pat.len()..].trim_start();
    let rest = rest.strip_prefix(':')?.trim_start();
    if let Some(after_quote) = rest.strip_prefix('"') {
        let end = after_quote.find('"')?;
        let s = &after_quote[..end];
        if !s.is_empty() && !s.starts_with("data:") {
            return Some(truncate_str(s, 32));
        }
        return None;
    }
    let end = rest
        .find(|c: char| c == ',' || c == '}' || c == ']' || c.is_ascii_whitespace())
        .unwrap_or(rest.len());
    let token = rest[..end].trim();
    if token.is_empty() || token == "null" {
        None
    } else {
        Some(truncate_str(token, 24))
    }
}

fn extract_user_preview_quick(raw: &str) -> Option<String> {
    // Locate user message region first if present (avoids picking system prompt)
    let search_slice = raw
        .find("\"role\":\"user\"")
        .or_else(|| raw.find("\"role\": \"user\""))
        .map(|pos| {
            // Check backwards slightly in case "content" precedes "role" in the user object
            let back = raw[..pos].rfind('{').unwrap_or(pos);
            &raw[back..]
        })
        .unwrap_or(raw);

    let mut cursor = 0;
    for _ in 0..8 {
        let sub = &search_slice[cursor..];
        let pat_pos = sub
            .find("\"text\"")
            .or_else(|| sub.find("\"content\""))
            .or_else(|| sub.find("\"prompt\""))
            .or_else(|| sub.find("\"instruction\""))?;
        let after_key = &sub[pat_pos..];
        if let Some(val) = extract_json_field_quick(after_key, after_key.split('"').nth(1).unwrap_or("text")) {
            let trimmed = val.trim();
            if !trimmed.is_empty() && !trimmed.starts_with("<system-reminder>") {
                return Some(trimmed.to_string());
            }
        }
        cursor += pat_pos + 6;
        if cursor >= search_slice.len() {
            break;
        }
    }
    None
}

fn summarize_truncated_fallback(position: usize, index: usize, raw: &str) -> RecordSummary {
    let byte_size = raw.len();
    let trimmed = raw.trim();
    let (has_img, has_vid, has_aud) = detect_media_flags(trimmed);
    let looks_like_json_obj = trimmed.starts_with('{');

    if !looks_like_json_obj && !has_img && !has_vid && !has_aud {
        return RecordSummary {
            position,
            index,
            byte_size,
            preview: truncate_str(trimmed, 110),
            badges: vec![SummaryBadge {
                key: "parse".to_string(),
                value: "raw".to_string(),
                tone: "warning".to_string(),
            }],
            schema_hint: "RAW".to_string(),
        };
    }

    let mut badges = Vec::new();
    for key in ["reward", "score", "status", "id", "task_id"] {
        if badges.len() >= 3 {
            break;
        }
        if let Some(val_str) = extract_json_field_quick(trimmed, key) {
            let tone = if let Ok(f) = val_str.parse::<f64>() {
                badge_tone(key, &serde_json::json!(f))
            } else {
                badge_tone(key, &Value::String(val_str.clone()))
            };
            badges.push(SummaryBadge {
                key: key.to_string(),
                value: val_str,
                tone,
            });
        }
    }
    push_media_badges(&mut badges, trimmed);

    let schema_hint = if has_img || has_vid || has_aud {
        "MM".to_string()
    } else if trimmed.contains("\"messages\"") || trimmed.contains("\"conversations\"") {
        "CONV".to_string()
    } else {
        "JSON".to_string()
    };

    let preview = extract_user_preview_quick(trimmed).unwrap_or_else(|| {
        if has_img {
            "[Multimodal record with embedded media]".to_string()
        } else {
            truncate_str(trimmed, 110)
        }
    });

    RecordSummary {
        position,
        index,
        byte_size,
        preview,
        badges,
        schema_hint,
    }
}

pub fn summarize_json_str(position: usize, index: usize, raw: &str) -> RecordSummary {
    let byte_size = raw.len();
    match serde_json::from_str::<Value>(raw) {
        Ok(Value::Object(obj)) => {
            let mut schema_hint = detect_schema_hint(&obj);
            let (has_img, has_vid, has_aud) = detect_media_flags(raw);
            if (has_img || has_vid || has_aud) && schema_hint == "JSON" {
                schema_hint = "MM".to_string();
            }
            let mut badges = Vec::new();
            for &key in PRIORITY_BADGE_KEYS {
                if badges.len() >= 4 {
                    break;
                }
                if let Some(val) = obj.get(key) {
                    if let Some(s) = scalar_to_string(val) {
                        badges.push(SummaryBadge {
                            key: key.to_string(),
                            value: s,
                            tone: badge_tone(key, val),
                        });
                    }
                }
            }
            // Check nested metadata/metrics if few badges found
            if badges.len() < 3 {
                for container in ["metadata", "meta", "metrics", "eval"] {
                    if let Some(Value::Object(sub)) = obj.get(container) {
                        for &key in PRIORITY_BADGE_KEYS {
                            if badges.len() >= 4 {
                                break;
                            }
                            if badges.iter().any(|b| b.key == key) {
                                continue;
                            }
                            if let Some(val) = sub.get(key) {
                                if let Some(s) = scalar_to_string(val) {
                                    badges.push(SummaryBadge {
                                        key: key.to_string(),
                                        value: s,
                                        tone: badge_tone(key, val),
                                    });
                                }
                            }
                        }
                        // Support nested metadata.model.model_name & metadata.harness.harness_name
                        if badges.len() < 4 && !badges.iter().any(|b| b.key == "model") {
                            if let Some(model_name) = sub
                                .get("model")
                                .and_then(|m| m.get("model_name"))
                                .and_then(|v| v.as_str())
                            {
                                let short = model_name.rsplit('/').next().unwrap_or(model_name);
                                badges.push(SummaryBadge {
                                    key: "model".to_string(),
                                    value: truncate_str(short, 26),
                                    tone: "accent".to_string(),
                                });
                            }
                        }
                        if badges.len() < 4 && !badges.iter().any(|b| b.key == "harness") {
                            if let Some(harness_name) = sub
                                .get("harness")
                                .and_then(|h| h.get("harness_name"))
                                .and_then(|v| v.as_str())
                            {
                                badges.push(SummaryBadge {
                                    key: "harness".to_string(),
                                    value: truncate_str(harness_name, 20),
                                    tone: "neutral".to_string(),
                                });
                            }
                        }
                    }
                }
            }
            push_media_badges(&mut badges, raw);
            let preview = extract_preview_from_obj(&obj);
            RecordSummary {
                position,
                index,
                byte_size,
                preview,
                badges,
                schema_hint,
            }
        }
        Ok(Value::Array(arr)) => RecordSummary {
            position,
            index,
            byte_size,
            preview: format!("[Array with {} items]", arr.len()),
            badges: vec![],
            schema_hint: "CONV".to_string(),
        },
        Ok(other) => RecordSummary {
            position,
            index,
            byte_size,
            preview: truncate_str(&other.to_string(), 110),
            badges: vec![],
            schema_hint: "JSON".to_string(),
        },
        Err(_) => summarize_truncated_fallback(position, index, raw),
    }
}
