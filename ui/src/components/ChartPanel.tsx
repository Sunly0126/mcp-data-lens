import { useEffect, useMemo, useState } from "react";
import { isNumericColumn, serializeFiltersForServer } from "../format";
import type {
  ActiveChartSummary,
  ChartMode,
  ColumnProfile,
  FilterCondition,
  HistogramResult,
  QueryAggregateResult,
  ScatterResult,
} from "../types";
import { GroupedBarSvg, HistogramSvg, ScatterSvg } from "./SvgCharts";

interface ChartPanelProps {
  datasetId: string;
  columns: ColumnProfile[];
  search: string;
  filters: FilterCondition[];
  requestedColumn?: ColumnProfile | null;
  callServerTool: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  onSummaryChange: (summary: ActiveChartSummary | null) => void;
}

export function ChartPanel({
  datasetId,
  columns,
  search,
  filters,
  requestedColumn,
  callServerTool,
  onSummaryChange,
}: ChartPanelProps) {
  const numericCols = useMemo(
    () => columns.filter(isNumericColumn),
    [columns],
  );
  const categoricalCols = useMemo(
    () =>
      columns.filter(
        (c) =>
          !isNumericColumn(c) &&
          c.distinctCount > 1 &&
          c.distinctCount <= 50,
      ),
    [columns],
  );

  const [mode, setMode] = useState<ChartMode>("histogram");
  const [histCol, setHistCol] = useState<string>("");
  const [histBins, setHistBins] = useState<string>("auto");

  const [groupCol, setGroupCol] = useState<string>("");
  const [aggOp, setAggOp] = useState<"count" | "sum" | "avg">("sum");
  const [aggValCol, setAggValCol] = useState<string>("");

  const [scatterX, setScatterX] = useState<string>("");
  const [scatterY, setScatterY] = useState<string>("");
  const [scatterColor, setScatterColor] = useState<string>("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [histData, setHistData] = useState<HistogramResult | null>(null);
  const [aggData, setAggData] = useState<QueryAggregateResult | null>(null);
  const [scatterData, setScatterData] = useState<ScatterResult | null>(null);

  // 数据集变更时自动挑选合理默认字段
  useEffect(() => {
    const preferredNumeric =
      numericCols.find((c) => /total|amount|revenue|price/i.test(c.name))
        ?.name ??
      numericCols[0]?.name ??
      "";
    const secondNumeric =
      numericCols.find((c) => c.name !== preferredNumeric)?.name ??
      preferredNumeric;
    const preferredGroup =
      categoricalCols.find((c) => /category|region|type|status/i.test(c.name))
        ?.name ??
      categoricalCols[0]?.name ??
      columns[0]?.name ??
      "";

    setHistCol(preferredNumeric);
    setGroupCol(preferredGroup);
    setAggValCol(preferredNumeric);
    setAggOp(preferredNumeric ? "sum" : "count");
    setScatterX(secondNumeric);
    setScatterY(preferredNumeric);
    setScatterColor(preferredGroup);
    if (numericCols.length === 0) {
      setMode("groupedBar");
    }
  }, [datasetId, columns, numericCols, categoricalCols]);

  // 响应概览栏点击某列“在图表区查看该列”
  useEffect(() => {
    if (!requestedColumn) return;
    if (isNumericColumn(requestedColumn)) {
      setMode("histogram");
      setHistCol(requestedColumn.name);
    } else {
      setMode("groupedBar");
      setGroupCol(requestedColumn.name);
    }
  }, [requestedColumn]);

  // 切换图表模式、字段或筛选条件时，实时调用服务端工具重绘
  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      const commonFilters = {
        ...(search ? { search } : {}),
        ...(filters.length > 0
          ? { filters: serializeFiltersForServer(filters) }
          : {}),
      };

      setLoading(true);
      setError(null);

      try {
        if (mode === "histogram") {
          if (!histCol) {
            setHistData(null);
            onSummaryChange(null);
            return;
          }
          const args: Record<string, unknown> = {
            datasetId,
            mode: "histogram",
            column: histCol,
            ...commonFilters,
          };
          if (histBins !== "auto") {
            args.bins = Number(histBins);
          }
          const res = (await callServerTool(
            "compute_distribution",
            args,
          )) as unknown as HistogramResult;
          if (!cancelled) {
            setHistData(res);
            onSummaryChange({
              mode: "histogram",
              description: `直方图(${res.column})：有效值 ${res.totalValid} 条，范围 [${res.min ?? "—"}, ${res.max ?? "—"}]，共 ${res.bins.length} 箱`,
            });
          }
        } else if (mode === "groupedBar") {
          if (!groupCol) {
            setAggData(null);
            onSummaryChange(null);
            return;
          }
          const aggregation =
            aggOp === "count" || !aggValCol
              ? { op: "count", alias: "metric" }
              : { op: aggOp, column: aggValCol, alias: "metric" };

          const res = (await callServerTool("query_dataset", {
            datasetId,
            groupBy: [groupCol],
            aggregations: [aggregation],
            sort: { column: "metric", direction: "desc" },
            page: 1,
            pageSize: 20,
            ...commonFilters,
          })) as unknown as QueryAggregateResult;

          if (!cancelled) {
            setAggData(res);
            const top = res.rows[0];
            onSummaryChange({
              mode: "groupedBar",
              description: `分组柱状图(按 ${groupCol} 计算 ${aggOp}${aggOp === "count" ? "" : `(${aggValCol})`}): 共 ${res.totalGroups} 组${
                top
                  ? `，排名第一为 "${String(top[groupCol] ?? "NULL")}" (${String(top.metric ?? 0)})`
                  : ""
              }`,
            });
          }
        } else if (mode === "scatter") {
          if (!scatterX || !scatterY) {
            setScatterData(null);
            onSummaryChange(null);
            return;
          }
          const args: Record<string, unknown> = {
            datasetId,
            mode: "scatter",
            column: scatterX,
            yColumn: scatterY,
            maxPoints: 400,
            ...commonFilters,
          };
          if (scatterColor) {
            args.colorColumn = scatterColor;
          }
          const res = (await callServerTool(
            "compute_distribution",
            args,
          )) as unknown as ScatterResult;
          if (!cancelled) {
            setScatterData(res);
            onSummaryChange({
              mode: "scatter",
              description: `散点图(${res.xColumn} vs ${res.yColumn}${res.colorColumn ? `, 按 ${res.colorColumn} 着色` : ""})：有效点 ${res.totalValid}，展示采样 ${res.sampledCount} 点`,
            });
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [
    datasetId,
    mode,
    histCol,
    histBins,
    groupCol,
    aggOp,
    aggValCol,
    scatterX,
    scatterY,
    scatterColor,
    search,
    filters,
    callServerTool,
    onSummaryChange,
  ]);

  const groupedBarItems = useMemo(() => {
    if (!aggData || !groupCol) return [];
    return aggData.rows.map((row) => ({
      label:
        row[groupCol] === null || row[groupCol] === undefined
          ? "NULL"
          : String(row[groupCol]),
      value: Number(row.metric ?? 0),
    }));
  }, [aggData, groupCol]);

  const metricLabel =
    aggOp === "count" ? "记录数 COUNT(*)" : `${aggOp.toUpperCase()}(${aggValCol})`;

  return (
    <section
      className="dl-panel p-3 flex flex-col gap-2.5 w-full min-w-0"
      aria-label="一键图表区"
    >
      {/* 标题与模式切换选项卡 */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2">
          <h2 className="m-0 text-[13px] font-semibold">一键图表分析</h2>
          {(search || filters.length > 0) && (
            <span
              className="text-[11px] px-1.5 py-0.5 rounded"
              style={{
                backgroundColor: "var(--dl-accent-bg)",
                color: "var(--dl-accent)",
              }}
            >
              基于当前筛选子集
            </span>
          )}
          {loading && (
            <span
              className="text-[11px]"
              style={{ color: "var(--dl-text-tertiary)" }}
            >
              重绘中…
            </span>
          )}
        </div>

        <div
          className="inline-flex rounded-md p-0.5 gap-0.5"
          style={{
            backgroundColor: "var(--dl-bg-tertiary)",
            border: "1px solid var(--dl-border)",
          }}
          role="tablist"
          aria-label="图表模式切换"
        >
          {(
            [
              ["histogram", "单列分布直方图"],
              ["groupedBar", "分组聚合柱状图"],
              ["scatter", "双列散点图"],
            ] as const
          ).map(([tabKey, label]) => {
            const active = mode === tabKey;
            return (
              <button
                key={tabKey}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`chart-tab-${tabKey}`}
                onClick={() => setMode(tabKey)}
                className="px-2.5 py-1 rounded text-[11.5px] font-medium border-0 cursor-pointer transition-colors whitespace-nowrap"
                style={{
                  backgroundColor: active
                    ? "var(--dl-bg-secondary)"
                    : "transparent",
                  color: active
                    ? "var(--dl-accent)"
                    : "var(--dl-text-secondary)",
                  boxShadow: active
                    ? "0 1px 2px rgba(0, 0, 0, 0.06)"
                    : "none",
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 动态字段参数栏 */}
      <div
        className="flex flex-wrap items-center gap-2 p-2 rounded-md text-[12px]"
        style={{
          backgroundColor: "var(--dl-bg-tertiary)",
          border: "1px solid var(--dl-border-subtle)",
        }}
      >
        {mode === "histogram" && (
          <>
            <label className="inline-flex items-center gap-1.5">
              <span style={{ color: "var(--dl-text-secondary)" }}>数值列:</span>
              <select
                data-testid="hist-column-select"
                value={histCol}
                onChange={(e) => setHistCol(e.target.value)}
                className="dl-input px-2 py-1"
              >
                {numericCols.map((col) => (
                  <option key={col.name} value={col.name}>
                    {col.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <span style={{ color: "var(--dl-text-secondary)" }}>分箱数:</span>
              <select
                data-testid="hist-bins-select"
                value={histBins}
                onChange={(e) => setHistBins(e.target.value)}
                className="dl-input px-2 py-1 dl-mono"
              >
                <option value="auto">自动</option>
                <option value="8">8</option>
                <option value="10">10</option>
                <option value="15">15</option>
                <option value="20">20</option>
              </select>
            </label>
          </>
        )}

        {mode === "groupedBar" && (
          <>
            <label className="inline-flex items-center gap-1.5">
              <span style={{ color: "var(--dl-text-secondary)" }}>分组列:</span>
              <select
                data-testid="group-column-select"
                value={groupCol}
                onChange={(e) => setGroupCol(e.target.value)}
                className="dl-input px-2 py-1"
              >
                {columns.map((col) => (
                  <option key={col.name} value={col.name}>
                    {col.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <span style={{ color: "var(--dl-text-secondary)" }}>聚合:</span>
              <select
                data-testid="group-agg-select"
                value={aggOp}
                onChange={(e) =>
                  setAggOp(e.target.value as "count" | "sum" | "avg")
                }
                className="dl-input px-2 py-1"
              >
                <option value="sum">求和 (SUM)</option>
                <option value="avg">均值 (AVG)</option>
                <option value="count">计数 (COUNT)</option>
              </select>
            </label>
            {aggOp !== "count" && (
              <label className="inline-flex items-center gap-1.5">
                <span style={{ color: "var(--dl-text-secondary)" }}>指标列:</span>
                <select
                  data-testid="group-metric-select"
                  value={aggValCol}
                  onChange={(e) => setAggValCol(e.target.value)}
                  className="dl-input px-2 py-1"
                >
                  {numericCols.map((col) => (
                    <option key={col.name} value={col.name}>
                      {col.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}

        {mode === "scatter" && (
          <>
            <label className="inline-flex items-center gap-1.5">
              <span style={{ color: "var(--dl-text-secondary)" }}>X 轴:</span>
              <select
                data-testid="scatter-x-select"
                value={scatterX}
                onChange={(e) => setScatterX(e.target.value)}
                className="dl-input px-2 py-1"
              >
                {numericCols.map((col) => (
                  <option key={col.name} value={col.name}>
                    {col.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <span style={{ color: "var(--dl-text-secondary)" }}>Y 轴:</span>
              <select
                data-testid="scatter-y-select"
                value={scatterY}
                onChange={(e) => setScatterY(e.target.value)}
                className="dl-input px-2 py-1"
              >
                {numericCols.map((col) => (
                  <option key={col.name} value={col.name}>
                    {col.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <span style={{ color: "var(--dl-text-secondary)" }}>着色:</span>
              <select
                data-testid="scatter-color-select"
                value={scatterColor}
                onChange={(e) => setScatterColor(e.target.value)}
                className="dl-input px-2 py-1"
              >
                <option value="">无分组着色</option>
                {categoricalCols.map((col) => (
                  <option key={col.name} value={col.name}>
                    {col.name}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>

      {error && (
        <div
          className="text-[12px] px-2.5 py-2 rounded"
          style={{
            backgroundColor: "var(--dl-danger-bg)",
            color: "var(--dl-danger)",
          }}
        >
          图表计算失败：{error}
        </div>
      )}

      {/* 纯 SVG 渲染画布 */}
      <div className="w-full min-w-0 overflow-hidden">
        {mode === "histogram" && histData && <HistogramSvg data={histData} />}
        {mode === "groupedBar" && (
          <GroupedBarSvg
            items={groupedBarItems}
            groupColumn={groupCol}
            metricLabel={metricLabel}
          />
        )}
        {mode === "scatter" && scatterData && <ScatterSvg data={scatterData} />}
      </div>
    </section>
  );
}
