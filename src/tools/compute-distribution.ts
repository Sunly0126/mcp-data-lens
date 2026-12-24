import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { DatasetEngine } from "../engine/dataset-engine.js";
import type { DistributionResult } from "../engine/types.js";
import { filterConditionSchema } from "./query-dataset.js";

const computeDistributionInputSchema = z.object({
  datasetId: z
    .string()
    .min(1)
    .optional()
    .describe("inspect_dataset 返回的 datasetId（与 filePath 二选一）"),
  filePath: z
    .string()
    .min(1)
    .optional()
    .describe("本地文件路径（与 datasetId 二选一）"),
  tableName: z.string().min(1).optional().describe("SQLite 表名（可选）"),
  delimiter: z.string().min(1).max(4).optional().describe("CSV 分隔符（可选）"),
  mode: z
    .enum(["histogram", "scatter"])
    .describe("计算模式：histogram（直方图自动分箱）或 scatter（两列散点采样）"),
  column: z
    .string()
    .min(1)
    .describe("目标数值列名（直方图为分布列，散点图为 X 轴列）"),
  yColumn: z
    .string()
    .min(1)
    .optional()
    .describe("散点图 Y 轴数值列名（mode='scatter' 时必填）"),
  colorColumn: z
    .string()
    .min(1)
    .optional()
    .describe("散点图可选分类着色列名"),
  bins: z
    .number()
    .int()
    .min(2)
    .max(100)
    .optional()
    .describe("直方图分箱数量（默认采用 Sturges 自动分箱）"),
  maxPoints: z
    .number()
    .int()
    .min(10)
    .max(5000)
    .optional()
    .describe("散点图最大返回采样点数（默认 1000）"),
  search: z.string().optional().describe("可选全局关键字过滤"),
  filters: z
    .array(filterConditionSchema)
    .optional()
    .describe("可选结构化过滤条件"),
});

function formatDistributionSummary(result: DistributionResult): string {
  if (result.mode === "histogram") {
    return `Histogram for "${result.column}" on \`${result.datasetId}\`: ${result.totalValid} valid values across ${result.bins.length} bins (min=${result.min}, max=${result.max}, binWidth=${result.binWidth}).`;
  }
  return `Scatter plot (${result.xColumn} vs ${result.yColumn}) on \`${result.datasetId}\`: ${result.sampledCount}/${result.totalValid} points sampled.`;
}

export function registerComputeDistributionTool(
  server: McpServer,
  engine: DatasetEngine,
): void {
  registerAppTool(
    server,
    "compute_distribution",
    {
      title: "Compute Column Distribution",
      description:
        "对指定数值列执行直方图自动分箱统计，或返回两数值列采样后的散点图坐标，供前端画直方图/散点图或模型分析数据分布。",
      inputSchema: computeDistributionInputSchema,
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: {
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      try {
        const result = await engine.computeDistribution({
          datasetId: args.datasetId,
          filePath: args.filePath,
          tableName: args.tableName,
          delimiter: args.delimiter,
          mode: args.mode,
          column: args.column,
          yColumn: args.yColumn,
          colorColumn: args.colorColumn,
          bins: args.bins,
          maxPoints: args.maxPoints,
          search: args.search,
          filters: args.filters,
        });

        return {
          content: [
            {
              type: "text",
              text: formatDistributionSummary(result),
            },
          ],
          structuredContent: result,
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error);
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `compute_distribution failed: ${message}`,
            },
          ],
        };
      }
    },
  );
}
