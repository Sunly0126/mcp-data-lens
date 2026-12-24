# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-24

Initial public release of `mcp-data-lens`, an interactive local data exploration MCP Server compliant with MCP Apps (SEP-1865).

### Added
- **MCP Apps (SEP-1865) Interactive Workbench**: Registers `ui://data-lens/app.html` (`text/html;profile=mcp-app`) and binds `inspect_dataset`, `query_dataset`, and `compute_distribution` tools built on `@modelcontextprotocol/ext-apps` v2 and MCP TypeScript SDK v2. Supports `callServerTool` real-time interaction and one-click context feedback via `ui/update-model-context` and `ui/message`.
- **Self-Contained Zero-External-URL UI**: Bundles React 19 + Tailwind CSS v4 + pure-SVG charts (Histogram, Grouped Bar, Scatter) into a single `dist/ui/index.html` with zero external CDN requests, verified under `sandbox="allow-scripts"` and `Content-Security-Policy: default-src 'none'` with light/dark host theme adaptation.
- **CSV / TSV / JSON / SQLite Query Engine**: Uses pure-JS `papaparse` and Node.js built-in `node:sqlite` (`DatabaseSync`, Node `>=22.13.0`) with zero native compilation. Executes server-side sorting, full-text search, multi-condition filtering, pagination, `GROUP BY` aggregations, deterministic scatter sampling, and `1.5×IQR` outlier profiling.
- **Dual Transport Support**: Out-of-the-box `--stdio` and Streamable HTTP (`--http`, default `http://127.0.0.1:3001/mcp` with `/health`) CLI modes via `npx mcp-data-lens`, plus bundled `examples/ecommerce_sample.csv` and local host sandbox (`npm run dev:sandbox`).
- **Path & Origin Security Hardening**:
  - `PathGuard`: enforces allowlisted root directories (`--allowed-dir` / `DATA_LENS_ALLOWED_DIRS`), `realpath` symlink traversal protection, extension allowlisting, file size caps (`DATA_LENS_MAX_FILE_BYTES`), and strict identifier allowlisting against SQL injection with parameterized queries.
  - HTTP transport: defaults to loopback binding (`127.0.0.1`), applies `localhostHostValidation` and `localhostOriginValidation`, and restricts cross-origin CORS requests strictly to loopback origins or exact `--cors-origin` allowlist entries.
- **CI & Documentation**: Added bilingual READMEs with live screenshots (`README.md`, `README.zh-CN.md`), architecture documentation (`DESIGN.md`), and GitHub Actions CI running on Node 22 and Node 24.
