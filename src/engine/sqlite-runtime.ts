import type { DatabaseSync, SQLInputValue } from "node:sqlite";

export type SqliteDatabaseSync = DatabaseSync;
export type SqliteDatabaseSyncConstructor = typeof DatabaseSync;
export type SqliteInputValue = SQLInputValue;

const MIN_NODE_MAJOR = 22;
const MIN_NODE_MINOR = 13;

let cachedConstructor: SqliteDatabaseSyncConstructor | null = null;

export function isSupportedNodeVersion(
  version: string = process.versions.node,
): boolean {
  const [majorStr, minorStr] = version.split(".");
  const major = Number(majorStr);
  const minor = Number(minorStr);
  if (!Number.isFinite(major) || !Number.isFinite(minor)) {
    return false;
  }
  return (
    major > MIN_NODE_MAJOR ||
    (major === MIN_NODE_MAJOR && minor >= MIN_NODE_MINOR)
  );
}

/**
 * 运行时按需动态加载内置 node:sqlite，避免低版本 Node 在 CLI --help / --version 阶段顶层静态导入直接崩溃
 */
export async function loadSqliteDatabaseSync(): Promise<SqliteDatabaseSyncConstructor> {
  if (cachedConstructor) {
    return cachedConstructor;
  }

  if (!isSupportedNodeVersion()) {
    throw new Error(
      `mcp-data-lens requires Node.js >= ${MIN_NODE_MAJOR}.${MIN_NODE_MINOR}.0 (built-in "node:sqlite" support), current runtime is ${process.version}. Please upgrade Node.js to v22.13.0+ or v24+.`,
    );
  }

  try {
    const mod = await import("node:sqlite");
    cachedConstructor = mod.DatabaseSync;
    return cachedConstructor;
  } catch (error) {
    throw new Error(
      `Failed to load built-in "node:sqlite" on Node.js ${process.version}. Please upgrade to Node.js >= 22.13.0 (detail: ${error instanceof Error ? error.message : String(error)}).`,
    );
  }
}
