import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { DatasetEngine } from "../engine/dataset-engine.js";
import type { QueryDatasetResult } from "../engine/types.js";

const scalarSchema = z.union([z.string(), z.number(), z.boolean()]);

export const filterConditionSchema = z.object({
  column: z.string().min(1).describe("过滤目标列名"),
  operator: z
    .enum([
      "eq",
      "neq",
      "gt",
      "gte",
      "lt",
      "lte",
      "contains",
      "startsWith",
      "endsWith",
      "in",
      "isNull",
      "isNotNull",
    ])
    .describe("过滤操作符"),
  value: z
    .union([scalarSchema, z.array(scalarSchema)])
    .optional()
    .describe("比较值（isNull / isNotNull 可省略；in 操作符可传数组）"),
});

const aggregationSpecSchema = z.object({
  column: z
    .string()
    .min(1)
    .optional()
    .describe("目标列名（count 可省略以执行 COUNT(*)）"),
  op: z.enum(["count", "sum", "avg", "min", "max"]).describe("聚合函数"),
  alias: z.string().min(1).optional().describe("输出列别名"),
});

const queryDatasetInputSchema = z.object({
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
  search: z.string().optional().describe("跨所有列的关键字模糊搜索"),
  filters: z
    .array(filterConditionSchema)
    .optional()
    .describe("结构化过滤条件列表（AND 关系）"),
  sort: z
    .object({
      column: z.string().min(1),
      direction: z.enum(["asc", "desc"]).default("asc"),
    })
    .optional()
    .describe("排序列与排序方向"),
  page: z.number().int().min(1).optional().describe("页码（从 1 开始，默认 1）"),
  pageSize: z
    .number()
    .int()
    .min(1)
    .max(500)
    .optional()
    .describe("每页条数（默认 50，最大 500）"),
  groupBy: z
    .array(z.string().min(1))
    .optional()
    .describe("分组列名数组；非空时执行分组聚合查询"),
  aggregations: z
    .array(aggregationSpecSchema)
    .optional()
    .describe("分组聚合指标列表（支持 count/sum/avg/min/max）"),
});

function formatQuerySummary(result: QueryDatasetResult): string {
  if (result.mode === "aggregate") {
    return [
      `Grouped query on \`${result.datasetId}\` by [${result.groupBy.join(", ")}]:`,
      `matched ${result.filteredRows}/${result.totalRows} rows into ${result.totalGroups} groups (page ${result.page}/${result.totalPages || 1}, returning ${result.rows.length} groups).`,
      JSON.stringify(result.rows, null, 2),
    ].join("\n");
  }

  return [
    `Row query on \`${result.datasetId}\`:`,
    `matched ${result.filteredRows}/${result.totalRows} rows (page ${result.page}/${result.totalPages || 1}, pageSize=${result.pageSize}, returning ${result.rows.length} rows).`,
  ].join("\n");
}

export function registerQueryDatasetTool(
  server: McpServer,
  engine: DatasetEngine,
): void {
  registerAppTool(
    server,
    "query_dataset",
    {
      title: "Query Dataset",
      description:
        "对数据集执行分页、关键字搜索、列排序、条件过滤或分组聚合（groupBy + count/sum/avg/min/max），供前端 UI 通过 callServerTool 调用或由模型直接调用，返回精简结果集。",
      inputSchema: queryDatasetInputSchema,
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
        const result = await engine.queryDataset({
          datasetId: args.datasetId,
          filePath: args.filePath,
          tableName: args.tableName,
          delimiter: args.delimiter,
          search: args.search,
          filters: args.filters,
          sort: args.sort,
          page: args.page,
          pageSize: args.pageSize,
          groupBy: args.groupBy,
          aggregations: args.aggregations,
        });

        return {
          content: [
            {
              type: "text",
              text: formatQuerySummary(result),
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
              text: `query_dataset failed: ${message}`,
            },
          ],
        };
      }
    },
  );
}
