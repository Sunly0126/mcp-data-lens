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

export interface InspectDatasetParams {
  filePath?: string;
  tableName?: string;
  previewRows?: number;
  delimiter?: string;
}

export interface InspectDatasetResult {
  [key: string]: unknown;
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

export type FilterScalar = string | number | boolean;

export interface FilterCondition {
  column: string;
  operator: FilterOperator;
  value?: FilterScalar | FilterScalar[];
}

export interface SortSpec {
  column: string;
  direction: "asc" | "desc";
}

export type AggregationOp = "count" | "sum" | "avg" | "min" | "max";

export interface AggregationSpec {
  column?: string;
  op: AggregationOp;
  alias?: string;
}

export interface QueryDatasetParams {
  datasetId?: string;
  filePath?: string;
  tableName?: string;
  delimiter?: string;
  search?: string;
  filters?: FilterCondition[];
  sort?: SortSpec;
  page?: number;
  pageSize?: number;
  groupBy?: string[];
  aggregations?: AggregationSpec[];
}

export interface QueryRowsResult {
  [key: string]: unknown;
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
  [key: string]: unknown;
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

export type QueryDatasetResult = QueryRowsResult | QueryAggregateResult;

export interface ComputeDistributionParams {
  datasetId?: string;
  filePath?: string;
  tableName?: string;
  delimiter?: string;
  mode: "histogram" | "scatter";
  column: string;
  yColumn?: string;
  colorColumn?: string;
  bins?: number;
  maxPoints?: number;
  search?: string;
  filters?: FilterCondition[];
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
  [key: string]: unknown;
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
  [key: string]: unknown;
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

export type DistributionResult = HistogramResult | ScatterResult;
