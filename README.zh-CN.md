# mcp-data-lens

<p align="center">
  <strong>符合最新 MCP Apps（SEP-1865）规范的本地 CSV / JSON / SQLite 交互式数据探索 MCP Server</strong>
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  <a href="./README.zh-CN.md"><strong>简体中文</strong></a> ·
  <a href="./DESIGN.md">架构与设计文档</a>
</p>

<p align="center">
  <a href="https://github.com/Sunly0126/mcp-data-lens/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Sunly0126/mcp-data-lens/actions/workflows/ci.yml/badge.svg?branch=main" /></a>
  <img alt="MCP Apps SEP-1865" src="https://img.shields.io/badge/MCP%20Apps-SEP--1865-34628d?style=flat-square" />
  <img alt="Node 22.13+" src="https://img.shields.io/badge/node-%3E%3D22.13.0-2a6f55?style=flat-square" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.x-3178c6?style=flat-square" />
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-525f75?style=flat-square" />
</p>

---

`mcp-data-lens` 能将本地的 `.csv`、`.tsv`、`.json` 与 `.sqlite` / `.db` 文件直接变成嵌入在 AI 聊天对话框中的交互式数据探索工作台（适配 Claude Desktop、VS Code Copilot、MCPJam、Antigravity 等支持 MCP Apps 的宿主）。无需把成百上千行原始表格塞爆上下文，服务端负责数据画像与实时查询，前端单文件界面通过 `callServerTool` 完成排序、筛选、分页和纯 SVG 可视化绘图，最终一键把精准筛选摘要与异常值片段回传给 AI。

## 界面预览

**概览栏与实时交互数据表** — 顶部数据画像与列标签、多条件服务端筛选（`order_total > 100`）、点击列头排序（`order_total` 降序）、`NULL` 标识及 `1.5×IQR` 异常值琥珀高亮：

![交互数据表预览](./docs/assets/preview-table.png)

**一键纯 SVG 图表切换** — 在严格 `sandbox="allow-scripts"` 与 `CSP: default-src 'none'` 环境下实时切换直方图、分组聚合柱状图（按 `category` 求和 `order_total`）与散点图：

![一键图表预览](./docs/assets/preview-charts.png)

---

## 核心卖点

- **原生遵循 SEP-1865 MCP Apps 规范**：基于最新版 `@modelcontextprotocol/ext-apps` v2 与 MCP TypeScript SDK v2（`@modelcontextprotocol/server` + `@modelcontextprotocol/node`），完整注册 `ui://data-lens/app.html`（`text/html;profile=mcp-app`）与三大工具。
- **零原生编译痛点**：采用纯 JS 的 `papaparse` 解析 CSV/TSV，结合 Node.js 内置 `node:sqlite`（`DatabaseSync`）读取 SQLite 文件并承载统一内存表查询，无需 `node-gyp` 或 C++ 编译环境。
- **服务端实时查询，拒绝前端内存爆表**：列头点击排序、全文搜索、多条件筛选、分页与 `GROUP BY` 分组聚合全部通过参数化 SQL 在服务端实时执行，只返回精简结果集。
- **单文件自包含工作台**：使用 Vite + React 19 + Tailwind CSS v4 + `vite-plugin-singlefile` + 零依赖纯 SVG 图表（单列分布直方图、分组聚合柱状图、双列散点图），构建为单个 `dist/ui/index.html`（gzip 后约 145 KB），无任何外部 CDN 依赖。
- **严格沙箱与无外网 CSP 实测通过**：在 `sandbox="allow-scripts"`（无 `allow-same-origin`、无 `allow-forms`）与 `Content-Security-Policy: default-src 'none'` 环境下零报错、零拦截，并完美适配浅色/深色宿主主题变量与 700px 窄宽对话栏。
- **纵深路径安全（`PathGuard`）**：严格执行允许目录白名单、`realpath` 防符号链接穿越、文件扩展名白名单、体积上限保护以及防 SQL 注入的列名白名单校验。
- **双传输模式开箱即用**：同时支持 `--stdio` 与 Streamable HTTP（`--http`，默认端口 `3001`），一行 `npx mcp-data-lens` 即可启动。

---

## 与纯文本 MCP Server 的对比

| 维度 | 传统纯文本 CSV / SQLite MCP | `mcp-data-lens`（MCP Apps · SEP-1865） |
| --- | --- | --- |
| **Token 消耗** | 高——每轮探查都需要将大段 Markdown/JSON 原始行塞进对话上下文 | **极低**——模型仅阅读精炼概要，交互表格与图表通过 `callServerTool` 直连服务端 |
| **交互式筛选与排序** | 每次改筛选、换排序或翻页都得重新给模型发一轮提示词 | **对话框内直接点击列头排序、组合条件筛选、全文搜索与分页**，毫秒级响应 |
| **分布可视化与异常识别** | 仅文本或需让模型临时写外部 Python 脚本出图 | **内置纯 SVG 直方图 / 分组柱状图 / 散点图**，自动按 `1.5×IQR` 琥珀高亮异常值 |
| **大数据集稳定性** | 容易截断或撑爆上下文窗口 | 服务端内存/只读 SQLite 引擎 + 严格分页上限 + 确定性散点均匀采样 |
| **人机协同回传** | 需人工复制筛选出来的异常行再粘贴给 AI | 一键点击 **「将当前筛选摘要发给 AI」**（`ui/update-model-context` + `ui/message`） |
| **安全沙箱隔离** | 无前端视图隔离 | 严格运行于 `sandbox="allow-scripts"` 与 `default-src 'none'` CSP，零外网请求 |

---

## 快速开始（`npx`）

```bash
# Stdio 模式（用于本地桌面端 / IDE MCP 客户端）
npx -y mcp-data-lens --stdio --allowed-dir /path/to/your/data

# Streamable HTTP 模式（默认监听 http://127.0.0.1:3001/mcp）
npx -y mcp-data-lens --http --port 3001 --allowed-dir /path/to/your/data

# 查看全部命令行参数
npx -y mcp-data-lens --help
```

> **运行环境要求**：Node.js `>=22.13.0`（Node 22.13+ / Node 24+ 原生无标志支持内置 `node:sqlite`，开箱即用）。

---

## 主流客户端一键 JSON 配置

### 1. Claude Desktop

写入 `claude_desktop_config.json`：

- macOS：`~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows：`%APPDATA%\Claude\claude_desktop_config.json`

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

在工作区 `.vscode/mcp.json` 中添加：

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

或者先启动 `npx -y mcp-data-lens --http --port 3001`，再通过 Streamable HTTP 连接：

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

MCPJam 原生支持渲染 SEP-1865 MCP Apps，既可直接连接本地 Streamable HTTP，也可通过 Stdio 启动：

**方式 A — Streamable HTTP**（先运行 `npx -y mcp-data-lens --http --port 3001`）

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

**方式 B — Stdio**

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

## 本地沙箱一键体验

无需配置外部宿主即可在浏览器中完整体验 SEP-1865 交互工作台与沙箱桥接流程：

```bash
git clone https://github.com/Sunly0126/mcp-data-lens.git
cd mcp-data-lens
npm install
npm run build
npm run dev:sandbox
```

随后在浏览器打开 **http://127.0.0.1:3002/**：

- 自动拉起本地 `mcp-data-lens` Streamable HTTP 服务（`127.0.0.1:3001/mcp`）与宿主沙箱页面 `dev/host-sandbox.html`；
- 将 `dist/ui/index.html` 注入严格 `sandbox="allow-scripts"` 与 `CSP: default-src 'none'` 的 iframe；
- 默认加载内置 500 行电商示例数据 `examples/ecommerce_sample.csv`（含正常值、缺失值与 1.5×IQR 异常值）；
- 内置 **700px 对话框窄宽验证**、**浅色/深色主题切换**、**JSON-RPC 桥接日志** 与 **AI 回传上下文实时观测面板**。

---

## 已注册的 MCP Tools & Resource

| 类型 | 名称 / URI | 功能说明 |
| --- | --- | --- |
| **Tool** | `inspect_dataset` | 绑定 `ui://data-lens/app.html`，读取本地 `.csv` / `.tsv` / `.json` / `.sqlite` / `.db` 文件，返回行数、列数、类型推断、缺失率、前 50 行预览及数值列 `min/max/mean/median/q1/q3/outliers` 统计并触发宿主渲染 UI |
| **Tool** | `query_dataset` | 供前端 UI 通过 `callServerTool` 调用或模型直接调用，支持分页、全文搜索、多条件过滤、列排序与分组聚合（`groupBy` + `count/sum/avg/min/max`） |
| **Tool** | `compute_distribution` | 对数值列自动分箱计算直方图，或返回两列均匀采样散点坐标，自动继承当前筛选子集 |
| **Resource** | `ui://data-lens/app.html` | MIME 类型 `text/html;profile=mcp-app`，读取单文件构建产物 `dist/ui/index.html`（支持 `DATA_LENS_UI_HTML` 环境变量覆盖） |

完整工具输入输出 Schema 与系统架构图请参阅 [DESIGN.md](./DESIGN.md)。

---

## 命令行参数与环境变量

| 参数 / 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `--stdio` | — | 以 Stdio 传输模式启动 |
| `--http` | *（默认）* | 以 Streamable HTTP 传输模式启动（挂载 `/mcp` 与 `/health`） |
| `-p, --port <number>` / `PORT` | `3001` | Streamable HTTP 监听端口 |
| `--host <address>` / `HOST` | `127.0.0.1` | Streamable HTTP 绑定地址 |
| `--allowed-dir <path>` | 安全的 `process.cwd()` + `examples/` | 允许访问的本地根目录（可多次传入） |
| `--cors-origin <origin>` | 仅本地回环源 | HTTP 模式下额外允许的精确 CORS Origin（可多次传入） |
| `DATA_LENS_ALLOWED_DIRS` | — | 允许访问的目录白名单（逗号或分号分隔） |
| `DATA_LENS_MAX_FILE_BYTES` | `104857600` (100 MiB) | 允许读取的最大单文件体积 |
| `--ui-html <path>` / `DATA_LENS_UI_HTML` | `dist/ui/index.html` | 覆盖 `ui://data-lens/app.html` 读取的 HTML 路径 |
| `-v, --version` | — | 输出版本号并退出 |
| `-h, --help` | — | 显示帮助信息 |

---

## 开发、校验与打包命令

```bash
npm run lint              # ESLint 静态检查（服务端 + 前端 UI + 沙箱 + 测试）
npm run typecheck         # TypeScript 严格类型检查（服务端 + 前端 UI）
npm run build             # 清理 dist、编译 TS 并构建单文件 dist/ui/index.html
npm test                  # 运行 Vitest 全量集成测试与 CLI 验收测试
npm pack --dry-run        # 预览 npm 发布压缩包文件清单
```

---

## 开源协议

基于 [MIT License](./LICENSE) 开源发布。
