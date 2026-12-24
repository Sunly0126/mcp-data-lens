import fsp from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { DATA_LENS_UI_URI } from "../src/server.js";
import { startHttpServer } from "../src/transports/http.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const HOST_SANDBOX_HTML = path.resolve(__dirname, "host-sandbox.html");

const SANDBOX_PORT = Number(process.env.SANDBOX_PORT ?? 3002);
const MCP_PORT = Number(process.env.MCP_PORT ?? 3001);

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf-8").trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

async function main(): Promise<void> {
  // 1. 启动本地 mcp-data-lens Streamable HTTP Server
  const mcpServer = await startHttpServer({
    host: "127.0.0.1",
    port: MCP_PORT,
    allowedDirs: [PROJECT_ROOT],
    baseDir: PROJECT_ROOT,
  });

  // 2. 通过真实的 MCP Client + StreamableHTTPClientTransport 连接本地 MCP Server
  const mcpClient = new Client({
    name: "mcp-data-lens-sandbox-bridge",
    version: "0.1.0",
  });
  const transport = new StreamableHTTPClientTransport(new URL(mcpServer.url));
  await mcpClient.connect(transport);

  // 3. 启动本地宿主沙箱 HTTP Server，服务 dev/host-sandbox.html 与 MCP 桥接 API
  const sandboxServer = http.createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? "/", `http://127.0.0.1:${SANDBOX_PORT}`);

        if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
          const html = await fsp.readFile(HOST_SANDBOX_HTML, "utf-8");
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(html);
          return;
        }

        if (req.method === "GET" && url.pathname === "/api/mcp/ui-resource") {
          const readRes = await mcpClient.readResource({ uri: DATA_LENS_UI_URI });
          const first = readRes.contents[0];
          const html = first && "text" in first ? first.text : "";
          sendJson(res, 200, {
            uri: first?.uri ?? DATA_LENS_UI_URI,
            mimeType: first?.mimeType ?? "text/html;profile=mcp-app",
            html,
          });
          return;
        }

        if (req.method === "GET" && url.pathname === "/api/mcp/tools") {
          const toolsRes = await mcpClient.listTools();
          sendJson(res, 200, toolsRes);
          return;
        }

        if (req.method === "POST" && url.pathname === "/api/mcp/call-tool") {
          const body = await readJsonBody(req);
          const name = typeof body.name === "string" ? body.name : "";
          const args =
            body.arguments && typeof body.arguments === "object"
              ? (body.arguments as Record<string, unknown>)
              : {};
          if (!name) {
            sendJson(res, 400, { error: "Missing tool name" });
            return;
          }
          const result = await mcpClient.callTool({ name, arguments: args });
          sendJson(res, 200, result);
          return;
        }

        sendJson(res, 404, { error: "Not Found" });
      } catch (error) {
        sendJson(res, 500, {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    sandboxServer.once("error", reject);
    sandboxServer.listen(SANDBOX_PORT, "127.0.0.1", () => {
      sandboxServer.off("error", reject);
      resolve();
    });
  });

  console.log(`[dev:sandbox] MCP Server listening at ${mcpServer.url}`);
  console.log(
    `[dev:sandbox] Host Sandbox UI ready at http://127.0.0.1:${SANDBOX_PORT}/`,
  );

  const shutdown = () => {
    sandboxServer.close(() => {
      void mcpClient
        .close()
        .catch(() => {})
        .finally(() => {
          void mcpServer.close().finally(() => process.exit(0));
        });
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[dev:sandbox] Fatal:", err);
  process.exit(1);
});
