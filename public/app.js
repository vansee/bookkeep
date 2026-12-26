const state = {
  view: "overview",
  data: null,
  month: currentMonth(),
  year: String(new Date().getFullYear()),
  clawSig: "",
};

const titles = {
  overview: "总览",
  banks: "银行卡",
  credits: "信用卡",
  securities: "证券账户",
  wealth: "银行理财",
  idle: "闲置处理",
  swipe: "信用卡刷单",
  expenses: "日常记账",
  bills: "账单",
  clawbot: "微信入账",
  data: "导入导出",
};

const viewEl = document.getElementById("view");
const toastEl = document.getElementById("toast");
const editor = document.getElementById("editor");
const editorForm = document.getElementById("editor-form");
const editorFields = document.getElementById("editor-fields");
const editorTitle = document.getElementById("editor-title");

document.getElementById("nav").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-view]");
  if (!btn) return;
  state.view = btn.dataset.view;
  document.querySelectorAll("#nav button").forEach((b) => b.classList.toggle("active", b === btn));
  document.getElementById("page-title").textContent = titles[state.view];
  render();
});

document.getElementById("quick-ingest").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = document.getElementById("quick-text");
  const text = input.value.trim();
  if (!text) return;
  const result = await api("/api/ingest", { method: "POST", body: { text, source: "ui" } });
  toast(result.reply, !result.ok);
  input.value = "";
  await load();
});

document.getElementById("editor-cancel").addEventListener("click", () => editor.close());
document.getElementById("editor-save").addEventListener("click", async () => {
  const payload = Object.fromEntries(new FormData(editorForm).entries());
  try {
    await editorForm._save(payload);
    editor.close();
    await load();
    toast("已保存");
  } catch (err) {
    toast(err.message, true);
  }
});

await load();
setInterval(() => {
  if (state.view === "clawbot") load({ quiet: true });
}, 2500);

async function load({ quiet } = {}) {
  state.data = await api(`/api/state?month=${state.month}&year=${state.year}`);
  if (quiet && state.view === "clawbot") {
    const sig = JSON.stringify(state.data.clawbot) + JSON.stringify(state.data.inbox);
    if (sig === state.clawSig) return;
    state.clawSig = sig;
    render();
    return;
  }
  if (!quiet) render();
}

function render() {
  const d = state.data;
  if (!d) return;
  const views = {
    overview: renderOverview,
    banks: renderBanks,
    credits: renderCredits,
    securities: renderSecurities,
    wealth: renderWealth,
    idle: renderIdle,
    swipe: renderSwipe,
    expenses: renderExpenses,
    bills: renderBills,
    clawbot: renderClawbot,
    data: renderData,
  };
  viewEl.innerHTML = views[state.view](d);
  bindView();
}

function renderOverview(d) {
  const o = d.overview;
  const bill = d.monthly;
  return `
    <div class="grid stats">
      ${stat("银行余额", money(o.cash), `${o.bankCount} 张卡`)}
      ${stat("信用卡可用", money(o.creditAvailable), `${o.creditCount} 张卡`)}
      ${stat("本月支出", money(o.monthSpend), mom(o.monthMom))}
      ${stat("理财本金", money(o.wealthAmount), `${o.wealthCount} 笔产品`)}
    </div>
    <div class="grid stats" style="margin-top:16px">
      ${stat("闲置未卖出", String(o.idleOpen || 0), `已实现盈亏 ${money(o.idleProfit)}`)}
      ${stat("未结清刷单", String(o.unsettledOrders || 0), `交易金额 ${money(o.unsettledAmount)}`)}
    </div>
    <div class="split" style="margin-top:16px">
      <article class="card">
        <h3>本月分类</h3>
        ${bars(bill.categories)}
      </article>
      <article class="card">
        <h3>近期待办</h3>
        <p class="muted">还款日临近的信用卡</p>
        ${(o.dueCredits || []).map((c) => `<p>${c.bank} · 每月 ${c.due_day} 日 · 可用 ${money(c.available_credit)}</p>`).join("") || "<p class='muted'>暂无</p>"}
        <p class="muted">即将赎回的理财</p>
        ${(o.upcomingRedeem || []).map((p) => `<p>${p.name} · ${p.redeem_date}</p>`).join("") || "<p class='muted'>暂无</p>"}
      </article>
    </div>
  `;
}

function renderBanks(d) {
  return `
    <div class="toolbar"><button class="solid" data-add="bank">添加银行卡</button></div>
    <article class="card">
      <table>
        <thead><tr><th>开户行</th><th>卡号</th><th>过期月份</th><th>余额</th><th></th></tr></thead>
        <tbody>
          ${d.bankCards.map((c) => `
            <tr>
              <td>${esc(c.bank)}<div class="muted">${esc(c.note || "")}</div></td>
              <td>${mask(c.card_number)}</td>
              <td>${esc(c.expiry_month || "-")}</td>
              <td>${money(c.balance)}</td>
              <td class="row-actions">
                <button class="ghost" data-edit="bank" data-id="${c.id}">编辑</button>
                <button class="ghost" data-del="bank-cards" data-id="${c.id}">删除</button>
              </td>
            </tr>`).join("") || `<tr><td colspan="5" class="muted">还没有银行卡</td></tr>`}
        </tbody>
      </table>
    </article>
  `;
}

function renderCredits(d) {
  return `
    <div class="toolbar"><button class="solid" data-add="credit">添加信用卡</button></div>
    <article class="card">
      <table>
        <thead><tr><th>开户行</th><th>卡号</th><th>过期</th><th>可用额度</th><th>账单日</th><th>还款日</th><th></th></tr></thead>
        <tbody>
          ${d.creditCards.map((c) => `
            <tr>
              <td>${esc(c.bank)}</td>
              <td>${mask(c.card_number)}</td>
              <td>${esc(c.expiry_month || "-")}</td>
              <td>${money(c.available_credit)} <span class="muted">/ ${money(c.credit_limit)}</span></td>
              <td>${c.billing_day || "-"}</td>
              <td>${c.due_day || "-"}</td>
              <td class="row-actions">
                <button class="ghost" data-edit="credit" data-id="${c.id}">编辑</button>
                <button class="ghost" data-del="credit-cards" data-id="${c.id}">删除</button>
              </td>
            </tr>`).join("") || `<tr><td colspan="7" class="muted">还没有信用卡</td></tr>`}
        </tbody>
      </table>
    </article>
  `;
}

function renderSecurities(d) {
  return `
    <div class="toolbar">
      <button class="solid" data-add="sec">添加证券账户</button>
    </div>
    ${d.securities.map((a) => `
      <article class="card" style="margin-bottom:16px">
        <div class="toolbar">
          <strong>${esc(a.broker)}</strong>
          <span class="muted">户号 ${esc(a.account_no)}</span>
          <button class="ghost" data-add="hold" data-account="${a.id}">添加持仓</button>
          <button class="ghost" data-edit="sec" data-id="${a.id}">编辑账户</button>
          <button class="ghost" data-del="securities" data-id="${a.id}">删除账户</button>
        </div>
        <table>
          <thead><tr><th>类型</th><th>名称</th><th>代码</th><th>份额</th><th></th></tr></thead>
          <tbody>
            ${a.holdings.map((h) => `
              <tr>
                <td><span class="pill">${esc(h.kind)}</span></td>
                <td>${esc(h.name)}</td>
                <td>${esc(h.code || "-")}</td>
                <td>${h.shares}</td>
                <td class="row-actions">
                  <button class="ghost" data-edit="hold" data-id="${h.id}">编辑</button>
                  <button class="ghost" data-del="holdings" data-id="${h.id}">删除</button>
                </td>
              </tr>`).join("") || `<tr><td colspan="5" class="muted">暂无持仓</td></tr>`}
          </tbody>
        </table>
      </article>`).join("") || `<article class="card muted">还没有证券账户</article>`}
  `;
}

function renderWealth(d) {
  return `
    <div class="toolbar"><button class="solid" data-add="wealth">添加理财</button></div>
    <article class="card">
      <table>
        <thead><tr><th>银行</th><th>产品</th><th>代码</th><th>份额</th><th>金额</th><th>赎回日期</th><th></th></tr></thead>
        <tbody>
          ${d.wealthProducts.map((p) => `
            <tr>
              <td>${esc(p.bank || "-")}</td>
              <td>${esc(p.name)}</td>
              <td>${esc(p.code || "-")}</td>
              <td>${p.shares}</td>
              <td>${p.amount == null ? "-" : money(p.amount)}</td>
              <td>${esc(p.redeem_date || "-")}</td>
              <td class="row-actions">
                <button class="ghost" data-edit="wealth" data-id="${p.id}">编辑</button>
                <button class="ghost" data-del="wealth" data-id="${p.id}">删除</button>
              </td>
            </tr>`).join("") || `<tr><td colspan="7" class="muted">还没有理财产品</td></tr>`}
        </tbody>
      </table>
    </article>
  `;
}

function renderIdle(d) {
  return `
    <div class="toolbar"><button class="solid" data-add="idle">买入闲置</button></div>
    <article class="card">
      <table>
        <thead><tr><th>商品名称</th><th>关联卡</th><th>买入价格</th><th>买入日期</th><th>处理周期</th><th>卖出价格</th><th>卖出日期</th><th>盈亏</th><th>年化利率</th><th></th></tr></thead>
        <tbody>
          ${(d.idleDeals || []).map((r) => `
            <tr>
              <td>${esc(r.name)}</td>
              <td>${esc(r.card_label || "-")}</td>
              <td>${money(r.buy_price)}</td>
              <td>${esc(r.buy_date)}</td>
              <td>${r.hold_days} 天${r.sold ? "" : " <span class='muted'>持有中</span>"}</td>
              <td>${r.sold ? money(r.sell_price) : "-"}</td>
              <td>${esc(r.sell_date || "-")}</td>
              <td class="${r.profit > 0 ? "down" : r.profit < 0 ? "up" : ""}">${r.sold ? money(r.profit) : "-"}</td>
              <td>${r.sold ? rate(r.annualized) : "-"}</td>
              <td class="row-actions">
                ${r.sold ? "" : `<button class="ghost" data-sell="${r.id}">卖出</button>`}
                <button class="ghost" data-edit="idle" data-id="${r.id}">编辑</button>
                <button class="ghost" data-del="idle-deals" data-id="${r.id}">删除</button>
              </td>
            </tr>`).join("") || `<tr><td colspan="10" class="muted">还没有闲置记录。先登记买入，卖出后再看盈亏和年化利率。</td></tr>`}
        </tbody>
      </table>
    </article>
  `;
}

function renderSwipe(d) {
  const pending = (d.cardOrders || []).filter((r) => !r.settle_date);
  return `
    <div class="toolbar"><button class="solid" data-add="swipe">登记刷单</button></div>
    <article class="card" style="margin-bottom:16px">
      <h3>结清</h3>
      <p class="muted">选择结清日期，勾选要结清的订单。</p>
      <div class="settle-bar">
        <input type="date" id="settle-date" value="${today()}" />
        <button class="solid" id="settle-btn">结清所选订单</button>
      </div>
      <table>
        <thead><tr><th></th><th>关联卡</th><th>订单金额</th><th>优惠金额</th><th>交易金额</th><th>交易日期</th></tr></thead>
        <tbody>
          ${pending.map((r) => `
            <tr>
              <td><input class="check settle-id" type="checkbox" value="${r.id}" /></td>
              <td>${esc(r.card_label || mask(r.card_number))}</td>
              <td>${money(r.order_amount)}</td>
              <td>${money(r.discount_amount)}</td>
              <td>${money(r.trade_amount)}</td>
              <td>${esc(r.trade_date)}</td>
            </tr>`).join("") || `<tr><td colspan="6" class="muted">没有待结清订单</td></tr>`}
        </tbody>
      </table>
    </article>
    <article class="card">
      <h3>全部刷单</h3>
      <table>
        <thead><tr><th>关联卡</th><th>订单金额</th><th>优惠金额</th><th>交易金额</th><th>交易日期</th><th>结清日期</th><th></th></tr></thead>
        <tbody>
          ${(d.cardOrders || []).map((r) => `
            <tr>
              <td>${esc(r.card_label || mask(r.card_number))}</td>
              <td>${money(r.order_amount)}</td>
              <td>${money(r.discount_amount)}</td>
              <td>${money(r.trade_amount)}</td>
              <td>${esc(r.trade_date)}</td>
              <td>${r.settle_date ? esc(r.settle_date) : "<span class='pill'>未结清</span>"}</td>
              <td class="row-actions">
                <button class="ghost" data-edit="swipe" data-id="${r.id}">编辑</button>
                <button class="ghost" data-del="card-orders" data-id="${r.id}">删除</button>
              </td>
            </tr>`).join("") || `<tr><td colspan="7" class="muted">还没有刷单记录</td></tr>`}
        </tbody>
      </table>
    </article>
  `;
}

function renderExpenses(d) {
  const rows = d.expenses.filter((e) => e.occurred_on.startsWith(state.month));
  return `
    <div class="toolbar">
      <input type="month" id="month-pick" value="${state.month}" />
      <button class="solid" data-add="expense">记一笔</button>
    </div>
    <article class="card">
      <table>
        <thead><tr><th>日期</th><th>分类</th><th>金额</th><th>关联卡</th><th>备注</th><th></th></tr></thead>
        <tbody>
          ${rows.map((e) => `
            <tr>
              <td>${esc(e.occurred_on)}</td>
              <td><span class="pill">${esc(e.category)}</span></td>
              <td>${money(e.amount)}</td>
              <td>${esc(e.card_label || e.pay_method || "-")}</td>
              <td>${esc(e.note || "")}</td>
              <td class="row-actions">
                <button class="ghost" data-edit="expense" data-id="${e.id}">编辑</button>
                <button class="ghost" data-del="expenses" data-id="${e.id}">删除</button>
              </td>
            </tr>`).join("") || `<tr><td colspan="6" class="muted">这个月还没有账</td></tr>`}
        </tbody>
      </table>
    </article>
  `;
}

function renderBills(d) {
  const m = d.monthly;
  const y = d.yearly;
  return `
    <div class="toolbar">
      <input type="month" id="month-pick" value="${state.month}" />
      <input type="number" id="year-pick" value="${state.year}" min="2000" max="2100" />
    </div>
    <div class="split">
      <article class="card">
        <h3>${m.month} 月账单</h3>
        <p class="metric">${money(m.total)} <small>环比 ${mom(m.mom)}</small></p>
        <p class="muted">上月 ${money(m.previousTotal)} · ${m.count} 笔</p>
        ${bars(m.categories)}
      </article>
      <article class="card">
        <h3>${y.year} 年账单</h3>
        <p class="metric">${money(y.total)} <small>同比 ${mom(y.yoy)}</small></p>
        <p class="muted">上年 ${money(y.previousTotal)} · ${y.count} 笔</p>
        ${y.months.filter((x) => x.total).map((x) => `<p>${x.month} · ${money(x.total)} · ${x.count} 笔</p>`).join("") || "<p class='muted'>本年暂无支出</p>"}
      </article>
    </div>
  `;
}

function renderClawbot(d) {
  const c = d.clawbot;
  return `
    <div class="split">
      <article class="card">
        <h3>绑定微信 ClawBot</h3>
        <p>${esc(c.login?.message || "")}</p>
        <p class="muted">一个微信号同一时间只能绑定一个 ClawBot。若已绑在其他助手上，需要先解除。</p>
        ${c.login?.qrImage ? `<img class="qr" alt="微信绑定二维码" src="${c.login.qrImage}" />` : ""}
        ${c.login?.needPin ? `<form id="pin-form" class="toolbar"><input name="pin" placeholder="输入手机上的数字" /><button class="solid">提交验证码</button></form>` : ""}
        <div class="actions">
          <button class="solid" id="claw-login">${c.bound ? "重新绑定" : "扫码绑定"}</button>
          ${c.bound ? `<button class="ghost" id="claw-logout">解除绑定</button>` : ""}
        </div>
        <p class="muted">状态：${c.bound ? "已绑定" : "未绑定"} ${c.polling ? "· 正在收消息" : ""}</p>
        <p class="muted">指令执行后，成功或失败结果会回复到微信 ClawBot 对话。</p>
        ${c.lastReplyAt ? `<p class="muted">最近回复：${esc(c.lastReplyAt)}</p>` : ""}
        ${c.lastError ? `<p class="up">${esc(c.lastError)}</p>` : ""}
        <pre class="help">记账 生活 35 午饭 尾号1234
添加银行卡 招商银行 622588881234 2028-12 余额 15000
添加信用卡 中信银行 尾号8899 额度 50000 可用 32000 账单日 5 还款日 23
添加证券 华泰证券 A123456
持仓 华泰 股票 贵州茅台 600519 100
添加理财 招商 朝朝宝 000198 10000份 金额 10000 赎回 2026-06-01
买入闲置 iPhone 3500 2026-12-01
卖出闲置 iPhone 3800 2026-12-20
刷单 尾号8899 订单 1000 优惠 50 交易 950
结清刷单 2026-12-30
本月
今年
资产
帮助</pre>
      </article>
      <article class="card">
        <h3>最近入账消息</h3>
        <div class="inbox">
          ${(d.inbox || []).map((m) => `
            <article>
              <div class="muted">${esc(m.created_at)} · ${esc(m.source)}</div>
              <div>${esc(m.text)}</div>
              <div class="${m.ok ? "down" : "up"}">${esc(m.reply)}</div>
            </article>`).join("") || "<p class='muted'>还没有消息</p>"}
        </div>
      </article>
    </div>
  `;
}

function renderData() {
  return `
    <div class="split">
      <article class="card">
        <h3>导出全部数据</h3>
        <p>导出为 JSON，包含银行卡、信用卡、证券、理财、闲置、刷单和全部流水，方便换电脑后导入。</p>
        <button class="solid" id="export-btn">下载账本备份</button>
      </article>
      <article class="card">
        <h3>导入全部数据</h3>
        <p>导入会替换当前账本。请先导出一份备份。</p>
        <input type="file" id="import-file" accept="application/json" />
      </article>
    </div>
  `;
}

function bindView() {
  viewEl.querySelector("#month-pick")?.addEventListener("change", async (e) => {
    state.month = e.target.value;
    await load();
  });
  viewEl.querySelector("#year-pick")?.addEventListener("change", async (e) => {
    state.year = e.target.value;
    await load();
  });
  viewEl.querySelectorAll("[data-add]").forEach((btn) => {
    btn.addEventListener("click", () => openEditor(btn.dataset.add, null, btn.dataset.account));
  });
  viewEl.querySelectorAll("[data-edit]").forEach((btn) => {
    btn.addEventListener("click", () => openEditor(btn.dataset.edit, btn.dataset.id));
  });
  viewEl.querySelectorAll("[data-sell]").forEach((btn) => {
    btn.addEventListener("click", () => openEditor("idle-sell", btn.dataset.sell));
  });
  viewEl.querySelector("#settle-btn")?.addEventListener("click", async () => {
    const ids = [...viewEl.querySelectorAll(".settle-id:checked")].map((el) => el.value);
    const settle_date = viewEl.querySelector("#settle-date")?.value || today();
    try {
      await api("/api/card-orders/settle", { method: "POST", body: { ids, settle_date } });
      await load();
      toast(`已结清 ${ids.length} 笔订单`);
    } catch (err) {
      toast(err.message, true);
    }
  });
  viewEl.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("确认删除这条记录？")) return;
      await api(`/api/${btn.dataset.del}/${btn.dataset.id}`, { method: "DELETE" });
      await load();
    });
  });
  viewEl.querySelector("#claw-login")?.addEventListener("click", async () => {
    await api("/api/clawbot/login", { method: "POST", body: {} });
    await load();
  });
  viewEl.querySelector("#claw-logout")?.addEventListener("click", async () => {
    await api("/api/clawbot/logout", { method: "POST", body: {} });
    await load();
  });
  viewEl.querySelector("#pin-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pin = new FormData(e.target).get("pin");
    await api("/api/clawbot/pin", { method: "POST", body: { pin } });
    await load();
  });
  viewEl.querySelector("#export-btn")?.addEventListener("click", () => {
    window.location.href = "/api/export";
  });
  viewEl.querySelector("#import-file")?.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!confirm("导入将替换当前全部账本数据，确认继续？")) return;
    const payload = JSON.parse(await file.text());
    await api("/api/import", { method: "POST", body: payload });
    await load();
    toast("导入完成");
  });
}

function openEditor(kind, id, accountId) {
  const d = state.data;
  const configs = {
    bank: {
      title: "银行卡",
      path: "/api/bank-cards",
      row: d.bankCards.find((x) => x.id === id),
      fields: [
        ["bank", "开户行"],
        ["card_number", "卡号"],
        ["expiry_month", "过期月份", "month"],
        ["balance", "余额", "number"],
        ["note", "备注"],
      ],
    },
    credit: {
      title: "信用卡",
      path: "/api/credit-cards",
      row: d.creditCards.find((x) => x.id === id),
      fields: [
        ["bank", "开户行"],
        ["card_number", "卡号"],
        ["expiry_month", "过期月份", "month"],
        ["credit_limit", "总额度", "number"],
        ["available_credit", "可用额度", "number"],
        ["billing_day", "账单日", "number"],
        ["due_day", "还款日", "number"],
        ["note", "备注"],
      ],
    },
    sec: {
      title: "证券账户",
      path: "/api/securities",
      row: d.securities.find((x) => x.id === id),
      fields: [
        ["broker", "券商"],
        ["account_no", "户号"],
        ["note", "备注"],
      ],
    },
    hold: {
      title: "持仓",
      path: "/api/holdings",
      row: d.securities.flatMap((a) => a.holdings).find((x) => x.id === id),
      fields: [
        ["account_id", "证券账户", "select-account"],
        ["kind", "类型", "select-kind"],
        ["name", "名称"],
        ["code", "代码"],
        ["shares", "份额", "number"],
        ["cost", "成本", "number"],
      ],
    },
    wealth: {
      title: "理财产品",
      path: "/api/wealth",
      row: d.wealthProducts.find((x) => x.id === id),
      fields: [
        ["bank_card_id", "所属银行卡", "select-bank"],
        ["bank", "银行"],
        ["name", "产品名称"],
        ["code", "代码"],
        ["shares", "份额", "number"],
        ["amount", "金额", "number"],
        ["redeem_date", "赎回日期", "date"],
        ["note", "备注"],
      ],
    },
    expense: {
      title: "记账",
      path: "/api/expenses",
      row: d.expenses.find((x) => x.id === id),
      fields: [
        ["occurred_on", "日期", "date"],
        ["category", "分类", "select-cat"],
        ["amount", "金额", "number"],
        ["card_kind", "卡类型", "select-card-kind"],
        ["card_last4", "卡号后4位", "last4"],
        ["note", "备注"],
      ],
    },
    idle: {
      title: "闲置买入",
      path: "/api/idle-deals",
      row: (d.idleDeals || []).find((x) => x.id === id),
      fields: [
        ["name", "商品名称"],
        ["buy_price", "买入价格", "number"],
        ["buy_date", "买入日期", "date"],
        ["card_kind", "卡类型", "select-card-kind"],
        ["card_last4", "卡号后4位", "last4"],
        ["note", "备注"],
      ],
    },
    "idle-sell": {
      title: "闲置卖出",
      path: "/api/idle-deals/sell",
      row: (d.idleDeals || []).find((x) => x.id === id),
      fields: [
        ["sell_price", "卖出价格", "number"],
        ["sell_date", "卖出日期", "date"],
      ],
    },
    swipe: {
      title: "刷单",
      path: "/api/card-orders",
      row: (d.cardOrders || []).find((x) => x.id === id),
      fields: [
        ["card_kind", "卡类型", "select-card-kind"],
        ["card_last4", "卡号后4位", "last4"],
        ["order_amount", "订单金额", "number"],
        ["discount_amount", "优惠金额", "number"],
        ["trade_amount", "交易金额", "number"],
        ["trade_date", "交易日期", "date"],
        ["note", "备注"],
      ],
    },
  };
  const cfg = configs[kind];
  editorTitle.textContent = kind === "idle-sell" ? "闲置卖出" : (id ? "编辑" : "添加") + cfg.title;
  editorFields.innerHTML = cfg.fields.map(([name, label, type]) => fieldHtml(name, label, type, cfg.row, accountId)).join("");
  editorForm._save = async (payload) => {
    if (cfg.row?.id) payload.id = cfg.row.id;
    if (kind === "idle-sell" && cfg.row?.name) payload.name = cfg.row.name;
    await api(cfg.path, { method: "POST", body: payload });
  };
  editor.showModal();
}

function fieldHtml(name, label, type, row, accountId) {
  const dateDefaults = ["occurred_on", "buy_date", "sell_date", "trade_date"];
  const value = row?.[name] ?? (name === "account_id" ? accountId || "" : dateDefaults.includes(name) ? today() : "");
  if (type === "select-cat") {
    return `<label>${label}<select name="${name}">${state.data.categories.map((c) => `<option ${c === value ? "selected" : ""}>${c}</option>`).join("")}</select></label>`;
  }
  if (type === "select-kind") {
    return `<label>${label}<select name="${name}">${["股票", "基金", "债券", "产品"].map((c) => `<option ${c === value ? "selected" : ""}>${c}</option>`).join("")}</select></label>`;
  }
  if (type === "select-account") {
    return `<label>${label}<select name="${name}">${state.data.securities.map((a) => `<option value="${a.id}" ${a.id === value ? "selected" : ""}>${esc(a.broker)} ${esc(a.account_no)}</option>`).join("")}</select></label>`;
  }
  if (type === "select-bank") {
    return `<label>${label}<select name="${name}"><option value="">不指定</option>${state.data.bankCards.map((a) => `<option value="${a.id}" ${a.id === value ? "selected" : ""}>${esc(a.bank)} ${mask(a.card_number)}</option>`).join("")}</select></label>`;
  }
  if (type === "select-credit") {
    return `<label>${label}<select name="${name}"><option value="">手动填写卡号</option>${state.data.creditCards.map((a) => `<option value="${a.id}" ${a.id === value ? "selected" : ""}>${esc(a.bank)} ${mask(a.card_number)}</option>`).join("")}</select></label>`;
  }
  if (type === "select-card-kind") {
    const current = value || "";
    return `<label>${label}<select name="${name}">
      <option value="" ${current === "" ? "selected" : ""}>自动识别</option>
      <option value="bank" ${current === "bank" ? "selected" : ""}>银行卡</option>
      <option value="credit" ${current === "credit" ? "selected" : ""}>信用卡</option>
    </select></label>`;
  }
  if (type === "last4") {
    return `<label>${label}<input name="${name}" type="text" inputmode="numeric" maxlength="4" placeholder="例如 8899" value="${esc(value ?? "")}" /></label>`;
  }
  return `<label>${label}<input name="${name}" type="${type || "text"}" value="${esc(value ?? "")}" /></label>`;
}

async function api(url, { method = "GET", body } = {}) {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "请求失败");
  return data;
}

function toast(text, bad = false) {
  toastEl.hidden = false;
  toastEl.textContent = text;
  toastEl.classList.toggle("bad", bad);
  clearTimeout(toastEl._t);
  toastEl._t = setTimeout(() => { toastEl.hidden = true; }, 3200);
}

function stat(label, value, extra) {
  return `<article class="card"><h3>${label}</h3><div class="metric">${value}</div><p class="muted">${extra}</p></article>`;
}

function bars(categories) {
  const max = Math.max(1, ...categories.map((c) => c.amount));
  return `<div class="bars">${categories.map((c) => `
    <div class="bar"><span>${c.name}</span><div class="track"><span style="width:${(c.amount / max) * 100}%"></span></div><span>${money(c.amount)}</span></div>
  `).join("")}</div>`;
}

function money(n) {
  return Number(n || 0).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function mom(n) {
  const v = Number(n || 0);
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
}
function rate(n) {
  if (n == null || !Number.isFinite(Number(n))) return "-";
  const v = Number(n);
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}
function mask(card) {
  const s = String(card || "");
  return s.length <= 4 ? s : `****${s.slice(-4)}`;
}
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}
function currentMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
