import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  Client,
  InMemoryTransport,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import {
  RESOURCE_MIME_TYPE,
  RESOURCE_URI_META_KEY,
} from "@modelcontextprotocol/ext-apps/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isSupportedNodeVersion } from "../src/engine/sqlite-runtime.js";
import { parseCliArgs } from "../src/index.js";
import {
  createDataLensEngine,
  createDataLensServer,
  DATA_LENS_UI_URI,
  PathGuard,
  SERVER_VERSION,
  type DataLensServerContext,
  type HistogramResult,
  type InspectDatasetResult,
  type QueryAggregateResult,
  type QueryRowsResult,
  type ScatterResult,
} from "../src/server.js";
import { formatHostForUrl, startHttpServer } from "../src/transports/http.js";

const PROJECT_ROOT = path.resolve(import.meta.dirname, "..");
const SAMPLE_CSV_PATH = path.resolve(
  PROJECT_ROOT,
  "examples",
  "ecommerce_sample.csv",
);

describe("mcp-data-lens MCP Apps 集成测试", () => {
  let serverCtx: DataLensServerContext;
  let client: Client;
  let tempDir: string;
  let sampleDatasetId: string;
  let sampleInspect: InspectDatasetResult;

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-data-lens-test-"));

    serverCtx = createDataLensServer({
      allowedDirs: [PROJECT_ROOT, tempDir],
      baseDir: PROJECT_ROOT,
    });

    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();

    client = new Client({
      name: "mcp-data-lens-test-client",
      version: "1.0.0",
    });

    await Promise.all([
      serverCtx.server.connect(serverTransport),
      client.connect(clientTransport),
    ]);
  });

  afterAll(async () => {
    await client.close();
    await serverCtx.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("tools/list 包含三大工具且声明符合 SEP-1865 的 UI _meta", async () => {
    const { tools } = await client.listTools();
    const byName = new Map(tools.map((t) => [t.name, t]));

    expect(byName.has("inspect_dataset")).toBe(true);
    expect(byName.has("query_dataset")).toBe(true);
    expect(byName.has("compute_distribution")).toBe(true);

    const inspectTool = byName.get("inspect_dataset")!;
    const inspectMeta = inspectTool._meta as Record<string, unknown> | undefined;
    expect(inspectMeta).toBeDefined();
    expect(inspectMeta?.ui).toMatchObject({
      resourceUri: DATA_LENS_UI_URI,
      visibility: ["model", "app"],
    });
    expect(inspectMeta?.[RESOURCE_URI_META_KEY]).toBe(DATA_LENS_UI_URI);

    const queryTool = byName.get("query_dataset")!;
    const queryMeta = queryTool._meta as Record<string, unknown> | undefined;
    expect(queryMeta?.ui).toEqual({
      visibility: ["model", "app"],
    });
    expect(
      (queryMeta?.ui as Record<string, unknown> | undefined)?.resourceUri,
    ).toBeUndefined();
    expect(queryMeta?.[RESOURCE_URI_META_KEY]).toBeUndefined();

    const distTool = byName.get("compute_distribution")!;
    const distMeta = distTool._meta as Record<string, unknown> | undefined;
    expect(distMeta?.ui).toMatchObject({
      visibility: ["model", "app"],
    });
  });

  it("resources/list 与 resources/read 能以 text/html;profile=mcp-app 拉取 ui://data-lens/app.html", async () => {
    const { resources } = await client.listResources();
    const uiRes = resources.find((r) => r.uri === DATA_LENS_UI_URI);
    expect(uiRes).toBeDefined();
    expect(uiRes?.mimeType).toBe(RESOURCE_MIME_TYPE);
    expect(RESOURCE_MIME_TYPE).toBe("text/html;profile=mcp-app");

    const readRes = await client.readResource({ uri: DATA_LENS_UI_URI });
    expect(readRes.contents.length).toBe(1);

    const first = readRes.contents[0];
    expect(first?.uri).toBe(DATA_LENS_UI_URI);
    expect(first?.mimeType).toBe(RESOURCE_MIME_TYPE);
    expect("text" in first! && typeof first.text === "string").toBe(true);
    if (first && "text" in first) {
      expect(first.text).toContain("<!doctype html>");
      expect(first.text).toContain("mcp-data-lens");
    }
  });

  it("inspect_dataset 对 examples/ecommerce_sample.csv 的概要分析准确无误", async () => {
    const res = await client.callTool({
      name: "inspect_dataset",
      arguments: {
        filePath: SAMPLE_CSV_PATH,
      },
    });

    expect(res.isError).not.toBe(true);
    expect(res.structuredContent).toBeDefined();

    const data = res.structuredContent as unknown as InspectDatasetResult;
    sampleInspect = data;
    sampleDatasetId = data.datasetId;

    expect(data.format).toBe("csv");
    expect(data.fileName).toBe("ecommerce_sample.csv");
    expect(data.rowCount).toBe(500);
    expect(data.columnCount).toBe(12);
    expect(data.preview.length).toBe(50);

    const colMap = new Map(data.columns.map((c) => [c.name, c]));
    expect(colMap.get("order_id")?.inferredType).toBe("string");
    expect(colMap.get("order_id")?.missingRate).toBe(0);
    expect(colMap.get("order_date")?.inferredType).toBe("date");
    expect(colMap.get("quantity")?.inferredType).toBe("integer");
    expect(colMap.get("order_total")?.inferredType).toBe("number");
    expect(colMap.get("is_returned")?.inferredType).toBe("boolean");

    // 校验缺失率被准确统计
    expect(colMap.get("region")?.nullCount).toBeGreaterThan(0);
    expect(colMap.get("customer_rating")?.missingRate).toBeGreaterThan(0.05);
    expect(colMap.get("discount_rate")?.nullCount).toBeGreaterThan(0);

    // 校验数值统计（min/max/mean/median 及异常值检测）
    const totalStats = colMap.get("order_total")?.numericStats;
    expect(totalStats).toBeDefined();
    expect(totalStats!.count).toBe(500);
    expect(totalStats!.min).toBeGreaterThan(0);
    expect(totalStats!.max).toBeCloseTo(41998.8, 1);
    expect(totalStats!.mean).toBeGreaterThan(totalStats!.median); // 受高额异常值右偏影响
    expect(totalStats!.outlierCount).toBeGreaterThanOrEqual(4);
  });

  it("query_dataset 支持条件过滤、排序、分页与全局搜索", async () => {
    // 1. 条件过滤 + 降序排序 + 分页
    const page1Res = await client.callTool({
      name: "query_dataset",
      arguments: {
        datasetId: sampleDatasetId,
        filters: [
          { column: "category", operator: "eq", value: "Electronics" },
          { column: "order_total", operator: "gte", value: 500 },
        ],
        sort: { column: "order_total", direction: "desc" },
        page: 1,
        pageSize: 5,
      },
    });

    expect(page1Res.isError).not.toBe(true);
    const p1 = page1Res.structuredContent as unknown as QueryRowsResult;
    expect(p1.mode).toBe("rows");
    expect(p1.totalRows).toBe(500);
    expect(p1.filteredRows).toBeGreaterThan(5);
    expect(p1.rows.length).toBe(5);
    expect(p1.rows[0]?.order_total).toBeCloseTo(41998.8, 1);

    for (let i = 0; i < p1.rows.length; i += 1) {
      expect(p1.rows[i]?.category).toBe("Electronics");
      expect(Number(p1.rows[i]?.order_total)).toBeGreaterThanOrEqual(500);
      if (i > 0) {
        expect(Number(p1.rows[i - 1]?.order_total)).toBeGreaterThanOrEqual(
          Number(p1.rows[i]?.order_total),
        );
      }
    }

    const page2Res = await client.callTool({
      name: "query_dataset",
      arguments: {
        datasetId: sampleDatasetId,
        filters: [
          { column: "category", operator: "eq", value: "Electronics" },
          { column: "order_total", operator: "gte", value: 500 },
        ],
        sort: { column: "order_total", direction: "desc" },
        page: 2,
        pageSize: 5,
      },
    });
    const p2 = page2Res.structuredContent as unknown as QueryRowsResult;
    expect(p2.page).toBe(2);
    expect(p2.rows[0]?.order_id).not.toBe(p1.rows[0]?.order_id);
    expect(Number(p1.rows[4]?.order_total)).toBeGreaterThanOrEqual(
      Number(p2.rows[0]?.order_total),
    );

    // 2. 全局关键字搜索
    const searchRes = await client.callTool({
      name: "query_dataset",
      arguments: {
        datasetId: sampleDatasetId,
        search: "ORD-10042",
      },
    });
    const searchData = searchRes.structuredContent as unknown as QueryRowsResult;
    expect(searchData.filteredRows).toBe(1);
    expect(searchData.rows[0]?.order_id).toBe("ORD-10042");

    // 3. 缺失值过滤与画像统计严格一致
    const expectedNullRatings =
      sampleInspect.columns.find((c) => c.name === "customer_rating")
        ?.nullCount ?? -1;
    const nullRes = await client.callTool({
      name: "query_dataset",
      arguments: {
        datasetId: sampleDatasetId,
        filters: [{ column: "customer_rating", operator: "isNull" }],
      },
    });
    const nullData = nullRes.structuredContent as unknown as QueryRowsResult;
    expect(nullData.filteredRows).toBe(expectedNullRatings);
  });

  it("query_dataset 支持 groupBy + count/sum/avg 分组聚合与排序", async () => {
    const aggRes = await client.callTool({
      name: "query_dataset",
      arguments: {
        datasetId: sampleDatasetId,
        groupBy: ["category"],
        aggregations: [
          { op: "count", alias: "order_count" },
          { column: "order_total", op: "sum", alias: "revenue_sum" },
          { column: "order_total", op: "avg", alias: "revenue_avg" },
        ],
        sort: { column: "revenue_sum", direction: "desc" },
      },
    });

    expect(aggRes.isError).not.toBe(true);
    const agg = aggRes.structuredContent as unknown as QueryAggregateResult;
    expect(agg.mode).toBe("aggregate");
    expect(agg.totalGroups).toBe(5);
    expect(agg.rows.length).toBe(5);

    const sumCounts = agg.rows.reduce(
      (acc, row) => acc + Number(row.order_count ?? 0),
      0,
    );
    expect(sumCounts).toBe(500);

    // 确认按 revenue_sum 降序排列且 Electronics（含高额异常值）排名前列
    for (let i = 1; i < agg.rows.length; i += 1) {
      expect(Number(agg.rows[i - 1]?.revenue_sum)).toBeGreaterThanOrEqual(
        Number(agg.rows[i]?.revenue_sum),
      );
    }
    expect(agg.rows[0]?.category).toBe("Electronics");
  });

  it("compute_distribution 支持直方图分箱与散点图采样", async () => {
    const histRes = await client.callTool({
      name: "compute_distribution",
      arguments: {
        datasetId: sampleDatasetId,
        mode: "histogram",
        column: "order_total",
        bins: 10,
      },
    });
    expect(histRes.isError).not.toBe(true);
    const hist = histRes.structuredContent as unknown as HistogramResult;
    expect(hist.mode).toBe("histogram");
    expect(hist.totalValid).toBe(500);
    expect(hist.bins.length).toBe(10);
    const totalBinCount = hist.bins.reduce((sum, b) => sum + b.count, 0);
    expect(totalBinCount).toBe(500);

    const scatterRes = await client.callTool({
      name: "compute_distribution",
      arguments: {
        datasetId: sampleDatasetId,
        mode: "scatter",
        column: "unit_price",
        yColumn: "order_total",
        colorColumn: "category",
        maxPoints: 80,
      },
    });
    expect(scatterRes.isError).not.toBe(true);
    const scatter = scatterRes.structuredContent as unknown as ScatterResult;
    expect(scatter.mode).toBe("scatter");
    expect(scatter.totalValid).toBeGreaterThan(400);
    expect(scatter.sampledCount).toBe(80);
    expect(scatter.points.length).toBe(80);
    expect(scatter.points[0]?.color).toBeTypeOf("string");
  });

  it("支持本地 JSON 与 SQLite 文件探查和查询", async () => {
    // 1. JSON 文件测试
    const jsonPath = path.join(tempDir, "products.json");
    fs.writeFileSync(
      jsonPath,
      JSON.stringify([
        { sku: "A1", name: "Keyboard", price: 120, stock: 15 },
        { sku: "A2", name: "Mouse", price: 45, stock: 50 },
        { sku: "A3", name: "Monitor", price: 380, stock: 8 },
      ]),
      "utf-8",
    );

    const jsonInspect = await client.callTool({
      name: "inspect_dataset",
      arguments: { filePath: jsonPath },
    });
    expect(jsonInspect.isError).not.toBe(true);
    const jsonData = jsonInspect.structuredContent as unknown as InspectDatasetResult;
    expect(jsonData.format).toBe("json");
    expect(jsonData.rowCount).toBe(3);

    // 2. SQLite 文件测试
    const sqlitePath = path.join(tempDir, "metrics.sqlite");
    const db = new DatabaseSync(sqlitePath);
    db.exec(`
      CREATE TABLE daily_sales (day TEXT, store TEXT, amount REAL);
      INSERT INTO daily_sales VALUES
        ('2026-01-01', 'East', 1200.5),
        ('2026-01-02', 'East', 1500.0),
        ('2026-01-01', 'West', 980.25);
    `);
    db.close();

    const sqliteInspect = await client.callTool({
      name: "inspect_dataset",
      arguments: { filePath: sqlitePath },
    });
    expect(sqliteInspect.isError).not.toBe(true);
    const sqliteData =
      sqliteInspect.structuredContent as unknown as InspectDatasetResult;
    expect(sqliteData.format).toBe("sqlite");
    expect(sqliteData.tableName).toBe("daily_sales");
    expect(sqliteData.rowCount).toBe(3);

    const sqliteAgg = await client.callTool({
      name: "query_dataset",
      arguments: {
        datasetId: sqliteData.datasetId,
        groupBy: ["store"],
        aggregations: [{ column: "amount", op: "sum", alias: "total_amount" }],
        sort: { column: "total_amount", direction: "desc" },
      },
    });
    const sqliteAggData =
      sqliteAgg.structuredContent as unknown as QueryAggregateResult;
    expect(sqliteAggData.rows[0]?.store).toBe("East");
    expect(sqliteAggData.rows[0]?.total_amount).toBeCloseTo(2700.5, 2);
  });

  it("PathGuard 拦截越权路径穿越与非法扩展名", async () => {
    const traversalRes = await client.callTool({
      name: "inspect_dataset",
      arguments: {
        filePath: path.resolve(PROJECT_ROOT, "..", "nonexistent_outside.csv"),
      },
    });
    expect(traversalRes.isError).toBe(true);

    const badExtPath = path.join(tempDir, "secret.txt");
    fs.writeFileSync(badExtPath, "plain text", "utf-8");
    const badExtRes = await client.callTool({
      name: "inspect_dataset",
      arguments: {
        filePath: badExtPath,
      },
    });
    expect(badExtRes.isError).toBe(true);
  });

  it("Streamable HTTP 传输可正常响应 /health 与 MCP Client 交互", async () => {
    const running = await startHttpServer({
      host: "127.0.0.1",
      port: 0,
      allowedDirs: [PROJECT_ROOT],
      baseDir: PROJECT_ROOT,
    });

    const httpClient = new Client({
      name: "mcp-data-lens-http-test",
      version: "1.0.0",
    });

    try {
      const healthResp = await fetch(`http://127.0.0.1:${running.port}/health`);
      expect(healthResp.status).toBe(200);
      const healthJson = (await healthResp.json()) as Record<string, unknown>;
      expect(healthJson.status).toBe("ok");
      // 回归核验：/health 不暴露宿主机 allowedDirs 物理路径
      expect(healthJson.allowedDirs).toBeUndefined();

      const httpTransport = new StreamableHTTPClientTransport(
        new URL(running.url),
      );
      await httpClient.connect(httpTransport);

      const { tools } = await httpClient.listTools();
      expect(tools.map((t) => t.name)).toContain("inspect_dataset");

      const uiRead = await httpClient.readResource({ uri: DATA_LENS_UI_URI });
      expect(uiRead.contents[0]?.mimeType).toBe(RESOURCE_MIME_TYPE);

      const inspectRes = await httpClient.callTool({
        name: "inspect_dataset",
        arguments: { filePath: SAMPLE_CSV_PATH },
      });
      const inspectData =
        inspectRes.structuredContent as unknown as InspectDatasetResult;
      expect(inspectData.rowCount).toBe(500);

      // 验证无状态 HTTP 跨请求复用了共享 DatasetEngine 缓存中的 datasetId
      const queryRes = await httpClient.callTool({
        name: "query_dataset",
        arguments: {
          datasetId: inspectData.datasetId,
          page: 1,
          pageSize: 10,
        },
      });
      const queryData = queryRes.structuredContent as unknown as QueryRowsResult;
      expect(queryData.rows.length).toBe(10);
    } finally {
      await httpClient.close();
      await running.close();
    }
  });

  it("CSV 中的 'NA' 字符串不被误判为 null，且 SQLite 超万行大表走有界采样不丢失精确行数", async () => {
    // 1. 验证 "NA"（如北美/纳米比亚国家码）保留原值，仅 "" / "N/A" / "NULL" 视为缺失
    const naCsvPath = path.join(tempDir, "regions_na.csv");
    fs.writeFileSync(
      naCsvPath,
      ["code,label", "NA,North America", "EU,Europe", "N/A,Unknown", ",Empty"].join(
        "\n",
      ),
      "utf-8",
    );

    const naRes = await client.callTool({
      name: "inspect_dataset",
      arguments: { filePath: naCsvPath },
    });
    expect(naRes.isError).not.toBe(true);
    const naInspect = naRes.structuredContent as unknown as InspectDatasetResult;
    const codeCol = naInspect.columns.find((c) => c.name === "code")!;
    expect(codeCol.nonNullCount).toBe(2);
    expect(codeCol.nullCount).toBe(2);
    expect(naInspect.preview[0]?.code).toBe("NA");
    expect(naInspect.preview[2]?.code).toBeNull();

    // 2. 验证 SQLite > 10,000 行大表有界采样后仍保持精确总行数与精确非空/空值统计
    const largeSqlitePath = path.join(tempDir, "large_table.sqlite");
    const db = new DatabaseSync(largeSqlitePath);
    db.exec("CREATE TABLE events (id INTEGER PRIMARY KEY, score REAL)");
    const stmt = db.prepare("INSERT INTO events (id, score) VALUES (?, ?)");
    db.exec("BEGIN");
    for (let i = 1; i <= 10_500; i += 1) {
      stmt.run(i, i % 100 === 0 ? null : i * 1.5);
    }
    db.exec("COMMIT");
    db.close();

    const largeRes = await client.callTool({
      name: "inspect_dataset",
      arguments: { filePath: largeSqlitePath },
    });
    expect(largeRes.isError).not.toBe(true);
    const largeData =
      largeRes.structuredContent as unknown as InspectDatasetResult;
    expect(largeData.rowCount).toBe(10_500);
    const scoreCol = largeData.columns.find((c) => c.name === "score")!;
    expect(scoreCol.nullCount).toBe(105);
    expect(scoreCol.nonNullCount).toBe(10_395);
  });

  it("PathGuard 拦截主目录/根目录默认放行与同前缀兄弟目录碰撞，且不回显宿主机白名单路径", () => {
    // 1. 未传 allowedDirs 时拒绝默认放行用户主目录或磁盘根目录
    expect(() => new PathGuard({ baseDir: os.homedir() })).toThrow(
      /--allowed-dir/,
    );
    expect(() => createDataLensEngine({ baseDir: os.homedir() })).toThrow(
      /--allowed-dir/,
    );
    const diskRoot = path.parse(process.cwd()).root;
    expect(() => new PathGuard({ baseDir: diskRoot })).toThrow(/--allowed-dir/);

    // 2. 同前缀兄弟目录碰撞拦截（允许 data，拒绝 data-secret）
    const safeDir = path.join(tempDir, "data");
    const siblingSecretDir = path.join(tempDir, "data-secret");
    fs.mkdirSync(safeDir, { recursive: true });
    fs.mkdirSync(siblingSecretDir, { recursive: true });
    const secretCsv = path.join(siblingSecretDir, "leak.csv");
    fs.writeFileSync(secretCsv, "a,b\n1,2\n", "utf-8");

    const guard = new PathGuard({
      allowedDirs: [safeDir],
      baseDir: safeDir,
    });

    // 绝对路径同前缀兄弟目录（data vs data-secret）必须被拒绝
    expect(() => guard.resolveSafePath(secretCsv)).toThrow(/访问被拒绝/);

    // 相对路径越界报错文案不得泄露宿主机完整白名单绝对路径
    try {
      guard.resolveSafePath("../data-secret/leak.csv");
      expect.unreachable("相对路径越界目录应当被拦截");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      expect(msg).toContain("访问被拒绝");
      expect(msg).not.toContain(safeDir);
    }
  });

  it("HTTP 安全回归：跨站 Origin 返回 403（无 ACAO: *），畸形 URL 返回 400 且进程持续存活", async () => {
    const running = await startHttpServer({
      host: "127.0.0.1",
      port: 0,
      allowedDirs: [PROJECT_ROOT],
      baseDir: PROJECT_ROOT,
      corsOrigins: ["https://trusted.example"],
    });

    const base = `http://127.0.0.1:${running.port}`;

    try {
      // 1. 跨站恶意 Origin 访问 OPTIONS /mcp、GET /health、POST /mcp 均被 403 拦截且无 ACAO 头
      const evilPreflight = await fetch(`${base}/mcp`, {
        method: "OPTIONS",
        headers: {
          Origin: "https://evil.example",
          "Access-Control-Request-Method": "POST",
        },
      });
      expect(evilPreflight.status).toBe(403);
      expect(
        evilPreflight.headers.get("access-control-allow-origin"),
      ).toBeNull();

      const evilHealth = await fetch(`${base}/health`, {
        headers: { Origin: "https://evil.example" },
      });
      expect(evilHealth.status).toBe(403);
      expect(evilHealth.headers.get("access-control-allow-origin")).toBeNull();

      const evilMcp = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          Origin: "https://evil.example",
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-11-25",
            capabilities: {},
            clientInfo: { name: "evil", version: "1.0" },
          },
        }),
      });
      expect(evilMcp.status).toBe(403);
      expect(evilMcp.headers.get("access-control-allow-origin")).toBeNull();

      // 2. 本地回环 Origin 与显式 --cors-origin 白名单正常放行并精确回显 Origin（绝非 *）
      const localOriginHealth = await fetch(`${base}/health`, {
        headers: { Origin: "http://127.0.0.1:3002" },
      });
      expect(localOriginHealth.status).toBe(200);
      expect(
        localOriginHealth.headers.get("access-control-allow-origin"),
      ).toBe("http://127.0.0.1:3002");
      expect(localOriginHealth.headers.get("vary")).toContain("Origin");

      const trustedHealth = await fetch(`${base}/health`, {
        headers: { Origin: "https://trusted.example" },
      });
      expect(trustedHealth.status).toBe(200);
      expect(trustedHealth.headers.get("access-control-allow-origin")).toBe(
        "https://trusted.example",
      );

      // 3. 发送原始畸形请求行 `GET //[invalid` 返回 400 Bad Request，不触发 unhandledRejection 且服务继续存活
      const rawResponse = await new Promise<string>((resolve, reject) => {
        const chunks: Buffer[] = [];
        const socket = net.connect(running.port, "127.0.0.1", () => {
          socket.write(
            `GET //[invalid HTTP/1.1\r\nHost: 127.0.0.1:${running.port}\r\nConnection: close\r\n\r\n`,
          );
        });
        socket.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        socket.on("end", () =>
          resolve(Buffer.concat(chunks).toString("utf-8")),
        );
        socket.on("error", reject);
      });
      expect(rawResponse.split("\r\n")[0]).toContain("400");

      // 确认畸形请求后服务依然健康存活
      const aliveResp = await fetch(`${base}/health`);
      expect(aliveResp.status).toBe(200);
    } finally {
      await running.close();
    }
  });
});

describe("CLI 参数解析与发布构建产物验收", () => {
  it("正确解析 --stdio / --http / --port / --allowed-dir 并拦截互斥与非法参数", () => {
    const def = parseCliArgs([], {});
    expect(def.transport).toBe("http");
    expect(def.port).toBe(3001);
    expect(def.host).toBe("127.0.0.1");

    const stdioArgs = parseCliArgs(
      ["--stdio", "--allowed-dir", "./examples", "--allowed-dir", "./data"],
      {},
    );
    expect(stdioArgs.transport).toBe("stdio");
    expect(stdioArgs.allowedDirs).toEqual(["./examples", "./data"]);

    const httpArgs = parseCliArgs(
      ["--http", "-p", "4100", "--host", "0.0.0.0"],
      {},
    );
    expect(httpArgs.transport).toBe("http");
    expect(httpArgs.port).toBe(4100);
    expect(httpArgs.host).toBe("0.0.0.0");

    expect(() => parseCliArgs(["--stdio", "--http"], {})).toThrow(
      /cannot be used together/i,
    );
    expect(() => parseCliArgs(["--port", "99999"], {})).toThrow(
      /valid port number/i,
    );

    const corsArgs = parseCliArgs(
      ["--http", "--cors-origin", "https://trusted.example"],
      {},
    );
    expect(corsArgs.corsOrigins).toEqual(["https://trusted.example"]);
    expect(formatHostForUrl("::1")).toBe("[::1]");
    expect(formatHostForUrl("127.0.0.1")).toBe("127.0.0.1");

    expect(isSupportedNodeVersion("20.18.0")).toBe(false);
    expect(isSupportedNodeVersion("22.12.0")).toBe(false);
    expect(isSupportedNodeVersion("22.13.0")).toBe(true);
    expect(isSupportedNodeVersion("24.21.0")).toBe(true);
  });

  it("编译产物 dist/ 无顶层静态 node:sqlite 导入，且 dist/index.js 响应 --help、--version 与 --stdio 握手", async () => {
    const distDir = path.resolve(PROJECT_ROOT, "dist");
    const distBin = path.resolve(distDir, "index.js");
    const distUiHtml = path.resolve(distDir, "ui", "index.html");
    expect(fs.existsSync(distBin)).toBe(true);
    expect(fs.existsSync(distUiHtml)).toBe(true);

    // 验证所有编译后 JS 文件不含顶层静态 `import ... from "node:sqlite"`
    const walkJsFiles = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walkJsFiles(full));
        else if (entry.isFile() && entry.name.endsWith(".js")) out.push(full);
      }
      return out;
    };
    for (const jsFile of walkJsFiles(distDir)) {
      const code = fs.readFileSync(jsFile, "utf-8");
      expect(code).not.toMatch(/^\s*import\s+.*from\s+["']node:sqlite["']/m);
    }

    const helpOut = execFileSync(process.execPath, [distBin, "--help"], {
      encoding: "utf-8",
    });
    expect(helpOut).toContain("--stdio");
    expect(helpOut).toContain("--http");

    const verOut = execFileSync(process.execPath, [distBin, "--version"], {
      encoding: "utf-8",
    }).trim();
    expect(verOut).toBe(SERVER_VERSION);

    // 真实通过 StdioClientTransport 拉起 dist/index.js --stdio 验证 bin 入口全链路
    const stdioTransport = new StdioClientTransport({
      command: process.execPath,
      args: [distBin, "--stdio", "--allowed-dir", PROJECT_ROOT],
      stderr: "pipe",
    });
    const stdioClient = new Client({
      name: "mcp-data-lens-bin-stdio-test",
      version: "1.0.0",
    });

    try {
      await stdioClient.connect(stdioTransport);
      const { tools } = await stdioClient.listTools();
      expect(tools.map((t) => t.name)).toEqual(
        expect.arrayContaining([
          "inspect_dataset",
          "query_dataset",
          "compute_distribution",
        ]),
      );

      const uiRes = await stdioClient.readResource({ uri: DATA_LENS_UI_URI });
      const first = uiRes.contents[0];
      expect(first?.mimeType).toBe(RESOURCE_MIME_TYPE);
      expect(first && "text" in first ? first.text : "").toContain(
        "<!doctype html>",
      );
      // 验证单文件 UI 产物无外部 http(s) 脚本或样式链接
      const htmlText = first && "text" in first ? first.text : "";
      expect(htmlText).not.toMatch(
        /<(?:script|link)[^>]+(?:src|href)=["']https?:\/\//i,
      );
    } finally {
      await stdioClient.close();
    }
  });
});
