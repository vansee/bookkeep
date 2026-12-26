import {
  CATEGORIES,
  addInboxLog,
  findBankByHint,
  findCreditByHint,
  findIdleByHint,
  findSecuritiesByHint,
  listBankCards,
  listCardOrders,
  listCreditCards,
  listIdleDeals,
  listSecurities,
  listWealth,
  normalizeCategory,
  resolveLinkedCard,
  sellIdleDeal,
  settleCardOrders,
  todayLocal,
  upsertBankCard,
  upsertCardOrder,
  upsertCreditCard,
  upsertExpense,
  upsertHolding,
  upsertIdleDeal,
  upsertSecuritiesAccount,
  upsertWealth,
} from "./db.js";
import { formatMoney, monthlyBillText, overview, yearlyBillText, monthKey, yearKey } from "./stats.js";

const HELP = `账本指令（可直接用自然语言）：
记账 生活 35 午饭 尾号1234
记账 旅行 1280 机票 昨天
银行卡
添加银行卡 招商银行 622588881234 2028-12 余额 15000
更新余额 招商 16800
信用卡
添加信用卡 中信银行 尾号8899 2027-08 额度 50000 可用 32000 账单日 5 还款日 23
证券
添加证券 华泰证券 A123456
持仓 华泰 股票 贵州茅台 600519 100
理财
添加理财 招商 朝朝宝 000198 10000份 金额 10000 赎回 2026-06-01
买入闲置 iPhone 3500 2026-12-01 尾号1234
卖出闲置 iPhone 3800 2026-12-20
刷单 尾号8899 订单 1000 优惠 50 交易 950
结清刷单 2026-12-30
本月 / 上月 / 今年 / 资产
帮助`;

export function handleCommand(raw, source = "local") {
  const text = String(raw || "").trim();
  if (!text) {
    return finish(source, text, false, "没有收到内容。发送「帮助」查看可用指令。");
  }
  try {
    const reply = dispatch(text);
    return finish(source, text, true, reply);
  } catch (err) {
    return finish(source, text, false, `未能入账：${err.message}`);
  }
}

function finish(source, text, ok, reply) {
  addInboxLog({ source, text, reply, ok });
  return { ok, reply };
}

function dispatch(text) {
  const compact = text.replace(/\s+/g, " ").trim();
  if (/^(帮助|指令|help|\?|？)$/i.test(compact)) return HELP;
  if (/^(本月|这个月|月账单)$/.test(compact)) return monthlyBillText(monthKey());
  if (/^(上月|上个月)$/.test(compact)) {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    return monthlyBillText(monthKey(d));
  }
  const monthMatch = compact.match(/^(?:月账单|账单)\s*(\d{4}-\d{2})$/);
  if (monthMatch) return monthlyBillText(monthMatch[1]);
  if (/^(今年|年账单|本年)$/.test(compact)) return yearlyBillText(yearKey());
  const yearMatch = compact.match(/^(?:年账单)\s*(\d{4})$/);
  if (yearMatch) return yearlyBillText(yearMatch[1]);
  if (/^(资产|总览|概况)$/.test(compact)) return assetText();
  if (/^(银行卡|储蓄卡)$/.test(compact)) return bankListText();
  if (/^(信用卡)$/.test(compact)) return creditListText();
  if (/^(证券|股票账户|持仓)$/.test(compact)) return securitiesText();
  if (/^(理财)$/.test(compact)) return wealthText();
  if (/^(闲置|闲置处理)$/.test(compact)) return idleText();
  if (/^(刷单|信用卡刷单)$/.test(compact)) return cardOrderText();

  if (/^(添加|新增)?银行卡/.test(compact) || /^储蓄卡/.test(compact)) return addBank(compact);
  if (/更新余额|改余额|余额/.test(compact) && /银行|卡|招商|工商|建设|农业|中国|交通|中信|浦发|兴业|民生|光大|平安|邮储/.test(compact)) {
    return updateBankBalance(compact);
  }
  if (/^(添加|新增)?信用卡/.test(compact)) return addCredit(compact);
  if (/^(添加|新增)?证券/.test(compact)) return addSecurities(compact);
  if (/^(持仓|买入|加仓)/.test(compact)) return addHolding(compact);
  if (/^(添加|新增)?理财/.test(compact)) return addWealth(compact);
  if (/^(买入闲置|添加闲置|闲置买入)/.test(compact)) return addIdle(compact);
  if (/^(卖出闲置|闲置卖出)/.test(compact)) return sellIdle(compact);
  if (/^(结清刷单|刷单结清)/.test(compact)) return settleOrders(compact);
  if (/^(添加|新增)?刷单/.test(compact)) return addCardOrder(compact);
  if (/^(记账|支出|花了|消费|记一笔)/.test(compact) || looksLikeExpense(compact)) return addExpense(compact);

  throw new Error("没听懂这条指令。发送「帮助」查看示例。");
}

function looksLikeExpense(text) {
  return CATEGORIES.some((c) => text.includes(c)) && /\d/.test(text);
}

function addExpense(text) {
  const cleaned = text.replace(/尾号\s*\d{4}|后四位\s*\d{4}/g, " ");
  const amount = extractAmount(cleaned);
  if (amount == null) throw new Error("没有识别到金额");
  const category = CATEGORIES.find((c) => text.includes(c)) || guessCategory(text);
  const occurred_on = extractDate(text) || todayLocal();
  const card = extractCardLink(text);
  const note = text
    .replace(/^(记账|支出|花了|消费|记一笔)/, "")
    .replace(category, "")
    .replace(String(amount), "")
    .replace(/元|块/g, "")
    .replace(/昨天|今天|前天|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}月\d{1,2}日/g, "")
    .replace(/尾号\s*\d{4}|后四位\s*\d{4}|银行卡|信用卡/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const row = upsertExpense({ amount, category, occurred_on, note, ...card });
  return `已记账：${row.occurred_on} ${row.category} ${formatMoney(row.amount)} 元${row.note ? " · " + row.note : ""}${row.card_label ? " · " + row.card_label : ""}`;
}

function addBank(text) {
  const card_number = extractCardNumber(text);
  const bank = extractBankName(text) || "未命名银行";
  const expiry_month = extractExpiry(text);
  const balance = extractLabeledNumber(text, ["余额"]) ?? extractAmount(text) ?? 0;
  if (!card_number) throw new Error("请提供卡号或尾号");
  const row = upsertBankCard({ bank, card_number, expiry_month, balance });
  return `已保存银行卡：${row.bank} ${mask(row.card_number)} 余额 ${formatMoney(row.balance)} 元`;
}

function updateBankBalance(text) {
  const hint = extractBankName(text) || extractCardNumber(text);
  const card = findBankByHint(hint);
  if (!card) throw new Error("没有找到对应银行卡");
  const balance = extractLabeledNumber(text, ["余额"]) ?? extractAmount(text);
  if (balance == null) throw new Error("没有识别到余额");
  const row = upsertBankCard({ id: card.id, balance });
  return `已更新 ${row.bank} ${mask(row.card_number)} 余额为 ${formatMoney(row.balance)} 元`;
}

function addCredit(text) {
  const card_number = extractCardNumber(text) || "未填卡号";
  const bank = extractBankName(text) || "未命名银行";
  const expiry_month = extractExpiry(text);
  const credit_limit = extractLabeledNumber(text, ["额度", "总额度"]);
  const available_credit = extractLabeledNumber(text, ["可用", "可用额度"]) ?? credit_limit ?? 0;
  const billing_day = extractLabeledNumber(text, ["账单日"]);
  const due_day = extractLabeledNumber(text, ["还款日"]);
  const row = upsertCreditCard({
    bank,
    card_number,
    expiry_month,
    credit_limit: credit_limit ?? 0,
    available_credit,
    billing_day,
    due_day,
  });
  return `已保存信用卡：${row.bank} ${mask(row.card_number)} 可用 ${formatMoney(row.available_credit)} 元，账单日 ${row.billing_day || "-"}，还款日 ${row.due_day || "-"}`;
}

function addSecurities(text) {
  const broker = extractBroker(text) || "未命名券商";
  const account_no = extractAccountNo(text);
  if (!account_no) throw new Error("请提供证券户号");
  const row = upsertSecuritiesAccount({ broker, account_no });
  return `已保存证券账户：${row.broker} ${row.account_no}`;
}

function addHolding(text) {
  const account = findSecuritiesByHint(extractBroker(text) || extractAccountNo(text) || text);
  if (!account) throw new Error("请先添加证券账户，例如：添加证券 华泰证券 A123456");
  const kind = ["股票", "基金", "债券", "产品"].find((k) => text.includes(k)) || "股票";
  const code = (text.match(/\b\d{6}\b/) || [])[0] || "";
  const shares = extractLabeledNumber(text, ["份额", "股", "份"]) ?? extractLastNumber(text);
  const name = extractProductName(text, [account.broker, extractBroker(text), kind, code, "持仓", "买入", "加仓", "华泰", "中信"]);
  if (!name) throw new Error("请提供股票/基金/产品名称");
  const row = upsertHolding({ account_id: account.id, kind, name, code, shares: shares ?? 0 });
  return `已记录持仓：${account.broker} ${row.kind} ${row.name} ${row.code} ${row.shares}`;
}

function addWealth(text) {
  const bankCard = findBankByHint(extractBankName(text) || "");
  const code = (text.match(/\b\d{6}\b/) || [])[0] || "";
  const shares = extractLabeledNumber(text, ["份额", "份"]) ?? 0;
  const amount = extractLabeledNumber(text, ["金额", "本金"]) ?? extractAmount(text);
  const redeem_date = extractDate(text, true);
  const name = extractProductName(text, [
    "添加理财",
    "新增理财",
    "理财",
    extractBankName(text),
    "招商银行",
    "招商",
    code,
    "份额",
    "金额",
    "赎回",
    "份",
  ]);
  if (!name) throw new Error("请提供理财产品名称");
  const row = upsertWealth({
    bank_card_id: bankCard?.id || null,
    bank: bankCard?.bank || extractBankName(text) || "",
    name,
    code,
    shares,
    amount,
    redeem_date,
  });
  return `已保存理财：${row.bank || "未指定银行"} ${row.name} ${row.code} ${row.shares} 份${row.redeem_date ? "，赎回日 " + row.redeem_date : ""}`;
}

function bankListText() {
  const rows = listBankCards();
  if (!rows.length) return "还没有银行卡。可发送：添加银行卡 招商银行 6225... 2028-12 余额 10000";
  return ["银行卡：", ...rows.map((c) => `- ${c.bank} ${mask(c.card_number)} 过期 ${c.expiry_month || "-"} 余额 ${formatMoney(c.balance)}`)].join("\n");
}

function creditListText() {
  const rows = listCreditCards();
  if (!rows.length) return "还没有信用卡。";
  return [
    "信用卡：",
    ...rows.map(
      (c) =>
        `- ${c.bank} ${mask(c.card_number)} 可用 ${formatMoney(c.available_credit)} / 额度 ${formatMoney(c.credit_limit)} 账单日 ${c.billing_day || "-"} 还款日 ${c.due_day || "-"}`
    ),
  ].join("\n");
}

function securitiesText() {
  const rows = listSecurities();
  if (!rows.length) return "还没有证券账户。";
  return rows
    .map((a) => {
      const holds = a.holdings.length
        ? a.holdings.map((h) => `  · ${h.kind} ${h.name} ${h.code} ${h.shares}`).join("\n")
        : "  · 暂无持仓";
      return `${a.broker} ${a.account_no}\n${holds}`;
    })
    .join("\n");
}

function wealthText() {
  const rows = listWealth();
  if (!rows.length) return "还没有理财产品。";
  return ["理财：", ...rows.map((p) => `- ${p.bank || ""} ${p.name} ${p.code} ${p.shares} 份 赎回 ${p.redeem_date || "-"}`)].join("\n");
}

function assetText() {
  const o = overview();
  return [
    "资产概况",
    `银行余额 ${formatMoney(o.cash)} 元`,
    `信用卡可用 ${formatMoney(o.creditAvailable)} 元`,
    `理财本金 ${formatMoney(o.wealthAmount)} 元`,
    `证券账户 ${o.securitiesCount} 个，持仓 ${o.holdingCount} 条`,
    `闲置未卖出 ${o.idleOpen} 件，已实现盈亏 ${formatMoney(o.idleProfit)} 元`,
    `未结清刷单 ${o.unsettledOrders} 笔，交易金额 ${formatMoney(o.unsettledAmount)} 元`,
    `本月支出 ${formatMoney(o.monthSpend)} 元，环比 ${o.monthMom >= 0 ? "+" : ""}${o.monthMom.toFixed(1)}%`,
  ].join("\n");
}

function addIdle(text) {
  const cleaned = text.replace(/尾号\s*\d{4}|后四位\s*\d{4}/g, " ");
  const buy_price = extractLabeledNumber(cleaned, ["买入", "价格", "买入价"]) ?? extractAmount(cleaned);
  if (buy_price == null) throw new Error("请提供买入价格");
  const buy_date = extractDate(text) || todayLocal();
  const card = extractCardLink(text);
  const name = extractProductName(text, ["买入闲置", "添加闲置", "闲置买入", "买入", "价格", buy_date, "尾号", card.card_last4, "银行卡", "信用卡"]);
  if (!name) throw new Error("请提供商品名称");
  const row = upsertIdleDeal({ name, buy_price, buy_date, ...card });
  return `已记录闲置买入：${row.name} ${formatMoney(row.buy_price)} 元，买入日 ${row.buy_date}，已持有 ${row.hold_days} 天${row.card_label ? " · " + row.card_label : ""}`;
}

function sellIdle(text) {
  const sell_price = extractLabeledNumber(text, ["卖出", "价格", "卖出价"]) ?? extractAmount(text);
  if (sell_price == null) throw new Error("请提供卖出价格");
  const sell_date = extractDate(text) || todayLocal();
  const name = extractProductName(text, ["卖出闲置", "闲置卖出", "卖出", "价格", sell_date]);
  const found = findIdleByHint(name);
  if (!found) throw new Error("没有找到对应的闲置商品");
  const row = sellIdleDeal({ id: found.id, sell_price, sell_date });
  return `已卖出 ${row.name}：处理周期 ${row.hold_days} 天，盈亏 ${formatMoney(row.profit)} 元，年化利率 ${formatRate(row.annualized)}`;
}

function addCardOrder(text) {
  const card = extractCardLink(text, true);
  const order_amount = extractLabeledNumber(text, ["订单", "订单金额"]);
  const discount_amount = extractLabeledNumber(text, ["优惠", "优惠金额"]) ?? 0;
  const trade_amount = extractLabeledNumber(text, ["交易", "交易金额"]) ?? (order_amount != null ? order_amount - discount_amount : null);
  if (order_amount == null) throw new Error("请提供订单金额");
  const trade_date = extractDate(text) || todayLocal();
  const row = upsertCardOrder({
    ...card,
    order_amount,
    discount_amount,
    trade_amount,
    trade_date,
  });
  return `已记录刷单：${row.card_label || mask(row.card_number)} 订单 ${formatMoney(row.order_amount)} 优惠 ${formatMoney(row.discount_amount)} 交易 ${formatMoney(row.trade_amount)}，待结清`;
}

function extractCardLink(text, required = false) {
  const tail = (text.match(/尾号\s*(\d{4})/) || text.match(/后四位\s*(\d{4})/) || [])[1] || "";
  const kind = text.includes("信用卡") ? "credit" : text.includes("银行卡") || text.includes("储蓄卡") ? "bank" : "";
  if (!tail) {
    if (required) throw new Error("请提供信用卡或银行卡后4位");
    return {};
  }
  const card = resolveLinkedCard({ card_last4: tail, card_kind: kind }, null, required);
  return { card_last4: card.last4, card_kind: card.kind, card_id: card.id };
}

function settleOrders(text) {
  const settle_date = extractDate(text) || todayLocal();
  const pending = listCardOrders().filter((row) => !row.settle_date);
  if (!pending.length) throw new Error("没有待结清的刷单");
  settleCardOrders(pending.map((row) => row.id), settle_date);
  return `已于 ${settle_date} 结清 ${pending.length} 笔刷单`;
}

function idleText() {
  const rows = listIdleDeals();
  if (!rows.length) return "还没有闲置处理记录。";
  return [
    "闲置处理：",
    ...rows.map((r) =>
      r.sold
        ? `- ${r.name} 买入 ${formatMoney(r.buy_price)} / 卖出 ${formatMoney(r.sell_price)} · ${r.hold_days} 天 · 盈亏 ${formatMoney(r.profit)} · 年化 ${formatRate(r.annualized)}${r.card_label ? " · " + r.card_label : ""}`
        : `- ${r.name} 买入 ${formatMoney(r.buy_price)} · ${r.buy_date} · 已持有 ${r.hold_days} 天 · 未卖出${r.card_label ? " · " + r.card_label : ""}`
    ),
  ].join("\n");
}

function cardOrderText() {
  const rows = listCardOrders();
  if (!rows.length) return "还没有刷单记录。";
  return [
    "刷单：",
    ...rows.map(
      (r) =>
        `- ${r.card_label || mask(r.card_number)} 订单 ${formatMoney(r.order_amount)} 优惠 ${formatMoney(r.discount_amount)} 交易 ${formatMoney(r.trade_amount)} · ${r.trade_date} · ${r.settle_date ? "已结清 " + r.settle_date : "未结清"}`
    ),
  ].join("\n");
}

function formatRate(value) {
  if (value == null || !Number.isFinite(value)) return "-";
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function extractAmount(text) {
  const wan = text.match(/(\d+(?:\.\d+)?)\s*万/);
  if (wan) return Number(wan[1]) * 10000;
  const labeled = extractLabeledNumber(text, ["金额", "花了", "支出"]);
  if (labeled != null) return labeled;
  const matches = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(?:元|块)?/g)].map((m) => Number(m[1]));
  const filtered = matches.filter((n) => n < 100000000 && String(n).length < 10);
  return filtered.length ? filtered[0] : null;
}

function extractLabeledNumber(text, labels) {
  for (const label of labels) {
    const re = new RegExp(`${label}\\s*[:：]?\\s*(\\d+(?:\\.\\d+)?)`);
    const m = text.match(re);
    if (m) return Number(m[1]);
    const re2 = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${label}`);
    const m2 = text.match(re2);
    if (m2) return Number(m2[1]);
  }
  return null;
}

function extractLastNumber(text) {
  const matches = [...text.matchAll(/(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
  return matches.length ? matches[matches.length - 1] : null;
}

function extractCardNumber(text) {
  const cleaned = text.replace(/(20\d{2})[-\/.年](\d{1,2})/g, " ");
  const tokens = cleaned.match(/\d{12,19}/g) || [];
  if (tokens.length) return tokens[0];
  const tail = text.match(/尾号\s*(\d{4})/);
  if (tail) return tail[1];
  const mid = cleaned.match(/\b\d{8,11}\b/);
  return mid ? mid[0] : "";
}

function extractExpiry(text) {
  const m = text.match(/(20\d{2})[-\/.年](\d{1,2})/) || text.match(/(\d{1,2})[-\/](20\d{2})/);
  if (!m) return "";
  if (m[1].length === 4) return `${m[1]}-${String(m[2]).padStart(2, "0")}`;
  return `${m[2]}-${String(m[1]).padStart(2, "0")}`;
}

function extractDate(text, preferRedeem = false) {
  if (text.includes("今天")) return todayLocal();
  if (text.includes("昨天")) return shiftDay(-1);
  if (text.includes("前天")) return shiftDay(-2);
  const iso = text.match(/(20\d{2})-(\d{1,2})-(\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  const cn = text.match(/(\d{1,2})月(\d{1,2})日/);
  if (cn) {
    const y = new Date().getFullYear();
    return `${y}-${cn[1].padStart(2, "0")}-${cn[2].padStart(2, "0")}`;
  }
  if (preferRedeem) {
    const redeem = text.match(/赎回\s*(20\d{2}-\d{1,2}-\d{1,2})/);
    if (redeem) return extractDate(redeem[1]);
  }
  return "";
}

function shiftDay(delta) {
  const d = new Date();
  d.setDate(d.getDate() + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const BANKS = ["工商银行", "建设银行", "农业银行", "中国银行", "交通银行", "招商银行", "中信银行", "浦发银行", "兴业银行", "民生银行", "光大银行", "平安银行", "邮储银行", "北京银行", "上海银行", "宁波银行", "招商", "工行", "建行", "农行", "中行", "交行", "中信", "浦发", "兴业", "民生", "光大", "平安", "邮储"];
const BANK_ALIAS = {
  招商: "招商银行",
  工行: "工商银行",
  建行: "建设银行",
  农行: "农业银行",
  中行: "中国银行",
  交行: "交通银行",
  中信: "中信银行",
  浦发: "浦发银行",
  兴业: "兴业银行",
  民生: "民生银行",
  光大: "光大银行",
  平安: "平安银行",
  邮储: "邮储银行",
};

function extractBankName(text) {
  const hit = BANKS.find((b) => text.includes(b));
  if (!hit) return "";
  return BANK_ALIAS[hit] || hit;
}

const BROKERS = ["华泰证券", "中信证券", "国泰君安", "海通证券", "广发证券", "招商证券", "银河证券", "中金公司", "东方财富", "中信建投", "国信证券", "申万宏源", "华泰", "中信"];
const BROKER_ALIAS = {
  华泰: "华泰证券",
  中信: "中信证券",
};

function extractBroker(text) {
  const hit = BROKERS.find((b) => text.includes(b));
  if (!hit) return "";
  return BROKER_ALIAS[hit] || hit;
}

function extractAccountNo(text) {
  const m = text.match(/[A-Za-z]?\d{5,16}/);
  return m ? m[0] : "";
}

function extractProductName(text, drop = []) {
  let s = text;
  for (const d of drop) {
    if (d) s = s.replaceAll(d, " ");
  }
  s = s
    .replace(/添加|新增|余额|额度|可用|账单日|还款日|金额|份额|赎回|股票|基金|产品|份/g, " ")
    .replace(/\d+(?:\.\d+)?/g, " ")
    .replace(/[-_/.:：]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

function guessCategory(text) {
  return normalizeCategory(
    ["午饭", "晚饭", "外卖", "吃饭", "打车", "地铁", "机票", "酒店", "学费", "购物"].find((k) => text.includes(k)) || "生活"
  );
}

function mask(card) {
  const s = String(card || "");
  if (s.length <= 4) return s;
  return `****${s.slice(-4)}`;
}
