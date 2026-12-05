# TraceLens — Cursor / VS Code Extension

View massive AI rollouts (`.jsonl`, `.ndjson`, `.parquet`, `.zst`, `.json`), Dadroit-style collapsible JSON trees, multimodal screenshots, and collaborate directly with Cursor AI Chat via `tracelens-mcp` without extra API cost.

## Usage
- `.jsonl`, `.ndjson`, `.parquet`, `.pq`, `.zst`, `.zstd` open automatically in TraceLens.
- For `.json` files: click the **Preview** icon in the top-right editor toolbar, right-click in Explorer → **TraceLens: Open Current File in TraceLens**, or use **Reopen Editor With... → TraceLens JSON & Trajectory Viewer**.
- Click **Ask AI** on any Turn or JSONPath node inside TraceLens to copy the exact focus pointer and open Cursor Chat, where Cursor can call `tracelens` MCP tools directly.
