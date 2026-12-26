import fs from "node:fs";
import path from "node:path";
import QRCode from "qrcode";
import { DATA_DIR } from "./db.js";
import { handleCommand } from "./commands.js";

const CRED_PATH = path.join(DATA_DIR, "clawbot.json");
const DEFAULT_BASE = "https://ilinkai.weixin.qq.com";
const CHANNEL_VERSION = "2.4.8";
const CLIENT_VERSION = "132104";
const BOT_AGENT = "Bookkeep/1.0.0";

const state = {
  login: {
    phase: "idle",
    qrcode: "",
    qrImage: "",
    qrContent: "",
    message: "尚未绑定微信 ClawBot",
    needPin: false,
  },
  creds: loadCreds(),
  polling: false,
  lastError: "",
  lastMessageAt: "",
  abort: null,
};

let pollLoop = null;
let loginLoop = null;

export function getClawbotStatus() {
  return {
    bound: Boolean(state.creds?.botToken),
    accountId: state.creds?.accountId || "",
    userId: state.creds?.userId || "",
    polling: state.polling,
    lastError: state.lastError,
    lastMessageAt: state.lastMessageAt,
    login: { ...state.login, qrcode: undefined },
  };
}

export async function startLogin() {
  stopLoginLoop();
  state.login = {
    phase: "fetching",
    qrcode: "",
    qrImage: "",
    qrContent: "",
    message: "正在获取绑定二维码…",
    needPin: false,
  };
  await refreshQr();
  loginLoop = pollLogin();
  return getClawbotStatus();
}

export function submitPin(pin) {
  state.login.pendingPin = String(pin || "").trim();
  state.login.message = "已提交验证码，等待确认…";
  return getClawbotStatus();
}

export async function logoutClawbot() {
  stopPolling();
  stopLoginLoop();
  if (state.creds?.botToken) {
    try {
      await botPost("/ilink/bot/msg/notifystop", {});
    } catch {
      // ignore
    }
  }
  state.creds = null;
  saveCreds(null);
  state.login = {
    phase: "idle",
    qrcode: "",
    qrImage: "",
    qrContent: "",
    message: "已解除绑定",
    needPin: false,
  };
  return getClawbotStatus();
}

export async function resumeIfBound() {
  if (state.creds?.botToken) startPolling();
}

function loadCreds() {
  try {
    return JSON.parse(fs.readFileSync(CRED_PATH, "utf8"));
  } catch {
    return null;
  }
}

function saveCreds(creds) {
  if (!creds) {
    if (fs.existsSync(CRED_PATH)) fs.unlinkSync(CRED_PATH);
    return;
  }
  fs.writeFileSync(CRED_PATH, JSON.stringify(creds, null, 2), { mode: 0o600 });
}

async function refreshQr() {
  const data = await ilinkPost(`${DEFAULT_BASE}/ilink/bot/get_bot_qrcode?bot_type=3`, {
    local_token_list: state.creds?.botToken ? [state.creds.botToken] : [],
  }, { auth: false });
  const qrcode = data.qrcode;
  const content = data.qrcode_img_content || data.qrcode;
  if (!qrcode || !content) throw new Error("未能获取微信绑定二维码");
  state.login.qrcode = qrcode;
  state.login.qrContent = content;
  state.login.qrImage = await QRCode.toDataURL(content, { margin: 1, width: 280 });
  state.login.phase = "waiting";
  state.login.message = "请用微信扫码，并确认绑定 ClawBot";
  state.login.needPin = false;
  state.login.pollHost = DEFAULT_BASE;
}

async function pollLogin() {
  let refreshCount = 1;
  while (state.login.phase === "waiting" || state.login.phase === "scanned" || state.login.phase === "pin") {
    try {
      const host = state.login.pollHost || DEFAULT_BASE;
      let url = `${host}/ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(state.login.qrcode)}`;
      if (state.login.pendingPin) {
        url += `&verify_code=${encodeURIComponent(state.login.pendingPin)}`;
      }
      const data = await ilinkGet(url);
      const status = String(data.status || "wait");
      if (status.includes("need_verifycode")) {
        state.login.phase = "pin";
        state.login.needPin = true;
        state.login.message = "手机上显示了数字，请在下方输入";
        state.login.pendingPin = "";
      } else if (status === "scaned") {
        state.login.phase = "scanned";
        state.login.needPin = false;
        state.login.pendingPin = "";
        state.login.message = "已扫码，请在手机上确认";
      } else if (status === "scaned_but_redirect" && data.redirect_host) {
        state.login.pollHost = data.redirect_host.startsWith("http")
          ? data.redirect_host
          : `https://${data.redirect_host}`;
      } else if (status === "confirmed") {
        state.creds = {
          botToken: data.bot_token,
          accountId: data.ilink_bot_id,
          userId: data.ilink_user_id,
          baseUrl: data.baseurl || DEFAULT_BASE,
          updatesBuf: "",
        };
        saveCreds(state.creds);
        state.login.phase = "bound";
        state.login.qrImage = "";
        state.login.message = "微信 ClawBot 已绑定";
        startPolling();
        return;
      } else if (status === "expired" || status === "verify_code_blocked") {
        refreshCount += 1;
        if (refreshCount > 3) {
          state.login.phase = "error";
          state.login.message = "二维码多次失效，请重新开始绑定";
          return;
        }
        await refreshQr();
      } else if (status === "binded_redirect") {
        state.login.phase = "error";
        state.login.message = "该微信已绑定其他 ClawBot。请先在原应用解除绑定后再扫码。";
        return;
      }
    } catch (err) {
      state.login.message = `等待扫码中（${err.message}）`;
    }
    await sleep(1200);
  }
}

function startPolling() {
  if (pollLoop) return;
  state.polling = true;
  state.abort = new AbortController();
  pollLoop = runPoll().finally(() => {
    pollLoop = null;
    state.polling = false;
  });
}

function stopPolling() {
  state.abort?.abort();
  state.polling = false;
}

function stopLoginLoop() {
  if (state.login.phase === "waiting" || state.login.phase === "scanned" || state.login.phase === "pin") {
    state.login.phase = "idle";
  }
}

async function runPoll() {
  try {
    await botPost("/ilink/bot/msg/notifystart", {});
  } catch (err) {
    state.lastError = err.message;
  }
  while (state.creds?.botToken && !state.abort?.signal.aborted) {
    try {
      const data = await botPost(
        "/ilink/bot/getupdates",
        { get_updates_buf: state.creds.updatesBuf || "" },
        { timeoutMs: 40000 }
      );
      if (data.errcode === -14 || data.ret === -14) {
        state.lastError = "微信会话已过期，请重新扫码绑定";
        await logoutClawbot();
        return;
      }
      if (data.get_updates_buf) {
        state.creds.updatesBuf = data.get_updates_buf;
        saveCreds(state.creds);
      }
      for (const msg of data.msgs || []) {
        await onIncoming(msg);
      }
      state.lastError = "";
    } catch (err) {
      if (state.abort?.signal.aborted) return;
      state.lastError = err.message;
      await sleep(2500);
    }
  }
}

async function onIncoming(msg) {
  const text = extractText(msg);
  if (!text) return;
  if (state.creds.userId && msg.from_user_id && msg.from_user_id !== state.creds.userId) {
    return;
  }
  state.lastMessageAt = new Date().toISOString();
  const result = handleCommand(text, "clawbot");
  try {
    await sendText(msg.from_user_id, result.reply, msg.context_token);
  } catch (err) {
    state.lastError = `回复失败：${err.message}`;
  }
}

async function sendText(to, text, contextToken) {
  await botPost("/ilink/bot/sendmessage", {
    msg: {
      from_user_id: "",
      to_user_id: to,
      client_id: `bookkeep-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      message_type: 2,
      message_state: 2,
      context_token: contextToken || "",
      item_list: [{ type: 1, text_item: { text } }],
    },
  });
}

function extractText(msg) {
  const items = msg.item_list || [];
  return items
    .map((item) => item?.text_item?.text || item?.text || "")
    .filter(Boolean)
    .join("\n")
    .trim();
}

async function botPost(pathname, body, opts = {}) {
  const base = (state.creds?.baseUrl || DEFAULT_BASE).replace(/\/$/, "");
  return ilinkPost(`${base}${pathname}`, body, { auth: true, ...opts });
}

async function ilinkPost(url, body, { auth = false, timeoutMs = 20000 } = {}) {
  const payload = {
    ...body,
    base_info: body.base_info || { channel_version: CHANNEL_VERSION, bot_agent: BOT_AGENT },
  };
  if (!auth) delete payload.base_info;
  const headers = commonHeaders(auth);
  if (!auth) {
    headers.AuthorizationType = "ilink_bot_token";
    headers["X-WECHAT-UIN"] = wechatUin();
  }
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(auth ? payload : body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await readJson(res);
  if (!res.ok) throw new Error(data.errmsg || `HTTP ${res.status}`);
  if (auth && data.ret != null && data.ret !== 0 && data.ret !== -14) {
    throw new Error(data.errmsg || `业务错误 ${data.ret}`);
  }
  return data;
}

async function ilinkGet(url) {
  const res = await fetch(url, {
    method: "GET",
    headers: {
      "iLink-App-Id": "bot",
      "iLink-App-ClientVersion": CLIENT_VERSION,
    },
    signal: AbortSignal.timeout(40000),
  });
  return readJson(res);
}

function commonHeaders(auth) {
  const headers = {
    "Content-Type": "application/json",
    AuthorizationType: "ilink_bot_token",
    "X-WECHAT-UIN": wechatUin(),
    "iLink-App-Id": "bot",
    "iLink-App-ClientVersion": CLIENT_VERSION,
  };
  if (auth && state.creds?.botToken) {
    headers.Authorization = `Bearer ${state.creds.botToken}`;
  }
  return headers;
}

function wechatUin() {
  const n = Math.floor(Math.random() * 0xffffffff);
  return Buffer.from(String(n), "utf8").toString("base64");
}

async function readJson(res) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(text.slice(0, 120) || `HTTP ${res.status}`);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
