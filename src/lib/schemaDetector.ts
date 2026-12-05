import { estimateTokens, parseSystemReminders, parseThinkTags } from "./thinkParser";
import {
  classifyMediaRef,
  extractMediaFromField,
  linkGroundingOverlaysAcrossTurns,
} from "./mediaExtractor";
import type {
  AnalysisFinding,
  BadgeTone,
  DetectedRecord,
  MediaAttachment,
  MetadataBadge,
  NormalizedMessage,
  NormalizedRole,
  StepMetric,
  ToolCallItem,
  ToolDefinition,
  ToolResultItem,
} from "../types";

const CONVERSATION_KEYS = [
  "messages",
  "conversations",
  "conversation",
  "trajectory",
  "turns",
  "history",
  "chat",
  "dialogue",
  "steps",
] as const;

const METADATA_KEYS = [
  "id",
  "task_id",
  "instance_id",
  "sample_id",
  "category",
  "reward",
  "score",
  "step",
  "status",
  "correct",
  "label",
  "model",
  "project",
  "schema_version",
  "finish_reason",
  "stop_reason",
  "success",
  "passed",
  "is_correct",
  "cost_usd",
  "total_cost_usd",
  "duration_ms",
];

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Handles Parquet stringified JSON columns seamlessly.
 */
export function maybeParseJson(val: unknown): unknown {
  if (typeof val !== "string") return val;
  const trimmed = val.trim();
  if (
    (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
    (trimmed.startsWith("{") && trimmed.endsWith("}"))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return val;
    }
  }
  return val;
}

function normalizeRole(raw: string): NormalizedRole {
  const r = raw.toLowerCase().trim();
  if (r === "system" || r === "developer") return "system";
  if (r === "user" || r === "human" || r === "prompt") return "user";
  if (r === "assistant" || r === "gpt" || r === "model" || r === "bot" || r === "ai") {
    return "assistant";
  }
  if (r === "tool" || r === "function" || r === "tool_result") return "tool";
  if (r === "thought" || r === "thinking" || r === "reasoning") return "thought";
  if (r === "observation" || r === "env" || r === "environment") return "observation";
  if (r === "result") return "result";
  return "other";
}

function computeTone(key: string, val: unknown): BadgeTone {
  const kl = key.toLowerCase();
  if (typeof val === "number") {
    if (kl.includes("reward") || kl.includes("score")) {
      if (val >= 0.7) return "success";
      if (val <= 0) return "danger";
      return "warning";
    }
    return "neutral";
  }
  if (typeof val === "boolean") {
    if (kl === "success" || kl === "passed" || kl === "is_correct" || kl === "correct") {
      return val ? "success" : "danger";
    }
    if (kl === "is_error" || kl === "error") {
      return val ? "danger" : "success";
    }
    return "neutral";
  }
  if (typeof val === "string") {
    const sl = val.toLowerCase();
    if (["pass", "passed", "success", "completed", "ok", "true"].includes(sl)) {
      return "success";
    }
    if (["fail", "failed", "error", "timeout", "rejected", "false"].includes(sl)) {
      return "danger";
    }
    if (["id", "task_id", "instance_id", "sample_id", "step", "model"].includes(kl)) {
      return "accent";
    }
  }
  return "neutral";
}

export function extractMetadataBadges(obj: Record<string, unknown>): MetadataBadge[] {
  const badges: MetadataBadge[] = [];
  const seen = new Set<string>();

  const pushIfScalar = (k: string, v: unknown) => {
    if (seen.has(k)) return;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      const str = typeof v === "string" && v.length > 48 ? v.slice(0, 48) + "…" : String(v);
      badges.push({ key: k, value: str, tone: computeTone(k, v) });
      seen.add(k);
    }
  };

  for (const key of METADATA_KEYS) {
    if (key in obj) {
      pushIfScalar(key, obj[key]);
    }
  }

  for (const container of ["metadata", "meta", "metrics", "eval"]) {
    const sub = maybeParseJson(obj[container]);
    if (isPlainObject(sub)) {
      for (const key of METADATA_KEYS) {
        if (key in sub) {
          pushIfScalar(key, sub[key]);
        }
      }
      if (!seen.has("model") && isPlainObject(sub.model) && typeof sub.model.model_name === "string") {
        const full = sub.model.model_name;
        const short = full.includes("/") ? full.split("/").pop() ?? full : full;
        badges.push({ key: "model", value: short, tone: "accent" });
        seen.add("model");
      }
      if (!seen.has("harness") && isPlainObject(sub.harness) && typeof sub.harness.harness_name === "string") {
        badges.push({ key: "harness", value: sub.harness.harness_name, tone: "neutral" });
        seen.add("harness");
      }
      if (!seen.has("format") && typeof sub.format === "string") {
        badges.push({ key: "format", value: sub.format, tone: "neutral" });
        seen.add("format");
      }
    }
  }

  return badges;
}

function parseToolArguments(raw: unknown): { args: unknown; rawStr?: string } {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    try {
      return { args: JSON.parse(trimmed), rawStr: trimmed };
    } catch {
      return { args: raw, rawStr: raw };
    }
  }
  return { args: raw };
}

function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (content === null || content === undefined) return "";
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === "string") return item;
        if (isPlainObject(item)) {
          if (typeof item.text === "string") return item.text;
          if (typeof item.content === "string") return item.content;
        }
        return JSON.stringify(item, null, 2);
      })
      .filter(Boolean)
      .join("\n");
  }
  return JSON.stringify(content, null, 2);
}

function looksLikeErrorText(text: string): boolean {
  if (!text) return false;
  return (
    /Traceback \(most recent call last\)/i.test(text) ||
    /\b(Error|Exception|FATAL|PANIC|Command failed)\b/.test(text) ||
    /exit[_\s]?code[:\s]+[1-9]\d*/i.test(text)
  );
}

function extractMediaBlock(
  block: Record<string, unknown>,
  id: string
): MediaAttachment | null {
  const bType = String(block.type ?? "").toLowerCase();
  if (bType === "image_url") {
    return classifyMediaRef(block.image_url ?? block.url, id, "image");
  }
  if (bType === "image") {
    if (isPlainObject(block.source) && typeof block.source.data === "string") {
      const mime = String(block.source.media_type ?? "image/png");
      return {
        id,
        kind: "image",
        sourceType: "data_uri",
        src: `data:${mime};base64,${block.source.data}`,
        rawRef: "(anthropic base64 image)",
        mimeType: mime,
        label: "embedded image",
        overlays: [],
      };
    }
    return classifyMediaRef(block.image ?? block.url ?? block.path ?? block.source, id, "image");
  }
  if (bType === "video_url" || bType === "video") {
    return classifyMediaRef(block.video_url ?? block.video ?? block.url ?? block.path, id, "video");
  }
  if (bType === "input_audio" || bType === "audio") {
    const audioObj = isPlainObject(block.input_audio) ? block.input_audio : block;
    if (typeof audioObj.data === "string") {
      const fmt = String(audioObj.format ?? "wav").toLowerCase();
      const mime = fmt === "mp3" ? "audio/mpeg" : `audio/${fmt}`;
      return {
        id,
        kind: "audio",
        sourceType: "data_uri",
        src: `data:${mime};base64,${audioObj.data}`,
        rawRef: "(embedded audio)",
        mimeType: mime,
        label: `audio (${fmt})`,
        overlays: [],
      };
    }
    return classifyMediaRef(block.audio ?? block.url ?? block.path, id, "audio");
  }
  return null;
}

function extractTurnOwnMedia(rawItem: Record<string, unknown>, idx: number): MediaAttachment[] {
  const out: MediaAttachment[] = [];
  const imgKeys = ["image", "images", "screenshot", "screenshots", "frame", "frames"];
  for (const k of imgKeys) {
    if (k in rawItem) {
      out.push(...extractMediaFromField(rawItem[k], `turn-${idx}-${k}`, "image"));
    }
  }
  for (const k of ["video", "videos"]) {
    if (k in rawItem) {
      out.push(...extractMediaFromField(rawItem[k], `turn-${idx}-${k}`, "video"));
    }
  }
  for (const k of ["audio", "audios"]) {
    if (k in rawItem) {
      out.push(...extractMediaFromField(rawItem[k], `turn-${idx}-${k}`, "audio"));
    }
  }
  return out;
}

function normalizeMessageItem(
  rawItem: unknown,
  idx: number
): { msg: NormalizedMessage; formatHint: "openai" | "sharegpt" | "anthropic" | "rl_steps" | "generic_turns" } {
  if (typeof rawItem === "string") {
    const parsed = parseThinkTags(rawItem);
    return {
      msg: {
        id: `m-${idx}`,
        role: "other",
        rawRole: "text",
        thinkingBlocks: parsed.thinkingBlocks,
        content: parsed.cleanContent,
        toolCalls: [],
        toolResults: [],
        tokens: estimateTokens(rawItem),
        media: [],
      },
      formatHint: "generic_turns",
    };
  }

  if (!isPlainObject(rawItem)) {
    const s = JSON.stringify(rawItem, null, 2);
    return {
      msg: {
        id: `m-${idx}`,
        role: "other",
        rawRole: "value",
        thinkingBlocks: [],
        content: s,
        toolCalls: [],
        toolResults: [],
        tokens: estimateTokens(s),
        media: [],
      },
      formatHint: "generic_turns",
    };
  }

  // RL step format: { thought?, action?, observation?, reward? } without standard role/from
  if (
    !("role" in rawItem) &&
    !("from" in rawItem) &&
    ("thought" in rawItem || "action" in rawItem || "observation" in rawItem)
  ) {
    const thinkingBlocks: string[] = [];
    if (typeof rawItem.thought === "string" && rawItem.thought.trim()) {
      thinkingBlocks.push(rawItem.thought.trim());
    }
    const toolCalls: ToolCallItem[] = [];
    if (rawItem.action !== undefined) {
      const act = rawItem.action;
      if (isPlainObject(act)) {
        const name = String(act.name ?? act.tool ?? act.type ?? "action");
        const parsed = parseToolArguments(act.arguments ?? act.args ?? act.input ?? act);
        toolCalls.push({ name, arguments: parsed.args, rawArguments: parsed.rawStr });
      } else {
        toolCalls.push({ name: "action", arguments: act, rawArguments: String(act) });
      }
    }
    const toolResults: ToolResultItem[] = [];
    const media = extractTurnOwnMedia(rawItem, idx);
    if (rawItem.observation !== undefined) {
      if (isPlainObject(rawItem.observation)) {
        media.push(...extractTurnOwnMedia(rawItem.observation, idx));
      }
      const obsStr = contentToText(rawItem.observation);
      toolResults.push({
        name: "observation",
        content: obsStr,
        isError: Boolean(rawItem.is_error) || looksLikeErrorText(obsStr),
      });
    }
    const body = typeof rawItem.content === "string" ? rawItem.content : "";
    const totalStr =
      thinkingBlocks.join("\n") +
      body +
      toolCalls.map((t) => JSON.stringify(t.arguments)).join("") +
      toolResults.map((r) => r.content).join("");

    return {
      msg: {
        id: `m-${idx}`,
        role: "assistant",
        rawRole: `step ${rawItem.step ?? idx + 1}`,
        thinkingBlocks,
        content: body,
        toolCalls,
        toolResults,
        reward:
          typeof rawItem.reward === "number" || typeof rawItem.reward === "string"
            ? rawItem.reward
            : undefined,
        tokens: estimateTokens(totalStr),
        media,
      },
      formatHint: "rl_steps",
    };
  }

  const isShareGpt = "from" in rawItem && !("role" in rawItem);
  const rawRole = String(rawItem.role ?? rawItem.from ?? rawItem.speaker ?? "message");
  const role = normalizeRole(rawRole);
  const name = typeof rawItem.name === "string" ? rawItem.name : undefined;

  const thinkingBlocks: string[] = [];
  const systemReminders: string[] = [];
  const textParts: string[] = [];
  const toolCalls: ToolCallItem[] = [];
  const toolResults: ToolResultItem[] = [];
  const media: MediaAttachment[] = extractTurnOwnMedia(rawItem, idx);
  let mediaSeq = media.length;
  let formatHint: "openai" | "sharegpt" | "anthropic" | "rl_steps" | "generic_turns" = isShareGpt
    ? "sharegpt"
    : "openai";

  // Dedicated reasoning fields (DeepSeek / OpenAI o1/o3 / Qwen)
  for (const rKey of ["reasoning_content", "reasoning", "thought", "thinking"]) {
    const rv = rawItem[rKey];
    if (typeof rv === "string" && rv.trim()) {
      thinkingBlocks.push(rv.trim());
    }
  }

  const rawContent = rawItem.content ?? rawItem.value ?? rawItem.text ?? "";
  if (Array.isArray(rawContent)) {
    formatHint = "anthropic";
    for (const block of rawContent) {
      if (typeof block === "string") {
        const parsed = parseThinkTags(block);
        thinkingBlocks.push(...parsed.thinkingBlocks);
        const rem = parseSystemReminders(parsed.cleanContent);
        systemReminders.push(...rem.reminders);
        if (rem.cleanContent) textParts.push(rem.cleanContent);
        continue;
      }
      if (!isPlainObject(block)) continue;
      const bType = String(block.type ?? "").toLowerCase();
      if (bType === "thinking" || bType === "reasoning") {
        const t = String(block.thinking ?? block.text ?? block.content ?? "").trim();
        if (t) thinkingBlocks.push(t);
      } else if (bType === "tool_use" || bType === "function_call") {
        const parsed = parseToolArguments(block.input ?? block.arguments ?? {});
        toolCalls.push({
          id: typeof block.id === "string" ? block.id : undefined,
          name: String(block.name ?? "tool_use"),
          arguments: parsed.args,
          rawArguments: parsed.rawStr,
        });
      } else if (bType === "tool_result") {
        const innerContent = block.content ?? block.output ?? "";
        let resText = "";
        if (Array.isArray(innerContent)) {
          const textSub: string[] = [];
          for (const sub of innerContent) {
            if (isPlainObject(sub)) {
              const med = extractMediaBlock(sub, `turn-${idx}-tr-${mediaSeq}`);
              if (med) {
                mediaSeq++;
                media.push(med);
                continue;
              }
              if (typeof sub.text === "string") {
                textSub.push(sub.text);
                continue;
              }
            }
            if (typeof sub === "string") textSub.push(sub);
            else textSub.push(JSON.stringify(sub, null, 2));
          }
          resText = textSub.join("\n");
        } else {
          resText = contentToText(innerContent);
        }
        const rem = parseSystemReminders(resText);
        systemReminders.push(...rem.reminders);
        toolResults.push({
          toolUseId: typeof block.tool_use_id === "string" ? block.tool_use_id : undefined,
          content: rem.cleanContent,
          isError: Boolean(block.is_error) || looksLikeErrorText(rem.cleanContent),
        });
      } else if (bType === "text" || typeof block.text === "string") {
        const parsed = parseThinkTags(String(block.text ?? ""));
        thinkingBlocks.push(...parsed.thinkingBlocks);
        const rem = parseSystemReminders(parsed.cleanContent);
        systemReminders.push(...rem.reminders);
        if (rem.cleanContent) textParts.push(rem.cleanContent);
      } else {
        const med = extractMediaBlock(block, `turn-${idx}-blk-${mediaSeq}`);
        if (med) {
          mediaSeq++;
          media.push(med);
        } else {
          textParts.push("```json\n" + JSON.stringify(block, null, 2) + "\n```");
        }
      }
    }
  } else {
    const text = contentToText(rawContent);
    if (role === "tool" || role === "observation") {
      const rem = parseSystemReminders(text);
      systemReminders.push(...rem.reminders);
      toolResults.push({
        toolUseId:
          typeof rawItem.tool_call_id === "string" ? rawItem.tool_call_id : undefined,
        name,
        content: rem.cleanContent,
        isError: Boolean(rawItem.is_error) || looksLikeErrorText(rem.cleanContent),
      });
    } else {
      const parsed = parseThinkTags(text);
      thinkingBlocks.push(...parsed.thinkingBlocks);
      const rem = parseSystemReminders(parsed.cleanContent);
      systemReminders.push(...rem.reminders);
      if (rem.cleanContent) textParts.push(rem.cleanContent);
    }
  }

  // OpenAI tool_calls & legacy function_call
  const rawToolCalls = maybeParseJson(rawItem.tool_calls);
  if (Array.isArray(rawToolCalls)) {
    for (const tc of rawToolCalls) {
      if (!isPlainObject(tc)) continue;
      const fn = isPlainObject(tc.function) ? tc.function : tc;
      const parsed = parseToolArguments(fn.arguments ?? tc.arguments ?? tc.input ?? {});
      toolCalls.push({
        id: typeof tc.id === "string" ? tc.id : undefined,
        name: String(fn.name ?? tc.name ?? "tool_call"),
        arguments: parsed.args,
        rawArguments: parsed.rawStr,
      });
    }
  }
  if (isPlainObject(rawItem.function_call)) {
    const fc = rawItem.function_call;
    const parsed = parseToolArguments(fc.arguments ?? {});
    toolCalls.push({
      name: String(fc.name ?? "function_call"),
      arguments: parsed.args,
      rawArguments: parsed.rawStr,
    });
  }

  const content = textParts.join("\n\n").trim();
  const tokenText =
    thinkingBlocks.join("\n") +
    content +
    toolCalls.map((t) => t.name + JSON.stringify(t.arguments)).join("") +
    toolResults.map((r) => r.content).join("");

  return {
    msg: {
      id: typeof rawItem.id === "string" ? rawItem.id : `m-${idx}`,
      role,
      rawRole,
      name,
      thinkingBlocks,
      systemReminders: systemReminders.length > 0 ? systemReminders : undefined,
      content,
      toolCalls,
      toolResults,
      isError: Boolean(rawItem.is_error) || toolResults.some((r) => r.isError),
      loss:
        typeof rawItem.loss === "number" || typeof rawItem.loss === "boolean"
          ? rawItem.loss
          : undefined,
      timestamp: typeof rawItem.timestamp === "string" ? rawItem.timestamp : undefined,
      tokens: estimateTokens(tokenText),
      media,
    },
    formatHint,
  };
}

function normalizeMessageList(
  items: unknown[]
): {
  messages: NormalizedMessage[];
  sourceFormat: "openai" | "sharegpt" | "anthropic" | "rl_steps" | "generic_turns";
  toolCallCount: number;
  totalTokens: number;
} {
  let sourceFormat: "openai" | "sharegpt" | "anthropic" | "rl_steps" | "generic_turns" = "openai";
  const messages: NormalizedMessage[] = [];
  let toolCallCount = 0;
  let totalTokens = 0;

  for (let i = 0; i < items.length; i++) {
    const { msg, formatHint } = normalizeMessageItem(items[i], i);
    if (i === 0 || formatHint === "anthropic" || formatHint === "rl_steps") {
      sourceFormat = formatHint;
    }
    toolCallCount += msg.toolCalls.length;
    totalTokens += msg.tokens;
    messages.push(msg);
  }

  return { messages, sourceFormat, toolCallCount, totalTokens };
}

function buildExtraFields(
  obj: Record<string, unknown>,
  consumedKeys: Set<string>
): Record<string, unknown> {
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!consumedKeys.has(k)) {
      extra[k] = v;
    }
  }
  return extra;
}

function distributeTopLevelMedia(
  topObj: Record<string, unknown>,
  messages: NormalizedMessage[]
): void {
  const topImages = [
    ...extractMediaFromField(topObj.image, "top-img", "image"),
    ...extractMediaFromField(topObj.images, "top-imgs", "image"),
    ...extractMediaFromField(topObj.screenshot, "top-ss", "image"),
    ...extractMediaFromField(topObj.screenshots, "top-sss", "image"),
  ];
  const topVideos = [
    ...extractMediaFromField(topObj.video, "top-vid", "video"),
    ...extractMediaFromField(topObj.videos, "top-vids", "video"),
  ];
  const topAudios = [
    ...extractMediaFromField(topObj.audio, "top-aud", "audio"),
    ...extractMediaFromField(topObj.audios, "top-auds", "audio"),
  ];

  const assignByPlaceholder = (items: MediaAttachment[], tagRe: RegExp) => {
    if (items.length === 0 || messages.length === 0) return;
    let cursor = 0;
    for (const msg of messages) {
      if (cursor >= items.length) break;
      const matches = msg.content.match(tagRe);
      if (matches && matches.length > 0) {
        for (let k = 0; k < matches.length && cursor < items.length; k++) {
          msg.media.push(items[cursor++]);
        }
      }
    }
    if (cursor < items.length) {
      const target = messages.find((m) => m.role === "user") ?? messages[0];
      while (cursor < items.length) {
        target.media.push(items[cursor++]);
      }
    }
  };

  assignByPlaceholder(topImages, /<image\b[^>]*>/gi);
  assignByPlaceholder(topVideos, /<video\b[^>]*>/gi);
  assignByPlaceholder(topAudios, /<audio\b[^>]*>/gi);
}

function parseToolDefsList(raw: unknown): ToolDefinition[] | undefined {
  const parsed = maybeParseJson(raw);
  if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
  return parsed
    .filter(isPlainObject)
    .map((t) => {
      const fn = isPlainObject(t.function) ? t.function : t;
      return {
        name: String(fn.name ?? "tool"),
        description: typeof fn.description === "string" ? fn.description : undefined,
        parameters: fn.parameters ?? fn.input_schema,
      };
    });
}

function parseStepMetric(raw: unknown): StepMetric | undefined {
  if (!isPlainObject(raw)) return undefined;
  const num = (...keys: string[]): number | undefined => {
    for (const k of keys) {
      if (typeof raw[k] === "number" && Number.isFinite(raw[k] as number)) {
        return raw[k] as number;
      }
    }
    return undefined;
  };
  const str = (...keys: string[]): string | undefined => {
    for (const k of keys) {
      if (typeof raw[k] === "string" && (raw[k] as string).trim()) {
        return raw[k] as string;
      }
    }
    return undefined;
  };
  const metric: StepMetric = {
    promptTokens: num("prompt_tokens", "promptTokens", "input_tokens"),
    completionTokens: num("completion_tokens", "completionTokens", "output_tokens"),
    llmInferMs: num("llm_infer_ms", "llmInferMs", "llm_time_ms") ?? null,
    envActionMs: num("env_action_ms", "envActionMs", "env_time_ms") ?? null,
    stopReason: str("stop_reason", "stopReason", "finish_reason") ?? null,
  };
  if (
    metric.promptTokens === undefined &&
    metric.completionTokens === undefined &&
    metric.llmInferMs === null &&
    metric.envActionMs === null &&
    metric.stopReason === null
  ) {
    return undefined;
  }
  return metric;
}

function detectActfConversation(
  value: Record<string, unknown>,
  baseBadges: MetadataBadge[],
  selectedAttemptKey?: string
): DetectedRecord | null {
  let attemptKeys: string[] | undefined;
  let attemptObj: Record<string, unknown> | null = null;
  let steps: unknown[] | null = null;

  if (isPlainObject(value.attempts)) {
    const validKeys = Object.keys(value.attempts)
      .filter((k) => {
        const entry = (value.attempts as Record<string, unknown>)[k];
        return (
          isPlainObject(entry) &&
          isPlainObject(entry.trajectory) &&
          Array.isArray(entry.trajectory.steps)
        );
      })
      .sort((a, b) => Number(a) - Number(b));

    if (validKeys.length > 0) {
      attemptKeys = validKeys;
      const chosenKey =
        selectedAttemptKey && validKeys.includes(selectedAttemptKey)
          ? selectedAttemptKey
          : validKeys[0];
      const entry = (value.attempts as Record<string, unknown>)[chosenKey];
      if (isPlainObject(entry) && isPlainObject(entry.trajectory) && Array.isArray(entry.trajectory.steps)) {
        attemptObj = entry;
        steps = entry.trajectory.steps;
      }
    }
  } else if (value.schema_version === "ACTF_v1.0" && Array.isArray(value.steps)) {
    steps = value.steps;
  }

  if (!steps) return null;

  const badges = [...baseBadges];
  const seenKeys = new Set(badges.map((b) => b.key));
  const pushBadge = (key: string, val: unknown) => {
    if (seenKeys.has(key)) return;
    if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
      const str = typeof val === "string" && val.length > 48 ? val.slice(0, 48) + "…" : String(val);
      badges.push({ key, value: str, tone: computeTone(key, val) });
      seenKeys.add(key);
    }
  };

  if (attemptObj) {
    for (const k of ["status", "score", "correct", "model"]) {
      if (k in attemptObj) pushBadge(k, attemptObj[k]);
    }
    if (!seenKeys.has("model") && isPlainObject(attemptObj.meta)) {
      const mName = attemptObj.meta.model_name ?? attemptObj.meta.model;
      if (typeof mName === "string") {
        const short = mName.includes("/") ? mName.split("/").pop() ?? mName : mName;
        pushBadge("model", short);
      }
    }
    if (isPlainObject(attemptObj.trajectory) && typeof attemptObj.trajectory.schema_version === "string") {
      pushBadge("schema", attemptObj.trajectory.schema_version);
    }
  }

  const messages: NormalizedMessage[] = [];
  let totalTokens = 0;
  let toolCallCount = 0;
  let lastSystemPrompt = "";
  let tools: ToolDefinition[] | undefined = parseToolDefsList(value.tools);

  for (let idx = 0; idx < steps.length; idx++) {
    const step = steps[idx];
    if (!isPlainObject(step)) continue;

    if (!tools && step.tools !== undefined) {
      tools = parseToolDefsList(step.tools);
    }

    if (typeof step.system_prompt === "string" && step.system_prompt.trim()) {
      if (step.system_prompt !== lastSystemPrompt) {
        lastSystemPrompt = step.system_prompt;
        const parsedSys = parseSystemReminders(step.system_prompt);
        const sysTokens = estimateTokens(step.system_prompt);
        messages.push({
          id: `actf-sys-${idx}`,
          role: "system",
          rawRole: "system_prompt",
          thinkingBlocks: [],
          systemReminders:
            parsedSys.reminders.length > 0 ? parsedSys.reminders : undefined,
          content: parsedSys.cleanContent,
          toolCalls: [],
          toolResults: [],
          timestamp: typeof step.started_at === "string" ? step.started_at : undefined,
          tokens: sysTokens,
          media: [],
        });
        totalTokens += sysTokens;
      }
    }

    if (step.user_content !== undefined && step.user_content !== null) {
      const userMedia: MediaAttachment[] = [];
      let userText = "";
      if (Array.isArray(step.user_content)) {
        const txtParts: string[] = [];
        step.user_content.forEach((blk, bIdx) => {
          if (typeof blk === "string") txtParts.push(blk);
          else if (isPlainObject(blk)) {
            const med = extractMediaBlock(blk, `actf-u-${idx}-${bIdx}`);
            if (med) userMedia.push(med);
            else if (typeof blk.text === "string") txtParts.push(blk.text);
            else if (typeof blk.content === "string") txtParts.push(blk.content);
          }
        });
        userText = txtParts.join("\n");
      } else {
        userText = contentToText(step.user_content);
      }
      if (userText.trim() || userMedia.length > 0) {
        const rem = parseSystemReminders(userText);
        const think = parseThinkTags(rem.cleanContent);
        const tok = estimateTokens(userText);
        messages.push({
          id: `actf-user-${idx}`,
          role: "user",
          rawRole: "user",
          thinkingBlocks: think.thinkingBlocks,
          systemReminders: rem.reminders.length > 0 ? rem.reminders : undefined,
          content: think.cleanContent,
          toolCalls: [],
          toolResults: [],
          timestamp: typeof step.started_at === "string" ? step.started_at : undefined,
          tokens: tok,
          media: userMedia,
        });
        totalTokens += tok;
      }
    }

    const metric = parseStepMetric(step.metric);

    if (step.assistant_content !== undefined && step.assistant_content !== null) {
      const thinkingBlocks: string[] = [];
      const systemReminders: string[] = [];
      const toolCalls: ToolCallItem[] = [];
      const media: MediaAttachment[] = [];
      let rawText = "";

      if (typeof step.assistant_content === "string") {
        rawText = step.assistant_content;
      } else if (isPlainObject(step.assistant_content)) {
        const ac = step.assistant_content;
        if (typeof ac.reasoning_content === "string" && ac.reasoning_content.trim()) {
          thinkingBlocks.push(ac.reasoning_content.trim());
        }
        if (typeof ac.reasoning === "string" && ac.reasoning.trim()) {
          thinkingBlocks.push(ac.reasoning.trim());
        }
        if (Array.isArray(ac.content)) {
          const parts: string[] = [];
          ac.content.forEach((blk, bIdx) => {
            if (typeof blk === "string") parts.push(blk);
            else if (isPlainObject(blk)) {
              const med = extractMediaBlock(blk, `actf-a-${idx}-${bIdx}`);
              if (med) media.push(med);
              else if (typeof blk.thinking === "string") thinkingBlocks.push(blk.thinking);
              else if (typeof blk.text === "string") parts.push(blk.text);
            }
          });
          rawText = parts.join("\n");
        } else if (ac.content !== undefined && ac.content !== null) {
          rawText = contentToText(ac.content);
        }

        const rawCalls = maybeParseJson(ac.tool_calls);
        if (Array.isArray(rawCalls)) {
          for (const tc of rawCalls) {
            if (!isPlainObject(tc)) continue;
            if (isPlainObject(tc.function)) {
              const parsed = parseToolArguments(tc.function.arguments);
              toolCalls.push({
                id: typeof tc.id === "string" ? tc.id : undefined,
                name: String(tc.function.name ?? "tool"),
                arguments: parsed.args,
                rawArguments: parsed.rawStr,
              });
            } else {
              const parsed = parseToolArguments(tc.arguments ?? tc.input ?? tc.args ?? {});
              toolCalls.push({
                id: typeof tc.id === "string" ? tc.id : undefined,
                name: String(tc.name ?? "tool"),
                arguments: parsed.args,
                rawArguments: parsed.rawStr,
              });
            }
          }
        }
      }

      const rem = parseSystemReminders(rawText);
      systemReminders.push(...rem.reminders);
      const think = parseThinkTags(rem.cleanContent);
      thinkingBlocks.push(...think.thinkingBlocks);
      const cleanContent = think.cleanContent;

      const isEmptyHeartbeat =
        !cleanContent.trim() &&
        thinkingBlocks.length === 0 &&
        systemReminders.length === 0 &&
        toolCalls.length === 0 &&
        media.length === 0;

      if (!isEmptyHeartbeat) {
        const tok =
          (metric?.completionTokens ?? 0) > 0
            ? metric!.completionTokens!
            : estimateTokens(
                cleanContent +
                  thinkingBlocks.join("\n") +
                  toolCalls.map((c) => JSON.stringify(c.arguments)).join("\n")
              );
        toolCallCount += toolCalls.length;
        totalTokens += tok;
        messages.push({
          id: `actf-asst-${idx}`,
          role: "assistant",
          rawRole: "assistant",
          thinkingBlocks,
          systemReminders: systemReminders.length > 0 ? systemReminders : undefined,
          content: cleanContent,
          toolCalls,
          toolResults: [],
          timestamp: typeof step.finished_at === "string" ? step.finished_at : undefined,
          tokens: tok,
          metric,
          media,
        });
      }
    }

    if (step.observation !== undefined && step.observation !== null) {
      const toolResults: ToolResultItem[] = [];
      const obsMedia: MediaAttachment[] = [];

      if (Array.isArray(step.observation)) {
        step.observation.forEach((obs, oIdx) => {
          if (typeof obs === "string") {
            if (obs.trim()) {
              toolResults.push({
                name: "observation",
                content: obs,
                isError: looksLikeErrorText(obs),
              });
            }
          } else if (isPlainObject(obs)) {
            if (Array.isArray(obs.content)) {
              const parts: string[] = [];
              obs.content.forEach((blk, bIdx) => {
                if (typeof blk === "string") parts.push(blk);
                else if (isPlainObject(blk)) {
                  const med = extractMediaBlock(blk, `actf-o-${idx}-${oIdx}-${bIdx}`);
                  if (med) obsMedia.push(med);
                  else if (typeof blk.text === "string") parts.push(blk.text);
                }
              });
              const txt = parts.join("\n");
              if (txt || obsMedia.length === 0) {
                toolResults.push({
                  toolUseId:
                    typeof obs.tool_use_id === "string"
                      ? obs.tool_use_id
                      : typeof obs.tool_call_id === "string"
                        ? obs.tool_call_id
                        : undefined,
                  name:
                    typeof obs.name === "string"
                      ? obs.name
                      : typeof obs.tool_name === "string"
                        ? obs.tool_name
                        : "observation",
                  content: txt,
                  isError:
                    Boolean(obs.is_error ?? obs.isError) || looksLikeErrorText(txt),
                });
              }
            } else {
              const txt = contentToText(obs.content ?? obs.output ?? obs);
              toolResults.push({
                toolUseId:
                  typeof obs.tool_use_id === "string"
                    ? obs.tool_use_id
                    : typeof obs.tool_call_id === "string"
                      ? obs.tool_call_id
                      : undefined,
                name:
                  typeof obs.name === "string"
                    ? obs.name
                    : typeof obs.tool_name === "string"
                      ? obs.tool_name
                      : "observation",
                content: txt,
                isError: Boolean(obs.is_error ?? obs.isError) || looksLikeErrorText(txt),
              });
            }
          }
        });
      } else if (typeof step.observation === "string") {
        if (step.observation.trim()) {
          toolResults.push({
            name: "observation",
            content: step.observation,
            isError: looksLikeErrorText(step.observation),
          });
        }
      } else if (isPlainObject(step.observation)) {
        const txt = contentToText(step.observation);
        if (txt.trim()) {
          toolResults.push({
            name: "observation",
            content: txt,
            isError: looksLikeErrorText(txt),
          });
        }
      }

      if (toolResults.length > 0 || obsMedia.length > 0) {
        const tok = estimateTokens(toolResults.map((r) => r.content).join("\n"));
        totalTokens += tok;
        messages.push({
          id: `actf-obs-${idx}`,
          role: "observation",
          rawRole: `step ${step.step_id ?? idx + 1}`,
          thinkingBlocks: [],
          content: "",
          toolCalls: [],
          toolResults,
          tokens: tok,
          metric:
            metric && metric.envActionMs != null
              ? { envActionMs: metric.envActionMs }
              : undefined,
          media: obsMedia,
        });
      }
    }
  }

  let verifierOutput: string | undefined;
  if (attemptObj && isPlainObject(attemptObj.extra)) {
    const extraObj = attemptObj.extra;
    const rawEval =
      isPlainObject(extraObj.eval_raw_data) &&
      extraObj.eval_raw_data.testcase_output !== undefined
        ? extraObj.eval_raw_data.testcase_output
        : extraObj.testcase_output;
    if (typeof rawEval === "string" && rawEval.trim()) {
      verifierOutput = rawEval;
    } else if (rawEval !== undefined && rawEval !== null) {
      verifierOutput = JSON.stringify(rawEval, null, 2);
    }
  }
  if (!verifierOutput) {
    const errText =
      typeof attemptObj?.error === "string" && attemptObj.error.trim()
        ? attemptObj.error.trim()
        : typeof value.error === "string" && value.error.trim()
          ? value.error.trim()
          : "";
    const hm =
      attemptObj &&
      isPlainObject(attemptObj.extra) &&
      isPlainObject(attemptObj.extra.harness_metrics)
        ? attemptObj.extra.harness_metrics
        : undefined;
    const parts: string[] = [];
    if (errText) parts.push(`error: ${errText}`);
    if (hm) {
      if (hm.exit_code !== undefined) parts.push(`exit_code: ${String(hm.exit_code)}`);
      if (typeof hm.stderr === "string" && hm.stderr.trim()) {
        parts.push(`stderr: ${hm.stderr.trim()}`);
      }
      if (typeof hm.stdout === "string" && hm.stdout.trim()) {
        parts.push(`stdout: ${hm.stdout.trim()}`);
      }
    }
    if (parts.length > 0) {
      verifierOutput = parts.join("\n");
    }
  }

  if (messages.length === 0 && verifierOutput) {
    const errMsg = `[ACTF run aborted before first step]\n${verifierOutput}`;
    const tok = estimateTokens(errMsg);
    totalTokens += tok;
    messages.push({
      id: "actf-run-error",
      role: "system",
      rawRole: "run_error",
      thinkingBlocks: [],
      content: errMsg,
      toolCalls: [],
      toolResults: [],
      tokens: tok,
      media: [],
    });
  }

  const analysisFindings: AnalysisFinding[] = [];
  if (attemptObj && attemptObj.analysis_result !== undefined) {
    const ar = maybeParseJson(attemptObj.analysis_result);
    if (isPlainObject(ar)) {
      for (const [analyzer, rawFinding] of Object.entries(ar)) {
        if (isPlainObject(rawFinding) && rawFinding.is_badcase === true) {
          analysisFindings.push({
            analyzer,
            score: typeof rawFinding.score === "number" ? rawFinding.score : undefined,
            summary:
              typeof rawFinding.summary === "string"
                ? rawFinding.summary
                : typeof rawFinding.reason === "string"
                  ? rawFinding.reason
                  : undefined,
          });
        }
      }
    } else if (Array.isArray(ar)) {
      for (const item of ar) {
        if (isPlainObject(item) && item.is_badcase === true) {
          analysisFindings.push({
            analyzer: String(item.analyzer ?? item.name ?? "analyzer"),
            score: typeof item.score === "number" ? item.score : undefined,
            summary:
              typeof item.summary === "string"
                ? item.summary
                : typeof item.reason === "string"
                  ? item.reason
                  : undefined,
          });
        }
      }
    }
  }

  const allMedia = linkGroundingOverlaysAcrossTurns(messages);
  const consumed = new Set<string>(["attempts", "steps", "tools"]);
  const extraTarget = attemptObj ?? value;

  return {
    kind: "conversation",
    sourceFormat: "actf",
    messages,
    badges,
    tools,
    verifierOutput,
    analysisFindings: analysisFindings.length > 0 ? analysisFindings : undefined,
    attemptKeys,
    extraFields: buildExtraFields(extraTarget, consumed),
    totalTokens,
    toolCallCount,
    allMedia,
  };
}

function detectProxyTraceConversation(
  value: Record<string, unknown>,
  baseBadges: MetadataBadge[]
): DetectedRecord | null {
  if (!Array.isArray(value.turns) || value.turns.length === 0) return null;
  const lastRaw = value.turns[value.turns.length - 1];
  if (!isPlainObject(lastRaw)) return null;
  const rawMsgs = Array.isArray(lastRaw.conversation_messages)
    ? lastRaw.conversation_messages
    : Array.isArray(lastRaw.messages)
      ? lastRaw.messages
      : null;
  if (!rawMsgs || rawMsgs.length === 0) return null;

  const combinedMsgs = [...rawMsgs];
  if (
    !Array.isArray(lastRaw.conversation_messages) &&
    isPlainObject(lastRaw.response)
  ) {
    combinedMsgs.push({
      role: "assistant",
      ...lastRaw.response,
    });
  }

  const norm = normalizeMessageList(combinedMsgs);
  if (
    !norm.messages.some(
      (m) =>
        m.content.trim() ||
        m.thinkingBlocks.length > 0 ||
        m.toolCalls.length > 0 ||
        m.toolResults.length > 0 ||
        m.media.length > 0
    )
  ) {
    return null;
  }

  const badges = [...baseBadges];
  const seen = new Set(badges.map((b) => b.key));
  if (!seen.has("model") && typeof lastRaw.model === "string" && lastRaw.model.trim()) {
    badges.push({ key: "model", value: lastRaw.model, tone: "accent" });
    seen.add("model");
  }
  if (!seen.has("turns")) {
    badges.push({ key: "turns", value: String(value.total_turns ?? value.turns.length), tone: "neutral" });
  }

  const allMedia = linkGroundingOverlaysAcrossTurns(norm.messages);
  const tools = parseToolDefsList(lastRaw.tools ?? value.tools);
  const consumed = new Set(["turns", "tools"]);
  return {
    kind: "conversation",
    sourceFormat: "openai",
    messages: norm.messages,
    badges,
    tools,
    extraFields: buildExtraFields(value, consumed),
    totalTokens: norm.totalTokens,
    toolCallCount: norm.toolCallCount,
    allMedia,
  };
}

function detectAtifConversation(
  value: Record<string, unknown>,
  baseBadges: MetadataBadge[]
): DetectedRecord | null {
  if (
    typeof value.schema_version !== "string" ||
    !value.schema_version.startsWith("ATIF") ||
    !Array.isArray(value.steps)
  ) {
    return null;
  }

  const badges = [...baseBadges];
  const seen = new Set(badges.map((b) => b.key));
  if (isPlainObject(value.agent)) {
    const m = value.agent.model_name;
    if (!seen.has("model") && typeof m === "string" && m.trim()) {
      badges.push({ key: "model", value: m, tone: "accent" });
      seen.add("model");
    }
    const h = value.agent.name;
    if (!seen.has("harness") && typeof h === "string" && h.trim()) {
      badges.push({ key: "harness", value: h, tone: "neutral" });
      seen.add("harness");
    }
  }

  const messages: NormalizedMessage[] = [];
  let totalTokens = 0;
  let toolCallCount = 0;

  value.steps.forEach((stepRaw, idx) => {
    if (!isPlainObject(stepRaw)) return;
    const srcRole = String(stepRaw.source ?? stepRaw.role ?? "assistant").toLowerCase();
    const role: NormalizedRole =
      srcRole === "system"
        ? "system"
        : srcRole === "user" || srcRole === "human"
          ? "user"
          : srcRole === "observation" || srcRole === "tool"
            ? "observation"
            : "assistant";
    const normInput = {
      role,
      content: stepRaw.message ?? stepRaw.content ?? "",
      reasoning_content: stepRaw.reasoning_content,
      tool_calls: stepRaw.tool_calls,
      timestamp: stepRaw.timestamp,
    };
    const { msg } = normalizeMessageItem(normInput, idx);
    msg.id = `atif-${idx}`;
    msg.rawRole = srcRole;
    if (
      msg.content.trim() ||
      msg.thinkingBlocks.length > 0 ||
      msg.toolCalls.length > 0 ||
      msg.toolResults.length > 0 ||
      msg.media.length > 0
    ) {
      messages.push(msg);
      totalTokens += msg.tokens;
      toolCallCount += msg.toolCalls.length;
    }

    if (stepRaw.observation !== undefined && stepRaw.observation !== null) {
      const obsText = contentToText(stepRaw.observation);
      if (obsText.trim()) {
        const obsTok = estimateTokens(obsText);
        totalTokens += obsTok;
        messages.push({
          id: `atif-obs-${idx}`,
          role: "observation",
          rawRole: `step ${stepRaw.step_id ?? idx + 1}`,
          thinkingBlocks: [],
          content: "",
          toolCalls: [],
          toolResults: [{ name: "observation", content: obsText, isError: looksLikeErrorText(obsText) }],
          tokens: obsTok,
          media: [],
        });
      }
    }
  });

  if (messages.length === 0) return null;

  const allMedia = linkGroundingOverlaysAcrossTurns(messages);
  return {
    kind: "conversation",
    sourceFormat: "rl_steps",
    messages,
    badges,
    tools: parseToolDefsList(value.tools),
    extraFields: buildExtraFields(value, new Set(["steps", "tools"])),
    totalTokens,
    toolCallCount,
    allMedia,
  };
}

export function detectRecordSchema(raw: unknown, selectedAttemptKey?: string): DetectedRecord {
  const value = maybeParseJson(raw);

  // Top-level array of message-like objects
  if (Array.isArray(value)) {
    const looksLikeMessages =
      value.length > 0 &&
      isPlainObject(value[0]) &&
      ("role" in value[0] || "from" in value[0] || "content" in value[0] || "thought" in value[0]);
    if (looksLikeMessages) {
      const norm = normalizeMessageList(value);
      const allMedia = linkGroundingOverlaysAcrossTurns(norm.messages);
      return {
        kind: "conversation",
        sourceFormat: norm.sourceFormat,
        messages: norm.messages,
        badges: [],
        extraFields: {},
        totalTokens: norm.totalTokens,
        toolCallCount: norm.toolCallCount,
        allMedia,
      };
    }
    return {
      kind: "generic",
      value,
      badges: [],
      totalTokens: estimateTokens(JSON.stringify(value)),
      allMedia: [],
    };
  }

  if (!isPlainObject(value)) {
    return {
      kind: "generic",
      value,
      badges: [],
      totalTokens: estimateTokens(String(value ?? "")),
      allMedia: [],
    };
  }

  const badges = extractMetadataBadges(value);

  // 0. AgentCompass ACTF_v1.0 Trajectory
  const actf = detectActfConversation(value, badges, selectedAttemptKey);
  if (actf) {
    return actf;
  }

  // 0b. Harbor Proxy Trace (turns[].conversation_messages / messages)
  const proxyTrace = detectProxyTraceConversation(value, badges);
  if (proxyTrace) {
    return proxyTrace;
  }

  // 0c. ATIF v1.x Agent Trajectory Format
  const atif = detectAtifConversation(value, badges);
  if (atif) {
    return atif;
  }

  // 1. DPO Preference Pair
  if ("chosen" in value && "rejected" in value) {
    const chosenVal = maybeParseJson(value.chosen);
    const rejectedVal = maybeParseJson(value.rejected);
    const chosenList = Array.isArray(chosenVal)
      ? normalizeMessageList(chosenVal).messages
      : [normalizeMessageItem({ role: "assistant", content: chosenVal }, 0).msg];
    const rejectedList = Array.isArray(rejectedVal)
      ? normalizeMessageList(rejectedVal).messages
      : [normalizeMessageItem({ role: "assistant", content: rejectedVal }, 0).msg];

    const promptMedia = extractTurnOwnMedia(value, 0);
    const allMedia = [
      ...promptMedia,
      ...linkGroundingOverlaysAcrossTurns(chosenList),
      ...linkGroundingOverlaysAcrossTurns(rejectedList),
    ];

    const prompt =
      typeof value.prompt === "string"
        ? value.prompt
        : typeof value.instruction === "string"
          ? value.instruction
          : typeof value.question === "string"
            ? value.question
            : undefined;
    const system = typeof value.system === "string" ? value.system : undefined;

    const totalTokens =
      estimateTokens(prompt ?? "") +
      estimateTokens(system ?? "") +
      chosenList.reduce((acc, m) => acc + m.tokens, 0) +
      rejectedList.reduce((acc, m) => acc + m.tokens, 0);

    const consumed = new Set([
      "chosen",
      "rejected",
      "prompt",
      "instruction",
      "question",
      "system",
      "image",
      "images",
      "video",
      "audio",
    ]);
    return {
      kind: "dpo",
      prompt,
      system,
      promptMedia,
      chosen: chosenList,
      rejected: rejectedList,
      badges,
      extraFields: buildExtraFields(value, consumed),
      totalTokens,
      allMedia,
    };
  }

  // 2. Claude Code Event
  const evType = typeof value.type === "string" ? value.type : "";
  if (
    ["user", "assistant", "system", "result", "progress", "summary"].includes(evType) &&
    ("message" in value || "sessionId" in value || "toolUseResult" in value || "result" in value)
  ) {
    const msgs: NormalizedMessage[] = [];
    let toolCallCount = 0;
    let totalTokens = 0;
    let model: string | undefined;

    const msgObj = maybeParseJson(value.message);
    if (isPlainObject(msgObj)) {
      if (typeof msgObj.model === "string") model = msgObj.model;
      const { msg } = normalizeMessageItem(msgObj, 0);
      if (evType === "user" && msg.role === "other") msg.role = "user";
      if (evType === "assistant" && msg.role === "other") msg.role = "assistant";
      msgs.push(msg);
      toolCallCount += msg.toolCalls.length;
      totalTokens += msg.tokens;
    } else if (typeof value.result === "string") {
      const parsed = parseThinkTags(value.result);
      const t = estimateTokens(value.result);
      msgs.push({
        id: "cc-result",
        role: "result",
        rawRole: evType,
        thinkingBlocks: parsed.thinkingBlocks,
        content: parsed.cleanContent,
        toolCalls: [],
        toolResults: [],
        isError: Boolean(value.is_error),
        tokens: t,
        media: [],
      });
      totalTokens += t;
    } else if (value.toolUseResult !== undefined) {
      const txt = contentToText(value.toolUseResult);
      const t = estimateTokens(txt);
      msgs.push({
        id: "cc-tool-res",
        role: "tool",
        rawRole: "toolUseResult",
        thinkingBlocks: [],
        content: "",
        toolCalls: [],
        toolResults: [{ content: txt, isError: Boolean(value.is_error) || looksLikeErrorText(txt) }],
        tokens: t,
        media: isPlainObject(value.toolUseResult)
          ? extractTurnOwnMedia(value.toolUseResult, 0)
          : [],
      });
      totalTokens += t;
    }

    const allMedia = linkGroundingOverlaysAcrossTurns(msgs);
    const consumed = new Set(["type", "message", "sessionId", "uuid", "timestamp", "result"]);
    return {
      kind: "claude_code_event",
      eventType: evType,
      sessionId: typeof value.sessionId === "string" ? value.sessionId : undefined,
      uuid: typeof value.uuid === "string" ? value.uuid : undefined,
      timestamp: typeof value.timestamp === "string" ? value.timestamp : undefined,
      model,
      costUsd: typeof value.total_cost_usd === "number" ? value.total_cost_usd : undefined,
      durationMs: typeof value.duration_ms === "number" ? value.duration_ms : undefined,
      messages: msgs,
      badges,
      extraFields: buildExtraFields(value, consumed),
      totalTokens,
      toolCallCount,
      allMedia,
    };
  }

  // 3. Multi-turn Conversation / Trajectory
  for (const key of CONVERSATION_KEYS) {
    if (key in value) {
      const candidate = maybeParseJson(value[key]);
      if (Array.isArray(candidate) && candidate.length > 0) {
        const norm = normalizeMessageList(candidate);
        const hasAnyContent = norm.messages.some(
          (m) =>
            m.content.trim() ||
            m.thinkingBlocks.length > 0 ||
            m.toolCalls.length > 0 ||
            m.toolResults.length > 0 ||
            m.media.length > 0
        );
        if (!hasAnyContent) {
          continue;
        }
        const systemStr = typeof value.system === "string" ? value.system.trim() : "";
        if (systemStr && !norm.messages.some((m) => m.role === "system")) {
          const sysTok = estimateTokens(systemStr);
          norm.messages.unshift({
            id: "top-system",
            role: "system",
            rawRole: "system",
            thinkingBlocks: [],
            content: systemStr,
            toolCalls: [],
            toolResults: [],
            tokens: sysTok,
            media: [],
          });
          norm.totalTokens += sysTok;
        }
        distributeTopLevelMedia(value, norm.messages);
        const allMedia = linkGroundingOverlaysAcrossTurns(norm.messages);
        let tools: ToolDefinition[] | undefined;
        const rawTools = maybeParseJson(value.tools);
        if (Array.isArray(rawTools) && rawTools.length > 0) {
          tools = rawTools
            .filter(isPlainObject)
            .map((t) => {
              const fn = isPlainObject(t.function) ? t.function : t;
              return {
                name: String(fn.name ?? "tool"),
                description: typeof fn.description === "string" ? fn.description : undefined,
                parameters: fn.parameters ?? fn.input_schema,
              };
            });
        }
        const consumed = new Set<string>([
          key,
          "system",
          "tools",
          "image",
          "images",
          "screenshot",
          "screenshots",
          "video",
          "videos",
          "audio",
          "audios",
        ]);
        return {
          kind: "conversation",
          sourceFormat: norm.sourceFormat,
          messages: norm.messages,
          badges,
          tools,
          extraFields: buildExtraFields(value, consumed),
          totalTokens: norm.totalTokens,
          toolCallCount: norm.toolCallCount,
          allMedia,
        };
      }
    }
  }

  // 4. Single-turn SFT
  const instrKey = ["instruction", "prompt", "question", "query"].find(
    (k) => typeof value[k] === "string"
  );
  const outKey = ["output", "response", "answer", "completion", "target"].find(
    (k) => typeof value[k] === "string"
  );
  if (instrKey && outKey) {
    const system = typeof value.system === "string" ? value.system : undefined;
    const instruction = String(value[instrKey]);
    const input =
      typeof value.input === "string" && value.input.trim()
        ? value.input
        : typeof value.context === "string" && value.context.trim()
          ? value.context
          : undefined;
    const rawOutput = String(value[outKey]);
    const parsedOut = parseThinkTags(rawOutput);
    const promptMedia = extractTurnOwnMedia(value, 0);
    const totalTokens =
      estimateTokens(system ?? "") +
      estimateTokens(instruction) +
      estimateTokens(input ?? "") +
      estimateTokens(rawOutput);

    const consumed = new Set([
      instrKey,
      outKey,
      "system",
      "input",
      "context",
      "image",
      "images",
      "video",
      "audio",
    ]);
    return {
      kind: "sft",
      system,
      instruction,
      input,
      promptMedia,
      output: parsedOut.cleanContent,
      outputThinking: parsedOut.thinkingBlocks,
      badges,
      extraFields: buildExtraFields(value, consumed),
      totalTokens,
      allMedia: promptMedia,
    };
  }

  // 5. Generic JSON fallback (still extract any embedded/HF media if present)
  const genericMedia = extractTurnOwnMedia(value, 0);
  return {
    kind: "generic",
    value,
    badges,
    totalTokens: estimateTokens(JSON.stringify(value)),
    allMedia: genericMedia,
  };
}
