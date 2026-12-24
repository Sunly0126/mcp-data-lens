import { useMemo, useState } from "react";
import { formatCompactNumber, formatPercent, truncateText } from "../format";
import type { HistogramResult, ScatterResult } from "../types";

/**
 * 克制、护眼的低饱和度数据调色板
 */
const SERIES_PALETTE = [
  "#3b6e9c",
  "#4f8a7c",
  "#9e7340",
  "#7b6199",
  "#a85c5c",
  "#5a7d95",
];

export function HistogramSvg({ data }: { data: HistogramResult }) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (data.bins.length === 0) {
    return (
      <div
        className="py-10 text-center text-[12px]"
        style={{ color: "var(--dl-text-tertiary)" }}
      >
        当前筛选条件下无有效数值可用于绘制直方图
      </div>
    );
  }

  const width = 620;
  const height = 220;
  const padLeft = 46;
  const padRight = 14;
  const padTop = 18;
  const padBottom = 42;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxCount = Math.max(1, ...data.bins.map((b) => b.count));
  const yTicks = 4;
  const barSlot = plotW / data.bins.length;
  const barGap = Math.min(4, barSlot * 0.14);
  const barW = Math.max(2, barSlot - barGap);
  const labelStride = Math.max(1, Math.ceil(data.bins.length / 6));
  const activeBin = hoveredIdx !== null ? data.bins[hoveredIdx] : null;

  return (
    <div className="flex flex-col gap-1.5 w-full min-w-0">
      <div
        className="text-[11px] dl-mono flex flex-wrap items-center justify-between gap-2 px-1"
        style={{ color: "var(--dl-text-secondary)" }}
      >
        <span>
          有效样本: {data.totalValid} · 区间: [
          {data.min !== null ? formatCompactNumber(data.min) : "—"},{" "}
          {data.max !== null ? formatCompactNumber(data.max) : "—"}] · 组距:{" "}
          {formatCompactNumber(data.binWidth)}
        </span>
        <span style={{ color: "var(--dl-accent)" }}>
          {activeBin
            ? `${activeBin.label}: ${activeBin.count} 条 (${formatPercent(activeBin.ratio)})`
            : "悬停柱体查看分箱详情"}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block"
        role="img"
        aria-label={`${data.column} 分布直方图`}
        data-testid="svg-histogram"
      >
        {/* 水平参考网格与 Y 轴刻度 */}
        {Array.from({ length: yTicks + 1 }, (_, i) => {
          const ratio = i / yTicks;
          const y = padTop + plotH - ratio * plotH;
          const tickVal = Math.round(maxCount * ratio);
          return (
            <g key={i}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                stroke="var(--dl-border-subtle)"
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 3.5}
                textAnchor="end"
                fill="var(--dl-text-tertiary)"
                fontSize="10"
                className="dl-mono"
              >
                {tickVal}
              </text>
            </g>
          );
        })}

        {/* 柱体 */}
        {data.bins.map((bin, idx) => {
          const barH = (bin.count / maxCount) * plotH;
          const x = padLeft + idx * barSlot + barGap / 2;
          const y = padTop + plotH - barH;
          const isHovered = hoveredIdx === idx;
          return (
            <g
              key={bin.index}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              style={{ cursor: "pointer" }}
            >
              <rect
                x={x}
                y={y}
                width={barW}
                height={Math.max(1, barH)}
                rx="2"
                fill={SERIES_PALETTE[0]}
                opacity={isHovered ? 1 : 0.78}
              >
                <title>{`${bin.label}: ${bin.count} (${formatPercent(bin.ratio)})`}</title>
              </rect>
              {bin.count > 0 && (isHovered || data.bins.length <= 12) && (
                <text
                  x={x + barW / 2}
                  y={Math.max(padTop - 4, y - 4)}
                  textAnchor="middle"
                  fill="var(--dl-text-secondary)"
                  fontSize="9.5"
                  className="dl-mono"
                >
                  {bin.count}
                </text>
              )}
              {(idx % labelStride === 0 || idx === data.bins.length - 1) && (
                <text
                  x={x + barW / 2}
                  y={padTop + plotH + 15}
                  textAnchor="middle"
                  fill="var(--dl-text-tertiary)"
                  fontSize="9.5"
                  className="dl-mono"
                >
                  {formatCompactNumber(bin.start)}
                </text>
              )}
            </g>
          );
        })}

        {/* X 轴基线与标题 */}
        <line
          x1={padLeft}
          x2={width - padRight}
          y1={padTop + plotH}
          y2={padTop + plotH}
          stroke="var(--dl-border)"
          strokeWidth="1"
        />
        <text
          x={padLeft + plotW / 2}
          y={height - 6}
          textAnchor="middle"
          fill="var(--dl-text-secondary)"
          fontSize="10.5"
        >
          {data.column}
        </text>
      </svg>
    </div>
  );
}

export interface GroupedBarItem {
  label: string;
  value: number;
}

export function GroupedBarSvg({
  items,
  groupColumn,
  metricLabel,
}: {
  items: GroupedBarItem[];
  groupColumn: string;
  metricLabel: string;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (items.length === 0) {
    return (
      <div
        className="py-10 text-center text-[12px]"
        style={{ color: "var(--dl-text-tertiary)" }}
      >
        当前筛选条件下无分组聚合结果
      </div>
    );
  }

  const shown = items.slice(0, 12);
  const maxVal = Math.max(1e-9, ...shown.map((d) => Math.abs(d.value)));
  const rowH = 26;
  const padLeft = 118;
  const padRight = 72;
  const padTop = 10;
  const padBottom = 14;
  const width = 620;
  const height = padTop + padBottom + shown.length * rowH;
  const plotW = width - padLeft - padRight;

  const active = hoveredIdx !== null ? shown[hoveredIdx] : null;

  return (
    <div className="flex flex-col gap-1.5 w-full min-w-0">
      <div
        className="text-[11px] dl-mono flex flex-wrap items-center justify-between gap-2 px-1"
        style={{ color: "var(--dl-text-secondary)" }}
      >
        <span>
          按 {groupColumn} 分组 · 指标 {metricLabel}（展示前 {shown.length} 组）
        </span>
        <span style={{ color: "var(--dl-accent)" }}>
          {active
            ? `${active.label}: ${formatCompactNumber(active.value)}`
            : "悬停条形查看数值"}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block"
        role="img"
        aria-label={`${groupColumn} 分组聚合柱状图`}
        data-testid="svg-grouped-bar"
      >
        {shown.map((item, idx) => {
          const y = padTop + idx * rowH;
          const barW = Math.max(2, (Math.abs(item.value) / maxVal) * plotW);
          const isHovered = hoveredIdx === idx;
          return (
            <g
              key={`${item.label}-${idx}`}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              style={{ cursor: "pointer" }}
            >
              <text
                x={padLeft - 8}
                y={y + rowH * 0.62}
                textAnchor="end"
                fill="var(--dl-text-primary)"
                fontSize="11"
              >
                {truncateText(item.label, 14)}
                <title>{item.label}</title>
              </text>
              <rect
                x={padLeft}
                y={y + 4}
                width={plotW}
                height={rowH - 9}
                rx="3"
                fill="var(--dl-bg-tertiary)"
              />
              <rect
                x={padLeft}
                y={y + 4}
                width={barW}
                height={rowH - 9}
                rx="3"
                fill={SERIES_PALETTE[1]}
                opacity={isHovered ? 1 : 0.82}
              >
                <title>{`${item.label}: ${formatCompactNumber(item.value)}`}</title>
              </rect>
              <text
                x={padLeft + barW + 6}
                y={y + rowH * 0.63}
                textAnchor="start"
                fill="var(--dl-text-secondary)"
                fontSize="10.5"
                className="dl-mono"
              >
                {formatCompactNumber(item.value)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function ScatterSvg({ data }: { data: ScatterResult }) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const colorLegend = useMemo(() => {
    if (!data.colorColumn) return new Map<string, string>();
    const map = new Map<string, string>();
    for (const pt of data.points) {
      const key = pt.color === null || pt.color === undefined ? "NULL" : String(pt.color);
      if (!map.has(key)) {
        map.set(key, SERIES_PALETTE[map.size % SERIES_PALETTE.length]!);
      }
    }
    return map;
  }, [data]);

  if (data.points.length === 0 || !data.xRange || !data.yRange) {
    return (
      <div
        className="py-10 text-center text-[12px]"
        style={{ color: "var(--dl-text-tertiary)" }}
      >
        当前筛选条件下无有效数值点可用于绘制散点图
      </div>
    );
  }

  const width = 620;
  const height = 230;
  const padLeft = 52;
  const padRight = 16;
  const padTop = 14;
  const padBottom = 40;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const [xMin, xMax] = data.xRange;
  const [yMin, yMax] = data.yRange;
  const xSpan = xMax - xMin || 1;
  const ySpan = yMax - yMin || 1;

  const scaleX = (x: number) => padLeft + ((x - xMin) / xSpan) * plotW;
  const scaleY = (y: number) => padTop + plotH - ((y - yMin) / ySpan) * plotH;

  const ticks = 4;
  const activePt = hoveredIdx !== null ? data.points[hoveredIdx] : null;

  return (
    <div className="flex flex-col gap-1.5 w-full min-w-0">
      <div
        className="text-[11px] dl-mono flex flex-wrap items-center justify-between gap-2 px-1"
        style={{ color: "var(--dl-text-secondary)" }}
      >
        <span>
          采样点数: {data.sampledCount} / {data.totalValid}
        </span>
        <span style={{ color: "var(--dl-accent)" }}>
          {activePt
            ? `${data.xColumn}=${formatCompactNumber(activePt.x)}, ${data.yColumn}=${formatCompactNumber(activePt.y)}${
                data.colorColumn ? ` (${String(activePt.color ?? "NULL")})` : ""
              }`
            : "悬停散点查看坐标"}
        </span>
      </div>

      {colorLegend.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-1 text-[11px]">
          {Array.from(colorLegend.entries())
            .slice(0, 8)
            .map(([label, color]) => (
              <span
                key={label}
                className="inline-flex items-center gap-1"
                style={{ color: "var(--dl-text-secondary)" }}
              >
                <span
                  className="inline-block w-2 h-2 rounded-full"
                  style={{ backgroundColor: color }}
                />
                {truncateText(label, 16)}
              </span>
            ))}
        </div>
      )}

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block"
        role="img"
        aria-label={`${data.xColumn} 与 ${data.yColumn} 散点图`}
        data-testid="svg-scatter"
      >
        {Array.from({ length: ticks + 1 }, (_, i) => {
          const ratio = i / ticks;
          const y = padTop + plotH - ratio * plotH;
          const yVal = yMin + ratio * ySpan;
          const x = padLeft + ratio * plotW;
          const xVal = xMin + ratio * xSpan;
          return (
            <g key={i}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                stroke="var(--dl-border-subtle)"
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 3.5}
                textAnchor="end"
                fill="var(--dl-text-tertiary)"
                fontSize="9.5"
                className="dl-mono"
              >
                {formatCompactNumber(yVal)}
              </text>
              <text
                x={x}
                y={padTop + plotH + 15}
                textAnchor="middle"
                fill="var(--dl-text-tertiary)"
                fontSize="9.5"
                className="dl-mono"
              >
                {formatCompactNumber(xVal)}
              </text>
            </g>
          );
        })}

        <line
          x1={padLeft}
          x2={width - padRight}
          y1={padTop + plotH}
          y2={padTop + plotH}
          stroke="var(--dl-border)"
        />
        <line
          x1={padLeft}
          x2={padLeft}
          y1={padTop}
          y2={padTop + plotH}
          stroke="var(--dl-border)"
        />

        {data.points.map((pt, idx) => {
          const key =
            pt.color === null || pt.color === undefined
              ? "NULL"
              : String(pt.color);
          const color = data.colorColumn
            ? (colorLegend.get(key) ?? SERIES_PALETTE[0])
            : SERIES_PALETTE[0];
          const isHovered = hoveredIdx === idx;
          return (
            <circle
              key={idx}
              cx={scaleX(pt.x)}
              cy={scaleY(pt.y)}
              r={isHovered ? 4.8 : 3.2}
              fill={color}
              fillOpacity={isHovered ? 0.98 : 0.68}
              stroke={isHovered ? "var(--dl-text-primary)" : "none"}
              strokeWidth={isHovered ? 1 : 0}
              style={{ cursor: "pointer" }}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
            >
              <title>{`${data.xColumn}: ${pt.x}, ${data.yColumn}: ${pt.y}`}</title>
            </circle>
          );
        })}

        <text
          x={padLeft + plotW / 2}
          y={height - 6}
          textAnchor="middle"
          fill="var(--dl-text-secondary)"
          fontSize="10.5"
        >
          {data.xColumn} → {data.yColumn}
        </text>
      </svg>
    </div>
  );
}
