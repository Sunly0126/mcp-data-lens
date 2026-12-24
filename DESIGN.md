# mcp-data-lens 设计文档（DESIGN.md）

> 一个符合最新 **MCP Apps（SEP-1865）** 规范的本地 CSV / JSON / SQLite 交互式数据探索 MCP Server。

---

## 1. 项目目标与设计原则

`mcp-data-lens` 旨在为 AI 助手与本地数据文件之间建立安全、轻量、可交互的数据探索桥梁：

- **标准合规**：完整遵循 MCP TypeScript SDK v2 与 MCP Apps（SEP-1865）规范，通过 `registerAppTool` 与 `registerAppResource` 将数据探查工具与 `ui://data-lens/app.html` 交互视图绑定。
- **零原生编译痛点**：使用纯 JS 的 `papaparse` 解析 CSV/TSV，结合 Node.js 内置 `node:sqlite`（`DatabaseSync`）承载 SQLite 读取与内存关系表查询，无需 `node-gyp` / C++ 编译环境。
- **双传输模式**：开箱支持 `--stdio`（本地客户端）与 Streamable HTTP（默认端口 `3001`，远程或独立服务）两种启动方式。
- **最小权限与路径安全**：所有本地文件访问均经过 `PathGuard` 路径规范化、`realpath` 防符号链接穿越与目录白名单校验，默认仅允许读取受控工作目录。
- **模型友好 + UI 高效**：工具返回同时提供 `content`（供 LLM 阅读的精炼摘要）与 `structuredContent`（供前端 UI 渲染的结构化数据），并限制单次返回体积。

---

## 2. 技术选型与依赖兼容性说明

经过对 npm registry 最新版本的实测核对（Node `v24.21.0` / npm `11.19.0`）：

| 依赖包 | 选定版本 | 角色与兼容性说明 |
| --- | --- | --- |
| `@modelcontextprotocol/ext-apps` | `^2.2.0` | 最新 MCP Apps（SEP-1865）官方扩展库，提供 `registerAppTool`、`registerAppResource`、`RESOURCE_MIME_TYPE` |
| `@modelcontextprotocol/server` | `^2.6.0` | MCP TypeScript SDK v2 核心服务端包，满足 `ext-apps@2.2.0` 的 `peerDependencies`（`^2.0.0`），**无版本冲突** |
| `@modelcontextprotocol/node` | `^2.1.3` | 官方 Node.js Streamable HTTP 传输适配器（`NodeStreamableHTTPServerTransport`） |
| `@modelcontextprotocol/client` | `^2.6.0` | 满足 `ext-apps@2.2.0` 的非可选 `peerDependencies`（`^2.0.0`），并用于本地沙箱桥接与 Vitest 集成测试 |
| `zod` | `^4.2.0` | Schema 校验，直接对齐 `@modelcontextprotocol/ext-apps@2.2.0` 的 `peerDependencies: { "zod": "^4.2.0" }` |
| `papaparse` | `^5.5.0` | 零原生依赖、高容错 CSV/TSV 解析器 |
| `node:sqlite` | Node 内置 | 零安装、零编译的 SQLite3 同步引擎（`DatabaseSync`），用于直接只读访问 `.sqlite/.db` 文件以及将 CSV/JSON 导入内存表执行统一查询 |
| `vitest` | `^3.x` / 最新 | 现代化 TypeScript 自动化测试框架 |

> **Node 版本说明**：本项目在 `package.json` 中声明 `"node": ">=22.13.0"`（Node 22.13+ / Node 24+ 默认内置无实验标志的 `node:sqlite`）。服务端通过 `src/engine/sqlite-runtime.ts` 在运行时按需动态 `await import("node:sqlite")` 并校验版本，确保低版本 Node 执行 `--help` / `--version` 时不会顶层崩溃，并在启动引擎时给出清晰的版本升级提示。

---

## 3. 系统架构图

```mermaid
flowchart TB
    subgraph Host["MCP Host (Antigravity / Claude / Cursor / Custom Client)"]
        LLM["LLM Agent"]
        UIFrame["Sandboxed MCP App Iframe<br/>(ui://data-lens/app.html)"]
        LLM <-->|"tools/call & content"| HostBridge["Host MCP Client"]
        UIFrame <-->|"postMessage JSON-RPC<br/>(callServerTool / ontoolresult)"| HostBridge
    end

    subgraph Transport["Transport Layer"]
        Stdio["StdioServerTransport<br/>(--stdio)"]
        HTTP["Streamable HTTP Server<br/>(default :3001 /mcp)"]
    end

    HostBridge <--> Transport

    subgraph Server["mcp-data-lens MCP Server (McpServer v2)"]
        T1["inspect_dataset<br/>(_meta.ui.resourceUri)"]
        T2["query_dataset<br/>(model + app)"]
        T3["compute_distribution<br/>(model + app)"]
        R1["Resource: ui://data-lens/app.html<br/>(text/html;profile=mcp-app)"]
    end

    Transport <--> Server

    subgraph Core["Security & Data Engine"]
        Guard["PathGuard<br/>(白名单目录 / realpath 防穿越 / 后缀与体积校验)"]
        Loaders["Format Loaders<br/>(CSV: papaparse / JSON / SQLite: node:sqlite)"]
        Cache["DatasetEngine & In-Memory SQLite Cache<br/>(按文件路径+mtime 缓存句柄与统计)"]
        Stats["Stats & Distribution Engine<br/>(类型推断 / 缺失率 / min-max-mean-median / 分箱 / 采样)"]
    end

    T1 & T2 & T3 --> Guard
    Guard --> Cache
    Cache --> Loaders
    Cache --> Stats
    R1 -->|"fs.readFile"| DistUI["dist/ui/index.html"]
    Loaders --> LocalFS[("Local Files<br/>.csv / .json / .sqlite")]
```

---

## 4. 目录结构

```text
mcp-data-lens/
├── DESIGN.md                       # 本文档：架构图、目录结构、工具契约与资源定义
├── README.md                       # 英文主文档（面向 GitHub / npm）
├── README.zh-CN.md                 # 简体中文完整文档
├── LICENSE                         # MIT 开源许可证
├── package.json                    # ESM 包配置、bin 入口、files 白名单与脚本
├── tsconfig.json                   # 服务端 TypeScript 严格模式配置
├── tsconfig.ui.json                # 前端 UI TypeScript 严格模式配置
├── vite.config.ts                  # Vite + React + Tailwind + vite-plugin-singlefile 配置
├── eslint.config.js                # ESLint 9 Flat Config（TS + React Hooks）
├── vitest.config.ts                # Vitest 测试配置
├── examples/
│   └── ecommerce_sample.csv        # 内置示例数据集（500 行，含正常值、缺失值与异常值）
├── scripts/
│   ├── clean.mjs                   # 跨平台清理 dist 目录
│   └── generate-sample.mjs         # 可复现生成 examples/ecommerce_sample.csv 的脚本
├── dev/
│   ├── host-sandbox.html           # 本地 MCP Apps 宿主沙箱页（sandbox="allow-scripts" + 严格 CSP）
│   └── sandbox-server.ts           # 本地沙箱桥接服务（npm run dev:sandbox）
├── ui/
│   ├── index.html                  # 前端单文件入口 HTML
│   └── src/
│       ├── main.tsx                # React 19 入口
│       ├── App.tsx                 # MCP Apps SDK 通信与状态编排
│       ├── styles.css              # Tailwind v4 + 宿主明暗主题 CSS 变量适配
│       ├── types.ts                # 前端协议数据结构
│       ├── format.ts               # 数值格式化与 1.5×IQR 异常值判定
│       └── components/
│           ├── OverviewBar.tsx     # 概览 KPI 栏、列类型胶囊与 AI 上下文回传按钮
│           ├── DataTablePanel.tsx  # 服务端实时排序/搜索/筛选/分页数据表
│           ├── ChartPanel.tsx      # 一键图表切换控制栏（直方图/分组柱状图/散点图）
│           └── SvgCharts.tsx       # 零依赖纯 SVG 轻量图表渲染器
├── src/
│   ├── index.ts                    # CLI 入口（--stdio / --http / --port / --host / --allowed-dir）
│   ├── server.ts                   # createDataLensServer() 工厂，统一注册 Tools 与 Resource
│   ├── resources/
│   │   └── ui-resource.ts          # registerAppResource 注册 ui://data-lens/app.html
│   ├── transports/
│   │   ├── stdio.ts                # Stdio 模式启动器
│   │   └── http.ts                 # Streamable HTTP 模式启动器（默认监听 127.0.0.1:3001）
│   ├── security/
│   │   └── path-guard.ts           # 本地路径安全守卫
│   ├── engine/
│   │   ├── types.ts                # 数据集、列画像、查询、聚合、分布等核心类型
│   │   ├── sqlite-runtime.ts       # Node >=22.13 检测与 node:sqlite 运行时按需动态加载
│   │   ├── stats.ts                # 类型推断、缺失率、基础统计、分箱算法与散点采样
│   │   ├── loaders.ts              # CSV / JSON / SQLite（有界采样）文件解析与表加载
│   │   └── dataset-engine.ts       # 数据集缓存、SQLite 参数化查询、分页排序过滤与分组聚合
│   └── tools/
│       ├── inspect-dataset.ts      # inspect_dataset 工具注册与处理
│       ├── query-dataset.ts        # query_dataset 工具注册与处理
│       └── compute-distribution.ts # compute_distribution 工具注册与处理
├── dist/                           # 发布构建产物目录（gitignore，发布由 files 白名单精确控制）
│   ├── index.js                    # 可执行 CLI 入口（bin: mcp-data-lens）
│   ├── server.js                   # 库导出入口
│   ├── resources/
│   │   └── ui-resource.js          # 与 dist/ui/index.html 物理隔离，防止构建互删
│   └── ui/
│       └── index.html              # Vite SingleFile 前端单文件产物
└── tests/
    └── integration.test.ts         # Vitest 端到端集成测试与 CLI 参数/产物验证
```

---

## 5. 路径安全校验（`PathGuard`）

为防止路径穿越（Path Traversal）与任意系统文件读取，所有读取本地文件的操作必须经过 `PathGuard.resolveSafePath(inputPath)`：

1. **允许目录白名单**：
   - 默认包含：`process.cwd()` 与包内置的 `examples/` 目录。
   - 支持通过启动参数 `--allowed-dir <dir>`（可重复指定）或环境变量 `DATA_LENS_ALLOWED_DIRS`（以 `,` 或 `;` 分隔）追加允许根目录。
2. **安全检查流程**：
   - 拒绝空路径或包含 `\0`（NUL 字节）的路径。
   - 相对路径基于当前工作目录解析为绝对路径。
   - 校验目标文件存在且 `stat.isFile()` 为真。
   - 使用 `fs.realpathSync` 解析符号链接真实路径，避免通过软链接逃逸到白名单目录之外。
   - 检查真实路径是否严格落在任一允许根目录（同样做 `realpathSync` 规范化）内部。
   - 校验文件扩展名属于允许集合：`.csv`、`.tsv`、`.json`、`.sqlite`、`.sqlite3`、`.db`。
   - 校验文件体积未超过限制（默认 `100 MiB`，可通过 `DATA_LENS_MAX_FILE_BYTES` 调整）。

---

## 6. MCP Tools 契约定义

所有工具均通过 `@modelcontextprotocol/ext-apps/server` 的 `registerAppTool` 注册，使用 `zod` v4 定义输入 Schema，返回标准 `CallToolResult`（同时包含 `content` 文本摘要与 `structuredContent` 结构化数据）。

### 6.1 `inspect_dataset`

- **用途**：加载并探查本地 `.csv` / `.json` / `.sqlite` 文件，返回数据集摘要、列画像、前 N 行预览及数值列基础统计，并触发宿主渲染交互式 MCP App UI。
- **UI 元数据（`_meta`）**：
  ```json
  {
    "ui": {
      "visibility": ["model", "app"]
    }
  }
  ```
- **输入 Schema**：
  | 字段 | 类型 | 必填 | 默认值 | 说明 |
  | --- | --- | --- | --- | --- |
  | `filePath` | `string` | 否* | 内置示例 CSV | 本地数据文件路径（相对路径基于 cwd）；若省略且存在内置示例则默认加载示例文件以支持无参 UI 入口 |
  | `tableName` | `string` | 否 | 首张用户表 | 仅 `.sqlite`/`.db` 文件有效，指定待探查的表名 |
  | `previewRows` | `integer (1..200)` | 否 | `50` | 预览返回行数 |
  | `delimiter` | `string` | 否 | 自动检测 | CSV 自定义分隔符（如 `,`、`\t`、`;`） |
- **`structuredContent` 输出结构**：
  ```ts
  interface InspectDatasetResult {
    datasetId: string;               // 供后续 query_dataset / compute_distribution 复用的标识
    filePath: string;                // 规范化后的安全路径
    fileName: string;
    format: "csv" | "json" | "sqlite";
    tableName?: string;              // SQLite 当前表名
    availableTables?: string[];      // SQLite 可选表列表
    rowCount: number;                // 总行数
    columnCount: number;             // 总列数
    columns: Array<{
      name: string;
      inferredType: "integer" | "number" | "boolean" | "date" | "string" | "null";
      nonNullCount: number;
      nullCount: number;
      missingRate: number;           // 0 ~ 1（保留 4 位小数）
      distinctCount: number;
      numericStats?: {
        count: number;
        min: number;
        max: number;
        mean: number;
        median: number;
        stdDev: number;
        q1: number;
        q3: number;
        outlierCount: number;        // 基于 1.5*IQR 规则检测的异常值数量
      };
    }>;
    preview: Record<string, unknown>[]; // 默认前 50 行
    previewLimit: number;
  }
  ```

### 6.2 `query_dataset`

- **用途**：对指定数据集执行关键字搜索、多条件过滤、列排序、分页读取或分组聚合（`groupBy` + `count/sum/avg/min/max`），供前端 UI 通过 `app.callServerTool` 反向调用，也可由 LLM 直接调用。
- **UI 元数据（`_meta`）**：
  ```json
  {
    "ui": {
      "visibility": ["model", "app"]
    }
  }
  ```
- **输入 Schema**：
  | 字段 | 类型 | 必填 | 默认值 | 说明 |
  | --- | --- | --- | --- | --- |
  | `datasetId` | `string` | 二选一 | - | `inspect_dataset` 返回的数据集 ID |
  | `filePath` | `string` | 二选一 | - | 本地文件路径（未预先 inspect 时自动加载） |
  | `tableName` | `string` | 否 | 首张表 | SQLite 表名 |
  | `search` | `string` | 否 | - | 全局跨列关键字模糊搜索（大小写不敏感） |
  | `filters` | `FilterCondition[]` | 否 | `[]` | 结构化过滤条件数组 |
  | `sort` | `{ column: string; direction: "asc" \| "desc" }` | 否 | - | 排序列与方向 |
  | `page` | `integer (>=1)` | 否 | `1` | 页码（从 1 开始） |
  | `pageSize` | `integer (1..500)` | 否 | `50` | 每页行数 |
  | `groupBy` | `string[]` | 否 | - | 非空时进入分组聚合模式 |
  | `aggregations` | `AggregationSpec[]` | 否 | `[{ op: "count", alias: "count" }]` | 分组聚合指标（`count` / `sum` / `avg` / `min` / `max`） |
- **`FilterCondition` 定义**：
  ```ts
  {
    column: string;
    operator:
      | "eq" | "neq"
      | "gt" | "gte" | "lt" | "lte"
      | "contains" | "startsWith" | "endsWith"
      | "in" | "isNull" | "isNotNull";
    value?: string | number | boolean | Array<string | number | boolean>;
  }
  ```
- **`structuredContent` 输出结构**：
  - **明细分页模式（`mode: "rows"`）**：
    ```ts
    {
      mode: "rows";
      datasetId: string;
      totalRows: number;
      filteredRows: number;
      page: number;
      pageSize: number;
      totalPages: number;
      columns: string[];
      rows: Record<string, unknown>[];
    }
    ```
  - **分组聚合模式（`mode: "aggregate"`）**：
    ```ts
    {
      mode: "aggregate";
      datasetId: string;
      totalRows: number;
      filteredRows: number;
      groupBy: string[];
      page: number;
      pageSize: number;
      totalGroups: number;
      totalPages: number;
      columns: string[];
      rows: Record<string, unknown>[];
    }
    ```
- **安全保证**：所有列名必须严格存在于数据集已注册的 Schema 列名集合中（防止 SQL 注入），标识符统一双引号转义，所有过滤与搜索值全部通过 SQLite 绑定参数（`?`）传入。

### 6.3 `compute_distribution`

- **用途**：为前端直方图与散点图计算精简分布数据，支持在叠加 `search` / `filters` 过滤子集上实时计算。
- **UI 元数据（`_meta`）**：
  ```json
  {
    "ui": {
      "visibility": ["model", "app"]
    }
  }
  ```
- **输入 Schema**：
  | 字段 | 类型 | 必填 | 默认值 | 说明 |
  | --- | --- | --- | --- | --- |
  | `datasetId` | `string` | 二选一 | - | 已加载的数据集 ID |
  | `filePath` | `string` | 二选一 | - | 本地文件路径 |
  | `tableName` | `string` | 否 | 首张表 | SQLite 表名 |
  | `mode` | `"histogram" \| "scatter"` | 是 | - | 计算模式 |
  | `column` | `string` | 是 | - | 直方图目标数值列 / 散点图 X 轴数值列 |
  | `yColumn` | `string` | 散点图必填 | - | 散点图 Y 轴数值列 |
  | `colorColumn` | `string` | 否 | - | 散点图可选分类着色列 |
  | `bins` | `integer (2..100)` | 否 | 自动 | 直方图分箱数量（默认采用 Sturges 公式 `ceil(log2(n) + 1)` 并钳位在 `5..30`） |
  | `maxPoints` | `integer (10..5000)` | 否 | `1000` | 散点图最大返回点数（超限时采用均匀步长采样确保确定性与代表性） |
  | `search` | `string` | 否 | - | 可选全局搜索过滤 |
  | `filters` | `FilterCondition[]` | 否 | `[]` | 可选条件过滤 |
- **`structuredContent` 输出结构**：
  - **直方图（`mode: "histogram"`）**：
    ```ts
    {
      mode: "histogram";
      datasetId: string;
      column: string;
      totalValid: number;
      min: number | null;
      max: number | null;
      binWidth: number;
      bins: Array<{
        index: number;
        start: number;
        end: number;
        label: string;
        count: number;
        ratio: number;
      }>;
    }
    ```
  - **散点图（`mode: "scatter"`）**：
    ```ts
    {
      mode: "scatter";
      datasetId: string;
      xColumn: string;
      yColumn: string;
      colorColumn?: string;
      totalValid: number;
      sampledCount: number;
      xRange: [number, number] | null;
      yRange: [number, number] | null;
      points: Array<{
        x: number;
        y: number;
        color?: string | number | null;
      }>;
    }
    ```

---

## 7. `ui://data-lens/app.html` 资源定义

通过 `@modelcontextprotocol/ext-apps/server` 的 `registerAppResource` 注册：

- **URI**：`ui://data-lens/app.html`
- **Name**：`Data Lens Interactive Explorer`
- **MIME Type**：`RESOURCE_MIME_TYPE`（值：`text/html;profile=mcp-app`）
- **资源元数据（`_meta`）**：
  ```json
  {
    "ui": {
      "prefersBorder": true,
      "csp": {
        "connectDomains": [],
        "resourceDomains": []
      }
    }
  }
  ```
- **内容来源**：
  - 默认读取构建产物 `dist/ui/index.html`（相对于编译后模块路径自动定位，支持从任意工作目录启动）。
  - 支持环境变量 `DATA_LENS_UI_HTML` 指定自定义 HTML 路径，方便 UI 开发热替换调试。
- **当前实现（M2+ 生产单文件工作台）**：
  - 使用 Vite + React 19 + Tailwind CSS v4 + `vite-plugin-singlefile` 将全部 JS、CSS 与纯 SVG 图表内联打包为单个 `dist/ui/index.html`（~145 KB gzipped，零外部依赖）。
  - 通过 `@modelcontextprotocol/ext-apps/react`（`useApp` / `useHostStyles`）与宿主双向通信，完整兼容 `sandbox="allow-scripts"`（无 `allow-forms`）与 `default-src 'none'` 严格 CSP。

---

## 8. 里程碑与发布验收清单

- [x] **M1 核心引擎与 MCP 协议**：设计文档、路径安全守卫、`papaparse` + `node:sqlite` 数据引擎、三大工具、`ui://data-lens/app.html`、`--stdio` / Streamable HTTP 双传输、示例数据与 Vitest 集成测试。
- [x] **M2 交互式前端与沙箱验收**：Vite + React + Tailwind + `vite-plugin-singlefile` 高密度数据工作台、服务端实时排序/搜索/筛选/分页、纯 SVG 直方图/分组柱状图/散点图、AI 上下文回传、本地 MCP Host 沙箱（`npm run dev:sandbox`）700px 窄宽零溢出与零控制台报错验收。
- [x] **M3 开源发布打磨**：`bin` 与 `files` 白名单、`--stdio` / `--http` / `--version` CLI 参数完善、ESLint 9 静态检查、中英文双语 README、CLI 编译产物测试与 `npm pack --dry-run` 打包产物核验。
