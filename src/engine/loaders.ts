import fs from "node:fs";
import Papa from "papaparse";
import {
  loadSqliteDatabaseSync,
  type SqliteDatabaseSync,
} from "./sqlite-runtime.js";
import {
  inferColumnType,
  isNullLike,
  parseBoolean,
  parseFiniteNumber,
} from "./stats.js";
import type { DatasetFormat, InferredColumnType } from "./types.js";

/**
 * SQLite 首次画像有界采样行数上限，避免百万行大表无上限 SELECT * 撑爆 V8 堆内存
 */
export const SQLITE_PROFILE_SAMPLE_LIMIT = 10_000;

export interface LoadedTabularData {
  format: DatasetFormat;
  columns: string[];
  rows: Record<string, unknown>[];
  /** 当采样行数小于全表行数时提供精确总行数（如 SQLite 大表） */
  totalRowCount?: number;
  /** 当 SQLite 表超过采样上限时，提供全表精确的各列非空计数 */
  exactColumnNonNullCounts?: Map<string, number>;
  tableName?: string;
  availableTables?: string[];
  /** SQLite 原生文件直连数据库句柄（只读） */
  sqliteDb?: SqliteDatabaseSync;
}

function stripBom(content: string): string {
  return content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
}

function sanitizeColumnNames(rawColumns: string[]): string[] {
  const used = new Map<string, number>();
  return rawColumns.map((col, idx) => {
    const base = col.trim().length > 0 ? col.trim() : `column_${idx + 1}`;
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
}

function coerceCellValue(value: unknown, type: InferredColumnType): unknown {
  if (isNullLike(value)) {
    return null;
  }
  if (type === "integer" || type === "number") {
    const num = parseFiniteNumber(value);
    return num !== null ? num : String(value);
  }
  if (type === "boolean") {
    const bool = parseBoolean(value);
    return bool !== null ? bool : String(value);
  }
  if (typeof value === "object") {
    return JSON.stringify(value);
  }
  return typeof value === "string" ? value.trim() : value;
}

function normalizeTabularRows(
  rawColumns: string[],
  rawRows: Record<string, unknown>[],
): { columns: string[]; rows: Record<string, unknown>[] } {
  const columns = sanitizeColumnNames(rawColumns);
  const colMapping = rawColumns.map((orig, idx) => ({
    orig,
    clean: columns[idx]!,
  }));

  // 针对每一列推断类型，以便写入内存表时保持精确的数值/文本语义
  const inferredTypes = new Map<string, InferredColumnType>();
  for (const { orig, clean } of colMapping) {
    const values = rawRows.map((row) => row[orig]);
    inferredTypes.set(clean, inferColumnType(values));
  }

  const normalizedRows: Record<string, unknown>[] = rawRows.map((rawRow) => {
    const out: Record<string, unknown> = Object.create(null) as Record<
      string,
      unknown
    >;
    for (const { orig, clean } of colMapping) {
      const colType = inferredTypes.get(clean) ?? "string";
      out[clean] = coerceCellValue(rawRow[orig], colType);
    }
    return out;
  });

  return { columns, rows: normalizedRows };
}

/**
 * 解析本地 CSV / TSV 文件（使用零原生编译的 papaparse）
 */
export function loadCsvFile(
  filePath: string,
  delimiter?: string,
): LoadedTabularData {
  const rawContent = stripBom(fs.readFileSync(filePath, "utf-8"));
  if (rawContent.trim().length === 0) {
    return { format: "csv", columns: [], rows: [] };
  }

  const effectiveDelimiter =
    delimiter ?? (filePath.toLowerCase().endsWith(".tsv") ? "\t" : undefined);

  const parsed = Papa.parse<Record<string, unknown>>(rawContent, {
    header: true,
    skipEmptyLines: "greedy",
    dynamicTyping: false,
    ...(effectiveDelimiter ? { delimiter: effectiveDelimiter } : {}),
  });

  if (parsed.errors.length > 0 && parsed.data.length === 0) {
    throw new Error(`CSV 解析失败：${parsed.errors[0]?.message ?? "未知错误"}`);
  }

  const rawFields = parsed.meta.fields ?? [];
  const { columns, rows } = normalizeTabularRows(rawFields, parsed.data);

  return {
    format: "csv",
    columns,
    rows,
  };
}

function extractRecordsFromJson(parsed: unknown): Record<string, unknown>[] {
  if (Array.isArray(parsed)) {
    return parsed.map((item) =>
      item !== null && typeof item === "object" && !Array.isArray(item)
        ? (item as Record<string, unknown>)
        : { value: item },
    );
  }

  if (parsed !== null && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    const preferredKeys = ["data", "rows", "items", "records", "results"];
    for (const key of preferredKeys) {
      if (Array.isArray(obj[key])) {
        return extractRecordsFromJson(obj[key]);
      }
    }
    for (const value of Object.values(obj)) {
      if (Array.isArray(value)) {
        return extractRecordsFromJson(value);
      }
    }
    return [obj];
  }

  return [{ value: parsed }];
}

/**
 * 解析本地 JSON（支持对象数组、嵌套 data/rows 包装及 NDJSON）
 */
export function loadJsonFile(filePath: string): LoadedTabularData {
  const rawContent = stripBom(fs.readFileSync(filePath, "utf-8")).trim();
  if (rawContent.length === 0) {
    return { format: "json", columns: [], rows: [] };
  }

  let records: Record<string, unknown>[];
  try {
    const parsed: unknown = JSON.parse(rawContent);
    records = extractRecordsFromJson(parsed);
  } catch {
    // 回退尝试 NDJSON（每行一个 JSON 对象）
    const lines = rawContent
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    try {
      const parsedLines = lines.map((line) => JSON.parse(line) as unknown);
      records = extractRecordsFromJson(parsedLines);
    } catch (err) {
      throw new Error(
        `JSON 解析失败（既非合法 JSON 也非 NDJSON）：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const columnSet = new Set<string>();
  for (const row of records) {
    for (const key of Object.keys(row)) {
      columnSet.add(key);
    }
  }

  const { columns, rows } = normalizeTabularRows(
    Array.from(columnSet),
    records,
  );

  return {
    format: "json",
    columns,
    rows,
  };
}

function quoteSqliteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

/**
 * 以只读模式打开本地 SQLite 数据库：通过 COUNT(*) + 有界采样（LIMIT 10000）完成列画像，避免全表拉入 JS 内存
 */
export async function loadSqliteFile(
  filePath: string,
  requestedTable?: string,
): Promise<LoadedTabularData> {
  const DatabaseSync = await loadSqliteDatabaseSync();
  const db = new DatabaseSync(filePath, { readOnly: true });

  try {
    const tableRows = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as Array<{ name: string }>;

    const availableTables = tableRows.map((row) => row.name);
    if (availableTables.length === 0) {
      db.close();
      throw new Error("SQLite 数据库中未找到任何用户表或视图。");
    }

    const tableName = requestedTable ?? availableTables[0]!;
    if (!availableTables.includes(tableName)) {
      db.close();
      throw new Error(
        `表 "${tableName}" 不存在。可用表列表：${availableTables.join(", ")}`,
      );
    }

    const tableSql = quoteSqliteIdent(tableName);
    const pragmaRows = db
      .prepare(`PRAGMA table_info(${tableSql})`)
      .all() as Array<{ name: string }>;
    const columns = pragmaRows.map((r) => r.name);

    const countRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM ${tableSql}`)
      .get() as { cnt: number | bigint };
    const totalRowCount = Number(countRow?.cnt ?? 0);

    const sampleRowsRaw = db
      .prepare(`SELECT * FROM ${tableSql} LIMIT ?`)
      .all(SQLITE_PROFILE_SAMPLE_LIMIT) as Record<string, unknown>[];

    // 将 BigInt / Uint8Array 等 SQLite 原生类型统一转换为可 JSON 序列化的值
    const rows: Record<string, unknown>[] = sampleRowsRaw.map((row) => {
      const normalized: Record<string, unknown> = Object.create(null) as Record<
        string,
        unknown
      >;
      for (const col of columns) {
        const val = row[col];
        if (typeof val === "bigint") {
          normalized[col] = Number(val);
        } else if (val instanceof Uint8Array) {
          normalized[col] = `<Buffer ${val.byteLength} bytes>`;
        } else {
          normalized[col] = val ?? null;
        }
      }
      return normalized;
    });

    let exactColumnNonNullCounts: Map<string, number> | undefined;
    if (totalRowCount > rows.length && columns.length > 0) {
      const countExprs = columns
        .map((col, idx) => `COUNT(${quoteSqliteIdent(col)}) AS c_${idx}`)
        .join(", ");
      const nonNullRow = db
        .prepare(`SELECT ${countExprs} FROM ${tableSql}`)
        .get() as Record<string, number | bigint>;
      exactColumnNonNullCounts = new Map<string, number>();
      columns.forEach((col, idx) => {
        exactColumnNonNullCounts!.set(col, Number(nonNullRow[`c_${idx}`] ?? 0));
      });
    }

    return {
      format: "sqlite",
      columns,
      rows,
      totalRowCount,
      ...(exactColumnNonNullCounts ? { exactColumnNonNullCounts } : {}),
      tableName,
      availableTables,
      sqliteDb: db,
    };
  } catch (error) {
    try {
      db.close();
    } catch {
      // 忽略关闭异常
    }
    throw error;
  }
}

export async function loadDatasetFile(
  filePath: string,
  extension: string,
  options: { tableName?: string; delimiter?: string } = {},
): Promise<LoadedTabularData> {
  switch (extension) {
    case ".csv":
    case ".tsv":
      return loadCsvFile(filePath, options.delimiter);
    case ".json":
      return loadJsonFile(filePath);
    case ".sqlite":
    case ".sqlite3":
    case ".db":
      return loadSqliteFile(filePath, options.tableName);
    default:
      throw new Error(`不支持的文件扩展名：${extension}`);
  }
}
