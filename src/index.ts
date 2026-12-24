#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SERVER_NAME, SERVER_VERSION } from "./server.js";
import { formatHostForUrl, startHttpServer } from "./transports/http.js";
import { startStdioServer } from "./transports/stdio.js";

export type TransportMode = "stdio" | "http";

export interface CliArgs {
  transport: TransportMode;
  port: number;
  host: string;
  allowedDirs: string[];
  corsOrigins: string[];
  uiHtmlPath?: string;
  help: boolean;
  version: boolean;
}

/**
 * 解析 CLI 启动参数，支持 --stdio 与 --http 双传输模式
 */
export function parseCliArgs(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): CliArgs {
  let explicitStdio = false;
  let explicitHttp = false;

  const envPort = env.PORT ? Number(env.PORT) : 3001;
  const args: CliArgs = {
    transport: "http",
    port: Number.isFinite(envPort) && envPort >= 0 ? envPort : 3001,
    host: env.HOST ?? "127.0.0.1",
    allowedDirs: [],
    corsOrigins: [],
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--stdio") {
      explicitStdio = true;
    } else if (token === "--http") {
      explicitHttp = true;
    } else if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--version" || token === "-v") {
      args.version = true;
    } else if (token === "--port" || token === "-p") {
      const value = argv[i + 1];
      const parsed = value !== undefined ? Number(value) : Number.NaN;
      if (
        !value ||
        !Number.isInteger(parsed) ||
        parsed < 0 ||
        parsed > 65535
      ) {
        throw new Error(
          `--port requires a valid port number (0-65535), received: ${value ?? "(empty)"}`,
        );
      }
      args.port = parsed;
      i += 1;
    } else if (token === "--host") {
      const value = argv[i + 1];
      if (!value) {
        throw new Error("--host requires a bind address.");
      }
      args.host = value;
      i += 1;
    } else if (token === "--allowed-dir") {
      const value = argv[i + 1];
      if (!value) {
        throw new Error("--allowed-dir requires a directory path.");
      }
      args.allowedDirs.push(value);
      i += 1;
    } else if (token === "--cors-origin") {
      const value = argv[i + 1];
      if (!value) {
        throw new Error("--cors-origin requires an origin URL.");
      }
      args.corsOrigins.push(value);
      i += 1;
    } else if (token === "--ui-html") {
      const value = argv[i + 1];
      if (!value) {
        throw new Error("--ui-html requires a file path.");
      }
      args.uiHtmlPath = value;
      i += 1;
    } else {
      throw new Error(`Unknown option: ${token} (use --help for usage)`);
    }
  }

  if (explicitStdio && explicitHttp) {
    throw new Error("Options --stdio and --http cannot be used together.");
  }

  args.transport = explicitStdio ? "stdio" : "http";
  return args;
}

export function formatHelpText(): string {
  return `${SERVER_NAME} v${SERVER_VERSION} — Interactive local CSV/JSON/SQLite data exploration MCP Server (SEP-1865)

Usage:
  npx ${SERVER_NAME} [options]

Transport Modes:
  --stdio                 Start over Stdio transport (for Claude Desktop, VS Code, Cursor)
  --http                  Start over Streamable HTTP transport (default, /mcp + /health)

Options:
  -p, --port <number>     Port for Streamable HTTP mode (default: 3001, or PORT env)
  --host <address>        Bind host for Streamable HTTP mode (default: 127.0.0.1, or HOST env)
  --allowed-dir <path>    Allow reading local datasets under this directory (repeatable)
  --cors-origin <origin>  Allow additional exact CORS origin in HTTP mode (repeatable)
  --ui-html <path>        Override the HTML bundle served at ui://data-lens/app.html
  -v, --version           Print version number and exit
  -h, --help              Show this help message and exit

Examples:
  npx ${SERVER_NAME} --stdio --allowed-dir ./data
  npx ${SERVER_NAME} --http --port 3001 --allowed-dir ./examples
`;
}

export async function main(
  argv: string[] = process.argv.slice(2),
): Promise<void> {
  const cli = parseCliArgs(argv);
  if (cli.help) {
    console.log(formatHelpText());
    return;
  }
  if (cli.version) {
    console.log(SERVER_VERSION);
    return;
  }

  const serverOptions = {
    ...(cli.allowedDirs.length > 0 ? { allowedDirs: cli.allowedDirs } : {}),
    ...(cli.uiHtmlPath ? { uiHtmlPath: cli.uiHtmlPath } : {}),
  };

  if (cli.transport === "stdio") {
    const running = await startStdioServer(serverOptions);
    const shutdown = () => {
      void running.close().finally(() => process.exit(0));
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    return;
  }

  const running = await startHttpServer({
    ...serverOptions,
    host: cli.host,
    port: cli.port,
    ...(cli.corsOrigins.length > 0 ? { corsOrigins: cli.corsOrigins } : {}),
  });

  const healthUrl = `http://${formatHostForUrl(running.host)}:${running.port}/health`;
  console.error(
    `[${SERVER_NAME}] Streamable HTTP server listening at ${running.url} (health: ${healthUrl})`,
  );

  const shutdown = () => {
    void running.close().finally(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

function resolveRealPathSafe(targetPath: string): string {
  let resolved: string;
  try {
    resolved = fs.realpathSync(targetPath);
  } catch {
    resolved = path.resolve(targetPath);
  }
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

const isDirectEntry =
  process.argv[1] !== undefined &&
  resolveRealPathSafe(fileURLToPath(import.meta.url)) ===
    resolveRealPathSafe(process.argv[1]);

if (isDirectEntry) {
  main().catch((error) => {
    console.error(
      `[${SERVER_NAME}] Fatal error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  });
}
