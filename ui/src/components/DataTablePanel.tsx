import { useMemo, useState } from "react";
import {
  formatCellValue,
  formatFilterLabel,
  isNumericColumn,
  isOutlierValue,
} from "../format";
import type {
  ColumnProfile,
  FilterCondition,
  FilterOperator,
  QueryRowsResult,
  SortSpec,
} from "../types";

interface DataTablePanelProps {
  columns: ColumnProfile[];
  queryResult: QueryRowsResult | null;
  loading: boolean;
  queryElapsedMs: number | null;
  error: string | null;
  search: string;
  filters: FilterCondition[];
  sort: SortSpec | null;
  page: number;
  pageSize: number;
  onSearchCommit: (value: string) => void;
  onAddFilter: (filter: Omit<FilterCondition, "id">) => void;
  onRemoveFilter: (id: string) => void;
  onClearAllFilters: () => void;
  onToggleSort: (column: string) => void;
  onPageChange: (nextPage: number) => void;
  onPageSizeChange: (nextSize: number) => void;
}

const OPERATOR_OPTIONS: Array<{ value: FilterOperator; label: string }> = [
  { value: "eq", label: "等于 (=)" },
  { value: "neq", label: "不等于 (≠)" },
  { value: "contains", label: "包含" },
  { value: "gt", label: "大于 (>)" },
  { value: "gte", label: "大于等于 (≥)" },
  { value: "lt", label: "小于 (<)" },
  { value: "lte", label: "小于等于 (≤)" },
  { value: "isNull", label: "为空 (NULL)" },
  { value: "isNotNull", label: "非空" },
];

export function DataTablePanel({
  columns,
  queryResult,
  loading,
  queryElapsedMs,
  error,
  search,
  filters,
  sort,
  page,
  pageSize,
  onSearchCommit,
  onAddFilter,
  onRemoveFilter,
  onClearAllFilters,
  onToggleSort,
  onPageChange,
  onPageSizeChange,
}: DataTablePanelProps) {
  const [searchDraft, setSearchDraft] = useState(search);
  const [filterCol, setFilterCol] = useState<string>(columns[0]?.name ?? "");
  const [filterOp, setFilterOp] = useState<FilterOperator>("eq");
  const [filterVal, setFilterVal] = useState<string>("");

  const columnMap = useMemo(
    () => new Map(columns.map((c) => [c.name, c])),
    [columns],
  );

  const effectiveFilterCol = columnMap.has(filterCol)
    ? filterCol
    : (columns[0]?.name ?? "");

  const needsValue = filterOp !== "isNull" && filterOp !== "isNotNull";

  const handleSubmitSearch = () => {
    onSearchCommit(searchDraft.trim());
  };

  const handleSubmitFilter = () => {
    if (!effectiveFilterCol) return;
    if (needsValue && filterVal.trim().length === 0) return;

    const col = columnMap.get(effectiveFilterCol);
    const rawText = filterVal.trim();
    let parsedValue: string | number | boolean | undefined = rawText;
    if (!needsValue) {
      parsedValue = undefined;
    } else if (col && isNumericColumn(col)) {
      const asNum = Number(rawText);
      if (Number.isFinite(asNum)) {
        parsedValue = asNum;
      }
    } else if (col?.inferredType === "boolean") {
      if (rawText.toLowerCase() === "true") parsedValue = true;
      else if (rawText.toLowerCase() === "false") parsedValue = false;
    }

    onAddFilter({
      column: effectiveFilterCol,
      operator: filterOp,
      ...(parsedValue !== undefined ? { value: parsedValue } : {}),
    });
    setFilterVal("");
  };

  const rows = queryResult?.rows ?? [];
  const totalPages = Math.max(1, queryResult?.totalPages ?? 1);
  const filteredRows = queryResult?.filteredRows ?? 0;
  const totalRows = queryResult?.totalRows ?? 0;

  return (
    <section
      className="dl-panel p-3 flex flex-col gap-2.5 w-full min-w-0"
      aria-label="交互数据表"
    >
      {/* 搜索 + 标题栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="m-0 text-[13px] font-semibold">实时数据表</h2>
          <span
            className="dl-mono text-[11px]"
            style={{ color: "var(--dl-text-secondary)" }}
            data-testid="table-count-summary"
          >
            {filteredRows.toLocaleString("en-US")} /{" "}
            {totalRows.toLocaleString("en-US")} 行
            {queryElapsedMs !== null ? ` · ${queryElapsedMs}ms` : ""}
          </span>
          {loading && (
            <span
              className="text-[11px] px-1.5 py-0.5 rounded"
              style={{
                backgroundColor: "var(--dl-accent-bg)",
                color: "var(--dl-accent)",
              }}
            >
              查询中…
            </span>
          )}
        </div>

        <div
          role="search"
          className="flex items-center gap-1.5 min-w-0"
        >
          <input
            type="text"
            data-testid="search-input"
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleSubmitSearch();
              }
            }}
            placeholder="全文关键字搜索…"
            aria-label="全局关键字搜索"
            className="dl-input px-2.5 py-1 w-[155px] sm:w-[190px]"
          />
          <button
            type="button"
            data-testid="search-btn"
            className="dl-btn py-1 px-2.5"
            onClick={handleSubmitSearch}
          >
            搜索
          </button>
          {search && (
            <button
              type="button"
              className="dl-btn py-1 px-2"
              onClick={() => {
                setSearchDraft("");
                onSearchCommit("");
              }}
            >
              清除
            </button>
          )}
        </div>
      </div>

      {/* 结构化条件筛选构建器（不使用 <form>，兼容 sandbox="allow-scripts" 无 allow-forms 沙箱） */}
      <div
        className="flex flex-wrap items-center gap-1.5 p-2 rounded-md"
        style={{
          backgroundColor: "var(--dl-bg-tertiary)",
          border: "1px solid var(--dl-border-subtle)",
        }}
      >
        <span
          className="text-[11px] font-medium shrink-0 mr-0.5"
          style={{ color: "var(--dl-text-secondary)" }}
        >
          条件筛选:
        </span>
        <select
          data-testid="filter-column-select"
          aria-label="筛选列"
          value={effectiveFilterCol}
          onChange={(e) => setFilterCol(e.target.value)}
          className="dl-input px-2 py-1 max-w-[150px]"
        >
          {columns.map((col) => (
            <option key={col.name} value={col.name}>
              {col.name}
            </option>
          ))}
        </select>

        <select
          data-testid="filter-operator-select"
          aria-label="筛选操作符"
          value={filterOp}
          onChange={(e) => setFilterOp(e.target.value as FilterOperator)}
          className="dl-input px-2 py-1"
        >
          {OPERATOR_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        {needsValue && (
          <input
            type="text"
            data-testid="filter-value-input"
            aria-label="筛选值"
            value={filterVal}
            onChange={(e) => setFilterVal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleSubmitFilter();
              }
            }}
            placeholder="输入筛选值…"
            className="dl-input px-2 py-1 w-[120px] sm:w-[140px]"
          />
        )}

        <button
          type="button"
          data-testid="add-filter-btn"
          className="dl-btn py-1 px-2.5"
          disabled={needsValue && filterVal.trim().length === 0}
          onClick={handleSubmitFilter}
        >
          + 添加条件
        </button>

        {(filters.length > 0 || search) && (
          <button
            type="button"
            data-testid="clear-filters-btn"
            className="dl-btn py-1 px-2 ml-auto"
            onClick={() => {
              setSearchDraft("");
              onClearAllFilters();
            }}
          >
            重置全部
          </button>
        )}
      </div>

      {/* 已激活的筛选标签 */}
      {(filters.length > 0 || search || sort) && (
        <div
          className="flex flex-wrap items-center gap-1.5"
          data-testid="active-filter-chips"
        >
          {search && (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px]"
              style={{
                backgroundColor: "var(--dl-accent-bg)",
                color: "var(--dl-accent)",
                border: "1px solid var(--dl-accent-border)",
              }}
            >
              搜索: &ldquo;{search}&rdquo;
              <button
                type="button"
                aria-label="移除搜索"
                className="ml-0.5 bg-transparent border-0 cursor-pointer text-current p-0 leading-none"
                onClick={() => {
                  setSearchDraft("");
                  onSearchCommit("");
                }}
              >
                ×
              </button>
            </span>
          )}
          {filters.map((f) => (
            <span
              key={f.id}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] dl-mono"
              style={{
                backgroundColor: "var(--dl-accent-bg)",
                color: "var(--dl-accent)",
                border: "1px solid var(--dl-accent-border)",
              }}
            >
              {formatFilterLabel(f)}
              <button
                type="button"
                aria-label={`移除条件 ${f.column}`}
                className="ml-0.5 bg-transparent border-0 cursor-pointer text-current p-0 leading-none"
                onClick={() => onRemoveFilter(f.id)}
              >
                ×
              </button>
            </span>
          ))}
          {sort && (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] dl-mono"
              style={{
                backgroundColor: "var(--dl-bg-tertiary)",
                color: "var(--dl-text-secondary)",
                border: "1px solid var(--dl-border)",
              }}
            >
              排序: {sort.column} {sort.direction === "asc" ? "↑" : "↓"}
            </span>
          )}
        </div>
      )}

      {error && (
        <div
          className="text-[12px] px-2.5 py-2 rounded"
          style={{
            backgroundColor: "var(--dl-danger-bg)",
            color: "var(--dl-danger)",
          }}
        >
          查询失败：{error}
        </div>
      )}

      {/* 内部有界滚动容器，确保 700px 窄宽下外层页面零横向溢出 */}
      <div
        className="w-full max-w-full overflow-x-auto overflow-y-auto max-h-[310px] rounded-md dl-scroll"
        style={{ border: "1px solid var(--dl-border)" }}
      >
        <table
          className="w-full border-collapse text-left text-[12px]"
          data-testid="data-table"
        >
          <thead>
            <tr>
              {columns.map((col) => {
                const isSorted = sort?.column === col.name;
                const numeric = isNumericColumn(col);
                return (
                  <th
                    key={col.name}
                    className={`sticky top-0 z-10 px-2.5 py-2 font-semibold select-none whitespace-nowrap ${
                      numeric ? "text-right" : "text-left"
                    }`}
                    style={{
                      backgroundColor: "var(--dl-bg-tertiary)",
                      borderBottom: "1px solid var(--dl-border)",
                      color: isSorted
                        ? "var(--dl-accent)"
                        : "var(--dl-text-primary)",
                    }}
                  >
                    <button
                      type="button"
                      data-testid={`sort-col-${col.name}`}
                      onClick={() => onToggleSort(col.name)}
                      className={`inline-flex items-center gap-1 bg-transparent border-0 p-0 text-inherit font-inherit cursor-pointer ${
                        numeric ? "flex-row-reverse" : ""
                      }`}
                      title={`点击按 ${col.name} 排序`}
                    >
                      <span>{col.name}</span>
                      <span
                        className="text-[10px] dl-mono"
                        style={{
                          opacity: isSorted ? 1 : 0.35,
                        }}
                      >
                        {isSorted
                          ? sort.direction === "asc"
                            ? "▲"
                            : "▼"
                          : "⇅"}
                      </span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={Math.max(1, columns.length)}
                  className="px-4 py-8 text-center"
                  style={{ color: "var(--dl-text-tertiary)" }}
                >
                  {loading ? "正在向 MCP 服务端查询数据…" : "没有匹配当前条件的数据记录"}
                </td>
              </tr>
            ) : (
              rows.map((row, rowIdx) => (
                <tr
                  key={rowIdx}
                  className="transition-colors"
                  style={{
                    borderBottom: "1px solid var(--dl-border-subtle)",
                    backgroundColor:
                      rowIdx % 2 === 1
                        ? "color-mix(in srgb, var(--dl-bg-tertiary) 45%, transparent)"
                        : "transparent",
                  }}
                >
                  {columns.map((col) => {
                    const value = row[col.name];
                    const isNull = value === null || value === undefined;
                    const numeric = isNumericColumn(col);
                    const outlier = isOutlierValue(value, col);
                    return (
                      <td
                        key={col.name}
                        className={`px-2.5 py-1.5 whitespace-nowrap max-w-[200px] truncate ${
                          numeric ? "text-right dl-mono" : ""
                        }`}
                        title={
                          outlier
                            ? `${formatCellValue(value)}（超出 1.5×IQR 异常值）`
                            : formatCellValue(value)
                        }
                        style={
                          outlier
                            ? {
                                backgroundColor: "var(--dl-warn-bg)",
                                color: "var(--dl-warn)",
                                fontWeight: 600,
                              }
                            : undefined
                        }
                      >
                        {isNull ? (
                          <span
                            className="dl-mono text-[10px] italic px-1 py-0.5 rounded"
                            style={{
                              backgroundColor: "var(--dl-bg-tertiary)",
                              color: "var(--dl-text-tertiary)",
                            }}
                          >
                            NULL
                          </span>
                        ) : (
                          formatCellValue(value)
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* 底部分页条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <div className="flex items-center gap-1.5">
          <span style={{ color: "var(--dl-text-secondary)" }}>每页</span>
          <select
            aria-label="每页条数"
            data-testid="page-size-select"
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            className="dl-input px-1.5 py-1 dl-mono"
          >
            {[10, 20, 50, 100].map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
          <span style={{ color: "var(--dl-text-secondary)" }}>条</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="dl-btn py-1 px-2"
            disabled={page <= 1 || loading}
            onClick={() => onPageChange(1)}
          >
            首页
          </button>
          <button
            type="button"
            data-testid="prev-page-btn"
            className="dl-btn py-1 px-2"
            disabled={page <= 1 || loading}
            onClick={() => onPageChange(page - 1)}
          >
            上一页
          </button>
          <span
            className="dl-mono px-1.5"
            style={{ color: "var(--dl-text-secondary)" }}
            data-testid="page-indicator"
          >
            {page} / {totalPages}
          </span>
          <button
            type="button"
            data-testid="next-page-btn"
            className="dl-btn py-1 px-2"
            disabled={page >= totalPages || loading}
            onClick={() => onPageChange(page + 1)}
          >
            下一页
          </button>
          <button
            type="button"
            className="dl-btn py-1 px-2"
            disabled={page >= totalPages || loading}
            onClick={() => onPageChange(totalPages)}
          >
            末页
          </button>
        </div>
      </div>
    </section>
  );
}
