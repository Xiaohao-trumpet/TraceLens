export interface ParsedThinkResult {
  thinkingBlocks: string[];
  cleanContent: string;
}

const OPEN_TAG_RE = /<(think|thinking|thought|reasoning)\b[^>]*>/gi;

/**
 * Extracts <think>, <thinking>, <thought>, <reasoning> blocks from text.
 * Supports multiple blocks as well as unclosed trailing <think> blocks
 * commonly seen in truncated RL rollouts.
 */
export function parseThinkTags(input: string): ParsedThinkResult {
  if (!input) {
    return { thinkingBlocks: [], cleanContent: "" };
  }

  const thinkingBlocks: string[] = [];
  const cleanParts: string[] = [];
  let cursor = 0;

  OPEN_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = OPEN_TAG_RE.exec(input)) !== null) {
    const tagStart = match.index;
    if (tagStart < cursor) continue;

    const tagName = match[1].toLowerCase();
    const contentStart = tagStart + match[0].length;

    if (tagStart > cursor) {
      cleanParts.push(input.slice(cursor, tagStart));
    }

    const closeRe = new RegExp(`</${tagName}>`, "i");
    const rest = input.slice(contentStart);
    const closeMatch = closeRe.exec(rest);

    if (closeMatch) {
      const thinkBody = rest.slice(0, closeMatch.index).trim();
      if (thinkBody) {
        thinkingBlocks.push(thinkBody);
      }
      cursor = contentStart + closeMatch.index + closeMatch[0].length;
      OPEN_TAG_RE.lastIndex = cursor;
    } else {
      // Unclosed trailing think block (truncated generation)
      const thinkBody = rest.trim();
      if (thinkBody) {
        thinkingBlocks.push(thinkBody);
      }
      cursor = input.length;
      break;
    }
  }

  if (cursor < input.length) {
    cleanParts.push(input.slice(cursor));
  }

  const cleanContent = cleanParts.join("\n").replace(/^\n+|\n+$/g, "");
  return { thinkingBlocks, cleanContent };
}

export interface ParsedRemindersResult {
  reminders: string[];
  cleanContent: string;
}

const SYSTEM_REMINDER_RE = /<system-reminder\b[^>]*>([\s\S]*?)<\/system-reminder>/gi;

/**
 * Extracts <system-reminder>...</system-reminder> harness blocks so user/tool
 * messages show the primary prompt first while keeping reminders inspectable.
 */
export function parseSystemReminders(input: string): ParsedRemindersResult {
  if (!input || !input.toLowerCase().includes("<system-reminder")) {
    return { reminders: [], cleanContent: input };
  }
  const reminders: string[] = [];
  SYSTEM_REMINDER_RE.lastIndex = 0;
  const cleanContent = input
    .replace(SYSTEM_REMINDER_RE, (_full, body: string) => {
      const trimmed = body.trim();
      if (trimmed) reminders.push(trimmed);
      return "";
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { reminders, cleanContent };
}

/**
 * Fast CJK-aware approximate token estimator.
 * CJK characters ~0.75 tokens/char; Latin/code ~0.28 tokens/char.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  const len = text.length;
  // Sample for very long strings to stay O(1) fast
  const step = len > 20000 ? Math.floor(len / 5000) : 1;
  let sampled = 0;
  for (let i = 0; i < len; i += step) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      cjk++;
    }
    sampled++;
  }
  const cjkRatio = sampled > 0 ? cjk / sampled : 0;
  const estCjk = len * cjkRatio;
  const estOther = len - estCjk;
  return Math.max(1, Math.round(estCjk * 0.75 + estOther * 0.28));
}

export function formatTokenCount(tokens: number): string {
  if (tokens < 1000) return `${tokens}`;
  if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(1)}k`;
  return `${(tokens / 1_000_000).toFixed(2)}M`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
