# TraceLens

[![Release](https://img.shields.io/github/v/release/Xiaohao-trumpet/TraceLens?display_name=tag&sort=semver)](https://github.com/Xiaohao-trumpet/TraceLens/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Built with Tauri](https://img.shields.io/badge/Tauri-v2-FFC131?logo=tauri&logoColor=white)](https://tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-mmap%20%2B%20Rayon-000000?logo=rust)](https://www.rust-lang.org/)

[简体中文](./README.zh-CN.md) | **English**

**TraceLens** is a high-performance desktop & Cursor/VS Code viewer built for **multi-GB AI agent trajectories, giant JSON trees, and multimodal rollouts** (`.jsonl`, `.ndjson`, `.json`, `.parquet`, `.pq`, `.zst`, `.zstd`). It combines a **Rust `mmap` + Rayon backend**, a **Dadroit-style virtualized JSON Tree & Value Inspector**, a **semantic Trajectory Conversation view**, and **zero-extra-API-cost AI co-browsing** via `tracelens-mcp` + Cursor / VS Code integration.

---

## Key Features

- **Multi-GB Instant Indexing (`mmap` + Rayon + Zstd + Parquet)**
  - Streams and indexes multi-gigabyte `.jsonl`, `.ndjson`, `.json`, `.parquet`, and `.zst` datasets without loading entire files into RAM.
  - Supports keyword, regex, and structured field-predicate search (`correct == false && category ~ Science`).
- **Dadroit-Style Virtualized JSON Tree & Value Inspector**
  - Guaranteed lossless raw JSON inspection alongside a virtualized collapsible tree, depth controls (`1`–`4` / All), subtree search, clickable breadcrumbs, and a multi-tab Value Inspector (`Text`, `Markdown`, `Raw`, `Parsed`).
- **Semantic Trajectory View for AI & Agent Formats**
  - Auto-detects **OpenAI / Anthropic Messages**, **ShareGPT / Parquet**, **DPO Preference Pairs**, **Claude Code (`user`/`assistant`/`system`/`result`) session logs**, **ATIF v1.x**, **Harbor Proxy Traces**, and **AgentCompass `ACTF_v1.0`** multi-attempt trajectories (including `_error_*` aborted runs).
  - Extracts `<think>` / `reasoning_content` blocks, `<system-reminder>` tags, tool calls & observations, verifier outputs, and badcase findings.
- **Multimodal Rollout Inspection**
  - Renders Base64 data URIs, HuggingFace Parquet binary image structs, local screenshots, video/audio assets, and interactive GUI grounding/click/drag overlays directly inside trajectory turns.
- **Folder Workspace & Flexible Layouts**
  - Bottom-left **Folders** dock for scanning trajectory directories, with configurable **Horizontal Top Tabs** or **Vertical Left Column** file navigation (`Settings` → Preferences) and customizable light/dark themes (`~/.config/tracelens/themes/`).
- **Human + AI Co-Browsing (`tracelens-mcp` + Cursor / VS Code Extension)**
  - Inspect 100MB+ trajectories alongside **Cursor Chat / Claude Code** using your existing IDE subscription—no extra API keys or billing required.
  - **`tracelens-mcp`** (10 MCP tools) lets AI read live focus, count exact tool calls & image frames, inspect line ranges or `JSONPath`, visually inspect rendered frames (`tracelens_read_frame`), and navigate your open TraceLens window (`tracelens_navigate_to`).
  - **Cursor / VS Code Extension (`tracelens-viewer`)** embeds the exact same TraceLens UI & Rust engine inside Cursor with one-click **Ask AI** buttons on any Turn or JSONPath.

---

## Download & Installation

Pre-built binaries are published on the [**GitHub Releases**](https://github.com/Xiaohao-trumpet/TraceLens/releases) page:

| Artifact | Platform / Host | How to Install |
| :--- | :--- | :--- |
| `TraceLens_<version>_aarch64.dmg` (or `.app.tar.gz`) | macOS (Apple Silicon) | Open `.dmg` and drag `TraceLens.app` into `/Applications` |
| `tracelens-mcp-aarch64-apple-darwin.tar.gz` | macOS MCP & CLI backend | Extract to `~/.local/bin/tracelens-mcp` and `chmod +x` |
| `tracelens-viewer-<version>.vsix` | Cursor / VS Code | Run `cursor --install-extension tracelens-viewer-<version>.vsix` (or `code --install-extension ...`) |

> **macOS Gatekeeper note:** If macOS warns that an unsigned app cannot be opened, run:
> ```bash
> xattr -cr /Applications/TraceLens.app
> ```

---

## Cursor / Claude Code MCP Setup (AI Co-Browsing)

1. Ensure `tracelens-mcp` is on your `PATH` (for example `~/.local/bin/tracelens-mcp`).
2. Register it in `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "tracelens": {
      "command": "/Users/<YOUR_USER>/.local/bin/tracelens-mcp",
      "args": []
    }
  }
}
```

3. Restart / reload Cursor (`Developer: Reload Window`). You can now click **Ask AI** on any Turn or JSONPath inside TraceLens (desktop app or Cursor extension) and paste/send directly in Cursor Chat.

### Available MCP Tools

- `tracelens_get_active_focus` — Reads active file, record index, view mode, selected JSONPath, and selected turn from TraceLens (`127.0.0.1:21999` or Cursor extension `127.0.0.1:21998`).
- `tracelens_scan_folder` — Lists `.json`, `.jsonl`, `.ndjson`, `.parquet`, and `.zst` files in a directory.
- `tracelens_get_file_overview` — Opens multi-GB files via `mmap` and returns record count, columns, and compact summaries.
- `tracelens_get_trajectory_outline` — Returns schema type, metadata, exact tool-call counts by tool name, media counts, error turns, and a Base64-stripped turn outline.
- `tracelens_read_turns` — Reads detailed thinking blocks, messages, tool calls, and results for a 1-based turn range.
- `tracelens_read_jsonpath` — Inspects any `JSONPath` (e.g. `$.attempts["1"].extra.eval_raw_data`) with depth and Base64 stripping.
- `tracelens_read_raw_lines` — Reads an exact 1-based line range from formatted or compact JSON.
- `tracelens_read_frame` — Returns a 1-based trajectory screenshot/frame as an MCP image content block.
- `tracelens_search` — Runs parallel Rust search (`keyword`, `regex`, or `field` predicates).
- `tracelens_navigate_to` — Syncs your open TraceLens window to a file, record, view mode, turn, or JSONPath with an annotation banner.

---

## Build from Source

### Prerequisites

- **Node.js** `>= 20` & **npm**
- **Rust** (`rustup` stable toolchain)
- **Xcode Command Line Tools** (on macOS, for Tauri desktop builds)

### 1. Desktop App & `tracelens-mcp` Binary

```bash
git clone git@github.com:Xiaohao-trumpet/TraceLens.git
cd TraceLens
npm ci

# Run tests
npm test
cd src-tauri && cargo test --lib && cd ..

# Build TraceLens.app (.app / .dmg)
npm run tauri build

# Build and install tracelens-mcp CLI/MCP server
cd src-tauri && cargo build --release --bin tracelens-mcp
mkdir -p ~/.local/bin
cp target/release/tracelens-mcp ~/.local/bin/tracelens-mcp
```

### 2. Cursor / VS Code Extension (`.vsix`)

```bash
# Build VS Code webview assets + bundle extension host + package .vsix
npm run build:vscode
./node_modules/.bin/esbuild vscode-extension/src/extension.ts \
  --bundle --platform=node --format=cjs --external:vscode \
  --outfile=vscode-extension/dist/extension.js
python3 vscode-extension/package-vsix.py

# Install into Cursor or VS Code
cursor --install-extension vscode-extension/tracelens-viewer-0.1.0.vsix --force
```

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `⌘O` | Open file(s) |
| `⌘F` | Focus record search |
| `⌘1` / `⌘2` / `⌘3` | Switch between **JSON Tree** / **Trajectory** / **Raw JSON** |
| `⌘B` | Toggle left record & folder sidebar |
| `⌘+` / `⌘-` / `⌘0` | Zoom in / out / reset |
| `↑` / `↓` | Previous / next record |

---

## License

[MIT](./LICENSE)
