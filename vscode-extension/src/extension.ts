import { ChildProcessWithoutNullStreams, spawn } from "child_process";
import * as crypto from "crypto";
import * as fs from "fs";
import * as http from "http";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";

interface LiveFocusState {
  activeFile: string | null;
  fileName: string | null;
  recordIndex: number | null;
  recordCount: number;
  viewMode: string;
  selectedJsonPath: string | null;
  selectedTurnIndex: number | null;
  openFiles: string[];
  folders: string[];
  updatedAtMs: number;
}

interface NavigateRequest {
  path?: string | null;
  recordIndex?: number | null;
  viewMode?: "tree" | "trajectory" | "raw" | null;
  turnIndex?: number | null;
  jsonPath?: string | null;
  annotation?: string | null;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

function resolveBinaryPath(): string {
  const configured = vscode.workspace
    .getConfiguration("tracelens")
    .get<string>("binaryPath", "")
    ?.trim();
  const candidates = [
    configured || "",
    path.join(os.homedir(), ".local", "bin", "tracelens-mcp"),
    "/usr/local/bin/tracelens-mcp",
    "/opt/homebrew/bin/tracelens-mcp",
    "/Applications/TraceLens.app/Contents/MacOS/tracelens-mcp",
  ].filter(Boolean);

  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      return cand;
    }
  }
  return "tracelens-mcp";
}

class RpcClient implements vscode.Disposable {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buffer = "";
  private nextId = 1;
  private pending = new Map<number, PendingRpc>();
  private disposed = false;

  private ensureStarted(): ChildProcessWithoutNullStreams {
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) {
      return this.proc;
    }
    const bin = resolveBinaryPath();
    const child = spawn(bin, ["--rpc"], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.proc = child;
    this.buffer = "";

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      let idx = this.buffer.indexOf("\n");
      while (idx !== -1) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (line) {
          this.handleLine(line);
        }
        idx = this.buffer.indexOf("\n");
      }
    });

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (errChunk: string) => {
      console.error("[tracelens-rpc stderr]", errChunk);
    });

    child.on("error", (err) => {
      this.rejectAll(new Error(`Failed to launch '${bin} --rpc': ${err.message}`));
      this.proc = null;
    });

    child.on("exit", (code) => {
      if (!this.disposed) {
        this.rejectAll(new Error(`tracelens-mcp --rpc exited with code ${code ?? "null"}`));
      }
      this.proc = null;
    });

    return child;
  }

  private handleLine(line: string): void {
    try {
      const msg = JSON.parse(line) as { id?: number; result?: unknown; error?: string };
      if (typeof msg.id !== "number") return;
      const waiter = this.pending.get(msg.id);
      if (!waiter) return;
      this.pending.delete(msg.id);
      if (msg.error) {
        waiter.reject(new Error(msg.error));
      } else {
        waiter.resolve(msg.result);
      }
    } catch (err) {
      console.error("[tracelens-rpc] invalid JSON line:", line, err);
    }
  }

  private rejectAll(err: Error): void {
    for (const [, waiter] of this.pending) {
      waiter.reject(err);
    }
    this.pending.clear();
  }

  public call(method: string, params: Record<string, unknown>): Promise<unknown> {
    const child = this.ensureStarted();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const payload = JSON.stringify({ id, method, params }) + "\n";
      child.stdin.write(payload, "utf8", (err) => {
        if (err) {
          this.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  public dispose(): void {
    this.disposed = true;
    this.rejectAll(new Error("TraceLens RPC client disposed"));
    if (this.proc && !this.proc.killed) {
      this.proc.kill();
    }
    this.proc = null;
  }
}

interface TrackedPanel {
  panel: vscode.WebviewPanel;
  ready: boolean;
  queuedMessages: unknown[];
}

class TraceLensManager implements vscode.Disposable {
  private readonly rpc = new RpcClient();
  private readonly panels = new Set<TrackedPanel>();
  private activePanel: TrackedPanel | null = null;
  private bridgeServer: http.Server | null = null;
  private liveFocus: LiveFocusState = {
    activeFile: null,
    fileName: null,
    recordIndex: null,
    recordCount: 0,
    viewMode: "welcome",
    selectedJsonPath: null,
    selectedTurnIndex: null,
    openFiles: [],
    folders: [],
    updatedAtMs: 0,
  };

  constructor(private readonly context: vscode.ExtensionContext) {
    this.startBridgeServer();
  }

  private startBridgeServer(): void {
    const port =
      vscode.workspace.getConfiguration("tracelens").get<number>("bridgePort", 21998) ??
      21998;

    const server = http.createServer((req, res) => {
      const url = req.url ?? "/";
      res.setHeader("Content-Type", "application/json; charset=utf-8");

      if (req.method === "GET" && url === "/health") {
        res.writeHead(200);
        res.end(JSON.stringify({ ok: true, host: "vscode" }));
        return;
      }

      if (req.method === "GET" && url === "/focus") {
        res.writeHead(200);
        res.end(JSON.stringify(this.liveFocus));
        return;
      }

      if (req.method === "POST" && url === "/navigate") {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          try {
            const raw = Buffer.concat(chunks).toString("utf8");
            const payload = JSON.parse(raw) as NavigateRequest;
            void this.handleBridgeNavigate(payload);
            res.writeHead(200);
            res.end(JSON.stringify({ ok: true }));
          } catch (err) {
            res.writeHead(400);
            res.end(
              JSON.stringify({
                error: err instanceof Error ? err.message : String(err),
              })
            );
          }
        });
        return;
      }

      res.writeHead(404);
      res.end(JSON.stringify({ error: "not found" }));
    });

    server.on("error", (err) => {
      console.warn("[TraceLens Cursor Bridge] Could not listen on 127.0.0.1:" + port, err);
    });
    server.listen(port, "127.0.0.1");
    this.bridgeServer = server;
  }

  private async handleBridgeNavigate(payload: NavigateRequest): Promise<void> {
    const target = this.activePanel ?? Array.from(this.panels)[0] ?? null;
    if (target) {
      target.panel.reveal(undefined, true);
      this.postToTracked(target, { type: "mcp-navigate", payload });
      return;
    }

    const initialPaths = payload.path ? [payload.path] : [];
    const tracked = this.createStandalonePanel(
      payload.path ? path.basename(payload.path) : "TraceLens",
      initialPaths
    );
    this.postToTracked(tracked, { type: "mcp-navigate", payload });
  }

  private postToTracked(tracked: TrackedPanel, msg: unknown): void {
    if (tracked.ready) {
      void tracked.panel.webview.postMessage(msg);
    } else {
      tracked.queuedMessages.push(msg);
    }
  }

  public createStandalonePanel(title: string, initialPaths: string[]): TrackedPanel {
    const panel = vscode.window.createWebviewPanel(
      "tracelens.standalone",
      `TraceLens: ${title}`,
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: this.computeResourceRoots(),
      }
    );
    return this.attachWebview(panel, initialPaths);
  }

  public attachWebview(
    panel: vscode.WebviewPanel,
    initialPaths: string[]
  ): TrackedPanel {
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: this.computeResourceRoots(),
    };
    panel.webview.html = this.buildWebviewHtml(panel.webview, initialPaths);

    const tracked: TrackedPanel = {
      panel,
      ready: false,
      queuedMessages: [],
    };
    this.panels.add(tracked);
    this.activePanel = tracked;

    panel.onDidChangeViewState((ev) => {
      if (ev.webviewPanel.active) {
        this.activePanel = tracked;
      }
    });

    panel.onDidDispose(() => {
      this.panels.delete(tracked);
      if (this.activePanel === tracked) {
        this.activePanel = Array.from(this.panels)[0] ?? null;
      }
    });

    panel.webview.onDidReceiveMessage((rawMsg: unknown) => {
      void this.handleWebviewMessage(tracked, rawMsg, initialPaths);
    });

    return tracked;
  }

  private async handleWebviewMessage(
    tracked: TrackedPanel,
    rawMsg: unknown,
    initialPaths: string[]
  ): Promise<void> {
    const msg = rawMsg as
      | { type?: string; id?: string; cmd?: string; args?: Record<string, unknown>; prompt?: string }
      | undefined;
    if (!msg || typeof msg.type !== "string") return;

    if (msg.type === "webview-ready") {
      tracked.ready = true;
      for (const queued of tracked.queuedMessages.splice(0)) {
        void tracked.panel.webview.postMessage(queued);
      }
      return;
    }

    if (msg.type === "ask-ai" && typeof msg.prompt === "string") {
      await vscode.env.clipboard.writeText(msg.prompt);
      try {
        await vscode.commands.executeCommand("workbench.action.chat.open", {
          query: msg.prompt,
        });
      } catch {
        try {
          await vscode.commands.executeCommand("workbench.action.chat.open");
        } catch {
          // ignore if host doesn't expose workbench.action.chat.open
        }
      }
      return;
    }

    if (msg.type !== "rpc-request" || !msg.id || !msg.cmd) {
      return;
    }

    try {
      const result = await this.dispatchBackendCommand(
        tracked.panel.webview,
        msg.cmd,
        msg.args ?? {},
        initialPaths
      );
      void tracked.panel.webview.postMessage({
        type: "rpc-response",
        id: msg.id,
        result,
      });
    } catch (err) {
      void tracked.panel.webview.postMessage({
        type: "rpc-response",
        id: msg.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async dispatchBackendCommand(
    webview: vscode.Webview,
    cmd: string,
    args: Record<string, unknown>,
    initialPaths: string[]
  ): Promise<unknown> {
    if (cmd === "take_pending_files") {
      return [...initialPaths];
    }

    if (cmd === "update_live_focus") {
      const focus = args.focus as LiveFocusState | undefined;
      if (focus) {
        this.liveFocus = {
          ...focus,
          updatedAtMs: Date.now(),
        };
      }
      return null;
    }

    if (cmd === "pick_directory") {
      const uris = await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        openLabel: "Open Trajectory Folder",
      });
      return uris?.[0]?.fsPath ?? null;
    }

    if (cmd === "pick_files") {
      const uris = await vscode.window.showOpenDialog({
        canSelectFiles: true,
        canSelectFolders: false,
        canSelectMany: true,
        filters: {
          "AI Datasets & Logs": ["jsonl", "ndjson", "json", "parquet", "pq", "zst", "zstd"],
          "All Files": ["*"],
        },
      });
      return uris ? uris.map((u) => u.fsPath) : [];
    }

    if (cmd === "pick_theme_file") {
      const uris = await vscode.window.showOpenDialog({
        canSelectFiles: true,
        canSelectFolders: false,
        canSelectMany: false,
        filters: { "TraceLens Theme JSON": ["json"] },
      });
      return uris?.[0]?.fsPath ?? null;
    }

    const res = await this.rpc.call(cmd, args);
    if (
      cmd === "resolve_media_path" &&
      res &&
      typeof res === "object" &&
      (res as { exists?: boolean }).exists &&
      typeof (res as { resolvedPath?: string }).resolvedPath === "string"
    ) {
      const typed = res as { resolvedPath: string; webviewUri?: string };
      typed.webviewUri = webview
        .asWebviewUri(vscode.Uri.file(typed.resolvedPath))
        .toString();
    }
    return res;
  }

  private computeResourceRoots(): vscode.Uri[] {
    const roots: vscode.Uri[] = [
      vscode.Uri.joinPath(this.context.extensionUri, "media"),
      vscode.Uri.file("/"),
      vscode.Uri.file(os.homedir()),
    ];
    for (const wf of vscode.workspace.workspaceFolders ?? []) {
      roots.push(wf.uri);
    }
    return roots;
  }

  private buildWebviewHtml(webview: vscode.Webview, initialPaths: string[]): string {
    const mediaDir = vscode.Uri.joinPath(this.context.extensionUri, "media");
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaDir, "index.js"));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaDir, "index.css"));
    const nonce = crypto.randomBytes(16).toString("hex");
    const safePathsJson = JSON.stringify(initialPaths).replace(/</g, "\\u003c");

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'nonce-${nonce}'; img-src ${webview.cspSource} data: blob: https: http:; media-src ${webview.cspSource} data: blob: https: http:; font-src ${webview.cspSource} data:;" />
  <title>TraceLens</title>
  <link rel="stylesheet" href="${styleUri.toString()}" />
</head>
<body>
  <script nonce="${nonce}">
    window.__TRACELENS_VSCODE__ = true;
    window.__TRACELENS_VSCODE_API__ = typeof acquireVsCodeApi === "function" ? acquireVsCodeApi() : undefined;
    window.__TRACELENS_INITIAL_PATHS__ = ${safePathsJson};
  </script>
  <div id="root"></div>
  <script type="module" nonce="${nonce}" src="${scriptUri.toString()}"></script>
</body>
</html>`;
  }

  public dispose(): void {
    this.bridgeServer?.close();
    this.bridgeServer = null;
    this.rpc.dispose();
  }
}

class TraceLensEditorProvider implements vscode.CustomReadonlyEditorProvider {
  constructor(private readonly manager: TraceLensManager) {}

  openCustomDocument(uri: vscode.Uri): vscode.CustomDocument {
    return { uri, dispose: () => {} };
  }

  resolveCustomEditor(
    document: vscode.CustomDocument,
    webviewPanel: vscode.WebviewPanel
  ): void {
    this.manager.attachWebview(webviewPanel, [document.uri.fsPath]);
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const manager = new TraceLensManager(context);
  const provider = new TraceLensEditorProvider(manager);

  context.subscriptions.push(
    manager,
    vscode.window.registerCustomEditorProvider("tracelens.viewer", provider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
    vscode.window.registerCustomEditorProvider("tracelens.jsonViewer", provider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
    vscode.commands.registerCommand("tracelens.openActiveFile", async (uriArg?: unknown) => {
      const targetUri =
        uriArg instanceof vscode.Uri
          ? uriArg
          : vscode.window.activeTextEditor?.document.uri;
      if (!targetUri) {
        void vscode.window.showInformationMessage("Open a JSON/JSONL/Parquet file first.");
        return;
      }
      try {
        await vscode.commands.executeCommand(
          "vscode.openWith",
          targetUri,
          targetUri.fsPath.toLowerCase().endsWith(".json")
            ? "tracelens.jsonViewer"
            : "tracelens.viewer"
        );
      } catch {
        manager.createStandalonePanel(path.basename(targetUri.fsPath), [targetUri.fsPath]);
      }
    }),
    vscode.commands.registerCommand("tracelens.openFile", async () => {
      const uris = await vscode.window.showOpenDialog({
        canSelectFiles: true,
        canSelectFolders: false,
        canSelectMany: true,
        filters: {
          "AI Datasets & Logs": ["jsonl", "ndjson", "json", "parquet", "pq", "zst", "zstd"],
          "All Files": ["*"],
        },
      });
      if (!uris || uris.length === 0) return;
      manager.createStandalonePanel(
        uris.length === 1 ? path.basename(uris[0].fsPath) : `${uris.length} files`,
        uris.map((u) => u.fsPath)
      );
    }),
    vscode.commands.registerCommand("tracelens.openFolder", async (uriArg?: unknown) => {
      let folderPath = uriArg instanceof vscode.Uri ? uriArg.fsPath : undefined;
      if (!folderPath) {
        const picked = await vscode.window.showOpenDialog({
          canSelectFiles: false,
          canSelectFolders: true,
          canSelectMany: false,
          openLabel: "Open Trajectory Folder",
        });
        folderPath = picked?.[0]?.fsPath;
      }
      if (!folderPath) return;
      manager.createStandalonePanel(path.basename(folderPath), [folderPath]);
    })
  );
}

export function deactivate(): void {
  // Cleaned up via context.subscriptions
}
