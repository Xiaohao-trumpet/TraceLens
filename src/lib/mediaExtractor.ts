import type {
  GroundingOverlay,
  MediaAttachment,
  MediaKind,
  MediaSourceType,
  NormalizedMessage,
  ToolCallItem,
} from "../types";

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg|bmp|avif)(\?.*)?$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|webm|mkv|avi|m4v)(\?.*)?$/i;
const AUDIO_EXT_RE = /\.(wav|mp3|ogg|opus|flac|m4a|aac)(\?.*)?$/i;

export function inferMediaKindFromExt(ref: string, fallback: MediaKind = "image"): MediaKind {
  if (VIDEO_EXT_RE.test(ref)) return "video";
  if (AUDIO_EXT_RE.test(ref)) return "audio";
  if (IMAGE_EXT_RE.test(ref)) return "image";
  return fallback;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim();
  if (clean.length < 4 || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    return null;
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function sniffMimeFromBytes(bytes: Uint8Array): { mime: string; kind: MediaKind } {
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return { mime: "image/png", kind: "image" };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", kind: "image" };
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return { mime: "image/gif", kind: "image" };
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46
  ) {
    const tag = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (tag === "WEBP") return { mime: "image/webp", kind: "image" };
    if (tag === "WAVE") return { mime: "audio/wav", kind: "audio" };
  }
  if (
    bytes.length >= 3 &&
    ((bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
      (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0))
  ) {
    return { mime: "audio/mpeg", kind: "audio" };
  }
  return { mime: "image/png", kind: "image" };
}

export function decodeParquetBinaryStruct(
  val: unknown,
  idPrefix: string,
  fallbackKind: MediaKind = "image"
): MediaAttachment | null {
  if (!isPlainObject(val) || !("bytes" in val)) return null;
  const rawBytes = val.bytes;
  const label = typeof val.path === "string" && val.path ? val.path : undefined;

  let uint8: Uint8Array | null = null;
  let b64: string | null = null;

  if (typeof rawBytes === "string") {
    const hexBytes = hexToBytes(rawBytes);
    if (hexBytes) {
      uint8 = hexBytes;
      b64 = bytesToBase64(hexBytes);
    } else if (rawBytes.startsWith("data:")) {
      const kind: MediaKind = rawBytes.startsWith("data:audio/")
        ? "audio"
        : rawBytes.startsWith("data:video/")
          ? "video"
          : "image";
      return {
        id: idPrefix,
        kind,
        sourceType: "data_uri",
        src: rawBytes,
        rawRef: label ?? "(parquet binary)",
        label,
        overlays: [],
      };
    } else if (rawBytes.length >= 16) {
      b64 = rawBytes;
    }
  } else if (Array.isArray(rawBytes)) {
    uint8 = new Uint8Array(rawBytes.map((n) => Number(n) & 0xff));
    b64 = bytesToBase64(uint8);
  }

  if (!b64) return null;

  let mime = fallbackKind === "audio" ? "audio/wav" : "image/png";
  let kind: MediaKind = fallbackKind;
  if (uint8) {
    const sniffed = sniffMimeFromBytes(uint8);
    mime = sniffed.mime;
    kind = sniffed.kind;
  } else if (label) {
    kind = inferMediaKindFromExt(label, fallbackKind);
  }

  return {
    id: idPrefix,
    kind,
    sourceType: "data_uri",
    src: `data:${mime};base64,${b64}`,
    rawRef: label ?? "(parquet binary)",
    mimeType: mime,
    label,
    overlays: [],
  };
}

export function classifyMediaRef(
  raw: unknown,
  id: string,
  preferredKind?: MediaKind,
  label?: string
): MediaAttachment | null {
  if (isPlainObject(raw)) {
    // HuggingFace Parquet binary struct
    const pq = decodeParquetBinaryStruct(raw, id, preferredKind ?? "image");
    if (pq) return pq;

    // OpenAI { url: "..." } or { path: "..." }
    const nested = raw.url ?? raw.path ?? raw.src ?? raw.file_path ?? raw.uri;
    if (typeof nested === "string") {
      return classifyMediaRef(nested, id, preferredKind, label ?? (typeof raw.path === "string" ? raw.path : undefined));
    }
    return null;
  }

  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let sourceType: MediaSourceType = "local_path";
  let kind: MediaKind = preferredKind ?? inferMediaKindFromExt(trimmed, "image");
  let mimeType: string | undefined;

  if (trimmed.startsWith("data:")) {
    sourceType = "data_uri";
    const mimeMatch = /^data:([^;,]+)/i.exec(trimmed);
    mimeType = mimeMatch?.[1]?.toLowerCase();
    if (mimeType?.startsWith("video/")) kind = "video";
    else if (mimeType?.startsWith("audio/")) kind = "audio";
    else if (mimeType?.startsWith("image/")) kind = "image";
  } else if (/^https?:\/\//i.test(trimmed)) {
    sourceType = "http_url";
    kind = preferredKind ?? inferMediaKindFromExt(trimmed, "image");
  } else {
    sourceType = "local_path";
    kind = preferredKind ?? inferMediaKindFromExt(trimmed, "image");
  }

  const derivedLabel =
    label ??
    (sourceType === "data_uri"
      ? `${kind} (embedded)`
      : trimmed.split(/[\\/]/).pop() ?? trimmed);

  return {
    id,
    kind,
    sourceType,
    src: trimmed,
    rawRef: trimmed,
    mimeType,
    label: derivedLabel,
    overlays: [],
  };
}

export function extractMediaFromField(
  val: unknown,
  idPrefix: string,
  preferredKind?: MediaKind
): MediaAttachment[] {
  if (val === undefined || val === null) return [];
  if (Array.isArray(val)) {
    const out: MediaAttachment[] = [];
    for (let i = 0; i < val.length; i++) {
      const m = classifyMediaRef(val[i], `${idPrefix}-${i}`, preferredKind);
      if (m) out.push(m);
    }
    return out;
  }
  const single = classifyMediaRef(val, `${idPrefix}-0`, preferredKind);
  return single ? [single] : [];
}

function inferCoordSpace(coords: number[], explicitHint?: "normalized_1" | "normalized_1000" | "pixel"): GroundingOverlay["coordSpace"] {
  if (explicitHint) return explicitHint;
  if (coords.length > 0 && coords.every((n) => n >= 0 && n <= 1.0)) {
    return "normalized_1";
  }
  if (coords.some((n) => n > 1000)) {
    return "pixel";
  }
  return "normalized_1000";
}

function toNumPair(val: unknown): [number, number] | null {
  if (Array.isArray(val) && val.length >= 2) {
    const x = Number(val[0]);
    const y = Number(val[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
  }
  if (isPlainObject(val) && "x" in val && "y" in val) {
    const x = Number(val.x);
    const y = Number(val.y);
    if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
  }
  return null;
}

function toNumQuad(val: unknown): [number, number, number, number] | null {
  if (Array.isArray(val) && val.length >= 4) {
    const nums = val.slice(0, 4).map(Number);
    if (nums.every(Number.isFinite)) {
      return [nums[0], nums[1], nums[2], nums[3]];
    }
  }
  return null;
}

export function extractGroundingOverlays(
  text: string,
  toolCalls: ToolCallItem[],
  turnIndex?: number
): GroundingOverlay[] {
  const overlays: GroundingOverlay[] = [];
  let seq = 0;

  // 1. Scan structured tool_calls arguments
  for (const tc of toolCalls) {
    if (!isPlainObject(tc.arguments)) continue;
    const args = tc.arguments;
    const actionName = String(args.action ?? tc.name ?? "action");

    const startPt = toNumPair(args.start_coordinate ?? args.from);
    const endPt = toNumPair(args.end_coordinate ?? args.to);
    if (startPt && endPt) {
      const coords = [...startPt, ...endPt];
      overlays.push({
        id: `ov-${turnIndex ?? 0}-${seq++}`,
        kind: "drag",
        coords,
        coordSpace: inferCoordSpace(coords),
        label: `${actionName}(${startPt[0]}, ${startPt[1]} → ${endPt[0]}, ${endPt[1]})`,
        sourceTurnIndex: turnIndex,
      });
    } else {
      const pt =
        toNumPair(args.coordinate ?? args.point ?? args.coords ?? args.position) ??
        ("x" in args && "y" in args ? toNumPair({ x: args.x, y: args.y }) : null);
      if (pt) {
        overlays.push({
          id: `ov-${turnIndex ?? 0}-${seq++}`,
          kind: "point",
          coords: pt,
          coordSpace: inferCoordSpace(pt),
          label: `${actionName}(${pt[0]}, ${pt[1]})`,
          sourceTurnIndex: turnIndex,
        });
      }
    }

    const box = toNumQuad(args.bbox_2d ?? args.bbox ?? args.box_2d ?? args.box);
    if (box) {
      overlays.push({
        id: `ov-${turnIndex ?? 0}-${seq++}`,
        kind: "bbox",
        coords: box,
        coordSpace: inferCoordSpace(box, "bbox_2d" in args || "box_2d" in args ? "normalized_1000" : undefined),
        label: typeof args.label === "string" ? args.label : actionName,
        sourceTurnIndex: turnIndex,
      });
    }
  }

  // 2. Scan assistant text patterns (<point>, <box>, click(x, y))
  if (text) {
    const pointTagRe = /<point[^>]*>\s*([0-9.]+)[,\s]+([0-9.]+)\s*<\/point>/gi;
    let m: RegExpExecArray | null;
    while ((m = pointTagRe.exec(text)) !== null) {
      const coords = [Number(m[1]), Number(m[2])];
      if (coords.every(Number.isFinite)) {
        overlays.push({
          id: `ov-${turnIndex ?? 0}-${seq++}`,
          kind: "point",
          coords,
          coordSpace: inferCoordSpace(coords),
          label: `point(${coords[0]}, ${coords[1]})`,
          sourceTurnIndex: turnIndex,
        });
      }
    }

    const boxTagRe =
      /<box[^>]*>\s*\(?\s*([0-9.]+)\s*,\s*([0-9.]+)\s*\)?\s*[,\s]\s*\(?\s*([0-9.]+)\s*,\s*([0-9.]+)\s*\)?\s*<\/box>/gi;
    while ((m = boxTagRe.exec(text)) !== null) {
      const coords = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
      if (coords.every(Number.isFinite)) {
        overlays.push({
          id: `ov-${turnIndex ?? 0}-${seq++}`,
          kind: "bbox",
          coords,
          coordSpace: inferCoordSpace(coords),
          label: "box",
          sourceTurnIndex: turnIndex,
        });
      }
    }

    const clickFnRe =
      /\b(?:pyautogui\.)?(click|double_click|right_click|moveTo|tap)\(\s*(?:x\s*=\s*)?([0-9.]+)\s*,\s*(?:y\s*=\s*)?([0-9.]+)/gi;
    while ((m = clickFnRe.exec(text)) !== null) {
      const coords = [Number(m[2]), Number(m[3])];
      if (coords.every(Number.isFinite)) {
        overlays.push({
          id: `ov-${turnIndex ?? 0}-${seq++}`,
          kind: "point",
          coords,
          coordSpace: inferCoordSpace(coords),
          label: `${m[1]}(${coords[0]}, ${coords[1]})`,
          sourceTurnIndex: turnIndex,
        });
      }
    }
  }

  return overlays;
}

/**
 * Links grounding overlays from turn t+1 onto the preceding turn t's last image
 * so GUI Agent screenshots directly visualize where the model clicked/dragged/boxed.
 */
export function linkGroundingOverlaysAcrossTurns(
  messages: NormalizedMessage[]
): MediaAttachment[] {
  const allMedia: MediaAttachment[] = [];

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    const overlays = extractGroundingOverlays(msg.content, msg.toolCalls, i);
    msg.overlays = overlays;

    for (const m of msg.media) {
      m.turnIndex = i;
      if (!m.caption) {
        m.caption = `Turn #${i + 1} · ${msg.role.toUpperCase()}`;
      }
      allMedia.push(m);
    }

    // If this turn has grounding overlays and no images of its own, attach to previous turn's last image
    if (overlays.length > 0) {
      let targetImg: MediaAttachment | undefined;
      for (let j = allMedia.length - 1; j >= 0; j--) {
        if (allMedia[j].kind === "image") {
          targetImg = allMedia[j];
          break;
        }
      }
      if (targetImg) {
        targetImg.overlays = [...targetImg.overlays, ...overlays];
        const summaryLabel = overlays.map((o) => o.label).filter(Boolean).join(" · ");
        if (summaryLabel) {
          targetImg.caption = `Next → ${summaryLabel}`;
        }
      }
    }
  }

  return allMedia;
}
