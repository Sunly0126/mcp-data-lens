import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import {
  createDataLensServer,
  type DataLensServerOptions,
} from "../server.js";

/**
 * 以 --stdio 传输方式启动 mcp-data-lens MCP Server
 */
export async function startStdioServer(
  options: DataLensServerOptions = {},
): Promise<{ close: () => Promise<void> }> {
  const ctx = createDataLensServer(options);
  const transport = new StdioServerTransport();

  await ctx.server.connect(transport);
  // 注意：stdio 模式下日志必须输出到 stderr，避免污染 stdout JSON-RPC 帧
  console.error(
    `[mcp-data-lens] stdio server ready (allowedDirs: ${ctx.pathGuard.getAllowedDirs().join(", ")})`,
  );

  return {
    close: async () => {
      await ctx.close();
    },
  };
}
