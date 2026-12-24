import type { ColumnProfile, FilterCondition, InferredColumnType } from "./types";

export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${(value / 1_000).toFixed(1)}k`;
  if (Number.isInteger(value)) return value.toLocaleString("en-US");
  return Number(value.toFixed(2)).toLocaleString("en-US");
}

export function formatPercent(ratio: number): string {
  if (!Number.isFinite(ratio)) return "0.0%";
  return `${(ratio * 100).toFixed(1)}%`;
}

export function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (Number.isInteger(value)) return value.toLocaleString("en-US");
    return Number(value.toFixed(2)).toLocaleString("en-US");
  }
  return String(value);
}

export function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(1, maxLen - 1))}…`;
}

export function isNumericColumn(col: ColumnProfile): boolean {
  return col.inferredType === "integer" || col.inferredType === "number";
}

export function isOutlierValue(value: unknown, col?: ColumnProfile): boolean {
  if (!col?.numericStats || typeof value !== "number" || !Number.isFinite(value)) {
    return false;
  }
  const { q1, q3, outlierCount } = col.numericStats;
  if (outlierCount === 0) return false;
  const iqr = q3 - q1;
  if (iqr <= 0) return false;
  return value < q1 - 1.5 * iqr || value > q3 + 1.5 * iqr;
}

export function typeShortLabel(type: InferredColumnType): string {
  switch (type) {
    case "integer":
      return "INT";
    case "number":
      return "NUM";
    case "boolean":
      return "BOOL";
    case "date":
      return "DATE";
    case "null":
      return "NULL";
    default:
      return "STR";
  }
}

export function formatFilterLabel(filter: FilterCondition): string {
  const opLabels: Record<FilterCondition["operator"], string> = {
    eq: "=",
    neq: "≠",
    gt: ">",
    gte: "≥",
    lt: "<",
    lte: "≤",
    contains: "包含",
    startsWith: "开头为",
    endsWith: "结尾为",
    in: "属于",
    isNull: "为空",
    isNotNull: "非空",
  };
  if (filter.operator === "isNull" || filter.operator === "isNotNull") {
    return `${filter.column} ${opLabels[filter.operator]}`;
  }
  return `${filter.column} ${opLabels[filter.operator]} ${String(filter.value ?? "")}`;
}

export function serializeFiltersForServer(filters: FilterCondition[]) {
  return filters.map(({ column, operator, value }) =>
    operator === "isNull" || operator === "isNotNull"
      ? { column, operator }
      : { column, operator, value },
  );
}
