# TraceLens

[![Release](https://img.shields.io/github/v/release/Xiaohao-trumpet/TraceLens?display_name=tag&sort=semver)](https://github.com/Xiaohao-trumpet/TraceLens/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Built with Tauri](https://img.shields.io/badge/Tauri-v2-FFC131?logo=tauri&logoColor=white)](https://tauri.app/)

**简体中文** | [English](./README.md)

**TraceLens** 是一款面向 **超大 AI Agent 轨迹、巨型 JSON 树与多模态数据集** 的高性能桌面端与 Cursor/VS Code 阅读器，支持 `.jsonl`、`.ndjson`、`.json`、`.parquet`、`.pq`、`.zst`、`.zstd`。它结合了 **Rust `mmap` + Rayon 并行引擎**、**类 Dadroit 可折叠虚拟化 JSON 树**、**语义化 Trajectory 对话视图**，以及基于 `tracelens-mcp` + Cursor 插件的 **零额外 API 费用人机协同看轨迹能力**。

---

## 核心特性

- **多 GB 文件秒开与检索（`mmap` + Rayon + Zstd + Parquet）**
  - 内存映射分片索引，无需把整份大文件加载进内存即可流畅浏览上百 MB 至数 GB 轨迹。
  - 支持关键词、正则与结构化字段表达式检索（如 `correct == false && category ~ Science`）。
- **类 Dadroit 虚拟化 JSON 树 + Value Inspector**
  - 无论轨迹格式是否非标准，始终完整保留原始 JSON；支持节点折叠、层级一键展开、子树搜索、面包屑路径与右侧多标签详情检查（`Text` / `Markdown` / `Raw` / `Parsed`）。
- **多格式 Agent 轨迹自动识别**
  - 原生兼容 **OpenAI / Anthropic Messages**、**ShareGPT / Parquet**、**DPO 偏好对**、**Claude Code 会话日志**、**ATIF v1.x**、**Harbor Proxy Trace** 与 **AgentCompass `ACTF_v1.0`**（含 `0 step` 失败运行的 `_error_*` 错误信息提取）。
  - 自动解析 `<think>` / `reasoning_content` 思考块、`<system-reminder>` 标签、Tool Calls、Observation、Verifier Output 与 Badcase 诊断结果。
- **多模态可视化与 Grounding 叠加**
  - 支持 Base64 图片、HuggingFace Parquet 二进制图像结构、本地路径截图与音视频预览，并支持点击/拖拽坐标框叠加展示。
- **文件夹工作区与自定义布局/主题**
  - 左下角 **Folders** 面板支持按目录批量管理与读取 JSON/JSONL 轨迹；可在 **Settings** 中自由切换顶部横向标签栏或左侧纵向文件栏，并支持自定义主题（`~/.config/tracelens/themes/`）。
- **人机协同看轨迹（`tracelens-mcp` + Cursor 插件）**
  - 直接利用 Cursor 订阅能力与 AI 一起读大轨迹，无需额外调用收费 API。
  - AI 可通过 `tracelens-mcp` 获取当前焦点、精确统计工具调用次数与图片数、读取指定行号/`JSONPath`/Turn、直接查看视频/GUI 帧截图，并反向带路跳转高亮你的 TraceLens 界面。

---

## 下载与安装

请前往 [**GitHub Releases**](https://github.com/Xiaohao-trumpet/TraceLens/releases) 下载对应安装包：

| 文件 | 适用环境 | 安装方式 |
| :--- | :--- | :--- |
| `TraceLens_<version>_aarch64.dmg`（或 `.app.tar.gz`） | macOS (Apple Silicon) | 打开 `.dmg` 将 `TraceLens.app` 拖入 `/Applications` |
| `tracelens-mcp-aarch64-apple-darwin.tar.gz` | macOS MCP 与命令行引擎 | 解压至 `~/.local/bin/tracelens-mcp` 并赋予可执行权限 |
| `tracelens-viewer-<version>.vsix` | Cursor / VS Code | 执行 `cursor --install-extension tracelens-viewer-<version>.vsix` |

> **macOS 提示**：若首次打开提示“无法验证开发者”，在终端执行：
> ```bash
> xattr -cr /Applications/TraceLens.app
> ```

---

## 在 Cursor 中配置人机协同（MCP + 插件）

1. 确保 `tracelens-mcp` 已放入 `~/.local/bin/tracelens-mcp`。
2. 在 `~/.cursor/mcp.json` 中添加：

```json
{
  "mcpServers": {
    "tracelens": {
      "command": "/Users/<你的用户名>/.local/bin/tracelens-mcp",
      "args": []
    }
  }
}
```

3. 安装 `tracelens-viewer-<version>.vsix` 后重启或重载 Cursor 窗口即可：
   - `.jsonl` / `.ndjson` / `.parquet` / `.zst` 默认直接以 TraceLens 打开；
   - `.json` 可通过右上角 **Preview** 图标、资源管理器右键 **TraceLens: Open Current File in TraceLens** 或 **Reopen Editor With...** 打开；
   - 点击任意 Turn 或 JSON 节点旁的 **Ask AI** 即可复制当前焦点定位并唤起 Cursor Chat。

---

## 从源码构建

```bash
git clone git@github.com:Xiaohao-trumpet/TraceLens.git
cd TraceLens
npm ci

# 运行前后端测试
npm test
cd src-tauri && cargo test --lib && cd ..

# 构建桌面端 TraceLens.app
npm run tauri build

# 编译 tracelens-mcp
cd src-tauri && cargo build --release --bin tracelens-mcp
cp target/release/tracelens-mcp ~/.local/bin/tracelens-mcp

# 打包 Cursor / VS Code 扩展 (.vsix)
cd ..
npm run build:vscode
./node_modules/.bin/esbuild vscode-extension/src/extension.ts \
  --bundle --platform=node --format=cjs --external:vscode \
  --outfile=vscode-extension/dist/extension.js
python3 vscode-extension/package-vsix.py
```

---

## 开源协议

[MIT](./LICENSE)
