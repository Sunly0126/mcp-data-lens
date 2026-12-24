import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/server";
import { DatasetEngine } from "./engine/dataset-engine.js";
import { registerDataLensUiResource } from "./resources/ui-resource.js";
import {
  isUnsafeDefaultDirectory,
  parseAllowedDirsEnv,
  PathGuard,
  type PathGuardOptions,
} from "./security/path-guard.js";
import { registerComputeDistributionTool } from "./tools/compute-distribution.js";
import { registerInspectDatasetTool } from "./tools/inspect-dataset.js";
import { registerQueryDatasetTool } from "./tools/query-dataset.js";

export const SERVER_NAME = "mcp-data-lens";
export const SERVER_VERSION = "0.1.0";

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(CURRENT_DIR, "..");
const BUILTIN_EXAMPLES_DIR = path.resolve(PROJECT_ROOT, "examples");
const BUILTIN_SAMPLE_CSV = path.resolve(
  BUILTIN_EXAMPLES_DIR,
  "ecommerce_sample.csv",
);

export interface DataLensServerOptions {
  /** 允许访问的根目录白名单（未显式传入时默认包含安全的 process.cwd() 及内置 examples 目录） */
  allowedDirs?: string[];
  /** 解析相对路径时的基准目录（默认 process.cwd()） */
  baseDir?: string;
  /** 单文件最大字节数（默认 100 MiB） */
  maxFileSizeBytes?: number;
  /** 可选自定义 UI HTML 路径 */
  uiHtmlPath?: string;
  /** 外部注入的共享 DatasetEngine（例如 HTTP 多请求共享数据集缓存） */
  engine?: DatasetEngine;
  /** 可选自定义默认示例路径 */
  defaultExamplePath?: string;
}

export interface DataLensServerContext {
  server: McpServer;
  engine: DatasetEngine;
  pathGuard: PathGuard;
  close: () => Promise<void>;
}

/**
 * 构建默认 PathGuard 与 DatasetEngine
 */
export function createDataLensEngine(options: DataLensServerOptions = {}): {
  engine: DatasetEngine;
  pathGuard: PathGuard;
} {
  const baseDir = path.resolve(options.baseDir ?? process.cwd());
  const cliAllowed = (options.allowedDirs ?? []).filter(
    (d) => d && d.trim().length > 0,
  );
  const envAllowed = parseAllowedDirsEnv(process.env.DATA_LENS_ALLOWED_DIRS);

  // 合并 CLI --allowed-dir 与环境变量 DATA_LENS_ALLOWED_DIRS，避免传入其一时静默丢弃另一项
  const explicitAllowed = [...cliAllowed, ...envAllowed];

  const allowedDirs: string[] = [];
  if (explicitAllowed.length > 0) {
    allowedDirs.push(...explicitAllowed);
  } else {
    if (isUnsafeDefaultDirectory(baseDir)) {
      throw new Error(
        "安全限制：拒绝在未指定 --allowed-dir 的情况下默认开放用户主目录或磁盘根目录。请通过 --allowed-dir <path> 或 DATA_LENS_ALLOWED_DIRS 显式指定数据目录。",
      );
    }
    allowedDirs.push(baseDir);
    if (fs.existsSync(BUILTIN_EXAMPLES_DIR)) {
      allowedDirs.push(BUILTIN_EXAMPLES_DIR);
    }
  }

  const maxBytesEnv = process.env.DATA_LENS_MAX_FILE_BYTES
    ? Number(process.env.DATA_LENS_MAX_FILE_BYTES)
    : undefined;
  const maxFileSizeBytes =
    options.maxFileSizeBytes ??
    (maxBytesEnv && Number.isFinite(maxBytesEnv) && maxBytesEnv > 0
      ? maxBytesEnv
      : undefined);

  const guardOptions: PathGuardOptions = {
    allowedDirs,
    baseDir,
    ...(maxFileSizeBytes ? { maxFileSizeBytes } : {}),
  };

  const pathGuard = new PathGuard(guardOptions);

  // 仅当内置示例文件确实存在且处于当前 PathGuard 白名单内时才将其设为默认回退路径
  const canUseBuiltinSample =
    fs.existsSync(BUILTIN_SAMPLE_CSV) &&
    pathGuard.isPathAllowed(BUILTIN_SAMPLE_CSV);
  const defaultExamplePath =
    options.defaultExamplePath ??
    (canUseBuiltinSample ? BUILTIN_SAMPLE_CSV : undefined);

  const engine = new DatasetEngine({
    pathGuard,
    defaultExamplePath,
  });

  return { engine, pathGuard };
}

/**
 * 创建已注册全部 MCP Tools 与 MCP App UI Resource 的 McpServer 实例
 */
export function createDataLensServer(
  options: DataLensServerOptions = {},
): DataLensServerContext {
  const ownsEngine = !options.engine;
  const created = options.engine
    ? {
        engine: options.engine,
        pathGuard: options.engine.getPathGuard(),
      }
    : createDataLensEngine(options);

  const server = new McpServer(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
    },
  );

  // 注册 MCP App UI 资源（ui://data-lens/app.html）
  registerDataLensUiResource(server, { uiHtmlPath: options.uiHtmlPath });

  // 注册三大核心数据探索工具
  registerInspectDatasetTool(server, created.engine);
  registerQueryDatasetTool(server, created.engine);
  registerComputeDistributionTool(server, created.engine);

  return {
    server,
    engine: created.engine,
    pathGuard: created.pathGuard,
    close: async () => {
      await server.close();
      if (ownsEngine) {
        created.engine.close();
      }
    },
  };
}

export { DATA_LENS_UI_URI } from "./resources/ui-resource.js";
export { DatasetEngine } from "./engine/dataset-engine.js";
export {
  isUnsafeDefaultDirectory,
  PathGuard,
} from "./security/path-guard.js";
export type * from "./engine/types.js";
