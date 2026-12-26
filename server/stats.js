import { CATEGORIES, listBankCards, listCardOrders, listCreditCards, listExpenses, listIdleDeals, listSecurities, listWealth } from "./db.js";

export function monthKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function shiftMonth(month, delta) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return monthKey(d);
}

export function yearKey(date = new Date()) {
  return String(date.getFullYear());
}

function sum(rows) {
  return rows.reduce((acc, row) => acc + Number(row.amount || 0), 0);
}

function byCategory(rows) {
  const map = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
  for (const row of rows) {
    const key = CATEGORIES.includes(row.category) ? row.category : "其他";
    map[key] += Number(row.amount || 0);
  }
  return map;
}

function mom(current, previous) {
  if (!previous) return current ? 100 : 0;
  return ((current - previous) / previous) * 100;
}

export function monthlyBill(month = monthKey()) {
  const current = listExpenses({ month });
  const prevMonth = shiftMonth(month, -1);
  const previous = listExpenses({ month: prevMonth });
  const currentTotal = sum(current);
  const previousTotal = sum(previous);
  const currentCats = byCategory(current);
  const previousCats = byCategory(previous);
  const days = {};
  for (const row of current) {
    days[row.occurred_on] = (days[row.occurred_on] || 0) + Number(row.amount || 0);
  }
  return {
    month,
    prevMonth,
    total: currentTotal,
    previousTotal,
    mom: mom(currentTotal, previousTotal),
    count: current.length,
    categories: CATEGORIES.map((name) => ({
      name,
      amount: currentCats[name],
      previous: previousCats[name],
      mom: mom(currentCats[name], previousCats[name]),
    })),
    days: Object.entries(days)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, amount]) => ({ date, amount })),
    items: current,
  };
}

export function yearlyBill(year = yearKey()) {
  const items = listExpenses({ year });
  const months = [];
  for (let m = 1; m <= 12; m += 1) {
    const key = `${year}-${String(m).padStart(2, "0")}`;
    const rows = items.filter((row) => row.occurred_on.startsWith(key));
    months.push({
      month: key,
      total: sum(rows),
      count: rows.length,
      categories: byCategory(rows),
    });
  }
  const prevYear = String(Number(year) - 1);
  const prevItems = listExpenses({ year: prevYear });
  return {
    year,
    prevYear,
    total: sum(items),
    previousTotal: sum(prevItems),
    yoy: mom(sum(items), sum(prevItems)),
    count: items.length,
    categories: CATEGORIES.map((name) => ({
      name,
      amount: byCategory(items)[name],
    })),
    months,
    items,
  };
}

export function overview(month = monthKey()) {
  const banks = listBankCards();
  const credits = listCreditCards();
  const securities = listSecurities();
  const wealth = listWealth();
  const idle = listIdleDeals();
  const orders = listCardOrders();
  const bill = monthlyBill(month);
  const cash = banks.reduce((acc, c) => acc + Number(c.balance || 0), 0);
  const creditAvailable = credits.reduce((acc, c) => acc + Number(c.available_credit || 0), 0);
  const wealthAmount = wealth.reduce((acc, p) => acc + Number(p.amount || 0), 0);
  const holdingCount = securities.reduce((acc, a) => acc + a.holdings.length, 0);
  return {
    month,
    cash,
    creditAvailable,
    wealthAmount,
    bankCount: banks.length,
    creditCount: credits.length,
    securitiesCount: securities.length,
    holdingCount,
    wealthCount: wealth.length,
    idleOpen: idle.filter((x) => !x.sold).length,
    idleProfit: idle.filter((x) => x.sold).reduce((acc, x) => acc + Number(x.profit || 0), 0),
    unsettledOrders: orders.filter((x) => !x.settle_date).length,
    unsettledAmount: orders.filter((x) => !x.settle_date).reduce((acc, x) => acc + Number(x.trade_amount || 0), 0),
    monthSpend: bill.total,
    monthMom: bill.mom,
    upcomingRedeem: wealth.filter((p) => p.redeem_date).slice(0, 5),
    dueCredits: credits
      .filter((c) => c.due_day)
      .sort((a, b) => a.due_day - b.due_day)
      .slice(0, 5),
  };
}

export function formatMoney(n) {
  return Number(n || 0).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function monthlyBillText(month = monthKey()) {
  const bill = monthlyBill(month);
  const lines = [
    `${bill.month} 月账单`,
    `支出合计 ${formatMoney(bill.total)} 元，共 ${bill.count} 笔`,
    `上月 ${formatMoney(bill.previousTotal)} 元，环比 ${bill.mom >= 0 ? "+" : ""}${bill.mom.toFixed(1)}%`,
    "分类：",
    ...bill.categories
      .filter((c) => c.amount || c.previous)
      .map((c) => `- ${c.name} ${formatMoney(c.amount)} 元（环比 ${c.mom >= 0 ? "+" : ""}${c.mom.toFixed(1)}%）`),
  ];
  return lines.join("\n");
}

export function yearlyBillText(year = yearKey()) {
  const bill = yearlyBill(year);
  const lines = [
    `${bill.year} 年账单`,
    `支出合计 ${formatMoney(bill.total)} 元，共 ${bill.count} 笔`,
    `上年 ${formatMoney(bill.previousTotal)} 元，同比 ${bill.yoy >= 0 ? "+" : ""}${bill.yoy.toFixed(1)}%`,
    "分月：",
    ...bill.months.filter((m) => m.total).map((m) => `- ${m.month} ${formatMoney(m.total)} 元 / ${m.count} 笔`),
    "分类：",
    ...bill.categories.filter((c) => c.amount).map((c) => `- ${c.name} ${formatMoney(c.amount)} 元`),
  ];
  return lines.join("\n");
}
