import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";

/**
 * MCP Apps 交互界面资源 URI（SEP-1865）
 */
export const DATA_LENS_UI_URI = "ui://data-lens/app.html";

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(CURRENT_DIR, "..", "..");

/**
 * 解析前端单文件构建产物 HTML 路径：
 * 1. 优先使用显式参数或环境变量 DATA_LENS_UI_HTML（便于前端热迭代调试）
 * 2. 其次查找同级 dist/ui/index.html（适用于编译后运行与 npm/npx 分发）
 * 3. 再查找项目根目录 dist/ui/index.html（适用于 tsx / Vitest 源码运行）
 */
export function resolveUiHtmlPath(customPath?: string): string {
  const envOverride = customPath ?? process.env.DATA_LENS_UI_HTML;
  if (envOverride && envOverride.trim().length > 0) {
    return path.resolve(envOverride.trim());
  }

  const candidates = [
    path.resolve(PROJECT_ROOT, "dist", "ui", "index.html"),
    path.resolve(CURRENT_DIR, "..", "ui", "index.html"),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return path.resolve(PROJECT_ROOT, "dist", "ui", "index.html");
}

/**
 * 使用 registerAppResource 注册 ui://data-lens/app.html 资源
 */
export function registerDataLensUiResource(
  server: McpServer,
  options: { uiHtmlPath?: string } = {},
): void {
  const resourceMeta = {
    ui: {
      prefersBorder: true,
      csp: {
        connectDomains: [] as string[],
        resourceDomains: [] as string[],
      },
    },
  };

  registerAppResource(
    server,
    "Data Lens Interactive Explorer",
    DATA_LENS_UI_URI,
    {
      description:
        "Interactive data exploration UI for CSV, JSON, and SQLite datasets (MCP Apps / SEP-1865).",
      mimeType: RESOURCE_MIME_TYPE,
      _meta: resourceMeta,
    },
    async () => {
      const htmlPath = resolveUiHtmlPath(options.uiHtmlPath);
      if (!fs.existsSync(htmlPath)) {
        throw new Error(
          `MCP App UI bundle not found at "${htmlPath}". Please run "npm run build" first.`,
        );
      }
      const html = await fsp.readFile(htmlPath, "utf-8");

      return {
        contents: [
          {
            uri: DATA_LENS_UI_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: resourceMeta,
          },
        ],
      };
    },
  );
}
