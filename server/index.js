import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  deleteBankCard,
  deleteCardOrder,
  deleteCreditCard,
  deleteExpense,
  deleteHolding,
  deleteIdleDeal,
  deleteSecuritiesAccount,
  deleteWealth,
  exportAll,
  getSnapshot,
  importAll,
  listExpenses,
  listInbox,
  sellIdleDeal,
  settleCardOrders,
  upsertBankCard,
  upsertCardOrder,
  upsertCreditCard,
  upsertExpense,
  upsertHolding,
  upsertIdleDeal,
  upsertSecuritiesAccount,
  upsertWealth,
} from "./db.js";
import { handleCommand } from "./commands.js";
import { monthlyBill, overview, yearlyBill } from "./stats.js";
import {
  getClawbotStatus,
  logoutClawbot,
  resumeIfBound,
  startLogin,
  submitPin,
} from "./clawbot.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "..", "public");
const PORT = Number(process.env.PORT || 3780);
const HOST = process.env.HOST || "127.0.0.1";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }
    serveStatic(res, url.pathname);
  } catch (err) {
    sendJson(res, 500, { error: err.message || "服务器错误" });
  }
});

async function handleApi(req, res, url) {
  const { pathname } = url;
  const method = req.method || "GET";

  if (method === "GET" && pathname === "/api/state") {
    const month = url.searchParams.get("month") || undefined;
    sendJson(res, 200, {
      ...getSnapshot(),
      overview: overview(month),
      monthly: monthlyBill(month),
      yearly: yearlyBill(url.searchParams.get("year") || undefined),
      inbox: listInbox(),
      clawbot: getClawbotStatus(),
    });
    return;
  }

  if (method === "GET" && pathname === "/api/expenses") {
    sendJson(res, 200, listExpenses({
      month: url.searchParams.get("month") || undefined,
      year: url.searchParams.get("year") || undefined,
      category: url.searchParams.get("category") || undefined,
    }));
    return;
  }

  if (method === "GET" && pathname === "/api/export") {
    const data = exportAll();
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="bookkeep-${data.exportedAt.slice(0, 10)}.json"`,
    });
    res.end(JSON.stringify(data, null, 2));
    return;
  }

  if (method === "POST" && pathname === "/api/import") {
    const body = await readBody(req);
    const snapshot = importAll(body, { replace: body.replace !== false });
    sendJson(res, 200, snapshot);
    return;
  }

  if (method === "POST" && pathname === "/api/ingest") {
    const body = await readBody(req);
    sendJson(res, 200, handleCommand(body.text, body.source || "local"));
    return;
  }

  if (method === "GET" && pathname === "/api/clawbot") {
    sendJson(res, 200, getClawbotStatus());
    return;
  }
  if (method === "POST" && pathname === "/api/clawbot/login") {
    sendJson(res, 200, await startLogin());
    return;
  }
  if (method === "POST" && pathname === "/api/clawbot/pin") {
    const body = await readBody(req);
    sendJson(res, 200, submitPin(body.pin));
    return;
  }
  if (method === "POST" && pathname === "/api/clawbot/logout") {
    sendJson(res, 200, await logoutClawbot());
    return;
  }

  const routes = [
    ["POST", "/api/bank-cards", async () => upsertBankCard(await readBody(req))],
    ["PUT", "/api/bank-cards", async () => upsertBankCard(await readBody(req))],
    ["POST", "/api/credit-cards", async () => upsertCreditCard(await readBody(req))],
    ["PUT", "/api/credit-cards", async () => upsertCreditCard(await readBody(req))],
    ["POST", "/api/securities", async () => upsertSecuritiesAccount(await readBody(req))],
    ["PUT", "/api/securities", async () => upsertSecuritiesAccount(await readBody(req))],
    ["POST", "/api/holdings", async () => upsertHolding(await readBody(req))],
    ["PUT", "/api/holdings", async () => upsertHolding(await readBody(req))],
    ["POST", "/api/wealth", async () => upsertWealth(await readBody(req))],
    ["PUT", "/api/wealth", async () => upsertWealth(await readBody(req))],
    ["POST", "/api/expenses", async () => upsertExpense(await readBody(req))],
    ["PUT", "/api/expenses", async () => upsertExpense(await readBody(req))],
    ["POST", "/api/idle-deals", async () => upsertIdleDeal(await readBody(req))],
    ["PUT", "/api/idle-deals", async () => upsertIdleDeal(await readBody(req))],
    ["POST", "/api/idle-deals/sell", async () => sellIdleDeal(await readBody(req))],
    ["POST", "/api/card-orders", async () => upsertCardOrder(await readBody(req))],
    ["PUT", "/api/card-orders", async () => upsertCardOrder(await readBody(req))],
    ["POST", "/api/card-orders/settle", async () => {
      const body = await readBody(req);
      return settleCardOrders(body.ids, body.settle_date);
    }],
  ];

  for (const [m, p, fn] of routes) {
    if (method === m && pathname === p) {
      sendJson(res, 200, await fn());
      return;
    }
  }

  const del = pathname.match(/^\/api\/(bank-cards|credit-cards|securities|holdings|wealth|expenses|idle-deals|card-orders)\/([^/]+)$/);
  if (method === "DELETE" && del) {
    const id = decodeURIComponent(del[2]);
    const map = {
      "bank-cards": deleteBankCard,
      "credit-cards": deleteCreditCard,
      securities: deleteSecuritiesAccount,
      holdings: deleteHolding,
      wealth: deleteWealth,
      expenses: deleteExpense,
      "idle-deals": deleteIdleDeal,
      "card-orders": deleteCardOrder,
    };
    map[del[1]](id);
    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 404, { error: "接口不存在" });
}

function serveStatic(res, pathname) {
  const safe = pathname === "/" ? "/index.html" : pathname;
  const file = path.normalize(path.join(PUBLIC_DIR, safe));
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const ext = path.extname(file);
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Cache-Control": "no-cache",
  });
  fs.createReadStream(file).pipe(res);
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (err) {
        reject(new Error("JSON 无法解析"));
      }
    });
    req.on("error", reject);
  });
}

server.listen(PORT, HOST, async () => {
  console.log(`账本已启动：http://${HOST}:${PORT}`);
  await resumeIfBound();
});
