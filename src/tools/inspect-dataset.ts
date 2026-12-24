import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { DatasetEngine } from "../engine/dataset-engine.js";
import type { InspectDatasetResult } from "../engine/types.js";
import { DATA_LENS_UI_URI } from "../resources/ui-resource.js";

const inspectDatasetInputSchema = z.object({
  filePath: z
    .string()
    .min(1)
    .optional()
    .describe(
      "本地 .csv / .tsv / .json / .sqlite / .db 文件路径（相对路径基于允许目录）；省略时默认加载内置示例数据集。",
    ),
  tableName: z
    .string()
    .min(1)
    .optional()
    .describe("仅 SQLite 文件适用：指定待探查的表名或视图名，默认选择首张表。"),
  previewRows: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe("返回预览行数，默认 50，最大 200。"),
  delimiter: z
    .string()
    .min(1)
    .max(4)
    .optional()
    .describe("可选 CSV 分隔符（例如 ','、'\\t'、';'），默认自动检测。"),
});

function formatInspectSummary(result: InspectDatasetResult): string {
  const lines: string[] = [
    `# Dataset Summary: ${result.fileName}`,
    `- **datasetId**: \`${result.datasetId}\``,
    `- **format**: \`${result.format}\`${result.tableName ? ` (table: \`${result.tableName}\`)` : ""}`,
    `- **dimensions**: ${result.rowCount} rows × ${result.columnCount} columns`,
    `- **preview**: showing first ${result.preview.length} rows`,
    "",
    "## Columns",
  ];

  for (const col of result.columns) {
    const missingPct = `${(col.missingRate * 100).toFixed(1)}%`;
    let detail = `- **${col.name}** (\`${col.inferredType}\`) — missing: ${col.nullCount}/${result.rowCount} (${missingPct}), distinct: ${col.distinctCount}`;
    if (col.numericStats) {
      const s = col.numericStats;
      detail += ` | min=${s.min}, max=${s.max}, mean=${s.mean}, median=${s.median}, outliers=${s.outlierCount}`;
    }
    lines.push(detail);
  }

  return lines.join("\n");
}

export function registerInspectDatasetTool(
  server: McpServer,
  engine: DatasetEngine,
): void {
  registerAppTool(
    server,
    "inspect_dataset",
    {
      title: "Inspect Local Dataset",
      description:
        "读取本地 CSV / JSON / SQLite 文件，返回数据集摘要（行数、列名、推断类型、缺失率、前 50 行预览及数值列 min/max/mean/median 统计），并触发宿主渲染 Data Lens 交互界面。",
      inputSchema: inspectDatasetInputSchema,
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
      },
      _meta: {
        ui: {
          resourceUri: DATA_LENS_UI_URI,
          visibility: ["model", "app"],
        },
      },
    },
    async (args) => {
      try {
        const result = await engine.inspectDataset({
          filePath: args.filePath,
          tableName: args.tableName,
          previewRows: args.previewRows,
          delimiter: args.delimiter,
        });

        return {
          content: [
            {
              type: "text",
              text: formatInspectSummary(result),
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
              text: `inspect_dataset failed: ${message}`,
            },
          ],
        };
      }
    },
  );
}
