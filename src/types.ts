export type FileFormat = "jsonl" | "json" | "parquet" | "zst";

export type ViewMode = "trajectory" | "tree" | "raw";

export type FileNavLayout = "top" | "left";

export type SearchMode = "keyword" | "regex" | "field";

export interface OpenFileResponse {
  tabId: string;
  path: string;
  fileName: string;
  format: FileFormat;
  fileSize: number;
  recordCount: number;
  schemaColumns: string[];
  openTimeMs: number;
  isClaudeCodeLog: boolean;
}

export type BadgeTone = "neutral" | "success" | "danger" | "warning" | "accent";

export interface SummaryBadge {
  key: string;
  value: string;
  tone: BadgeTone | string;
}

export interface RecordSummary {
  position: number;
  index: number;
  byteSize: number;
  preview: string;
  badges: SummaryBadge[];
  schemaHint: string;
}

export interface RecordDetail {
  index: number;
  rawJson: string;
  byteSize: number;
  isTruncated: boolean;
}

export interface RecordsBatchResponse {
  records: RecordDetail[];
  totalRecords: number;
}

export interface SearchQuery {
  query: string;
  mode: SearchMode;
  caseSensitive: boolean;
}

export interface SearchResponse {
  searchId: number;
  totalMatches: number;
  totalRecords: number;
  elapsedMs: number;
  cancelled: boolean;
}

export interface ResolvedMedia {
  exists: boolean;
  resolvedPath: string;
  mimeType: string;
  fileSize: number;
  webviewUri?: string;
}

export type MediaKind = "image" | "video" | "audio";

export type MediaSourceType = "data_uri" | "http_url" | "local_path";

export interface GroundingOverlay {
  id: string;
  kind: "point" | "bbox" | "drag";
  coords: number[];
  coordSpace: "normalized_1" | "normalized_1000" | "pixel";
  label?: string;
  sourceTurnIndex?: number;
}

export interface MediaAttachment {
  id: string;
  kind: MediaKind;
  sourceType: MediaSourceType;
  src: string;
  rawRef: string;
  mimeType?: string;
  label?: string;
  turnIndex?: number;
  caption?: string;
  overlays: GroundingOverlay[];
}

export interface ToolCallItem {
  id?: string;
  name: string;
  arguments: unknown;
  rawArguments?: string;
}

export interface ToolResultItem {
  toolUseId?: string;
  name?: string;
  content: string;
  isError: boolean;
}

export type NormalizedRole =
  | "system"
  | "user"
  | "assistant"
  | "tool"
  | "thought"
  | "observation"
  | "result"
  | "other";

export interface NormalizedMessage {
  id: string;
  role: NormalizedRole;
  rawRole: string;
  name?: string;
  thinkingBlocks: string[];
  systemReminders?: string[];
  content: string;
  toolCalls: ToolCallItem[];
  toolResults: ToolResultItem[];
  isError?: boolean;
  reward?: number | string;
  loss?: number | boolean;
  timestamp?: string;
  tokens: number;
  metric?: StepMetric;
  media: MediaAttachment[];
  overlays?: GroundingOverlay[];
}

export interface ToolDefinition {
  name: string;
  description?: string;
  parameters?: unknown;
}

export interface AnalysisFinding {
  analyzer: string;
  score?: number;
  summary?: string;
}

export interface StepMetric {
  promptTokens?: number;
  completionTokens?: number;
  llmInferMs?: number | null;
  envActionMs?: number | null;
  stopReason?: string | null;
}

export interface MetadataBadge {
  key: string;
  value: string;
  tone: BadgeTone;
}

export type DetectedRecord =
  | {
      kind: "conversation";
      sourceFormat: "openai" | "sharegpt" | "anthropic" | "rl_steps" | "actf" | "generic_turns";
      messages: NormalizedMessage[];
      badges: MetadataBadge[];
      tools?: ToolDefinition[];
      verifierOutput?: string;
      analysisFindings?: AnalysisFinding[];
      attemptKeys?: string[];
      extraFields: Record<string, unknown>;
      totalTokens: number;
      toolCallCount: number;
      allMedia: MediaAttachment[];
    }
  | {
      kind: "dpo";
      prompt?: string;
      system?: string;
      promptMedia?: MediaAttachment[];
      chosen: NormalizedMessage[];
      rejected: NormalizedMessage[];
      badges: MetadataBadge[];
      extraFields: Record<string, unknown>;
      totalTokens: number;
      allMedia: MediaAttachment[];
    }
  | {
      kind: "sft";
      system?: string;
      instruction: string;
      input?: string;
      promptMedia?: MediaAttachment[];
      output: string;
      outputThinking: string[];
      badges: MetadataBadge[];
      extraFields: Record<string, unknown>;
      totalTokens: number;
      allMedia: MediaAttachment[];
    }
  | {
      kind: "claude_code_event";
      eventType: string;
      sessionId?: string;
      uuid?: string;
      timestamp?: string;
      model?: string;
      costUsd?: number;
      durationMs?: number;
      messages: NormalizedMessage[];
      badges: MetadataBadge[];
      tools?: ToolDefinition[];
      verifierOutput?: string;
      analysisFindings?: AnalysisFinding[];
      attemptKeys?: string[];
      extraFields: Record<string, unknown>;
      totalTokens: number;
      toolCallCount: number;
      allMedia: MediaAttachment[];
    }
  | {
      kind: "generic";
      value: unknown;
      badges: MetadataBadge[];
      totalTokens: number;
      allMedia: MediaAttachment[];
    };

export interface FlatJsonNode {
  id: string;
  path: string;
  key: string | null;
  depth: number;
  kind: "object" | "array" | "string" | "number" | "boolean" | "null";
  value: unknown;
  childCount: number;
  isExpanded: boolean;
  preview: string;
  isArrayItem: boolean;
  parentPath: string | null;
}

export interface RecentFileEntry {
  path: string;
  fileName: string;
  format: FileFormat;
  fileSize: number;
  recordCount: number;
  lastOpenedAt: number;
}

export interface TabState {
  tabId: string;
  path: string;
  fileName: string;
  format: FileFormat;
  fileSize: number;
  recordCount: number;
  schemaColumns: string[];
  openTimeMs: number;
  isClaudeCodeLog: boolean;

  selectedPos: number;
  selectedOriginalIndex: number;
  selectedAttemptKey: string;
  viewMode: ViewMode;

  searchQuery: string;
  searchMode: SearchMode;
  caseSensitive: boolean;
  isSearching: boolean;
  searchError: string | null;
  isFiltered: boolean;
  matchedCount: number;
  searchElapsedMs: number | null;

  allThinkExpanded: boolean;
  allSystemExpanded: boolean;
  allOutputsExpanded: boolean;
  renderMarkdown: boolean;
  timelineMode: boolean;
  hideBase64: boolean;
  rawPretty: boolean;
  rawWordWrap: boolean;
  treeDepthSignal: { depth: number; seq: number } | null;
  mediaRoot: string | null;

  summaries: Record<number, RecordSummary>;
  loadingPages: Record<number, boolean>;

  currentDetail: RecordDetail | null;
  loadingDetail: boolean;
  detailError: string | null;

  timelineRecords: RecordDetail[] | null;
  loadingTimeline: boolean;
}

export interface ToastItem {
  id: string;
  message: string;
  tone: "info" | "success" | "error";
}

export interface FolderFileEntry {
  path: string;
  name: string;
  relativePath: string;
  format: FileFormat;
  fileSize: number;
}

export interface FolderWorkspace {
  path: string;
  name: string;
  files: FolderFileEntry[];
  truncated: boolean;
}
