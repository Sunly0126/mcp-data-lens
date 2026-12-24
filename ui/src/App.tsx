import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChartPanel } from "./components/ChartPanel";
import { DataTablePanel } from "./components/DataTablePanel";
import { OverviewBar } from "./components/OverviewBar";
import {
  formatCellValue,
  formatFilterLabel,
  isOutlierValue,
  serializeFiltersForServer,
} from "./format";
import type {
  ActiveChartSummary,
  ColumnProfile,
  FilterCondition,
  InspectDatasetResult,
  QueryRowsResult,
  SortSpec,
} from "./types";

function extractStructuredContent(result: {
  structuredContent?: unknown;
  isError?: boolean;
  content?: Array<{ type: string; text?: string }>;
}): Record<string, unknown> {
  if (result.isError) {
    const errText =
      result.content?.find((c) => c.type === "text")?.text ?? "MCP 工具调用返回错误";
    throw new Error(errText);
  }
  if (
    result.structuredContent &&
    typeof result.structuredContent === "object"
  ) {
    return result.structuredContent as Record<string, unknown>;
  }
  throw new Error("服务端未返回 structuredContent");
}

function isInspectResult(obj: unknown): obj is InspectDatasetResult {
  if (!obj || typeof obj !== "object") return false;
  const rec = obj as Record<string, unknown>;
  return (
    typeof rec.datasetId === "string" &&
    Array.isArray(rec.columns) &&
    typeof rec.rowCount === "number"
  );
}

export function App() {
  const [dataset, setDataset] = useState<InspectDatasetResult | null>(null);
  const [queryResult, setQueryResult] = useState<QueryRowsResult | null>(null);
  const [tableLoading, setTableLoading] = useState(false);
  const [tableError, setTableError] = useState<string | null>(null);
  const [queryElapsedMs, setQueryElapsedMs] = useState<number | null>(null);

  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<FilterCondition[]>([]);
  const [sort, setSort] = useState<SortSpec | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [requestedPlotCol, setRequestedPlotCol] = useState<ColumnProfile | null>(
    null,
  );
  const [chartSummary, setChartSummary] = useState<ActiveChartSummary | null>(
    null,
  );
  const [isSendingContext, setIsSendingContext] = useState(false);
  const [contextStatus, setContextStatus] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const requestSeqRef = useRef(0);

  const applyInspectPayload = useCallback((payload: InspectDatasetResult) => {
    requestSeqRef.current += 1;
    setDataset(payload);
    setSearch("");
    setFilters([]);
    setSort(null);
    setPage(1);
    setPageSize(20);
    setTableError(null);
    setContextStatus(null);
    setRequestedPlotCol(null);
    setQueryElapsedMs(0);

    const previewPageSize = 20;
    const totalPages =
      payload.rowCount === 0
        ? 0
        : Math.ceil(payload.rowCount / previewPageSize);
    setQueryResult({
      mode: "rows",
      datasetId: payload.datasetId,
      totalRows: payload.rowCount,
      filteredRows: payload.rowCount,
      page: 1,
      pageSize: previewPageSize,
      totalPages,
      columns: payload.columns.map((c) => c.name),
      rows: payload.preview.slice(0, previewPageSize),
    });
  }, []);

  const { app, isConnected, error: connectError } = useApp({
    appInfo: { name: "mcp-data-lens-ui", version: "0.1.0" },
    capabilities: {},
    onAppCreated: (createdApp) => {
      createdApp.ontoolresult = (result) => {
        try {
          const sc = result.structuredContent;
          if (isInspectResult(sc)) {
            applyInspectPayload(sc);
          }
        } catch (err) {
          setTableError(err instanceof Error ? err.message : String(err));
        }
      };
    },
  });

  useHostStyles(app, app?.getHostContext());

  const callServerTool = useCallback(
    async (
      name: string,
      args: Record<string, unknown>,
    ): Promise<Record<string, unknown>> => {
      if (!app) {
        throw new Error("尚未与 MCP 宿主建立连接");
      }
      const res = await app.callServerTool({ name, arguments: args });
      return extractStructuredContent(res);
    },
    [app],
  );

  // 执行服务端实时分页/排序/筛选查询
  const runTableQuery = useCallback(
    async (next: {
      datasetId: string;
      search: string;
      filters: FilterCondition[];
      sort: SortSpec | null;
      page: number;
      pageSize: number;
    }) => {
      const seq = ++requestSeqRef.current;
      setTableLoading(true);
      setTableError(null);
      const started = performance.now();

      try {
        const args: Record<string, unknown> = {
          datasetId: next.datasetId,
          page: next.page,
          pageSize: next.pageSize,
        };
        if (next.search) {
          args.search = next.search;
        }
        if (next.filters.length > 0) {
          args.filters = serializeFiltersForServer(next.filters);
        }
        if (next.sort) {
          args.sort = next.sort;
        }

        const data = (await callServerTool(
          "query_dataset",
          args,
        )) as unknown as QueryRowsResult;
        if (seq === requestSeqRef.current) {
          setQueryResult(data);
          setQueryElapsedMs(Math.round(performance.now() - started));
        }
      } catch (err) {
        if (seq === requestSeqRef.current) {
          setTableError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setTableLoading(false);
        }
      }
    },
    [callServerTool],
  );

  // 触发服务端加载默认示例数据集（若宿主打开了空面板）
  const handleLoadDefaultDataset = useCallback(async () => {
    setTableLoading(true);
    setTableError(null);
    try {
      const sc = await callServerTool("inspect_dataset", {});
      if (isInspectResult(sc)) {
        applyInspectPayload(sc);
      }
    } catch (err) {
      setTableError(err instanceof Error ? err.message : String(err));
    } finally {
      setTableLoading(false);
    }
  }, [callServerTool, applyInspectPayload]);

  // 各类交互操作立即驱动 query_dataset
  const handleSearchCommit = (nextSearch: string) => {
    if (!dataset) return;
    setSearch(nextSearch);
    setPage(1);
    void runTableQuery({
      datasetId: dataset.datasetId,
      search: nextSearch,
      filters,
      sort,
      page: 1,
      pageSize,
    });
  };

  const handleAddFilter = (filterInput: Omit<FilterCondition, "id">) => {
    if (!dataset) return;
    const nextFilters: FilterCondition[] = [
      ...filters,
      { ...filterInput, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` },
    ];
    setFilters(nextFilters);
    setPage(1);
    void runTableQuery({
      datasetId: dataset.datasetId,
      search,
      filters: nextFilters,
      sort,
      page: 1,
      pageSize,
    });
  };

  const handleRemoveFilter = (id: string) => {
    if (!dataset) return;
    const nextFilters = filters.filter((f) => f.id !== id);
    setFilters(nextFilters);
    setPage(1);
    void runTableQuery({
      datasetId: dataset.datasetId,
      search,
      filters: nextFilters,
      sort,
      page: 1,
      pageSize,
    });
  };

  const handleClearAllFilters = () => {
    if (!dataset) return;
    setSearch("");
    setFilters([]);
    setSort(null);
    setPage(1);
    void runTableQuery({
      datasetId: dataset.datasetId,
      search: "",
      filters: [],
      sort: null,
      page: 1,
      pageSize,
    });
  };

  const handleToggleSort = (column: string) => {
    if (!dataset) return;
    let nextSort: SortSpec | null;
    if (!sort || sort.column !== column) {
      nextSort = { column, direction: "desc" };
    } else if (sort.direction === "desc") {
      nextSort = { column, direction: "asc" };
    } else {
      nextSort = null;
    }
    setSort(nextSort);
    setPage(1);
    void runTableQuery({
      datasetId: dataset.datasetId,
      search,
      filters,
      sort: nextSort,
      page: 1,
      pageSize,
    });
  };

  const handlePageChange = (nextPage: number) => {
    if (!dataset) return;
    setPage(nextPage);
    void runTableQuery({
      datasetId: dataset.datasetId,
      search,
      filters,
      sort,
      page: nextPage,
      pageSize,
    });
  };

  const handlePageSizeChange = (nextSize: number) => {
    if (!dataset) return;
    setPageSize(nextSize);
    setPage(1);
    void runTableQuery({
      datasetId: dataset.datasetId,
      search,
      filters,
      sort,
      page: 1,
      pageSize: nextSize,
    });
  };

  // 构建并回传当前筛选与异常摘要至 AI 宿主
  const handleSendContextToAi = async () => {
    if (!app || !dataset) return;
    setIsSendingContext(true);
    setContextStatus(null);

    try {
      const visibleRows = queryResult?.rows ?? [];
      const colMap = new Map(dataset.columns.map((c) => [c.name, c]));

      const outlierHighlights: string[] = [];
      for (const row of visibleRows) {
        for (const col of dataset.columns) {
          const val = row[col.name];
          if (isOutlierValue(val, col)) {
            const rowKey =
              row[dataset.columns[0]?.name ?? ""] !== undefined
                ? `${dataset.columns[0]!.name}=${formatCellValue(row[dataset.columns[0]!.name])}`
                : "row";
            outlierHighlights.push(
              `- ${rowKey}: ${col.name}=${formatCellValue(val)} (列中位数 ${col.numericStats?.median}, Q3=${col.numericStats?.q3})`,
            );
          }
        }
        if (outlierHighlights.length >= 6) break;
      }

      const previewSnippet = visibleRows.slice(0, 5).map((row) => {
        const compact: Record<string, unknown> = {};
        for (const col of dataset.columns.slice(0, 6)) {
          compact[col.name] = row[col.name];
        }
        return compact;
      });

      const conditionParts: string[] = [];
      if (search) conditionParts.push(`全文搜索="${search}"`);
      for (const f of filters) {
        conditionParts.push(formatFilterLabel(f));
      }
      if (sort) {
        conditionParts.push(`排序=${sort.column} ${sort.direction.toUpperCase()}`);
      }

      const summaryLines = [
        `### Data Lens 当前探索摘要（${dataset.fileName}）`,
        `- **数据集**: \`${dataset.fileName}\` (${dataset.format}, datasetId=\`${dataset.datasetId}\`)`,
        `- **命中规模**: ${queryResult?.filteredRows ?? dataset.rowCount} / ${dataset.rowCount} 行（当前第 ${page} 页，每页 ${pageSize} 行）`,
        `- **筛选与排序**: ${conditionParts.length > 0 ? conditionParts.join("；") : "无额外筛选（全量视图）"}`,
        ...(chartSummary ? [`- **当前图表**: ${chartSummary.description}`] : []),
        "",
        "#### 当前视图异常数值片段（1.5×IQR）",
        ...(outlierHighlights.length > 0
          ? outlierHighlights
          : ["- 当前页未检测到超出 1.5×IQR 的明显异常值"]),
        "",
        "#### 当前页前 5 条样本（前 6 列）",
        "```json",
        JSON.stringify(previewSnippet, null, 2),
        "```",
        "",
        "请结合以上筛选条件与异常数据片段，分析可能原因并给出进一步排查建议。",
      ];

      // 防止未使用的 colMap 告警
      void colMap;

      const summaryText = summaryLines.join("\n");
      const caps = app.getHostCapabilities();
      const deliveredVia: string[] = [];

      if (caps?.updateModelContext) {
        await app.updateModelContext({
          content: [{ type: "text", text: summaryText }],
        });
        deliveredVia.push("模型上下文");
      }

      if (caps?.message) {
        const msgRes = await app.sendMessage({
          role: "user",
          content: [{ type: "text", text: summaryText }],
        });
        if (!msgRes.isError) {
          deliveredVia.push("对话消息");
        }
      }

      if (deliveredVia.length === 0) {
        // 兜底：部分轻量宿主未在 capabilities 声明，仍尝试发送 ui/message
        await app.sendMessage({
          role: "user",
          content: [{ type: "text", text: summaryText }],
        });
        deliveredVia.push("宿主消息");
      }

      setContextStatus({
        type: "success",
        text: `已成功回传筛选与异常摘要至 AI（通道：${deliveredVia.join(" + ")}，命中 ${queryResult?.filteredRows ?? dataset.rowCount} 行）`,
      });
    } catch (err) {
      setContextStatus({
        type: "error",
        text: `回传上下文失败：${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setIsSendingContext(false);
    }
  };

  useEffect(() => {
    if (!contextStatus) return;
    const timer = window.setTimeout(() => setContextStatus(null), 8000);
    return () => window.clearTimeout(timer);
  }, [contextStatus]);

  return (
    <main className="w-full max-w-full overflow-x-hidden p-2.5 sm:p-3 flex flex-col gap-2.5">
      {connectError && (
        <div
          className="dl-panel p-3 text-[12px]"
          style={{
            backgroundColor: "var(--dl-danger-bg)",
            color: "var(--dl-danger)",
          }}
        >
          MCP Apps 宿主握手失败：{connectError.message}
        </div>
      )}

      {!dataset ? (
        <section className="dl-panel p-6 flex flex-col items-center justify-center gap-3 text-center">
          <div className="text-[14px] font-semibold">
            mcp-data-lens · 交互式数据探索工作台
          </div>
          <div
            className="text-[12px] max-w-[440px]"
            style={{ color: "var(--dl-text-secondary)" }}
          >
            {isConnected
              ? "已与 MCP Apps 宿主建立连接，正在等待 inspect_dataset 工具推送结果，或点击下方加载默认示例数据。"
              : "正在与 MCP Apps 宿主完成 SEP-1865 协议握手…"}
          </div>
          {isConnected && (
            <button
              type="button"
              className="dl-btn dl-btn-primary"
              disabled={tableLoading}
              onClick={handleLoadDefaultDataset}
            >
              {tableLoading ? "正在加载…" : "加载默认示例数据集"}
            </button>
          )}
          {tableError && (
            <div
              className="text-[12px]"
              style={{ color: "var(--dl-danger)" }}
            >
              {tableError}
            </div>
          )}
        </section>
      ) : (
        <>
          <OverviewBar
            dataset={dataset}
            filteredRows={queryResult?.filteredRows ?? dataset.rowCount}
            isSendingContext={isSendingContext}
            contextStatus={contextStatus}
            onSendContextToAi={handleSendContextToAi}
            onQuickPlotColumn={(col) => setRequestedPlotCol(col)}
          />

          <DataTablePanel
            key={dataset.datasetId}
            columns={dataset.columns}
            queryResult={queryResult}
            loading={tableLoading}
            queryElapsedMs={queryElapsedMs}
            error={tableError}
            search={search}
            filters={filters}
            sort={sort}
            page={page}
            pageSize={pageSize}
            onSearchCommit={handleSearchCommit}
            onAddFilter={handleAddFilter}
            onRemoveFilter={handleRemoveFilter}
            onClearAllFilters={handleClearAllFilters}
            onToggleSort={handleToggleSort}
            onPageChange={handlePageChange}
            onPageSizeChange={handlePageSizeChange}
          />

          <ChartPanel
            datasetId={dataset.datasetId}
            columns={dataset.columns}
            search={search}
            filters={filters}
            requestedColumn={requestedPlotCol}
            callServerTool={callServerTool}
            onSummaryChange={setChartSummary}
          />
        </>
      )}
    </main>
  );
}
