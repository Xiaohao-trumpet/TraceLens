import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  FolderWorkspace,
  OpenFileResponse,
  RecordDetail,
  RecordSummary,
  RecordsBatchResponse,
  ResolvedMedia,
  SearchQuery,
  SearchResponse,
} from "../types";
import type { ThemeDefinition } from "./themes";

interface VsCodeWebviewApi {
  postMessage: (msg: unknown) => void;
  getState?: () => unknown;
  setState?: (state: unknown) => void;
}

declare global {
  interface Window {
    __TRACELENS_VSCODE__?: boolean;
    __TRACELENS_VSCODE_API__?: VsCodeWebviewApi;
    __TRACELENS_INITIAL_PATHS__?: string[];
    acquireVsCodeApi?: () => VsCodeWebviewApi;
  }
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

const pendingRpcs = new Map<string, PendingRpc>();
let rpcSeq = 0;
let rpcListenerAttached = false;

export function isVsCodeWebview(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(window.__TRACELENS_VSCODE__ || window.acquireVsCodeApi || window.__TRACELENS_VSCODE_API__);
}

export function getVsCodeApi(): VsCodeWebviewApi | null {
  if (typeof window === "undefined") return null;
  if (window.__TRACELENS_VSCODE_API__) return window.__TRACELENS_VSCODE_API__;
  if (typeof window.acquireVsCodeApi === "function") {
    try {
      const api = window.acquireVsCodeApi();
      window.__TRACELENS_VSCODE_API__ = api;
      return api;
    } catch {
      return window.__TRACELENS_VSCODE_API__ ?? null;
    }
  }
  return null;
}

function ensureRpcListener(): void {
  if (rpcListenerAttached || typeof window === "undefined") return;
  rpcListenerAttached = true;
  window.addEventListener("message", (event: MessageEvent) => {
    const data = event.data as
      | { type?: string; id?: string; result?: unknown; error?: string }
      | undefined;
    if (!data || data.type !== "rpc-response" || !data.id) return;
    const pending = pendingRpcs.get(data.id);
    if (!pending) return;
    pendingRpcs.delete(data.id);
    if (data.error) {
      pending.reject(new Error(data.error));
    } else {
      pending.resolve(data.result);
    }
  });
}

export async function invokeBackend<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T> {
  if (isVsCodeWebview()) {
    const api = getVsCodeApi();
    if (!api) {
      throw new Error("VS Code Webview API unavailable");
    }
    ensureRpcListener();
    const id = `tl-rpc-${++rpcSeq}`;
    return new Promise<T>((resolve, reject) => {
      pendingRpcs.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      api.postMessage({ type: "rpc-request", id, cmd, args: args ?? {} });
    });
  }
  return invoke<T>(cmd, args);
}

export function toHostMediaUrl(resolvedPath: string, webviewUri?: string): string {
  if (webviewUri) return webviewUri;
  if (isVsCodeWebview()) return resolvedPath;
  return convertFileSrc(resolvedPath);
}

export async function openFileApi(path: string): Promise<OpenFileResponse> {
  return invokeBackend<OpenFileResponse>("open_file", { path });
}

export async function closeFileApi(tabId: string): Promise<void> {
  return invokeBackend<void>("close_file", { tabId });
}

export async function getRecordSummariesApi(
  tabId: string,
  start: number,
  count: number,
  filtered: boolean
): Promise<RecordSummary[]> {
  return invokeBackend<RecordSummary[]>("get_record_summaries", {
    tabId,
    start,
    count,
    filtered,
  });
}

export async function getRecordDetailApi(
  tabId: string,
  index: number,
  forceFull = false
): Promise<RecordDetail> {
  return invokeBackend<RecordDetail>("get_record_detail", {
    tabId,
    index,
    forceFull,
  });
}

export async function getRecordsBatchApi(
  tabId: string,
  start: number,
  count: number
): Promise<RecordsBatchResponse> {
  return invokeBackend<RecordsBatchResponse>("get_records_batch", {
    tabId,
    start,
    count,
  });
}

export async function searchRecordsApi(
  tabId: string,
  query: SearchQuery
): Promise<SearchResponse> {
  return invokeBackend<SearchResponse>("search_records", { tabId, query });
}

export async function clearSearchApi(tabId: string): Promise<void> {
  return invokeBackend<void>("clear_search", { tabId });
}

export async function takePendingFilesApi(): Promise<string[]> {
  if (isVsCodeWebview()) {
    const preloaded =
      Array.isArray(window.__TRACELENS_INITIAL_PATHS__) &&
      window.__TRACELENS_INITIAL_PATHS__.length > 0
        ? [...window.__TRACELENS_INITIAL_PATHS__]
        : [];
    window.__TRACELENS_INITIAL_PATHS__ = [];
    if (preloaded.length > 0) return preloaded;
  }
  return invokeBackend<string[]>("take_pending_files");
}

export async function resolveMediaPathApi(
  baseFilePath: string,
  mediaRoot: string | null,
  rawRef: string
): Promise<ResolvedMedia> {
  return invokeBackend<ResolvedMedia>("resolve_media_path", {
    baseFilePath,
    mediaRoot,
    rawRef,
  });
}

export async function pickDirectoryDialog(): Promise<string | null> {
  if (isVsCodeWebview()) {
    return invokeBackend<string | null>("pick_directory");
  }
  const result = await open({
    directory: true,
    multiple: false,
  });
  if (!result) return null;
  return Array.isArray(result) ? result[0] ?? null : result;
}

export async function listCustomThemesApi(): Promise<ThemeDefinition[]> {
  return invokeBackend<ThemeDefinition[]>("list_custom_themes");
}

export async function importCustomThemeApi(sourcePath: string): Promise<ThemeDefinition> {
  return invokeBackend<ThemeDefinition>("import_custom_theme", { sourcePath });
}

export async function openThemesFolderApi(): Promise<string> {
  return invokeBackend<string>("open_themes_folder");
}

export async function pickThemeFileDialog(): Promise<string | null> {
  if (isVsCodeWebview()) {
    return invokeBackend<string | null>("pick_theme_file");
  }
  const result = await open({
    multiple: false,
    filters: [{ name: "TraceLens Theme JSON", extensions: ["json"] }],
  });
  if (!result) return null;
  return Array.isArray(result) ? result[0] ?? null : result;
}

export async function scanFolderApi(path: string): Promise<FolderWorkspace> {
  return invokeBackend<FolderWorkspace>("scan_folder", { path });
}

export async function checkPathKindApi(
  path: string
): Promise<"file" | "dir" | "missing"> {
  const res = await invokeBackend<string>("check_path_kind", { path });
  if (res === "dir" || res === "file") return res;
  return "missing";
}

export interface LiveFocusPayload {
  activeFile: string | null;
  fileName: string | null;
  recordIndex: number | null; // 1-based
  recordCount: number;
  viewMode: string;
  selectedJsonPath: string | null;
  selectedTurnIndex: number | null; // 1-based
  openFiles: string[];
  folders: string[];
  updatedAtMs: number;
}

export interface McpNavigatePayload {
  path?: string | null;
  recordIndex?: number | null; // 1-based
  viewMode?: "tree" | "trajectory" | "raw" | null;
  turnIndex?: number | null; // 1-based
  jsonPath?: string | null;
  annotation?: string | null;
}

export async function updateLiveFocusApi(focus: LiveFocusPayload): Promise<void> {
  return invokeBackend<void>("update_live_focus", { focus });
}

export async function askAiInHost(prompt: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(prompt);
  } catch {
    // ignore clipboard failures in restricted webviews
  }
  if (isVsCodeWebview()) {
    getVsCodeApi()?.postMessage({ type: "ask-ai", prompt });
    return true;
  }
  return true;
}

export async function pickFilesDialog(): Promise<string[]> {
  if (isVsCodeWebview()) {
    return invokeBackend<string[]>("pick_files");
  }
  const result = await open({
    multiple: true,
    filters: [
      {
        name: "AI Datasets & Logs",
        extensions: ["jsonl", "ndjson", "json", "parquet", "pq", "zst", "zstd"],
      },
      { name: "All Files", extensions: ["*"] },
    ],
  });
  if (!result) return [];
  return Array.isArray(result) ? result : [result];
}
