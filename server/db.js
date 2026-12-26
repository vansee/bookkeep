import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.join(__dirname, "..", "data");
export const DB_PATH = path.join(DATA_DIR, "bookkeep.db");

fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS bank_cards (
    id TEXT PRIMARY KEY,
    bank TEXT NOT NULL,
    card_number TEXT NOT NULL,
    expiry_month TEXT,
    balance REAL NOT NULL DEFAULT 0,
    holder TEXT,
    note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS credit_cards (
    id TEXT PRIMARY KEY,
    bank TEXT NOT NULL,
    card_number TEXT NOT NULL,
    expiry_month TEXT,
    credit_limit REAL NOT NULL DEFAULT 0,
    available_credit REAL NOT NULL DEFAULT 0,
    billing_day INTEGER,
    due_day INTEGER,
    note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS securities_accounts (
    id TEXT PRIMARY KEY,
    broker TEXT NOT NULL,
    account_no TEXT NOT NULL,
    note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS holdings (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT '股票',
    name TEXT NOT NULL,
    code TEXT,
    shares REAL NOT NULL DEFAULT 0,
    cost REAL,
    note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (account_id) REFERENCES securities_accounts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS wealth_products (
    id TEXT PRIMARY KEY,
    bank_card_id TEXT,
    bank TEXT,
    name TEXT NOT NULL,
    code TEXT,
    shares REAL NOT NULL DEFAULT 0,
    amount REAL,
    redeem_date TEXT,
    note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (bank_card_id) REFERENCES bank_cards(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS expenses (
    id TEXT PRIMARY KEY,
    amount REAL NOT NULL,
    category TEXT NOT NULL,
    occurred_on TEXT NOT NULL,
    note TEXT,
    pay_method TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS inbox_log (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    text TEXT NOT NULL,
    reply TEXT,
    ok INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS idle_deals (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    buy_price REAL NOT NULL,
    buy_date TEXT NOT NULL,
    sell_price REAL,
    sell_date TEXT,
    note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS card_orders (
    id TEXT PRIMARY KEY,
    credit_card_id TEXT,
    card_number TEXT NOT NULL,
    order_amount REAL NOT NULL DEFAULT 0,
    discount_amount REAL NOT NULL DEFAULT 0,
    trade_amount REAL NOT NULL DEFAULT 0,
    trade_date TEXT NOT NULL,
    settle_date TEXT,
    note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (credit_card_id) REFERENCES credit_cards(id) ON DELETE SET NULL
  );
`);

ensureColumn("expenses", "card_kind", "card_kind TEXT");
ensureColumn("expenses", "card_id", "card_id TEXT");
ensureColumn("expenses", "card_last4", "card_last4 TEXT");
ensureColumn("expenses", "card_label", "card_label TEXT");
ensureColumn("idle_deals", "card_kind", "card_kind TEXT");
ensureColumn("idle_deals", "card_id", "card_id TEXT");
ensureColumn("idle_deals", "card_last4", "card_last4 TEXT");
ensureColumn("idle_deals", "card_label", "card_label TEXT");
ensureColumn("card_orders", "card_kind", "card_kind TEXT");
ensureColumn("card_orders", "card_id", "card_id TEXT");
ensureColumn("card_orders", "card_last4", "card_last4 TEXT");
ensureColumn("card_orders", "card_label", "card_label TEXT");
ensureColumn("card_orders", "bank_card_id", "bank_card_id TEXT");

export const CATEGORIES = ["生活", "旅行", "教育", "消费", "餐饮", "交通", "住房", "医疗", "其他"];

export function nowIso() {
  return new Date().toISOString();
}

export function uid(prefix = "id") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function todayLocal() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function all(sql, params = []) {
  return db.prepare(sql).all(...params);
}

function get(sql, params = []) {
  return db.prepare(sql).get(...params);
}

function run(sql, params = []) {
  return db.prepare(sql).run(...params);
}

export function listBankCards() {
  return all("SELECT * FROM bank_cards ORDER BY updated_at DESC");
}

export function listCreditCards() {
  return all("SELECT * FROM credit_cards ORDER BY updated_at DESC");
}

export function listSecurities() {
  const accounts = all("SELECT * FROM securities_accounts ORDER BY updated_at DESC");
  const holdings = all("SELECT * FROM holdings ORDER BY updated_at DESC");
  return accounts.map((account) => ({
    ...account,
    holdings: holdings.filter((h) => h.account_id === account.id),
  }));
}

export function listWealth() {
  return all("SELECT * FROM wealth_products ORDER BY redeem_date IS NULL, redeem_date ASC, updated_at DESC");
}

export function listExpenses({ month, year, category } = {}) {
  let sql = "SELECT * FROM expenses WHERE 1=1";
  const params = [];
  if (month) {
    sql += " AND occurred_on LIKE ?";
    params.push(`${month}%`);
  } else if (year) {
    sql += " AND occurred_on LIKE ?";
    params.push(`${year}%`);
  }
  if (category) {
    sql += " AND category = ?";
    params.push(category);
  }
  sql += " ORDER BY occurred_on DESC, created_at DESC";
  return all(sql, params).map(enrichCardLink);
}

export function listInbox(limit = 30) {
  return all("SELECT * FROM inbox_log ORDER BY created_at DESC LIMIT ?", [limit]);
}

export function listIdleDeals() {
  return all("SELECT * FROM idle_deals ORDER BY sell_date IS NOT NULL, buy_date DESC, updated_at DESC").map((row) => enrichCardLink(enrichIdle(row)));
}

export function listCardOrders() {
  return all("SELECT * FROM card_orders ORDER BY settle_date IS NOT NULL, trade_date DESC, updated_at DESC").map(enrichCardLink);
}

export function getSnapshot() {
  return {
    bankCards: listBankCards(),
    creditCards: listCreditCards(),
    securities: listSecurities(),
    wealthProducts: listWealth(),
    expenses: listExpenses(),
    idleDeals: listIdleDeals(),
    cardOrders: listCardOrders(),
    categories: CATEGORIES,
  };
}

export function upsertBankCard(input) {
  const ts = nowIso();
  const id = input.id || uid("bank");
  const existing = input.id ? get("SELECT * FROM bank_cards WHERE id = ?", [input.id]) : null;
  if (existing) {
    run(
      `UPDATE bank_cards SET bank=?, card_number=?, expiry_month=?, balance=?, holder=?, note=?, updated_at=? WHERE id=?`,
      [
        input.bank ?? existing.bank,
        input.card_number ?? existing.card_number,
        input.expiry_month ?? existing.expiry_month,
        num(input.balance, existing.balance),
        input.holder ?? existing.holder,
        input.note ?? existing.note,
        ts,
        id,
      ]
    );
  } else {
    run(
      `INSERT INTO bank_cards (id, bank, card_number, expiry_month, balance, holder, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        required(input.bank, "开户行"),
        required(input.card_number, "卡号"),
        input.expiry_month || "",
        num(input.balance, 0),
        input.holder || "",
        input.note || "",
        ts,
        ts,
      ]
    );
  }
  return get("SELECT * FROM bank_cards WHERE id = ?", [id]);
}

export function deleteBankCard(id) {
  run("DELETE FROM bank_cards WHERE id = ?", [id]);
}

export function upsertCreditCard(input) {
  const ts = nowIso();
  const id = input.id || uid("credit");
  const existing = input.id ? get("SELECT * FROM credit_cards WHERE id = ?", [input.id]) : null;
  if (existing) {
    run(
      `UPDATE credit_cards SET bank=?, card_number=?, expiry_month=?, credit_limit=?, available_credit=?, billing_day=?, due_day=?, note=?, updated_at=? WHERE id=?`,
      [
        input.bank ?? existing.bank,
        input.card_number ?? existing.card_number,
        input.expiry_month ?? existing.expiry_month,
        num(input.credit_limit, existing.credit_limit),
        num(input.available_credit, existing.available_credit),
        intOrNull(input.billing_day, existing.billing_day),
        intOrNull(input.due_day, existing.due_day),
        input.note ?? existing.note,
        ts,
        id,
      ]
    );
  } else {
    run(
      `INSERT INTO credit_cards (id, bank, card_number, expiry_month, credit_limit, available_credit, billing_day, due_day, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        required(input.bank, "开户行"),
        required(input.card_number, "卡号"),
        input.expiry_month || "",
        num(input.credit_limit, 0),
        num(input.available_credit, input.credit_limit ?? 0),
        intOrNull(input.billing_day, null),
        intOrNull(input.due_day, null),
        input.note || "",
        ts,
        ts,
      ]
    );
  }
  return get("SELECT * FROM credit_cards WHERE id = ?", [id]);
}

export function deleteCreditCard(id) {
  run("DELETE FROM credit_cards WHERE id = ?", [id]);
}

export function upsertSecuritiesAccount(input) {
  const ts = nowIso();
  const id = input.id || uid("sec");
  const existing = input.id ? get("SELECT * FROM securities_accounts WHERE id = ?", [input.id]) : null;
  if (existing) {
    run(
      `UPDATE securities_accounts SET broker=?, account_no=?, note=?, updated_at=? WHERE id=?`,
      [input.broker ?? existing.broker, input.account_no ?? existing.account_no, input.note ?? existing.note, ts, id]
    );
  } else {
    run(
      `INSERT INTO securities_accounts (id, broker, account_no, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [id, required(input.broker, "券商"), required(input.account_no, "户号"), input.note || "", ts, ts]
    );
  }
  return get("SELECT * FROM securities_accounts WHERE id = ?", [id]);
}

export function deleteSecuritiesAccount(id) {
  run("DELETE FROM securities_accounts WHERE id = ?", [id]);
}

export function upsertHolding(input) {
  const ts = nowIso();
  const id = input.id || uid("hold");
  const existing = input.id ? get("SELECT * FROM holdings WHERE id = ?", [input.id]) : null;
  if (existing) {
    run(
      `UPDATE holdings SET account_id=?, kind=?, name=?, code=?, shares=?, cost=?, note=?, updated_at=? WHERE id=?`,
      [
        input.account_id ?? existing.account_id,
        input.kind ?? existing.kind,
        input.name ?? existing.name,
        input.code ?? existing.code,
        num(input.shares, existing.shares),
        numOrNull(input.cost, existing.cost),
        input.note ?? existing.note,
        ts,
        id,
      ]
    );
  } else {
    run(
      `INSERT INTO holdings (id, account_id, kind, name, code, shares, cost, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        required(input.account_id, "证券账户"),
        input.kind || "股票",
        required(input.name, "产品名称"),
        input.code || "",
        num(input.shares, 0),
        numOrNull(input.cost, null),
        input.note || "",
        ts,
        ts,
      ]
    );
  }
  return get("SELECT * FROM holdings WHERE id = ?", [id]);
}

export function deleteHolding(id) {
  run("DELETE FROM holdings WHERE id = ?", [id]);
}

export function upsertWealth(input) {
  const ts = nowIso();
  const id = input.id || uid("wealth");
  const existing = input.id ? get("SELECT * FROM wealth_products WHERE id = ?", [input.id]) : null;
  if (existing) {
    run(
      `UPDATE wealth_products SET bank_card_id=?, bank=?, name=?, code=?, shares=?, amount=?, redeem_date=?, note=?, updated_at=? WHERE id=?`,
      [
        input.bank_card_id ?? existing.bank_card_id,
        input.bank ?? existing.bank,
        input.name ?? existing.name,
        input.code ?? existing.code,
        num(input.shares, existing.shares),
        numOrNull(input.amount, existing.amount),
        input.redeem_date ?? existing.redeem_date,
        input.note ?? existing.note,
        ts,
        id,
      ]
    );
  } else {
    run(
      `INSERT INTO wealth_products (id, bank_card_id, bank, name, code, shares, amount, redeem_date, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.bank_card_id || null,
        input.bank || "",
        required(input.name, "产品名称"),
        input.code || "",
        num(input.shares, 0),
        numOrNull(input.amount, null),
        input.redeem_date || "",
        input.note || "",
        ts,
        ts,
      ]
    );
  }
  return get("SELECT * FROM wealth_products WHERE id = ?", [id]);
}

export function deleteWealth(id) {
  run("DELETE FROM wealth_products WHERE id = ?", [id]);
}

export function upsertExpense(input) {
  const ts = nowIso();
  const id = input.id || uid("exp");
  const existing = input.id ? get("SELECT * FROM expenses WHERE id = ?", [input.id]) : null;
  const category = normalizeCategory(input.category || existing?.category || "生活");
  const card = resolveLinkedCard(input, existing, false);
  if (existing) {
    run(
      `UPDATE expenses SET amount=?, category=?, occurred_on=?, note=?, pay_method=?, card_kind=?, card_id=?, card_last4=?, card_label=? WHERE id=?`,
      [
        num(input.amount, existing.amount),
        category,
        input.occurred_on || existing.occurred_on,
        input.note ?? existing.note,
        card?.label || input.pay_method || existing.pay_method || "",
        card?.kind || "",
        card?.id || "",
        card?.last4 || "",
        card?.label || "",
        id,
      ]
    );
  } else {
    run(
      `INSERT INTO expenses (id, amount, category, occurred_on, note, pay_method, card_kind, card_id, card_last4, card_label, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        requiredNum(input.amount, "金额"),
        category,
        input.occurred_on || todayLocal(),
        input.note || "",
        card?.label || input.pay_method || "",
        card?.kind || "",
        card?.id || "",
        card?.last4 || "",
        card?.label || "",
        ts,
      ]
    );
  }
  return enrichCardLink(get("SELECT * FROM expenses WHERE id = ?", [id]));
}

export function deleteExpense(id) {
  run("DELETE FROM expenses WHERE id = ?", [id]);
}

export function upsertIdleDeal(input) {
  const ts = nowIso();
  const id = input.id || uid("idle");
  const existing = input.id ? get("SELECT * FROM idle_deals WHERE id = ?", [input.id]) : null;
  const card = resolveLinkedCard(input, existing, false);
  if (existing) {
    run(
      `UPDATE idle_deals SET name=?, buy_price=?, buy_date=?, sell_price=?, sell_date=?, note=?, card_kind=?, card_id=?, card_last4=?, card_label=?, updated_at=? WHERE id=?`,
      [
        input.name ?? existing.name,
        num(input.buy_price, existing.buy_price),
        input.buy_date || existing.buy_date,
        input.sell_price === "" || input.sell_price === null ? null : numOrNull(input.sell_price, existing.sell_price),
        input.sell_date === "" || input.sell_date === null ? (input.sell_date === undefined ? existing.sell_date : null) : (input.sell_date ?? existing.sell_date),
        input.note ?? existing.note,
        card?.kind || "",
        card?.id || "",
        card?.last4 || "",
        card?.label || "",
        ts,
        id,
      ]
    );
  } else {
    run(
      `INSERT INTO idle_deals (id, name, buy_price, buy_date, sell_price, sell_date, note, card_kind, card_id, card_last4, card_label, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        required(input.name, "商品名称"),
        requiredNum(input.buy_price, "买入价格"),
        input.buy_date || todayLocal(),
        null,
        null,
        input.note || "",
        card?.kind || "",
        card?.id || "",
        card?.last4 || "",
        card?.label || "",
        ts,
        ts,
      ]
    );
  }
  return enrichCardLink(enrichIdle(get("SELECT * FROM idle_deals WHERE id = ?", [id])));
}

export function sellIdleDeal(input) {
  const existing = input.id ? get("SELECT * FROM idle_deals WHERE id = ?", [input.id]) : findIdleByHint(input.name);
  if (!existing) throw new Error("没有找到对应的闲置商品");
  const sell_date = input.sell_date || todayLocal();
  if (sell_date < existing.buy_date) throw new Error("卖出日期不能早于买入日期");
  run(
    `UPDATE idle_deals SET sell_price=?, sell_date=?, updated_at=? WHERE id=?`,
    [requiredNum(input.sell_price, "卖出价格"), sell_date, nowIso(), existing.id]
  );
  return enrichCardLink(enrichIdle(get("SELECT * FROM idle_deals WHERE id = ?", [existing.id])));
}

export function deleteIdleDeal(id) {
  run("DELETE FROM idle_deals WHERE id = ?", [id]);
}

export function findIdleByHint(hint) {
  if (!hint) return null;
  const rows = all("SELECT * FROM idle_deals ORDER BY updated_at DESC");
  return rows.find((r) => r.id === hint) || rows.find((r) => r.name.includes(hint) || hint.includes(r.name));
}

export function upsertCardOrder(input) {
  const ts = nowIso();
  const id = input.id || uid("swipe");
  const existing = input.id ? get("SELECT * FROM card_orders WHERE id = ?", [input.id]) : null;
  const card = resolveLinkedCard(
    {
      ...input,
      card_id: input.card_id || input.credit_card_id || input.bank_card_id,
      card_last4: input.card_last4 || input.card_number,
    },
    existing,
    true
  );
  const order_amount = num(input.order_amount, existing?.order_amount ?? 0);
  const discount_amount = num(input.discount_amount, existing?.discount_amount ?? 0);
  const trade_amount = input.trade_amount === undefined || input.trade_amount === ""
    ? (existing ? existing.trade_amount : order_amount - discount_amount)
    : num(input.trade_amount, order_amount - discount_amount);
  if (existing) {
    run(
      `UPDATE card_orders SET credit_card_id=?, bank_card_id=?, card_number=?, card_kind=?, card_id=?, card_last4=?, card_label=?, order_amount=?, discount_amount=?, trade_amount=?, trade_date=?, settle_date=?, note=?, updated_at=? WHERE id=?`,
      [
        card.kind === "credit" ? card.id : null,
        card.kind === "bank" ? card.id : null,
        card.card_number,
        card.kind,
        card.id,
        card.last4,
        card.label,
        order_amount,
        discount_amount,
        trade_amount,
        input.trade_date || existing.trade_date,
        input.settle_date === undefined ? existing.settle_date : (input.settle_date || null),
        input.note ?? existing.note,
        ts,
        id,
      ]
    );
  } else {
    run(
      `INSERT INTO card_orders (id, credit_card_id, bank_card_id, card_number, card_kind, card_id, card_last4, card_label, order_amount, discount_amount, trade_amount, trade_date, settle_date, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        card.kind === "credit" ? card.id : null,
        card.kind === "bank" ? card.id : null,
        card.card_number,
        card.kind,
        card.id,
        card.last4,
        card.label,
        requiredNum(input.order_amount, "订单金额"),
        num(input.discount_amount, 0),
        trade_amount,
        input.trade_date || todayLocal(),
        null,
        input.note || "",
        ts,
        ts,
      ]
    );
  }
  return enrichCardLink(get("SELECT * FROM card_orders WHERE id = ?", [id]));
}

export function settleCardOrders(ids, settleDate) {
  const date = settleDate || todayLocal();
  const list = Array.isArray(ids) ? ids.filter(Boolean) : [];
  if (!list.length) throw new Error("请选择要结清的订单");
  const ts = nowIso();
  for (const id of list) {
    run("UPDATE card_orders SET settle_date=?, updated_at=? WHERE id=?", [date, ts, id]);
  }
  return listCardOrders();
}

export function deleteCardOrder(id) {
  run("DELETE FROM card_orders WHERE id = ?", [id]);
}

export function addInboxLog({ source, text, reply, ok }) {
  run(
    `INSERT INTO inbox_log (id, source, text, reply, ok, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [uid("msg"), source, text, reply || "", ok ? 1 : 0, nowIso()]
  );
}

export function exportAll() {
  return {
    app: "bookkeep",
    version: 1,
    exportedAt: nowIso(),
    bankCards: listBankCards(),
    creditCards: listCreditCards(),
    securitiesAccounts: all("SELECT * FROM securities_accounts"),
    holdings: all("SELECT * FROM holdings"),
    wealthProducts: listWealth(),
    expenses: listExpenses(),
    idleDeals: all("SELECT * FROM idle_deals"),
    cardOrders: all("SELECT * FROM card_orders"),
  };
}

export function importAll(payload, { replace = true } = {}) {
  if (!payload || payload.app !== "bookkeep") {
    throw new Error("导入文件不是本应用导出的账本");
  }
  db.exec("BEGIN");
  try {
    if (replace) {
      db.exec(`
        DELETE FROM holdings;
        DELETE FROM securities_accounts;
        DELETE FROM wealth_products;
        DELETE FROM expenses;
        DELETE FROM idle_deals;
        DELETE FROM card_orders;
        DELETE FROM credit_cards;
        DELETE FROM bank_cards;
      `);
    }
    for (const row of payload.bankCards || []) insertRaw("bank_cards", row);
    for (const row of payload.creditCards || []) insertRaw("credit_cards", row);
    for (const row of payload.securitiesAccounts || []) insertRaw("securities_accounts", row);
    for (const row of payload.holdings || []) insertRaw("holdings", row);
    for (const row of payload.wealthProducts || []) insertRaw("wealth_products", row);
    for (const row of payload.expenses || []) insertRaw("expenses", row);
    for (const row of payload.idleDeals || []) insertRaw("idle_deals", stripComputed(row, ["sold", "hold_days", "profit", "annualized"]));
    for (const row of payload.cardOrders || []) insertRaw("card_orders", row);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return getSnapshot();
}

function insertRaw(table, row) {
  const keys = Object.keys(row);
  const placeholders = keys.map(() => "?").join(", ");
  run(
    `INSERT OR REPLACE INTO ${table} (${keys.join(", ")}) VALUES (${placeholders})`,
    keys.map((k) => row[k])
  );
}

function stripComputed(row, keys) {
  const next = { ...row };
  for (const key of keys) delete next[key];
  return next;
}

export function daysBetween(from, to) {
  if (!from || !to) return null;
  const a = Date.parse(`${from}T00:00:00`);
  const b = Date.parse(`${to}T00:00:00`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86400000);
}

export function enrichIdle(row) {
  if (!row) return row;
  const sold = Boolean(row.sell_date) && row.sell_price != null;
  const end = sold ? row.sell_date : todayLocal();
  const hold_days = Math.max(0, daysBetween(row.buy_date, end) ?? 0);
  const profit = sold ? Number(row.sell_price) - Number(row.buy_price) : null;
  let annualized = null;
  if (sold && Number(row.buy_price) > 0 && hold_days > 0) {
    annualized = (profit / Number(row.buy_price)) * (365 / hold_days) * 100;
  }
  return { ...row, sold, hold_days, profit, annualized };
}

function ensureColumn(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}

function resolveCreditCard(id, cardNumber) {
  if (id) {
    const byId = get("SELECT * FROM credit_cards WHERE id = ?", [id]);
    if (byId) return byId;
  }
  return findCreditByHint(cardNumber);
}

function packCard(kind, card) {
  const last4 = String(card.card_number || "").replace(/\D/g, "").slice(-4);
  const kindLabel = kind === "credit" ? "信用卡" : "银行卡";
  return {
    kind,
    id: card.id,
    bank: card.bank,
    card_number: card.card_number,
    last4,
    label: `${card.bank} ${kindLabel} ****${last4}`,
  };
}

export function resolveLinkedCard(input = {}, existing = null, required = false) {
  const last4Input = String(input.card_last4 ?? input.card_number ?? "").replace(/\D/g, "");
  const kind = input.card_kind || "";
  const id = input.card_id || "";
  if (!last4Input && !id) {
    if (existing?.card_id && input.card_last4 === undefined && input.card_number === undefined && input.card_id === undefined) {
      return {
        kind: existing.card_kind,
        id: existing.card_id,
        card_number: existing.card_number,
        last4: existing.card_last4,
        label: existing.card_label,
      };
    }
    if (required) throw new Error("请输入信用卡或银行卡后4位");
    return null;
  }
  if (id) {
    const bank = get("SELECT * FROM bank_cards WHERE id = ?", [id]);
    if (bank) return packCard("bank", bank);
    const credit = get("SELECT * FROM credit_cards WHERE id = ?", [id]);
    if (credit) return packCard("credit", credit);
  }
  const tail = last4Input.slice(-4);
  if (tail.length < 4) throw new Error("请输入4位卡号尾号");
  const banks = kind === "credit" ? [] : listBankCards().filter((c) => String(c.card_number).replace(/\D/g, "").endsWith(tail));
  const credits = kind === "bank" ? [] : listCreditCards().filter((c) => String(c.card_number).replace(/\D/g, "").endsWith(tail));
  const matches = [...banks.map((c) => packCard("bank", c)), ...credits.map((c) => packCard("credit", c))];
  if (!matches.length) throw new Error(`没有找到尾号 ${tail} 的银行卡或信用卡，请先在卡包里登记`);
  if (matches.length > 1) throw new Error(`尾号 ${tail} 对应多张卡，请选择银行卡或信用卡`);
  return matches[0];
}

export function enrichCardLink(row) {
  if (!row) return row;
  if (row.card_label) return row;
  if (row.card_last4) {
    return { ...row, card_label: `****${row.card_last4}` };
  }
  if (row.card_number) {
    const last4 = String(row.card_number).replace(/\D/g, "").slice(-4);
    return { ...row, card_last4: row.card_last4 || last4, card_label: row.card_label || `****${last4}` };
  }
  return row;
}

export function findBankByHint(hint) {
  if (!hint) return null;
  const cards = listBankCards();
  const digits = String(hint).replace(/\D/g, "");
  return (
    cards.find((c) => c.id === hint) ||
    cards.find((c) => digits && c.card_number.replace(/\D/g, "").endsWith(digits)) ||
    cards.find((c) => c.bank.includes(hint) || hint.includes(c.bank))
  );
}

export function findCreditByHint(hint) {
  if (!hint) return null;
  const cards = listCreditCards();
  const digits = String(hint).replace(/\D/g, "");
  return (
    cards.find((c) => c.id === hint) ||
    cards.find((c) => digits && c.card_number.replace(/\D/g, "").endsWith(digits)) ||
    cards.find((c) => c.bank.includes(hint) || hint.includes(c.bank))
  );
}

export function findSecuritiesByHint(hint) {
  if (!hint) return null;
  const accounts = all("SELECT * FROM securities_accounts");
  return (
    accounts.find((a) => a.id === hint) ||
    accounts.find((a) => a.account_no.includes(hint) || hint.includes(a.account_no)) ||
    accounts.find((a) => a.broker.includes(hint) || hint.includes(a.broker) || a.broker.includes(hint.replace(/证券$/, "")))
  );
}

export function normalizeCategory(value) {
  const text = String(value || "").trim();
  if (CATEGORIES.includes(text)) return text;
  const aliases = {
    吃饭: "餐饮",
    午饭: "餐饮",
    晚饭: "餐饮",
    外卖: "餐饮",
    打车: "交通",
    地铁: "交通",
    机票: "旅行",
    酒店: "旅行",
    学费: "教育",
    培训: "教育",
    购物: "消费",
    日用: "生活",
    房租: "住房",
    医院: "医疗",
  };
  return aliases[text] || "其他";
}

function required(value, label) {
  const text = String(value ?? "").trim();
  if (!text) throw new Error(`${label}不能为空`);
  return text;
}

function requiredNum(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`${label}无效`);
  return n;
}

function num(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function numOrNull(value, fallback) {
  if (value === undefined) return fallback;
  if (value === null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function intOrNull(value, fallback) {
  if (value === undefined) return fallback;
  if (value === null || value === "") return null;
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}
