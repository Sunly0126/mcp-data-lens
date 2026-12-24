export type DatasetFormat = "csv" | "json" | "sqlite";

export type InferredColumnType =
  | "integer"
  | "number"
  | "boolean"
  | "date"
  | "string"
  | "null";

export interface NumericStats {
  count: number;
  min: number;
  max: number;
  mean: number;
  median: number;
  stdDev: number;
  q1: number;
  q3: number;
  outlierCount: number;
}

export interface ColumnProfile {
  name: string;
  inferredType: InferredColumnType;
  nonNullCount: number;
  nullCount: number;
  missingRate: number;
  distinctCount: number;
  numericStats?: NumericStats;
}

export interface InspectDatasetResult {
  datasetId: string;
  filePath: string;
  fileName: string;
  format: DatasetFormat;
  tableName?: string;
  availableTables?: string[];
  rowCount: number;
  columnCount: number;
  columns: ColumnProfile[];
  preview: Record<string, unknown>[];
  previewLimit: number;
}

export type FilterOperator =
  | "eq"
  | "neq"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "contains"
  | "startsWith"
  | "endsWith"
  | "in"
  | "isNull"
  | "isNotNull";

export interface FilterCondition {
  id: string;
  column: string;
  operator: FilterOperator;
  value?: string | number | boolean;
}

export interface SortSpec {
  column: string;
  direction: "asc" | "desc";
}

export interface QueryRowsResult {
  mode: "rows";
  datasetId: string;
  totalRows: number;
  filteredRows: number;
  page: number;
  pageSize: number;
  totalPages: number;
  columns: string[];
  rows: Record<string, unknown>[];
}

export interface QueryAggregateResult {
  mode: "aggregate";
  datasetId: string;
  totalRows: number;
  filteredRows: number;
  groupBy: string[];
  page: number;
  pageSize: number;
  totalGroups: number;
  totalPages: number;
  columns: string[];
  rows: Record<string, unknown>[];
}

export interface HistogramBin {
  index: number;
  start: number;
  end: number;
  label: string;
  count: number;
  ratio: number;
}

export interface HistogramResult {
  mode: "histogram";
  datasetId: string;
  column: string;
  totalValid: number;
  min: number | null;
  max: number | null;
  binWidth: number;
  bins: HistogramBin[];
}

export interface ScatterPoint {
  x: number;
  y: number;
  color?: string | number | null;
}

export interface ScatterResult {
  mode: "scatter";
  datasetId: string;
  xColumn: string;
  yColumn: string;
  colorColumn?: string;
  totalValid: number;
  sampledCount: number;
  xRange: [number, number] | null;
  yRange: [number, number] | null;
  points: ScatterPoint[];
}

export type ChartMode = "histogram" | "groupedBar" | "scatter";

export interface ActiveChartSummary {
  mode: ChartMode;
  description: string;
}
