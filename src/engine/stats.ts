import type {
  ColumnProfile,
  HistogramBin,
  InferredColumnType,
  NumericStats,
  ScatterPoint,
} from "./types.js";

const DATE_PATTERN =
  /^\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[T\s]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

const NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

export function roundNumber(value: number, decimals = 4): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const factor = 10 ** decimals;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function isNullLike(value: unknown): boolean {
  if (value === null || value === undefined) {
    return true;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return true;
    }
    const lowered = trimmed.toLowerCase();
    return lowered === "null" || lowered === "nan" || lowered === "n/a";
  }
  if (typeof value === "number" && Number.isNaN(value)) {
    return true;
  }
  return false;
}

export function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "bigint") {
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0 || !NUMBER_PATTERN.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function parseBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    const lowered = value.trim().toLowerCase();
    if (lowered === "true") return true;
    if (lowered === "false") return false;
  }
  return null;
}

export function isDateLike(value: unknown): boolean {
  if (value instanceof Date) {
    return !Number.isNaN(value.getTime());
  }
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  if (!DATE_PATTERN.test(trimmed)) {
    return false;
  }
  const ts = Date.parse(trimmed);
  return !Number.isNaN(ts);
}

/**
 * 根据非空样本推断列数据类型
 */
export function inferColumnType(values: unknown[]): InferredColumnType {
  const nonNullValues: unknown[] = [];
  for (const val of values) {
    if (!isNullLike(val)) {
      nonNullValues.push(val);
    }
  }

  if (nonNullValues.length === 0) {
    return "null";
  }

  let allBoolean = true;
  let allNumber = true;
  let allInteger = true;
  let dateMatches = 0;

  for (const val of nonNullValues) {
    if (allBoolean && parseBoolean(val) === null) {
      allBoolean = false;
    }
    if (allNumber) {
      const num = parseFiniteNumber(val);
      if (num === null) {
        allNumber = false;
        allInteger = false;
      } else if (allInteger && !Number.isInteger(num)) {
        allInteger = false;
      }
    }
    if (isDateLike(val)) {
      dateMatches += 1;
    }
  }

  if (allBoolean) {
    return "boolean";
  }
  if (allInteger) {
    return "integer";
  }
  if (allNumber) {
    return "number";
  }
  if (dateMatches / nonNullValues.length >= 0.9) {
    return "date";
  }
  return "string";
}

function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) {
    return sorted[lower]!;
  }
  const weight = index - lower;
  return sorted[lower]! * (1 - weight) + sorted[upper]! * weight;
}

/**
 * 计算数值列核心统计指标（含 min/max/mean/median/stdDev/IQR 异常值检测）
 */
export function computeNumericStats(numbers: number[]): NumericStats | undefined {
  if (numbers.length === 0) {
    return undefined;
  }

  const sorted = [...numbers].sort((a, b) => a - b);
  const count = sorted.length;
  const min = sorted[0]!;
  const max = sorted[count - 1]!;

  let sum = 0;
  for (const n of sorted) {
    sum += n;
  }
  const mean = sum / count;

  let varianceSum = 0;
  for (const n of sorted) {
    const diff = n - mean;
    varianceSum += diff * diff;
  }
  const stdDev = Math.sqrt(varianceSum / count);

  const median = quantile(sorted, 0.5);
  const q1 = quantile(sorted, 0.25);
  const q3 = quantile(sorted, 0.75);
  const iqr = q3 - q1;
  const lowerFence = q1 - 1.5 * iqr;
  const upperFence = q3 + 1.5 * iqr;

  let outlierCount = 0;
  if (iqr > 0) {
    for (const n of sorted) {
      if (n < lowerFence || n > upperFence) {
        outlierCount += 1;
      }
    }
  }

  return {
    count,
    min: roundNumber(min, 6),
    max: roundNumber(max, 6),
    mean: roundNumber(mean, 4),
    median: roundNumber(median, 4),
    stdDev: roundNumber(stdDev, 4),
    q1: roundNumber(q1, 4),
    q3: roundNumber(q3, 4),
    outlierCount,
  };
}

/**
 * 批量生成所有列的画像信息
 */
export function profileColumns(
  columnNames: string[],
  rows: Record<string, unknown>[],
): ColumnProfile[] {
  const totalRows = rows.length;

  return columnNames.map((name) => {
    const rawValues: unknown[] = new Array(totalRows);
    let nullCount = 0;
    const distinctSet = new Set<string>();

    for (let i = 0; i < totalRows; i += 1) {
      const value = rows[i]?.[name];
      rawValues[i] = value;
      if (isNullLike(value)) {
        nullCount += 1;
      } else {
        distinctSet.add(String(value));
      }
    }

    const nonNullCount = totalRows - nullCount;
    const missingRate =
      totalRows === 0 ? 0 : roundNumber(nullCount / totalRows, 4);
    const inferredType = inferColumnType(rawValues);

    let numericStats: NumericStats | undefined;
    if (inferredType === "integer" || inferredType === "number") {
      const nums: number[] = [];
      for (const val of rawValues) {
        const parsed = parseFiniteNumber(val);
        if (parsed !== null) {
          nums.push(parsed);
        }
      }
      numericStats = computeNumericStats(nums);
    }

    return {
      name,
      inferredType,
      nonNullCount,
      nullCount,
      missingRate,
      distinctCount: distinctSet.size,
      ...(numericStats ? { numericStats } : {}),
    };
  });
}

function formatEdge(value: number): string {
  const rounded = roundNumber(value, 2);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

/**
 * 计算数值直方图分箱统计
 */
export function computeHistogram(
  values: number[],
  requestedBins?: number,
): {
  totalValid: number;
  min: number | null;
  max: number | null;
  binWidth: number;
  bins: HistogramBin[];
} {
  const valid = values.filter((v) => Number.isFinite(v));
  const totalValid = valid.length;

  if (totalValid === 0) {
    return {
      totalValid: 0,
      min: null,
      max: null,
      binWidth: 0,
      bins: [],
    };
  }

  let min = valid[0]!;
  let max = valid[0]!;
  for (let i = 1; i < totalValid; i += 1) {
    const v = valid[i]!;
    if (v < min) min = v;
    if (v > max) max = v;
  }

  // 所有值相同时归入单个区间，避免除零
  if (min === max) {
    return {
      totalValid,
      min: roundNumber(min, 6),
      max: roundNumber(max, 6),
      binWidth: 0,
      bins: [
        {
          index: 0,
          start: roundNumber(min, 6),
          end: roundNumber(max, 6),
          label: `[${formatEdge(min)}, ${formatEdge(max)}]`,
          count: totalValid,
          ratio: 1,
        },
      ],
    };
  }

  const autoBins = Math.min(30, Math.max(5, Math.ceil(Math.log2(totalValid) + 1)));
  const binCount =
    requestedBins !== undefined
      ? Math.min(100, Math.max(2, Math.floor(requestedBins)))
      : autoBins;

  const binWidth = (max - min) / binCount;
  const counts = new Array<number>(binCount).fill(0);

  for (const v of valid) {
    let idx = Math.floor((v - min) / binWidth);
    if (idx < 0) idx = 0;
    if (idx >= binCount) idx = binCount - 1;
    counts[idx] = (counts[idx] ?? 0) + 1;
  }

  const bins: HistogramBin[] = counts.map((count, index) => {
    const start = min + index * binWidth;
    const end = index === binCount - 1 ? max : min + (index + 1) * binWidth;
    const rightBracket = index === binCount - 1 ? "]" : ")";
    return {
      index,
      start: roundNumber(start, 4),
      end: roundNumber(end, 4),
      label: `[${formatEdge(start)}, ${formatEdge(end)}${rightBracket}`,
      count,
      ratio: roundNumber(count / totalValid, 4),
    };
  });

  return {
    totalValid,
    min: roundNumber(min, 6),
    max: roundNumber(max, 6),
    binWidth: roundNumber(binWidth, 4),
    bins,
  };
}

/**
 * 确定性均匀步长采样（保持首尾代表性，避免散点图点数爆炸）
 */
export function sampleScatterPoints(
  points: ScatterPoint[],
  maxPoints: number,
): ScatterPoint[] {
  const limit = Math.max(1, Math.floor(maxPoints));
  if (points.length <= limit) {
    return points;
  }
  if (limit === 1) {
    return [points[0]!];
  }
  const sampled: ScatterPoint[] = [];
  const step = (points.length - 1) / (limit - 1);
  for (let i = 0; i < limit; i += 1) {
    const index = Math.round(i * step);
    sampled.push(points[index]!);
  }
  return sampled;
}
