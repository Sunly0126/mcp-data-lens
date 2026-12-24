import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  localhostHostValidation,
  localhostOriginValidation,
  NodeStreamableHTTPServerTransport,
} from "@modelcontextprotocol/node";
import {
  createDataLensEngine,
  createDataLensServer,
  SERVER_NAME,
  SERVER_VERSION,
  type DataLensServerOptions,
} from "../server.js";

export interface HttpServerOptions extends DataLensServerOptions {
  /** 监听端口，默认 3001 */
  port?: number;
  /** 监听地址，默认 127.0.0.1 */
  host?: string;
  /** 额外允许的精确跨站 CORS Origin 白名单（默认仅允许 localhost/127.0.0.1/[::1] 回环源） */
  corsOrigins?: string[];
}

export interface RunningHttpServer {
  httpServer: http.Server;
  host: string;
  port: number;
  url: string;
  close: () => Promise<void>;
}

export function formatHostForUrl(host: string): string {
  if (host.includes(":") && !host.startsWith("[") && !host.endsWith("]")) {
    return `[${host}]`;
  }
  return host;
}

function normalizeOriginList(origins?: string[]): Set<string> {
  const normalized = new Set<string>();
  if (!origins) {
    return normalized;
  }
  for (const raw of origins) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      normalized.add(new URL(trimmed).origin);
    } catch {
      throw new Error(`Invalid --cors-origin URL: "${trimmed}"`);
    }
  }
  return normalized;
}

function setCorsHeadersForAllowedOrigin(
  res: ServerResponse,
  origin: string,
): void {
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID",
  );
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");
}

function isLocalhostBind(host: string): boolean {
  return (
    host === "127.0.0.1" ||
    host === "localhost" ||
    host === "::1" ||
    host === "[::1]"
  );
}

/**
 * 以 Streamable HTTP 传输方式启动 mcp-data-lens MCP Server（默认端口 3001）
 */
export async function startHttpServer(
  options: HttpServerOptions = {},
): Promise<RunningHttpServer> {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 3001;
  const customOrigins = normalizeOriginList(options.corsOrigins);

  // 在 HTTP 模式下跨请求共享同一个 DatasetEngine，使 inspect_dataset 返回的 datasetId 可直接被后续调用复用
  const { engine } = createDataLensEngine(options);
  const validateLocalHost = isLocalhostBind(host)
    ? localhostHostValidation()
    : undefined;
  const validateLocalOrigin = localhostOriginValidation();

  const safeBaseUrl = `http://${formatHostForUrl(host)}:${requestedPort}`;

  const handleRequest = async (
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    try {
      // 1. 回环绑定下校验 Host 请求头，防范 DNS Rebinding
      if (validateLocalHost && !validateLocalHost(req, res)) {
        return;
      }

      // 2. 严格校验 Origin 请求头（无 Origin 头的非浏览器客户端放行；跨站非法 Origin 含 OPTIONS 预检一律 403）
      const rawOrigin = req.headers.origin;
      if (rawOrigin !== undefined) {
        let allowedByCustom = false;
        if (customOrigins.size > 0) {
          try {
            allowedByCustom = customOrigins.has(new URL(rawOrigin).origin);
          } catch {
            allowedByCustom = false;
          }
        }

        if (!allowedByCustom && !validateLocalOrigin(req, res)) {
          return;
        }

        setCorsHeadersForAllowedOrigin(res, rawOrigin);
      }

      // 3. 处理通过 Origin 校验后的 CORS 预检请求
      if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
      }

      // 4. 安全解析请求路径（拒绝 protocol-relative "//..." 与畸形 URI，且不信任未校验的 req.headers.host）
      const rawTarget = req.url ?? "/";
      if (!rawTarget.startsWith("/") || rawTarget.startsWith("//")) {
        res.writeHead(400, {
          "Content-Type": "application/json; charset=utf-8",
        });
        res.end(JSON.stringify({ error: "Bad Request: malformed URL" }));
        return;
      }

      let requestUrl: URL;
      try {
        requestUrl = new URL(rawTarget, safeBaseUrl);
      } catch {
        res.writeHead(400, {
          "Content-Type": "application/json; charset=utf-8",
        });
        res.end(JSON.stringify({ error: "Bad Request: malformed URL" }));
        return;
      }

      if (requestUrl.pathname === "/health" && req.method === "GET") {
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
        });
        res.end(
          JSON.stringify({
            status: "ok",
            name: SERVER_NAME,
            version: SERVER_VERSION,
            transport: "streamable-http",
          }),
        );
        return;
      }

      if (requestUrl.pathname !== "/mcp") {
        res.writeHead(404, {
          "Content-Type": "application/json; charset=utf-8",
        });
        res.end(
          JSON.stringify({
            error: "Not Found",
            endpoints: ["/mcp", "/health"],
          }),
        );
        return;
      }

      // 无状态 Streamable HTTP：每个请求绑定轻量 McpServer，复用共享的 DatasetEngine
      const ctx = createDataLensServer({
        ...options,
        engine,
      });
      const transport = new NodeStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
      });

      res.on("close", () => {
        void transport.close().catch(() => {});
        void ctx.server.close().catch(() => {});
      });

      await ctx.server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (error) {
      console.error("[mcp-data-lens] HTTP transport error:", error);
      if (!res.headersSent) {
        res.writeHead(500, {
          "Content-Type": "application/json; charset=utf-8",
        });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: {
              code: -32603,
              message: "Internal server error",
            },
            id: null,
          }),
        );
      } else {
        res.destroy();
      }
    }
  };

  const httpServer = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      console.error("[mcp-data-lens] Unhandled HTTP handler error:", err);
      if (!res.headersSent) {
        res.writeHead(500, {
          "Content-Type": "application/json; charset=utf-8",
        });
        res.end(JSON.stringify({ error: "Internal server error" }));
      } else {
        res.destroy();
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    const listenHost =
      host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
    httpServer.listen(requestedPort, listenHost, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  const address = httpServer.address() as AddressInfo | null;
  const actualPort = address?.port ?? requestedPort;
  const url = `http://${formatHostForUrl(host)}:${actualPort}/mcp`;

  return {
    httpServer,
    host,
    port: actualPort,
    url,
    close: async () => {
      await new Promise<void>((resolve) => {
        const forceTimer = setTimeout(() => {
          httpServer.closeAllConnections?.();
          resolve();
        }, 1500);
        forceTimer.unref();

        httpServer.close(() => {
          clearTimeout(forceTimer);
          resolve();
        });
        httpServer.closeAllConnections?.();
      });
      engine.close();
    },
  };
}
