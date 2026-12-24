# mcp-data-lens

<p align="center">
  <strong>Interactive local CSV / JSON / SQLite data exploration MCP Server built on MCP Apps (SEP-1865)</strong>
</p>

<p align="center">
  <a href="./README.md"><strong>English</strong></a> ·
  <a href="./README.zh-CN.md">简体中文</a> ·
  <a href="./DESIGN.md">Architecture & Design</a>
</p>

<p align="center">
  <a href="https://github.com/Sunly0126/mcp-data-lens/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Sunly0126/mcp-data-lens/actions/workflows/ci.yml/badge.svg?branch=main" /></a>
  <img alt="MCP Apps SEP-1865" src="https://img.shields.io/badge/MCP%20Apps-SEP--1865-34628d?style=flat-square" />
  <img alt="Node 22.13+" src="https://img.shields.io/badge/node-%3E%3D22.13.0-2a6f55?style=flat-square" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.x-3178c6?style=flat-square" />
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-525f75?style=flat-square" />
</p>

---

`mcp-data-lens` turns local `.csv`, `.tsv`, `.json`, and `.sqlite` / `.db` files into a live, interactive data workbench right inside MCP Apps–compatible AI hosts (Claude Desktop, VS Code Copilot, MCPJam, Antigravity, etc.). Instead of dumping thousands of raw rows into the LLM context window, the server profiles your dataset, renders a self-contained single-file interactive UI (`ui://data-lens/app.html`), executes sorting/filtering/pagination/aggregation server-side via `callServerTool`, and lets you send only the curated filter & outlier summary back to the AI.

## Live Preview

**Interactive Data Table** — Overview metrics, column profile pills, server-side filtering (`order_total > 100`), sorting (`order_total DESC`), `NULL` badges, and automatic `1.5×IQR` outlier highlighting:

![Interactive Data Table Preview](./docs/assets/preview-table.png)

**One-Click Pure-SVG Charts** — Instant switching across Histogram, Grouped Bar (`category` × `SUM(order_total)`), and Scatter plots inside `sandbox="allow-scripts"` with `CSP: default-src 'none'`:

![One-Click Charts Preview](./docs/assets/preview-charts.png)

---

## Core Highlights

- **SEP-1865 MCP Apps Native**: Built with `@modelcontextprotocol/ext-apps` v2 and MCP TypeScript SDK v2 (`@modelcontextprotocol/server` + `@modelcontextprotocol/node`). Registers `ui://data-lens/app.html` (`text/html;profile=mcp-app`) and binds `inspect_dataset`, `query_dataset`, and `compute_distribution`.
- **Zero Native Compilation Pain**: Uses pure-JS `papaparse` for CSV/TSV + Node.js built-in `node:sqlite` (`DatabaseSync`) for SQLite files and unified in-memory relational queries — no `node-gyp`, no Python, no C++ toolchain required.
- **Server-Side Real-Time Query Engine**: Sorting, full-text search, structured multi-condition filtering, pagination, and `GROUP BY` aggregations all execute on the server with parameterized SQL — keeping browser memory low and responses fast.
- **Self-Contained Single-File Workbench**: Built with Vite + React 19 + Tailwind CSS v4 + `vite-plugin-singlefile` + zero-dependency pure-SVG charts (Histogram, Grouped Bar, Scatter) into a single `dist/ui/index.html` (~145 KB gzipped) with **zero external URLs**.
- **Strict Sandbox & CSP Verified**: Verified under `sandbox="allow-scripts"` (no `allow-same-origin`, no `allow-forms`) and `Content-Security-Policy: default-src 'none'`, adapting cleanly to host light/dark CSS theme variables and 700px narrow chat viewports.
- **Defense-in-Depth Security (`PathGuard`)**: Enforces allowlisted root directories, `realpath` symlink traversal protection, extension allowlisting, file size caps, and strict identifier allowlisting against SQL injection.
- **Dual Transport Out of the Box**: Supports both `--stdio` and Streamable HTTP (`--http`, default port `3001`) via `npx mcp-data-lens`.

---

## Comparison: `mcp-data-lens` vs. Plain-Text MCP Servers

| Dimension | Traditional Plain-Text CSV / SQLite MCP | `mcp-data-lens` (MCP Apps · SEP-1865) |
| --- | --- | --- |
| **Token Consumption** | High — dumps verbose Markdown/JSON tables into conversation history on every exploration turn | **Minimal** — model receives concise schema/stat summary while UI paginates & queries directly via `callServerTool` |
| **Interactive Filtering & Sorting** | Requires multi-turn natural language prompts for every filter, sort, or next page | **Instant click-to-sort, filter builder, search & pagination** directly inside the chat pane |
| **Visual Distribution & Outliers** | ASCII tables or asks the model to write external plotting scripts | **Built-in pure-SVG Histogram, Grouped Bar & Scatter charts** + automatic `1.5×IQR` outlier highlighting |
| **Large Dataset Safety** | Easy to truncate or blow up context windows | Server-side SQLite query engine with bounded page sizes and deterministic scatter sampling |
| **Human-in-the-Loop Context** | Manual copy-paste of interesting rows back into prompts | One-click **"Send Current Filter Summary to AI"** (`ui/update-model-context` + `ui/message`) |
| **Sandbox & CSP Isolation** | N/A | Runs inside `sandbox="allow-scripts"` with `default-src 'none'` CSP and zero external asset requests |

---

## Quick Start (`npx`)

```bash
# Run over Stdio transport (for local desktop/IDE MCP clients)
npx -y mcp-data-lens --stdio --allowed-dir /path/to/your/data

# Run over Streamable HTTP transport (default: http://127.0.0.1:3001/mcp)
npx -y mcp-data-lens --http --port 3001 --allowed-dir /path/to/your/data

# Show all CLI flags
npx -y mcp-data-lens --help
```

> **Node.js Requirement**: Node.js `>=22.13.0` (uses built-in `node:sqlite` out of the box on Node 22.13+ / Node 24+).

---

## One-Click Client Configurations

### 1. Claude Desktop

Add to your `claude_desktop_config.json`:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "mcp-data-lens": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-data-lens",
        "--stdio",
        "--allowed-dir",
        "/absolute/path/to/your/datasets"
      ]
    }
  }
}
```

### 2. VS Code Copilot

Add `.vscode/mcp.json` to your workspace (or user MCP settings):

```json
{
  "servers": {
    "mcp-data-lens": {
      "type": "stdio",
      "command": "npx",
      "args": [
        "-y",
        "mcp-data-lens",
        "--stdio",
        "--allowed-dir",
        "${workspaceFolder}"
      ]
    }
  }
}
```

Or connect via Streamable HTTP after running `npx -y mcp-data-lens --http --port 3001`:

```json
{
  "servers": {
    "mcp-data-lens": {
      "type": "http",
      "url": "http://127.0.0.1:3001/mcp"
    }
  }
}
```

### 3. MCPJam Inspector

MCPJam supports full SEP-1865 MCP Apps rendering. Start the HTTP server (`npx -y mcp-data-lens --http --port 3001`) or register via JSON:

**Option A — Streamable HTTP**

```json
{
  "mcpServers": {
    "mcp-data-lens": {
      "type": "http",
      "url": "http://127.0.0.1:3001/mcp"
    }
  }
}
```

**Option B — Stdio**

```json
{
  "mcpServers": {
    "mcp-data-lens": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-data-lens",
        "--stdio",
        "--allowed-dir",
        "/absolute/path/to/your/datasets"
      ]
    }
  }
}
```

---

## Try Locally with the Built-in MCP Apps Host Sandbox

No external host required to experience the complete SEP-1865 interactive flow locally:

```bash
git clone https://github.com/Sunly0126/mcp-data-lens.git
cd mcp-data-lens
npm install
npm run build
npm run dev:sandbox
```

Then open **http://127.0.0.1:3002/** in your browser:

- Serves `dev/host-sandbox.html`, bridging a real `sandbox="allow-scripts"` iframe (injected with `CSP: default-src 'none'`) to a real local `mcp-data-lens` Streamable HTTP server (`http://127.0.0.1:3001/mcp`).
- Automatically loads the bundled 500-row `examples/ecommerce_sample.csv` (complete with realistic missing values and 1.5×IQR outliers).
- Includes **700px chat-pane width simulation**, **light/dark theme switching**, live **JSON-RPC `postMessage` inspector**, and a live **AI Context & Message Receiver** panel.

---

## MCP Tools & Resource Contract

| Kind | Identifier | Description |
| --- | --- | --- |
| **Tool** | `inspect_dataset` | Bound to `ui://data-lens/app.html`. Profiles `.csv` / `.tsv` / `.json` / `.sqlite` / `.db` files (row/column counts, inferred types, missing rates, `min/max/mean/median/q1/q3/outliers`, 50-row preview) and triggers interactive UI rendering. |
| **Tool** | `query_dataset` | Callable by both the UI (`callServerTool`) and the LLM. Supports pagination, global search, multi-condition filtering, column sorting, and `groupBy` aggregations (`count`/`sum`/`avg`/`min`/`max`). |
| **Tool** | `compute_distribution` | Computes histogram binning (auto Sturges or custom bin count) or deterministic scatter plot sampling, inheriting active filters. |
| **Resource** | `ui://data-lens/app.html` | MIME `text/html;profile=mcp-app`. Serves the self-contained single-file UI bundle from `dist/ui/index.html` (overridable via `DATA_LENS_UI_HTML`). |

For full schemas and architecture diagrams, see [DESIGN.md](./DESIGN.md).

---

## CLI Options & Environment Variables

| Flag / Variable | Default | Description |
| --- | --- | --- |
| `--stdio` | — | Start using Stdio transport |
| `--http` | *(default)* | Start using Streamable HTTP transport (`/mcp` + `/health`) |
| `-p, --port <number>` / `PORT` | `3001` | Streamable HTTP listening port |
| `--host <address>` / `HOST` | `127.0.0.1` | Streamable HTTP bind address |
| `--allowed-dir <path>` | Safe `process.cwd()` + `examples/` | Repeatable flag to allowlist local directories |
| `--cors-origin <origin>` | Localhost loopback only | Repeatable flag to allowlist additional exact CORS origins in HTTP mode |
| `DATA_LENS_ALLOWED_DIRS` | — | Comma- or semicolon-separated allowlisted directories |
| `DATA_LENS_MAX_FILE_BYTES` | `104857600` (100 MiB) | Maximum allowed dataset file size |
| `--ui-html <path>` / `DATA_LENS_UI_HTML` | `dist/ui/index.html` | Override served UI HTML bundle path |
| `-v, --version` | — | Print package version |
| `-h, --help` | — | Show CLI help |

---

## Development & Verification

```bash
npm run lint              # ESLint across server, UI, sandbox, and tests
npm run typecheck         # Strict TypeScript check (server + UI)
npm run build             # Clean & compile TS + build singlefile dist/ui/index.html
npm test                  # Vitest end-to-end integration & CLI test suite
npm pack --dry-run        # Inspect exact npm publish tarball contents
```

---

## License

MIT © [mcp-data-lens contributors](./LICENSE)
