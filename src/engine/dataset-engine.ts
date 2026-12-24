import crypto from "node:crypto";
import type { PathGuard } from "../security/path-guard.js";
import { loadDatasetFile } from "./loaders.js";
import {
  loadSqliteDatabaseSync,
  type SqliteDatabaseSync,
  type SqliteDatabaseSyncConstructor,
  type SqliteInputValue,
} from "./sqlite-runtime.js";
import {
  computeHistogram,
  parseFiniteNumber,
  profileColumns,
  roundNumber,
  sampleScatterPoints,
} from "./stats.js";
import type {
  AggregationSpec,
  ColumnProfile,
  ComputeDistributionParams,
  DatasetFormat,
  DistributionResult,
  FilterCondition,
  InspectDatasetParams,
  InspectDatasetResult,
  QueryDatasetParams,
  QueryDatasetResult,
  ScatterPoint,
} from "./types.js";

const MEMORY_TABLE_NAME = "dataset";
const MAX_CACHED_DATASETS = 16;

interface CachedDataset {
  datasetId: string;
  cacheKey: string;
  filePath: string;
  fileName: string;
  format: DatasetFormat;
  tableName?: string;
  availableTables?: string[];
  queryTableName: string;
  rowCount: number;
  columns: ColumnProfile[];
  columnMap: Map<string, ColumnProfile>;
  db: SqliteDatabaseSync;
  lastAccessAt: number;
}

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function toSqlValue(value: unknown, isNumericCol: boolean): SqliteInputValue {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    if (isNumericCol) {
      const parsed = parseFiniteNumber(value);
      if (parsed !== null) {
        return parsed;
      }
    }
    return value;
  }
  return String(value);
}

function normalizeSqlRow(
  row: Record<string, unknown>,
  columnMap: Map<string, ColumnProfile>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    const profile = columnMap.get(key);
    if (value === null || value === undefined) {
      result[key] = null;
    } else if (profile?.inferredType === "boolean") {
      result[key] = value === 1 || value === true || value === "true";
    } else if (typeof value === "bigint") {
      result[key] = Number(value);
    } else if (value instanceof Uint8Array) {
      result[key] = `<Buffer ${value.byteLength} bytes>`;
    } else {
      result[key] = value;
    }
  }
  return result;
}

function buildInMemorySqlite(
  DatabaseSync: SqliteDatabaseSyncConstructor,
  columns: ColumnProfile[],
  rows: Record<string, unknown>[],
): SqliteDatabaseSync {
  const db = new DatabaseSync(":memory:");
  if (columns.length === 0) {
    db.exec(`CREATE TABLE ${quoteIdent(MEMORY_TABLE_NAME)} ("_empty" TEXT)`);
    return db;
  }

  const columnDefs = columns.map((col) => {
    let sqlType = "TEXT";
    if (col.inferredType === "integer" || col.inferredType === "boolean") {
      sqlType = "INTEGER";
    } else if (col.inferredType === "number") {
      sqlType = "REAL";
    }
    return `${quoteIdent(col.name)} ${sqlType}`;
  });

  db.exec(
    `CREATE TABLE ${quoteIdent(MEMORY_TABLE_NAME)} (${columnDefs.join(", ")})`,
  );

  if (rows.length > 0) {
    const placeholders = columns.map(() => "?").join(", ");
    const colList = columns.map((col) => quoteIdent(col.name)).join(", ");
    const insertStmt = db.prepare(
      `INSERT INTO ${quoteIdent(MEMORY_TABLE_NAME)} (${colList}) VALUES (${placeholders})`,
    );

    db.exec("BEGIN");
    try {
      for (const row of rows) {
        const params: SqliteInputValue[] = columns.map((col) => {
          const val = row[col.name];
          const isNumeric =
            col.inferredType === "integer" || col.inferredType === "number";
          return toSqlValue(val, isNumeric);
        });
        insertStmt.run(...params);
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      db.close();
      throw error;
    }
  }

  return db;
}

/**
 * 核心数据引擎：负责文件安全加载、画像分析、内存/只读 SQLite 查询与分布计算
 */
export class DatasetEngine {
  private readonly pathGuard: PathGuard;
  private readonly defaultExamplePath?: string;
  private readonly cacheByKey = new Map<string, CachedDataset>();
  private readonly cacheById = new Map<string, CachedDataset>();

  constructor(options: { pathGuard: PathGuard; defaultExamplePath?: string }) {
    this.pathGuard = options.pathGuard;
    this.defaultExamplePath = options.defaultExamplePath;
  }

  getPathGuard(): PathGuard {
    return this.pathGuard;
  }

  /**
   * 获取或加载数据集（按真实路径 + mtime + 表名 + 分隔符缓存）
   */
  private async getOrLoadDataset(input: {
    datasetId?: string;
    filePath?: string;
    tableName?: string;
    delimiter?: string;
  }): Promise<CachedDataset> {
    if (input.datasetId) {
      const cached = this.cacheById.get(input.datasetId);
      if (cached) {
        cached.lastAccessAt = Date.now();
        return cached;
      }
      if (!input.filePath) {
        throw new Error(
          `未找到 datasetId="${input.datasetId}" 对应的数据集缓存，请提供 filePath 重新加载。`,
        );
      }
    }

    const effectivePath = input.filePath ?? this.defaultExamplePath;
    if (!effectivePath) {
      throw new Error("请提供有效的 filePath 或已加载的 datasetId。");
    }

    const safeFile = this.pathGuard.resolveSafePath(effectivePath);
    const cacheKey = JSON.stringify([
      safeFile.resolvedPath,
      safeFile.mtimeMs,
      input.tableName ?? "",
      input.delimiter ?? "",
    ]);

    const existing = this.cacheByKey.get(cacheKey);
    if (existing) {
      existing.lastAccessAt = Date.now();
      return existing;
    }

    const loaded = await loadDatasetFile(
      safeFile.resolvedPath,
      safeFile.extension,
      {
        tableName: input.tableName,
        delimiter: input.delimiter,
      },
    );

    const totalRowCount = loaded.totalRowCount ?? loaded.rows.length;
    const rawProfiles = profileColumns(loaded.columns, loaded.rows);
    const columns: ColumnProfile[] = loaded.exactColumnNonNullCounts
      ? rawProfiles.map((col) => {
          const nonNullCount =
            loaded.exactColumnNonNullCounts!.get(col.name) ?? col.nonNullCount;
          const nullCount = Math.max(0, totalRowCount - nonNullCount);
          const missingRate =
            totalRowCount === 0
              ? 0
              : roundNumber(nullCount / totalRowCount, 4);
          return {
            ...col,
            nonNullCount,
            nullCount,
            missingRate,
          };
        })
      : rawProfiles;

    const columnMap = new Map<string, ColumnProfile>(
      columns.map((col) => [col.name, col]),
    );

    let db: SqliteDatabaseSync;
    if (loaded.format === "sqlite" && loaded.sqliteDb) {
      db = loaded.sqliteDb;
    } else {
      const DatabaseSync = await loadSqliteDatabaseSync();
      db = buildInMemorySqlite(DatabaseSync, columns, loaded.rows);
    }

    const queryTableName =
      loaded.format === "sqlite" && loaded.tableName
        ? loaded.tableName
        : MEMORY_TABLE_NAME;

    const hash = crypto
      .createHash("sha256")
      .update(cacheKey)
      .digest("hex")
      .slice(0, 12);
    const datasetId = `ds_${hash}`;

    const entry: CachedDataset = {
      datasetId,
      cacheKey,
      filePath: safeFile.resolvedPath,
      fileName: safeFile.fileName,
      format: loaded.format,
      tableName: loaded.tableName,
      availableTables: loaded.availableTables,
      queryTableName,
      rowCount: totalRowCount,
      columns,
      columnMap,
      db,
      lastAccessAt: Date.now(),
    };

    this.evictIfNeeded();
    this.cacheByKey.set(cacheKey, entry);
    this.cacheById.set(datasetId, entry);

    return entry;
  }

  private evictIfNeeded(): void {
    if (this.cacheByKey.size < MAX_CACHED_DATASETS) {
      return;
    }
    let oldest: CachedDataset | undefined;
    for (const item of this.cacheByKey.values()) {
      if (!oldest || item.lastAccessAt < oldest.lastAccessAt) {
        oldest = item;
      }
    }
    if (oldest) {
      this.cacheByKey.delete(oldest.cacheKey);
      this.cacheById.delete(oldest.datasetId);
      try {
        oldest.db.close();
      } catch {
        // 忽略关闭异常
      }
    }
  }

  private assertColumnExists(
    dataset: CachedDataset,
    columnName: string,
  ): ColumnProfile {
    const profile = dataset.columnMap.get(columnName);
    if (!profile) {
      const available = dataset.columns.map((c) => c.name).join(", ");
      throw new Error(
        `列 "${columnName}" 不存在。当前数据集可用列：${available}`,
      );
    }
    return profile;
  }

  private buildWhereClause(
    dataset: CachedDataset,
    search?: string,
    filters?: FilterCondition[],
  ): { whereSql: string; params: SqliteInputValue[] } {
    const clauses: string[] = [];
    const params: SqliteInputValue[] = [];

    if (search && search.trim().length > 0 && dataset.columns.length > 0) {
      const pattern = `%${escapeLikePattern(search.trim())}%`;
      const orParts = dataset.columns.map((col) => {
        params.push(pattern);
        return `CAST(${quoteIdent(col.name)} AS TEXT) LIKE ? ESCAPE '\\' COLLATE NOCASE`;
      });
      clauses.push(`(${orParts.join(" OR ")})`);
    }

    if (filters && filters.length > 0) {
      for (const filter of filters) {
        const col = this.assertColumnExists(dataset, filter.column);
        const ident = quoteIdent(col.name);
        const isNumeric =
          col.inferredType === "integer" || col.inferredType === "number";

        switch (filter.operator) {
          case "isNull":
            clauses.push(`${ident} IS NULL`);
            break;
          case "isNotNull":
            clauses.push(`${ident} IS NOT NULL`);
            break;
          case "eq":
            if (filter.value === undefined) {
              throw new Error(`过滤条件 eq 缺少 value（列：${col.name}）`);
            }
            if (isNumeric) {
              clauses.push(`${ident} = ?`);
              params.push(toSqlValue(filter.value, true));
            } else {
              clauses.push(`${ident} = ? COLLATE NOCASE`);
              params.push(toSqlValue(filter.value, false));
            }
            break;
          case "neq":
            if (filter.value === undefined) {
              throw new Error(`过滤条件 neq 缺少 value（列：${col.name}）`);
            }
            if (isNumeric) {
              clauses.push(`(${ident} IS NULL OR ${ident} != ?)`);
              params.push(toSqlValue(filter.value, true));
            } else {
              clauses.push(`(${ident} IS NULL OR ${ident} != ? COLLATE NOCASE)`);
              params.push(toSqlValue(filter.value, false));
            }
            break;
          case "gt":
          case "gte":
          case "lt":
          case "lte": {
            if (filter.value === undefined) {
              throw new Error(
                `过滤条件 ${filter.operator} 缺少 value（列：${col.name}）`,
              );
            }
            const opMap = { gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;
            const sqlOp = opMap[filter.operator];
            if (isNumeric) {
              clauses.push(`CAST(${ident} AS REAL) ${sqlOp} ?`);
              params.push(toSqlValue(filter.value, true));
            } else {
              clauses.push(`${ident} ${sqlOp} ?`);
              params.push(toSqlValue(filter.value, false));
            }
            break;
          }
          case "contains": {
            if (filter.value === undefined) {
              throw new Error(`过滤条件 contains 缺少 value（列：${col.name}）`);
            }
            clauses.push(
              `CAST(${ident} AS TEXT) LIKE ? ESCAPE '\\' COLLATE NOCASE`,
            );
            params.push(`%${escapeLikePattern(String(filter.value))}%`);
            break;
          }
          case "startsWith": {
            if (filter.value === undefined) {
              throw new Error(
                `过滤条件 startsWith 缺少 value（列：${col.name}）`,
              );
            }
            clauses.push(
              `CAST(${ident} AS TEXT) LIKE ? ESCAPE '\\' COLLATE NOCASE`,
            );
            params.push(`${escapeLikePattern(String(filter.value))}%`);
            break;
          }
          case "endsWith": {
            if (filter.value === undefined) {
              throw new Error(`过滤条件 endsWith 缺少 value（列：${col.name}）`);
            }
            clauses.push(
              `CAST(${ident} AS TEXT) LIKE ? ESCAPE '\\' COLLATE NOCASE`,
            );
            params.push(`%${escapeLikePattern(String(filter.value))}`);
            break;
          }
          case "in": {
            const values = Array.isArray(filter.value)
              ? filter.value
              : filter.value !== undefined
                ? [filter.value]
                : [];
            if (values.length === 0) {
              clauses.push("1 = 0");
            } else {
              const placeholders = values.map(() => "?").join(", ");
              clauses.push(
                isNumeric
                  ? `${ident} IN (${placeholders})`
                  : `${ident} COLLATE NOCASE IN (${placeholders})`,
              );
              for (const v of values) {
                params.push(toSqlValue(v, isNumeric));
              }
            }
            break;
          }
        }
      }
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    return { whereSql, params };
  }

  /**
   * 1. 数据集探查摘要与前 N 行预览
   */
  async inspectDataset(
    params: InspectDatasetParams,
  ): Promise<InspectDatasetResult> {
    const dataset = await this.getOrLoadDataset({
      filePath: params.filePath,
      tableName: params.tableName,
      delimiter: params.delimiter,
    });

    const previewLimit = Math.min(200, Math.max(1, params.previewRows ?? 50));
    const tableSql = quoteIdent(dataset.queryTableName);

    let preview: Record<string, unknown>[] = [];
    if (dataset.columns.length > 0) {
      const colList = dataset.columns
        .map((c) => quoteIdent(c.name))
        .join(", ");
      const rawPreview = dataset.db
        .prepare(`SELECT ${colList} FROM ${tableSql} LIMIT ?`)
        .all(previewLimit) as Record<string, unknown>[];
      preview = rawPreview.map((row) =>
        normalizeSqlRow(row, dataset.columnMap),
      );
    }

    return {
      datasetId: dataset.datasetId,
      filePath: dataset.filePath,
      fileName: dataset.fileName,
      format: dataset.format,
      ...(dataset.tableName ? { tableName: dataset.tableName } : {}),
      ...(dataset.availableTables
        ? { availableTables: dataset.availableTables }
        : {}),
      rowCount: dataset.rowCount,
      columnCount: dataset.columns.length,
      columns: dataset.columns,
      preview,
      previewLimit,
    };
  }

  /**
   * 2. 分页查询 / 搜索 / 过滤 / 排序 / 分组聚合
   */
  async queryDataset(params: QueryDatasetParams): Promise<QueryDatasetResult> {
    const dataset = await this.getOrLoadDataset({
      datasetId: params.datasetId,
      filePath: params.filePath,
      tableName: params.tableName,
      delimiter: params.delimiter,
    });

    const page = Math.max(1, Math.floor(params.page ?? 1));
    const pageSize = Math.min(
      500,
      Math.max(1, Math.floor(params.pageSize ?? 50)),
    );
    const offset = (page - 1) * pageSize;
    const tableSql = quoteIdent(dataset.queryTableName);

    const { whereSql, params: whereParams } = this.buildWhereClause(
      dataset,
      params.search,
      params.filters,
    );

    const countRow = dataset.db
      .prepare(`SELECT COUNT(*) AS cnt FROM ${tableSql} ${whereSql}`)
      .get(...whereParams) as { cnt: number };
    const filteredRows = Number(countRow?.cnt ?? 0);

    // 分组聚合模式
    if (params.groupBy && params.groupBy.length > 0) {
      const groupByCols = params.groupBy.map((colName) => {
        this.assertColumnExists(dataset, colName);
        return colName;
      });

      const aggSpecs: AggregationSpec[] =
        params.aggregations && params.aggregations.length > 0
          ? params.aggregations
          : [{ op: "count", alias: "count" }];

      const selectParts: string[] = groupByCols.map((c) => quoteIdent(c));
      const resultColumns: string[] = [...groupByCols];
      const allowedSortColumns = new Set<string>(groupByCols);

      for (let i = 0; i < aggSpecs.length; i += 1) {
        const spec = aggSpecs[i]!;
        let sqlExpr: string;
        let defaultAlias: string;

        if (spec.op === "count") {
          if (spec.column) {
            this.assertColumnExists(dataset, spec.column);
            sqlExpr = `COUNT(${quoteIdent(spec.column)})`;
            defaultAlias = `count_${spec.column}`;
          } else {
            sqlExpr = "COUNT(*)";
            defaultAlias = "count";
          }
        } else {
          if (!spec.column) {
            throw new Error(`聚合操作 "${spec.op}" 必须指定 column。`);
          }
          this.assertColumnExists(dataset, spec.column);
          const colIdent = quoteIdent(spec.column);
          const fnName = spec.op.toUpperCase();
          sqlExpr = `${fnName}(CAST(${colIdent} AS REAL))`;
          defaultAlias = `${spec.op}_${spec.column}`;
        }

        const alias = spec.alias?.trim() || defaultAlias;
        if (alias.includes("\0")) {
          throw new Error("聚合输出列名不能包含空字符（NUL）。");
        }
        if (resultColumns.includes(alias)) {
          throw new Error(`重复的聚合输出列名："${alias}"`);
        }

        selectParts.push(`${sqlExpr} AS ${quoteIdent(alias)}`);
        resultColumns.push(alias);
        allowedSortColumns.add(alias);
      }

      const groupBySql = groupByCols.map((c) => quoteIdent(c)).join(", ");
      const totalGroupsRow = dataset.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM (SELECT 1 FROM ${tableSql} ${whereSql} GROUP BY ${groupBySql})`,
        )
        .get(...whereParams) as { cnt: number };
      const totalGroups = Number(totalGroupsRow?.cnt ?? 0);

      let orderBySql = "";
      if (params.sort) {
        if (!allowedSortColumns.has(params.sort.column)) {
          throw new Error(
            `分组聚合排序列 "${params.sort.column}" 不在输出列中（可选：${Array.from(allowedSortColumns).join(", ")}）`,
          );
        }
        const dir = params.sort.direction === "desc" ? "DESC" : "ASC";
        orderBySql = `ORDER BY ${quoteIdent(params.sort.column)} ${dir}`;
      }

      const rawAggRows = dataset.db
        .prepare(
          `SELECT ${selectParts.join(", ")} FROM ${tableSql} ${whereSql} GROUP BY ${groupBySql} ${orderBySql} LIMIT ? OFFSET ?`,
        )
        .all(...whereParams, pageSize, offset) as Record<string, unknown>[];

      const rows = rawAggRows.map((row) => {
        const normalized: Record<string, unknown> = {};
        for (const col of resultColumns) {
          const val = row[col];
          if (typeof val === "number" && !Number.isInteger(val)) {
            normalized[col] = roundNumber(val, 4);
          } else if (typeof val === "bigint") {
            normalized[col] = Number(val);
          } else {
            normalized[col] = val ?? null;
          }
        }
        return normalized;
      });

      return {
        mode: "aggregate",
        datasetId: dataset.datasetId,
        totalRows: dataset.rowCount,
        filteredRows,
        groupBy: groupByCols,
        page,
        pageSize,
        totalGroups,
        totalPages: totalGroups === 0 ? 0 : Math.ceil(totalGroups / pageSize),
        columns: resultColumns,
        rows,
      };
    }

    // 普通明细分页模式
    let orderBySql = "";
    if (params.sort) {
      this.assertColumnExists(dataset, params.sort.column);
      const dir = params.sort.direction === "desc" ? "DESC" : "ASC";
      orderBySql = `ORDER BY ${quoteIdent(params.sort.column)} ${dir}`;
    }

    const colNames = dataset.columns.map((c) => c.name);
    let rows: Record<string, unknown>[] = [];
    if (colNames.length > 0) {
      const colList = colNames.map((c) => quoteIdent(c)).join(", ");
      const rawRows = dataset.db
        .prepare(
          `SELECT ${colList} FROM ${tableSql} ${whereSql} ${orderBySql} LIMIT ? OFFSET ?`,
        )
        .all(...whereParams, pageSize, offset) as Record<string, unknown>[];
      rows = rawRows.map((row) => normalizeSqlRow(row, dataset.columnMap));
    }

    return {
      mode: "rows",
      datasetId: dataset.datasetId,
      totalRows: dataset.rowCount,
      filteredRows,
      page,
      pageSize,
      totalPages: filteredRows === 0 ? 0 : Math.ceil(filteredRows / pageSize),
      columns: colNames,
      rows,
    };
  }

  /**
   * 3. 数值分布计算（直方图分箱 / 散点图采样）
   */
  async computeDistribution(
    params: ComputeDistributionParams,
  ): Promise<DistributionResult> {
    const dataset = await this.getOrLoadDataset({
      datasetId: params.datasetId,
      filePath: params.filePath,
      tableName: params.tableName,
      delimiter: params.delimiter,
    });

    const tableSql = quoteIdent(dataset.queryTableName);
    const { whereSql, params: whereParams } = this.buildWhereClause(
      dataset,
      params.search,
      params.filters,
    );

    if (params.mode === "histogram") {
      const col = this.assertColumnExists(dataset, params.column);
      if (col.inferredType !== "integer" && col.inferredType !== "number") {
        throw new Error(
          `直方图仅支持数值列，列 "${col.name}" 的推断类型为 "${col.inferredType}"。`,
        );
      }

      const rawValues = dataset.db
        .prepare(
          `SELECT ${quoteIdent(col.name)} AS v FROM ${tableSql} ${whereSql}`,
        )
        .all(...whereParams) as Array<{ v: unknown }>;

      const numbers: number[] = [];
      for (const row of rawValues) {
        const parsed = parseFiniteNumber(row.v);
        if (parsed !== null) {
          numbers.push(parsed);
        }
      }

      const hist = computeHistogram(numbers, params.bins);
      return {
        mode: "histogram",
        datasetId: dataset.datasetId,
        column: col.name,
        ...hist,
      };
    }

    // 散点图模式
    if (!params.yColumn) {
      throw new Error("散点图模式（mode='scatter'）必须指定 yColumn。");
    }

    const xCol = this.assertColumnExists(dataset, params.column);
    const yCol = this.assertColumnExists(dataset, params.yColumn);

    if (xCol.inferredType !== "integer" && xCol.inferredType !== "number") {
      throw new Error(
        `散点图 X 轴仅支持数值列，列 "${xCol.name}" 的推断类型为 "${xCol.inferredType}"。`,
      );
    }
    if (yCol.inferredType !== "integer" && yCol.inferredType !== "number") {
      throw new Error(
        `散点图 Y 轴仅支持数值列，列 "${yCol.name}" 的推断类型为 "${yCol.inferredType}"。`,
      );
    }

    let selectSql = `${quoteIdent(xCol.name)} AS x, ${quoteIdent(yCol.name)} AS y`;
    if (params.colorColumn) {
      this.assertColumnExists(dataset, params.colorColumn);
      selectSql += `, ${quoteIdent(params.colorColumn)} AS c`;
    }

    const rawPoints = dataset.db
      .prepare(`SELECT ${selectSql} FROM ${tableSql} ${whereSql}`)
      .all(...whereParams) as Array<{ x: unknown; y: unknown; c?: unknown }>;

    const validPoints: ScatterPoint[] = [];
    let xMin = Infinity;
    let xMax = -Infinity;
    let yMin = Infinity;
    let yMax = -Infinity;

    for (const row of rawPoints) {
      const x = parseFiniteNumber(row.x);
      const y = parseFiniteNumber(row.y);
      if (x === null || y === null) {
        continue;
      }
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;

      const point: ScatterPoint = {
        x: roundNumber(x, 6),
        y: roundNumber(y, 6),
      };
      if (params.colorColumn) {
        point.color =
          row.c === null || row.c === undefined
            ? null
            : typeof row.c === "number" || typeof row.c === "string"
              ? row.c
              : String(row.c);
      }
      validPoints.push(point);
    }

    const maxPoints = Math.min(5000, Math.max(10, params.maxPoints ?? 1000));
    const sampled = sampleScatterPoints(validPoints, maxPoints);

    return {
      mode: "scatter",
      datasetId: dataset.datasetId,
      xColumn: xCol.name,
      yColumn: yCol.name,
      ...(params.colorColumn ? { colorColumn: params.colorColumn } : {}),
      totalValid: validPoints.length,
      sampledCount: sampled.length,
      xRange:
        validPoints.length > 0
          ? [roundNumber(xMin, 6), roundNumber(xMax, 6)]
          : null,
      yRange:
        validPoints.length > 0
          ? [roundNumber(yMin, 6), roundNumber(yMax, 6)]
          : null,
      points: sampled,
    };
  }

  /**
   * 释放所有缓存的 SQLite 句柄
   */
  close(): void {
    for (const item of this.cacheByKey.values()) {
      try {
        item.db.close();
      } catch {
        // 忽略关闭异常
      }
    }
    this.cacheByKey.clear();
    this.cacheById.clear();
  }
}
