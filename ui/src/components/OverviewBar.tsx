import { useMemo, useState } from "react";
import {
  formatCompactNumber,
  formatPercent,
  isNumericColumn,
  typeShortLabel,
} from "../format";
import type { ColumnProfile, InspectDatasetResult } from "../types";

interface OverviewBarProps {
  dataset: InspectDatasetResult;
  filteredRows: number;
  isSendingContext: boolean;
  contextStatus: { type: "success" | "error"; text: string } | null;
  onSendContextToAi: () => void;
  onQuickPlotColumn: (col: ColumnProfile) => void;
}

export function OverviewBar({
  dataset,
  filteredRows,
  isSendingContext,
  contextStatus,
  onSendContextToAi,
  onQuickPlotColumn,
}: OverviewBarProps) {
  const [selectedColName, setSelectedColName] = useState<string | null>(null);

  const summary = useMemo(() => {
    const totalCells = dataset.rowCount * dataset.columnCount;
    let totalNulls = 0;
    let totalOutliers = 0;
    for (const col of dataset.columns) {
      totalNulls += col.nullCount;
      totalOutliers += col.numericStats?.outlierCount ?? 0;
    }
    const overallMissingRate = totalCells > 0 ? totalNulls / totalCells : 0;
    return { totalNulls, overallMissingRate, totalOutliers };
  }, [dataset]);

  const selectedCol = useMemo(
    () => dataset.columns.find((c) => c.name === selectedColName) ?? null,
    [dataset.columns, selectedColName],
  );

  return (
    <section
      className="dl-panel p-3 flex flex-col gap-2.5 w-full min-w-0"
      aria-label="数据集概览"
    >
      {/* 顶栏：数据集标识 + 回传 AI 按钮 */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-semibold uppercase tracking-wide shrink-0"
            style={{
              backgroundColor: "var(--dl-accent-bg)",
              color: "var(--dl-accent)",
              border: "1px solid var(--dl-accent-border)",
            }}
          >
            {dataset.format}
          </span>
          <h1
            className="m-0 text-[14px] font-semibold truncate"
            title={dataset.filePath}
          >
            {dataset.fileName}
          </h1>
          {dataset.tableName && (
            <span
              className="dl-mono text-[11px] px-1.5 py-0.5 rounded shrink-0"
              style={{
                backgroundColor: "var(--dl-bg-tertiary)",
                color: "var(--dl-text-secondary)",
              }}
            >
              表: {dataset.tableName}
            </span>
          )}
        </div>

        <button
          type="button"
          data-testid="send-context-btn"
          className="dl-btn dl-btn-primary shrink-0"
          disabled={isSendingContext}
          onClick={onSendContextToAi}
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M14.5 1.5L7.2 8.8M14.5 1.5L10 14.5L7.2 8.8L1.5 6L14.5 1.5Z"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {isSendingContext ? "正在回传…" : "将当前筛选摘要发给 AI"}
        </button>
      </div>

      {/* 回传反馈条 */}
      {contextStatus && (
        <div
          data-testid="context-status"
          className="text-[12px] px-2.5 py-1.5 rounded flex items-center justify-between gap-2"
          style={{
            backgroundColor:
              contextStatus.type === "success"
                ? "var(--dl-success-bg)"
                : "var(--dl-danger-bg)",
            color:
              contextStatus.type === "success"
                ? "var(--dl-success)"
                : "var(--dl-danger)",
          }}
        >
          <span className="truncate">{contextStatus.text}</span>
        </div>
      )}

      {/* 紧凑 4 项 KPI 指标 */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div
          className="rounded-md px-2.5 py-1.5 min-w-0"
          style={{
            backgroundColor: "var(--dl-bg-tertiary)",
            border: "1px solid var(--dl-border-subtle)",
          }}
        >
          <div
            className="text-[11px]"
            style={{ color: "var(--dl-text-secondary)" }}
          >
            总行数 / 当前筛选
          </div>
          <div className="dl-mono text-[14px] font-semibold mt-0.5 truncate">
            {formatCompactNumber(dataset.rowCount)}
            <span
              className="text-[11px] font-normal ml-1.5"
              style={{ color: "var(--dl-text-secondary)" }}
            >
              (命中 {formatCompactNumber(filteredRows)})
            </span>
          </div>
        </div>

        <div
          className="rounded-md px-2.5 py-1.5 min-w-0"
          style={{
            backgroundColor: "var(--dl-bg-tertiary)",
            border: "1px solid var(--dl-border-subtle)",
          }}
        >
          <div
            className="text-[11px]"
            style={{ color: "var(--dl-text-secondary)" }}
          >
            字段列数
          </div>
          <div className="dl-mono text-[14px] font-semibold mt-0.5">
            {dataset.columnCount}
            <span
              className="text-[11px] font-normal ml-1.5"
              style={{ color: "var(--dl-text-secondary)" }}
            >
              ({dataset.columns.filter(isNumericColumn).length} 数值列)
            </span>
          </div>
        </div>

        <div
          className="rounded-md px-2.5 py-1.5 min-w-0"
          style={{
            backgroundColor: "var(--dl-bg-tertiary)",
            border: "1px solid var(--dl-border-subtle)",
          }}
        >
          <div
            className="text-[11px]"
            style={{ color: "var(--dl-text-secondary)" }}
          >
            整体缺失率
          </div>
          <div className="dl-mono text-[14px] font-semibold mt-0.5">
            {formatPercent(summary.overallMissingRate)}
            <span
              className="text-[11px] font-normal ml-1.5"
              style={{ color: "var(--dl-text-secondary)" }}
            >
              ({summary.totalNulls} 空值)
            </span>
          </div>
        </div>

        <div
          className="rounded-md px-2.5 py-1.5 min-w-0"
          style={{
            backgroundColor:
              summary.totalOutliers > 0
                ? "var(--dl-warn-bg)"
                : "var(--dl-bg-tertiary)",
            border: `1px solid ${
              summary.totalOutliers > 0
                ? "var(--dl-warn-border)"
                : "var(--dl-border-subtle)"
            }`,
          }}
        >
          <div
            className="text-[11px]"
            style={{
              color:
                summary.totalOutliers > 0
                  ? "var(--dl-warn)"
                  : "var(--dl-text-secondary)",
            }}
          >
            IQR 异常数值点
          </div>
          <div
            className="dl-mono text-[14px] font-semibold mt-0.5"
            style={{
              color:
                summary.totalOutliers > 0
                  ? "var(--dl-warn)"
                  : "var(--dl-text-primary)",
            }}
          >
            {summary.totalOutliers}
            <span
              className="text-[11px] font-normal ml-1.5"
              style={{ color: "var(--dl-text-secondary)" }}
            >
              (1.5×IQR)
            </span>
          </div>
        </div>
      </div>

      {/* 快速列类型标签条 */}
      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
        {dataset.columns.map((col) => {
          const isSelected = col.name === selectedColName;
          const hasMissing = col.nullCount > 0;
          const hasOutliers = (col.numericStats?.outlierCount ?? 0) > 0;
          return (
            <button
              key={col.name}
              type="button"
              onClick={() =>
                setSelectedColName(isSelected ? null : col.name)
              }
              title={`${col.name} (${col.inferredType}) · 缺失 ${formatPercent(col.missingRate)} · 唯一值 ${col.distinctCount}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] cursor-pointer transition-colors"
              style={{
                backgroundColor: isSelected
                  ? "var(--dl-accent-bg)"
                  : "var(--dl-bg-tertiary)",
                border: `1px solid ${
                  isSelected ? "var(--dl-accent)" : "var(--dl-border)"
                }`,
                color: "var(--dl-text-primary)",
              }}
            >
              <span
                className="dl-mono text-[10px] font-semibold"
                style={{ color: "var(--dl-accent)" }}
              >
                {typeShortLabel(col.inferredType)}
              </span>
              <span className="max-w-[120px] truncate">{col.name}</span>
              {hasMissing && (
                <span
                  className="dl-mono text-[10px]"
                  style={{ color: "var(--dl-text-tertiary)" }}
                >
                  空{formatPercent(col.missingRate)}
                </span>
              )}
              {hasOutliers && (
                <span
                  className="dl-mono text-[10px] font-medium"
                  style={{ color: "var(--dl-warn)" }}
                >
                  !{col.numericStats!.outlierCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* 展开的列统计速览条 */}
      {selectedCol && (
        <div
          className="rounded-md px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]"
          style={{
            backgroundColor: "var(--dl-bg-tertiary)",
            border: "1px solid var(--dl-border)",
          }}
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
            <span className="font-semibold">{selectedCol.name}</span>
            <span style={{ color: "var(--dl-text-secondary)" }}>
              类型:{" "}
              <span className="dl-mono">{selectedCol.inferredType}</span>
            </span>
            <span style={{ color: "var(--dl-text-secondary)" }}>
              缺失:{" "}
              <span className="dl-mono">
                {selectedCol.nullCount} ({formatPercent(selectedCol.missingRate)})
              </span>
            </span>
            <span style={{ color: "var(--dl-text-secondary)" }}>
              唯一值:{" "}
              <span className="dl-mono">{selectedCol.distinctCount}</span>
            </span>
            {selectedCol.numericStats && (
              <>
                <span style={{ color: "var(--dl-text-secondary)" }}>
                  Min/Max:{" "}
                  <span className="dl-mono">
                    {formatCompactNumber(selectedCol.numericStats.min)} /{" "}
                    {formatCompactNumber(selectedCol.numericStats.max)}
                  </span>
                </span>
                <span style={{ color: "var(--dl-text-secondary)" }}>
                  Mean/Median:{" "}
                  <span className="dl-mono">
                    {formatCompactNumber(selectedCol.numericStats.mean)} /{" "}
                    {formatCompactNumber(selectedCol.numericStats.median)}
                  </span>
                </span>
                <span
                  style={{
                    color:
                      selectedCol.numericStats.outlierCount > 0
                        ? "var(--dl-warn)"
                        : "var(--dl-text-secondary)",
                  }}
                >
                  异常点:{" "}
                  <span className="dl-mono">
                    {selectedCol.numericStats.outlierCount}
                  </span>
                </span>
              </>
            )}
          </div>
          <button
            type="button"
            className="dl-btn text-[11px] py-1 px-2"
            onClick={() => onQuickPlotColumn(selectedCol)}
          >
            在图表区查看该列
          </button>
        </div>
      )}
    </section>
  );
}
