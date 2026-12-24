import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * 默认允许读取的数据文件后缀白名单
 */
export const DEFAULT_ALLOWED_EXTENSIONS = [
  ".csv",
  ".tsv",
  ".json",
  ".sqlite",
  ".sqlite3",
  ".db",
] as const;

/**
 * 默认最大单文件体积上限：100 MiB
 */
export const DEFAULT_MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024;

export interface PathGuardOptions {
  /** 允许访问的根目录白名单；未显式传入时默认使用 baseDir（但拒绝主目录或磁盘根目录） */
  allowedDirs?: string[];
  /** 解析相对路径时使用的基准目录；默认 process.cwd() */
  baseDir?: string;
  /** 允许的文件扩展名白名单（小写，带前导点） */
  allowedExtensions?: readonly string[];
  /** 允许读取的最大文件大小（字节） */
  maxFileSizeBytes?: number;
}

export interface SafeFileInfo {
  /** 经过 realpath 规范化后的安全绝对路径 */
  resolvedPath: string;
  /** 文件名 */
  fileName: string;
  /** 小写扩展名（带前导点，例如 .csv） */
  extension: string;
  /** 文件字节大小 */
  sizeBytes: number;
  /** 文件最后修改时间戳（毫秒） */
  mtimeMs: number;
}

function normalizeForComparison(targetPath: string): string {
  const normalized = path.resolve(targetPath);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function resolveRealOrAbsolute(dirPath: string): string {
  const abs = path.resolve(dirPath);
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

function isPathInsideDirectory(targetPath: string, rootDir: string): boolean {
  const targetNorm = normalizeForComparison(targetPath);
  const rootNorm = normalizeForComparison(rootDir);
  const relative = path.relative(rootNorm, targetNorm);
  if (relative === "") {
    return true;
  }
  return !relative.startsWith("..") && !path.isAbsolute(relative);
}

/**
 * 判断某个目录是否为系统盘符根目录（如 `/`、`C:\`）或当前用户主目录（`os.homedir()`）
 */
export function isUnsafeDefaultDirectory(dirPath: string): boolean {
  const resolved = resolveRealOrAbsolute(dirPath);
  const norm = normalizeForComparison(resolved);
  const parsedRoot = normalizeForComparison(path.parse(resolved).root);
  if (norm === parsedRoot) {
    return true;
  }

  const homeDir = os.homedir();
  if (homeDir) {
    const homeNorm = normalizeForComparison(resolveRealOrAbsolute(homeDir));
    if (norm === homeNorm) {
      return true;
    }
  }

  return false;
}

/**
 * 本地文件路径安全守卫：
 * 1. 禁止空路径与 NUL 字节
 * 2. 未显式传入白名单时拒绝默认暴露用户主目录或文件系统根目录
 * 3. 解析符号链接（realpath）防止软链逃逸
 * 4. 校验真实路径严格处于允许根目录白名单内（防同前缀兄弟目录碰撞）
 * 5. 校验文件类型、扩展名与体积上限
 */
export class PathGuard {
  private readonly allowedDirs: string[];
  private readonly baseDir: string;
  private readonly allowedExtensions: Set<string>;
  private readonly maxFileSizeBytes: number;

  constructor(options: PathGuardOptions = {}) {
    this.baseDir = path.resolve(options.baseDir ?? process.cwd());
    const hasExplicitAllowedDirs =
      options.allowedDirs !== undefined &&
      options.allowedDirs.some((dir) => dir && dir.trim().length > 0);

    if (!hasExplicitAllowedDirs && isUnsafeDefaultDirectory(this.baseDir)) {
      throw new Error(
        "安全限制：拒绝在未指定 --allowed-dir 的情况下默认开放用户主目录或磁盘根目录。请通过 --allowed-dir <path> 或 DATA_LENS_ALLOWED_DIRS 显式指定数据目录。",
      );
    }

    const rawDirs = hasExplicitAllowedDirs
      ? options.allowedDirs!
      : [this.baseDir];

    // 去重并规范化允许根目录
    const uniqueDirs = new Set<string>();
    for (const dir of rawDirs) {
      if (dir && dir.trim().length > 0) {
        uniqueDirs.add(resolveRealOrAbsolute(dir.trim()));
      }
    }
    this.allowedDirs = Array.from(uniqueDirs);

    const exts = options.allowedExtensions ?? DEFAULT_ALLOWED_EXTENSIONS;
    this.allowedExtensions = new Set(exts.map((ext) => ext.toLowerCase()));
    this.maxFileSizeBytes =
      options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES;
  }

  getAllowedDirs(): readonly string[] {
    return this.allowedDirs;
  }

  /**
   * 判断某个路径是否位于当前允许目录白名单内
   */
  isPathAllowed(targetPath: string): boolean {
    const resolved = resolveRealOrAbsolute(targetPath);
    return this.isWithinAllowedDirs(resolved);
  }

  resolveSafePath(inputPath: string): SafeFileInfo {
    if (typeof inputPath !== "string" || inputPath.trim().length === 0) {
      throw new Error("文件路径不能为空。");
    }
    if (inputPath.includes("\0")) {
      throw new Error("非法文件路径：不允许包含空字节（NUL）。");
    }

    const trimmed = inputPath.trim();
    const candidate = path.isAbsolute(trimmed)
      ? path.resolve(trimmed)
      : path.resolve(this.baseDir, trimmed);

    // 在做磁盘存在性检查前先拦截明显的白名单外路径，且不回显宿主机完整目录树
    if (!this.isWithinAllowedDirs(candidate)) {
      throw new Error(
        `访问被拒绝：文件路径 "${trimmed}" 超出允许的数据目录范围（请通过 --allowed-dir 授权目标目录）。`,
      );
    }

    let realPath: string;
    try {
      realPath = fs.realpathSync(candidate);
    } catch {
      throw new Error(`文件不存在或无法访问："${trimmed}"`);
    }

    // 解析符号链接后再次强制校验白名单，防止 symlink 穿越，不回显宿主机真实物理路径
    if (!this.isWithinAllowedDirs(realPath)) {
      throw new Error(
        `访问被拒绝：目标文件超出允许的数据目录范围（符号链接越界已被拦截）。`,
      );
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(realPath);
    } catch {
      throw new Error(`无法读取文件元数据："${trimmed}"`);
    }

    if (!stat.isFile()) {
      throw new Error(`目标路径不是普通文件："${trimmed}"`);
    }

    const extension = path.extname(realPath).toLowerCase();
    if (!this.allowedExtensions.has(extension)) {
      throw new Error(
        `不支持的文件格式 "${extension || "(无扩展名)"}"。仅支持：${Array.from(this.allowedExtensions).join(", ")}`,
      );
    }

    if (stat.size > this.maxFileSizeBytes) {
      const limitMiB = (this.maxFileSizeBytes / (1024 * 1024)).toFixed(1);
      throw new Error(`文件大小超出限制（上限 ${limitMiB} MiB）："${trimmed}"`);
    }

    return {
      resolvedPath: realPath,
      fileName: path.basename(realPath),
      extension,
      sizeBytes: stat.size,
      mtimeMs: stat.mtimeMs,
    };
  }

  private isWithinAllowedDirs(targetPath: string): boolean {
    return this.allowedDirs.some((allowedDir) =>
      isPathInsideDirectory(targetPath, allowedDir),
    );
  }
}

/**
 * 解析环境变量 DATA_LENS_ALLOWED_DIRS（支持逗号或分号分隔）
 */
export function parseAllowedDirsEnv(envValue?: string): string[] {
  if (!envValue || envValue.trim().length === 0) {
    return [];
  }
  return envValue
    .split(/[;,]/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}
