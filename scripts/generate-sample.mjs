import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const outDir = path.resolve(rootDir, "examples");
const outFile = path.resolve(outDir, "ecommerce_sample.csv");

/**
 * 确定性伪随机数生成器（Mulberry32），确保生成的示例数据集完全可复现
 */
function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = createRng(20261224);

function pick(list) {
  return list[Math.floor(rng() * list.length)];
}

function randBetween(min, max) {
  return min + rng() * (max - min);
}

function formatDate(dayOffset) {
  const base = new Date(Date.UTC(2026, 0, 1));
  base.setUTCDate(base.getUTCDate() + dayOffset);
  return base.toISOString().slice(0, 10);
}

const REGIONS = ["North America", "Europe", "Asia Pacific", "Latin America"];
const CATEGORIES = [
  { name: "Electronics", minPrice: 120, maxPrice: 890 },
  { name: "Home & Kitchen", minPrice: 25, maxPrice: 240 },
  { name: "Apparel", minPrice: 18, maxPrice: 160 },
  { name: "Books", minPrice: 10, maxPrice: 55 },
  { name: "Sports", minPrice: 30, maxPrice: 320 },
];
const PAYMENTS = ["Credit Card", "PayPal", "Apple Pay", "Bank Transfer"];

// 预设几条明显异常值行索引（便于异常值检测与排序验证）
const OUTLIER_OVERRIDES = new Map([
  [41, { quantity: 120, unitPrice: 349.99, orderTotal: 41998.8, category: "Electronics", region: "North America" }],
  [127, { quantity: 95, unitPrice: 299.5, orderTotal: 28452.5, category: "Electronics", region: "Europe" }],
  [263, { quantity: 150, unitPrice: 236.0, orderTotal: 35400.0, category: "Sports", region: "Asia Pacific" }],
  [389, { quantity: 80, unitPrice: 247.5, orderTotal: 19800.0, category: "Home & Kitchen", region: "North America" }],
  [472, { quantity: 1, unitPrice: 15999.99, orderTotal: 15999.99, category: "Electronics", region: "Europe" }],
]);

const TOTAL_ROWS = 500;
const header = [
  "order_id",
  "order_date",
  "customer_id",
  "region",
  "category",
  "payment_method",
  "quantity",
  "unit_price",
  "discount_rate",
  "order_total",
  "customer_rating",
  "is_returned",
];

const lines = [header.join(",")];

for (let i = 0; i < TOTAL_ROWS; i += 1) {
  const orderId = `ORD-${String(10001 + i)}`;
  const orderDate = formatDate(Math.floor(rng() * 180));
  const customerId = `CUST-${String(1001 + Math.floor(rng() * 240))}`;
  const catObj = pick(CATEGORIES);
  const paymentMethod = pick(PAYMENTS);

  const outlier = OUTLIER_OVERRIDES.get(i);

  let region = outlier ? outlier.region : pick(REGIONS);
  let category = outlier ? outlier.category : catObj.name;
  let quantity = outlier ? outlier.quantity : 1 + Math.floor(rng() * 6);
  let unitPrice = outlier
    ? outlier.unitPrice
    : Number(randBetween(catObj.minPrice, catObj.maxPrice).toFixed(2));
  let discountRate = Number((Math.floor(rng() * 7) * 0.05).toFixed(2));
  let orderTotal = outlier
    ? outlier.orderTotal
    : Number((quantity * unitPrice * (1 - discountRate)).toFixed(2));
  let customerRating = Number(randBetween(2.2, 5.0).toFixed(1));
  const isReturned = rng() < 0.08 ? "true" : "false";

  // 注入可控比例的缺失值（非异常行）
  if (!outlier) {
    if (i % 25 === 3) {
      region = "";
    }
    if (i % 17 === 5) {
      discountRate = "";
    }
    if (i % 10 === 2) {
      customerRating = "";
    }
    if (i % 40 === 9) {
      unitPrice = "";
    }
  }

  lines.push(
    [
      orderId,
      orderDate,
      customerId,
      region,
      category,
      paymentMethod,
      quantity,
      unitPrice,
      discountRate,
      orderTotal,
      customerRating,
      isReturned,
    ].join(","),
  );
}

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outFile, `${lines.join("\n")}\n`, "utf-8");
console.log(`[generate:sample] Generated ${TOTAL_ROWS} rows -> ${path.relative(rootDir, outFile)}`);
