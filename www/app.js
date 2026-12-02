/* =====================================================================
   LoveSpace · V3.0 完整全栈客户端（Web + Capacitor 原生安卓 APK 双栖）
   - 双人私有鉴权 · WebSocket 实时同步 · 三人专属小窝群聊（含 @小管家 工具执行）
   - 私密相册与日记配图上传 · 时光胶囊服务端锁 · 恋爱月刊 · 原生安卓状态栏通知
   ===================================================================== */

const APP_CLIENT_SECRET = "replace_with_your_random_client_secret";
const APP_VERSION_CODE = 50;
const APP_VERSION_NAME = "5.0.0";
const TOKEN_KEY = "lovespace_auth_token_v3";
const ROLE_KEY = "lovespace_auth_role_v3";
const CACHE_STATE_KEY = "lovespace_cached_state_v3";
const CUSTOM_SERVER_KEY = "lovespace_custom_server_v3";
const DEVICE_ID_KEY = "lovespace_device_id_v3";
const SFX_KEY = "lovespace_sfx_enabled_v3";
const SEASON_KEY = "lovespace_season_v3";
const CHAT_BG_KEY = "lovespace_chat_bg_v3";

const DIARY_REACTIONS = [
  { key: "hug", e: "🤍", t: "抱抱" },
  { key: "kiss", e: "💋", t: "亲亲" },
  { key: "snuggle", e: "🫶", t: "贴贴" },
  { key: "pat", e: "🥰", t: "摸摸头" },
  { key: "praise", e: "✨", t: "夸夸" }
];

const CHAT_EMOJIS = [
  "🥰","😘","😍","🥺","😭","😤","🤭","😴","🤗",
  "💗","🤍","🫶","💋","🌸","✨","🌙","☀️","🧸",
  "🍓","🍰","🧋","🍲","🍜","🍦","🎁","💌","🎉",
  "🐱","🐰","🐸","🌹","💐","🔥","👌","🙌","💤"
];

// 6 栏导航温暖中音阶（手机扬声器全频段清晰发声）
const TAB_NOTES = {
  home: 392.00,     // G4 Sol
  chat: 440.00,     // A4 La
  diary: 493.88,    // B4 Si
  calendar: 523.25, // C5 Do
  album: 587.33,    // D5 Re
  us: 659.25        // E5 Mi
};

let sfxEnabled = localStorage.getItem(SFX_KEY) !== "0";
let audioCtx = null;
let lastSfxTs = 0;

function ensureAudioCtx() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

// 首次轻触立即唤醒音频上下文，防止前几次点击无声
["pointerdown", "touchstart"].forEach((ev) => {
  window.addEventListener(ev, () => {
    if (sfxEnabled) ensureAudioCtx();
  }, { once: true, passive: true });
});

function playTabNote(tab) {
  if (!sfxEnabled) return;
  try {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    lastSfxTs = Date.now();
    const now = ctx.currentTime + 0.005;
    const freq = TAB_NOTES[tab] || 440;

    // 主音（柔和正弦波）+ 轻盈八度泛音，确保每个导航键清脆可闻
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();
    osc1.type = "sine";
    osc2.type = "triangle";
    osc1.frequency.setValueAtTime(freq, now);
    osc2.frequency.setValueAtTime(freq * 1.5, now);

    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.22, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.13, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    osc1.connect(gain);
    osc2.connect(g2);
    g2.connect(gain);
    gain.connect(ctx.destination);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.26);
    osc2.stop(now + 0.26);
  } catch (_) {}
}

function playSfx(kind = "tap") {
  if (!sfxEnabled) return;
  try {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    const nowMs = Date.now();
    if (kind === "tap" && nowMs - lastSfxTs < 45) return;
    lastSfxTs = nowMs;
    const now = ctx.currentTime + 0.004;

    const tone = (freq, start, dur, vol = 0.09, endFreq = null, type = "sine") => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, start + dur);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(vol, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    };

    if (kind === "tap") {
      tone(520, now, 0.06, 0.075, 640, "sine");
    } else if (kind === "pop") {
      tone(400, now, 0.095, 0.10, 740, "sine");
    } else if (kind === "chime") {
      tone(523.25, now, 0.15, 0.09);
      tone(659.25, now + 0.07, 0.17, 0.09);
      tone(783.99, now + 0.14, 0.24, 0.095);
    } else if (kind === "notify") {
      tone(659.25, now, 0.14, 0.09);
      tone(880, now + 0.11, 0.22, 0.09);
    }
  } catch (_) {}
}

function getDeviceId() {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}
const DEVICE_ID = getDeviceId();

// 部署完成后将自动填入实时隧道地址，同时保留国内直连 IP 自动择优
const BUILTIN_TUNNEL_URL = "http://localhost:18808";
const BUILTIN_DIRECT_URL = "http://localhost:18808";

const Cap = window.Capacitor;
const IS_NATIVE = Boolean(Cap?.isNativePlatform?.());
if (IS_NATIVE) document.documentElement.classList.add("is-native");

const START = new Date(2025, 0, 1);
const DAY = 86400000;
const WEEK = ["日", "一", "二", "三", "四", "五", "六"];

const MOODS = {
  happy:   { e: "🌤️", t: "开心",   bg: "#fdf3df", ink: "#9c7128" },
  sweet:   { e: "🍓", t: "甜甜的", bg: "#fde8ec", ink: "#b05a68" },
  clingy:  { e: "🧸", t: "想贴贴", bg: "#f6e8e0", ink: "#93644c" },
  full:    { e: "🍰", t: "吃饱饱", bg: "#fbeee2", ink: "#a8683f" },
  calm:    { e: "🍵", t: "平静",   bg: "#e6f0ea", ink: "#4a7560" },
  tired:   { e: "🫧", t: "有点累", bg: "#e9edf5", ink: "#56668a" },
  wronged: { e: "🌧️", t: "委屈",   bg: "#ebe8f3", ink: "#665f86" },
  grumpy:  { e: "🔥", t: "小生气", bg: "#fbe6e0", ink: "#ad513c" }
};

const STATUS_PRESETS = [
  { mood: "happy",   text: "今天也是元气满满" },
  { mood: "sweet",   text: "满脑子都是你" },
  { mood: "clingy",  text: "软绵绵想贴贴" },
  { mood: "full",    text: "刚吃饱，很幸福" },
  { mood: "calm",    text: "在认真忙事情" },
  { mood: "tired",   text: "电量告急要抱抱" },
  { mood: "wronged", text: "有点委屈，求哄" },
  { mood: "grumpy",  text: "哼，快来哄我" }
];

const FOODS = [
  ["🍲", "番茄牛肉小火锅"], ["🍣", "回转寿司吃到撑"], ["🥩", "炭火烤肉配冷面"],
  ["🍰", "草莓舒芙蕾下午茶"], ["🍜", "鲜虾云吞面"], ["🌶️", "香辣川菜配冰粉"],
  ["🍕", "芝士披萨和奶油蘑菇汤"], ["🥟", "一起包饺子"], ["🍢", "路边关东煮散步"]
];

const DATE_IDEAS = [
  "去超市各选三样对方没吃过的零食，回家开盲盒电影夜 🍿",
  "傍晚一起去江边/海边散步，比赛谁先拍到最好看的晚霞 🌅",
  "找一家安静的独立书店，互相挑一本想送给对方的书 📚",
  "去手工坊一起捏陶土杯子，刻上对方的名字缩写 🏺",
  "买一束鲜花回家，两个人分工做一顿丰盛的烛光晚餐 🕯️",
  "去电玩城抓娃娃，抓到的第一只娃娃必须放在床头 🧸",
  "穿情侣色系出门逛公园，互相给对方拍一组胶片感写真 📸",
  "雨天或晚上在家一起拼一幅 500 块拼图，边拼边听老歌 🧩",
  "去游乐园坐一次夜景摩天轮，在最高点悄悄许个愿 🎡",
  "打卡一家评分超高的小众甜品店，点两份不同的互相喂 🍰",
  "找一家私人影院看一部彼此都没看过的老电影 🎬",
  "去花鸟市场挑一盆共同养护的小绿植，给它起个可爱名字 🌿",
  "去夜市从街头吃到街尾，每样只买一份分着尝鲜 🍢",
  "周日睡到自然醒，一起去吃一顿慢悠悠的早午餐 ☕",
  "一起逛家居店，幻想以后我们的小家要摆成什么样子 🏡",
  "找一个视野开阔的天台或公园长椅，带两杯热奶茶吹风聊天 🧋"
];

const TRUTH_QUESTIONS = [
  "最近一次偷偷觉得「有你真好」，是在哪个瞬间？",
  "如果能瞬间穿越回我们相爱以来的某一天，你想回到哪一天？",
  "你觉得我身上最让你觉得可爱、但你自己很少说出口的小细节是什么？",
  "今天有没有哪件事让你有点小累或小委屈，想被我抱抱哄一哄？",
  "如果下个月突然多出一周带薪假期，你最想拉着我去哪座城市？",
  "我们一起吃过的所有饭里，你印象最深的是哪一顿？",
  "你觉得我穿什么风格的衣服或者做什么表情时最让你心动？",
  "在未来的小家里，你最想留出一个什么样的专属角落？",
  "有没有哪句话你一直想听我对你说，但还没听到过？",
  "如果明天我们互换身体一天，你最想用我的身体做什么？",
  "你觉得我们两个最像、或者最互补的地方是什么？",
  "最近有没有一个小小的心愿，希望我能悄悄帮你实现？",
  "如果给我们的这段恋爱拍一部电影，你觉得片名应该叫什么？",
  "每次我们闹小别扭的时候，你其实最希望我怎么做就能立刻哄好你？",
  "闭上眼睛想一想，十年后的某个周末早晨，我们正在干什么？",
  "用三个词形容此刻躺在被窝里（或正在看手机）的我们吧～"
];

/* ---------------- DOM & 日期小工具 ---------------- */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icon = (id, cls = "ic") => `<svg class="${cls}"><use href="#${id}"/></svg>`;
const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const today = () => midnight(new Date());
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dotDate = (d) => `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
const parseYmd = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const dayNo = (d = new Date()) => Math.round((midnight(d) - START) / DAY) + 1;
const dateOfDay = (n) => new Date(START.getFullYear(), START.getMonth(), START.getDate() + n - 1);
const diffDays = (a, b) => Math.round((midnight(a) - midnight(b)) / DAY);

/* ---------------- 运行时状态 ---------------- */
let activeServerUrl = "";
let authToken = localStorage.getItem(TOKEN_KEY) || "";
let currentRole = localStorage.getItem(ROLE_KEY) || "me";
let activeTab = "home";
let appActive = true;
let ws = null;
let wsReconnectTimer = null;
let partnerTypingTimer = null;
let butlerTyping = false;
let partnerTyping = false;

let state = loadCachedState();
let diaryFilter = "all";
let calY, calM, calSel = null;
let pickDiaryMood = "happy";
let pickStatusIdx = 1;
let pendingDiaryPhoto = null;
let pendingAlbumPhoto = null;
let pendingAvatarPhoto = null;
let editingDiaryId = null;
let removeDiaryPhotoFlag = false;
let currentLightboxPhotoId = null;
let currentReaderMag = null;
let selectedPainLevel = 1;
let wishesExpanded = false;
let latestUpdateInfo = null;
let albumFilter = "全部";
let uploadPhotoCat = "日常";
let editPhotoCat = "日常";
let lastSyncedBattery = -1;
let lastSyncedCharging = null;

function defaultFallbackState() {
  return {
    serverToday: ymd(today()),
    daysTogether: dayNo(),
    mediaToken: "",
    onlineRoles: [],
    missToday: 18,
    users: {
      me: { role: "me", nick: "伴侣A", avatar: null, mood: "sweet", text: "满脑子都是伴侣B", battery: 88, theme: "sakura" },
      partner: { role: "partner", nick: "伴侣B", avatar: "/builtin-photos/avatar-partner.svg", mood: "clingy", text: "软绵绵想贴贴", battery: 76, theme: "sakura" }
    },
    notes: [],
    diaries: [],
    events: [],
    photos: [
      { id: 1, src: "/builtin-photos/cover-hero.svg", title: "樱花里的我们", story: "", date: "古风 · 封面" },
      { id: 2, src: "/builtin-photos/avatar-partner.svg", title: "示例照片 · 日常心动", story: "", date: "日常心动" },
      { id: 3, src: "/builtin-photos/cover-footprint.svg", title: "示例照片 · 夜景", story: "", date: "示例分类" },
      { id: 4, src: "/builtin-photos/cover-sunset.svg", title: "示例照片 · 双人打卡", story: "", date: "学院 · 封面" },
      { id: 5, src: "/builtin-photos/cover-funbox.svg", title: "示例照片 · 纪念", story: "", date: "示例分类" }
    ],
    wishes: [],
    capsules: [],
    question: { date: ymd(today()), text: "如果明天突然多出一天假期，最想和对方做什么？", mine: null, partnerAnswered: false, partnerAnswer: null, unlocked: false },
    messages: [],
    magazines: [],
    aiSettings: { annivRemind: true, moodCare: true, monthlyMag: true },
    cachedWhisper: null
  };
}

function loadCachedState() {
  try {
    const raw = localStorage.getItem(CACHE_STATE_KEY);
    if (raw) return { ...defaultFallbackState(), ...JSON.parse(raw) };
  } catch (_) {}
  return defaultFallbackState();
}

function saveCachedState() {
  try { localStorage.setItem(CACHE_STATE_KEY, JSON.stringify(state)); } catch (_) {}
}

function relTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const dd = diffDays(new Date(), d);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (dd === 0) return `今天 ${hm}`;
  if (dd === 1) return `昨天 ${hm}`;
  if (dd < 7) return `${dd}天前 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

function togetherSpan() {
  const t = today();
  let y = t.getFullYear() - START.getFullYear();
  let m = t.getMonth() - START.getMonth();
  let d = t.getDate() - START.getDate();
  if (d < 0) { m -= 1; d += new Date(t.getFullYear(), t.getMonth(), 0).getDate(); }
  if (m < 0) { y -= 1; m += 12; }
  return { y, m, d };
}

function nextAnniversary() {
  const t = today();
  let year = t.getFullYear();
  let date = new Date(year, 0, 1);
  if (date < t) date = new Date(++year, 0, 1);
  return { date, nth: year - 2025, days: diffDays(date, t) };
}

function autoMilestones() {
  const n = dayNo();
  const list = [];
  const nextHundred = Math.ceil((n + 1) / 100) * 100;
  [nextHundred, nextHundred + 100].forEach((k) => list.push({ title: `在一起第 ${k} 天`, date: dateOfDay(k), kind: "m", auto: true }));
  [1314, 1800, 2000, 2500, 3000].forEach((k) => {
    if (k > n && !list.some((x) => x.title.includes(` ${k} `))) {
      list.push({ title: k === 1314 ? "第 1314 天 · 一生一世" : `在一起第 ${k} 天`, date: dateOfDay(k), kind: "m", auto: true });
    }
  });
  const an = nextAnniversary();
  const cn = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"][an.nth] || an.nth;
  list.push({ title: `${cn}周年纪念日`, date: an.date, kind: "a", auto: true });
  return list;
}

function allUpcoming() {
  const t = today();
  const custom = (state.events || []).map((e) => ({ ...e, date: parseYmd(e.date), kind: "c" }));
  return [...autoMilestones(), ...custom]
    .filter((e) => e.date >= t)
    .sort((a, b) => a.date - b.date);
}

const other = (r = currentRole) => (r === "me" ? "partner" : "me");
const userObj = (r) => state.users?.[r] || { nick: r === "partner" ? "伴侣B" : "伴侣A", partnerAlias: "", avatar: null, mood: "sweet", text: "", battery: 85 };
const partnerDisplayName = () => {
  const alias = (userObj(currentRole).partnerAlias || "").trim();
  return alias || userObj(other()).nick;
};
const nickOf = (r) => (r === currentRole ? "我" : partnerDisplayName());
const poss = (r) => {
  const n = r === currentRole ? "我" : partnerDisplayName();
  return n.endsWith("的") ? n : `${n}的`;
};

function mediaUrl(src) {
  if (!src) return "";
  if (src.startsWith("data:") || src.startsWith("http://") || src.startsWith("https://")) return src;
  // 内置照片直接走 APK 本地打包资源，0 延迟秒开
  if (src.startsWith("/builtin-photos/")) {
    return `photos/${src.slice("/builtin-photos/".length)}`;
  }
  if (src.startsWith("/uploads/")) {
    const base = activeServerUrl || "";
    const mt = state.mediaToken ? `?mt=${encodeURIComponent(state.mediaToken)}` : "";
    return `${base}${src}${mt}`;
  }
  return src;
}

function avatarHtml(r) {
  if (r === "butler") return `<img src="photos/avatar-butler.svg" alt="恋爱管家" />`;
  const av = userObj(r).avatar;
  if (!av) return `<span class="mono-av">${icon("i-us")}</span>`;
  const url = mediaUrl(av);
  const fallback = r === "partner" ? "photos/avatar-partner.svg" : "";
  if (fallback) {
    return `<img src="${esc(url)}" alt="" onerror="this.onerror=null;this.src='${fallback}'" />`;
  }
  return `<img src="${esc(url)}" alt="" onerror="this.onerror=null;this.outerHTML='<span class=mono-av><svg class=ic><use href=#i-us /></svg></span>'" />`;
}

/* ---------------- 服务器线路自动探测与网络层 ---------------- */
function getCandidateUrls() {
  const custom = (localStorage.getItem(CUSTOM_SERVER_KEY) || "").trim().replace(/\/+$/, "");
  const list = [];
  if (custom) list.push(custom);

  // 浏览器直接访问服务端时优先同源
  if (!IS_NATIVE && location.protocol.startsWith("http") && location.port !== "5178") {
    list.push(location.origin);
  }
  if (BUILTIN_DIRECT_URL) list.push(BUILTIN_DIRECT_URL);
  if (BUILTIN_TUNNEL_URL && !BUILTIN_TUNNEL_URL.startsWith("__")) list.push(BUILTIN_TUNNEL_URL);
  if (!IS_NATIVE) list.push("http://127.0.0.1:18808");
  return [...new Set(list)];
}

async function resolveBestServer() {
  const candidates = getCandidateUrls();
  for (const base of candidates) {
    try {
      const r = await fetch(`${base}/api/ping`, { signal: AbortSignal.timeout(3200) });
      if (r.ok) {
        const j = await r.json();
        if (j && j.app === "love-space") {
          activeServerUrl = base;
          updateConnUi(true);
          return base;
        }
      }
    } catch (_) {}
  }
  activeServerUrl = candidates[0] || "";
  updateConnUi(false);
  return activeServerUrl;
}

function updateConnUi(connected) {
  const partnerOnline = (state.onlineRoles || []).includes(other());
  const pName = userObj(other()).nick;
  const dot = $("sbConnDot");
  if (dot) dot.classList.toggle("off", !connected);

  const panelTxt = $("panelConnText");
  if (panelTxt) {
    panelTxt.textContent = connected
      ? `🟢 已连上云空间（${partnerOnline ? pName + "在线" : "实时同步就绪"}）`
      : "⚪ 正在重连专属服务器…";
  }

  const sub = $("connStatusSub");
  if (sub) {
    sub.textContent = connected
      ? `已加密连接 · ${partnerOnline ? pName + "此刻在线" : "双人云同步正常"}`
      : "离线缓存浏览中，网络恢复自动同步";
  }

  const pill = $("livePresencePill");
  if (pill) {
    pill.innerHTML = partnerOnline
      ? `<i class="online-dot"></i>${esc(pName)}在线`
      : connected
        ? `<i class="online-dot"></i>云端已同步`
        : `<i class="online-dot off"></i>重连中`;
  }
}

async function api(path, { method = "GET", body = null } = {}) {
  if (!activeServerUrl) await resolveBestServer();
  const headers = { "X-LoveSpace-Client": APP_CLIENT_SECRET };
  if (authToken) headers["Authorization"] = `Bearer ${authToken}`;
  if (body !== null) headers["Content-Type"] = "application/json";

  let resp;
  try {
    resp = await fetch(`${activeServerUrl}${path}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(40000)
    });
  } catch (netErr) {
    // 尝试切换备用线路重试一次
    await resolveBestServer();
    resp = await fetch(`${activeServerUrl}${path}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(40000)
    });
  }

  const data = await resp.json().catch(() => ({}));
  if (resp.status === 401 && path !== "/api/auth/login") {
    authToken = "";
    localStorage.removeItem(TOKEN_KEY);
    lockGate();
    throw new Error(data.error || "请重新输入暗号");
  }
  if (!resp.ok || data.ok === false) {
    throw new Error(data.error || `请求失败 (${resp.status})`);
  }
  return data;
}

/* ---------------- WebSocket 实时连接 ---------------- */
function connectWebSocket() {
  clearTimeout(wsReconnectTimer);
  if (!authToken || !activeServerUrl) return;
  try {
    if (ws) { ws.onclose = null; ws.close(); }
  } catch (_) {}

  const wsBase = activeServerUrl.replace(/^http/i, "ws");
  ws = new WebSocket(`${wsBase}/ws?token=${encodeURIComponent(authToken)}`);

  ws.onopen = () => {
    updateConnUi(true);
    pullPendingNotifications();
  };

  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(String(ev.data));
      if (msg.type === "presence") {
        state.onlineRoles = msg.onlineRoles || [];
        updateConnUi(true);
        renderChatHeader();
      } else if (msg.type === "state:sync" && msg.data) {
        const prevTheme = state.users?.[currentRole]?.theme;
        state = { ...state, ...msg.data };
        saveCachedState();
        if (state.users?.[currentRole]?.theme && state.users[currentRole].theme !== prevTheme) {
          applyThemeVisual(state.users[currentRole].theme);
        }
        renderAll();
        scheduleLocalAnniversaryAlarms();
      } else if (msg.type === "chat:new" && msg.message) {
        const exists = (state.messages || []).some((m) => m.id === msg.message.id);
        if (!exists) {
          state.messages = [...(state.messages || []), msg.message];
          saveCachedState();
          renderChatMessages(true);
          if (activeTab !== "chat" && msg.message.sender !== currentRole) {
            $("chatUnreadDot").hidden = false;
          }
        }
      } else if (msg.type === "chat:butler_typing") {
        butlerTyping = Boolean(msg.active);
        renderTypingIndicator();
      } else if (msg.type === "chat:typing" && msg.role !== currentRole) {
        partnerTyping = true;
        renderTypingIndicator();
        clearTimeout(partnerTypingTimer);
        partnerTypingTimer = setTimeout(() => {
          partnerTyping = false;
          renderTypingIndicator();
        }, 2800);
      } else if (msg.type === "notify:push" && msg.notification) {
        deliverIncomingNotification(msg.notification);
      }
    } catch (_) {}
  };

  ws.onclose = () => {
    updateConnUi(false);
    wsReconnectTimer = setTimeout(async () => {
      if (authToken) {
        await resolveBestServer();
        connectWebSocket();
      }
    }, 4500);
  };
}

/* ---------------- 原生安卓状态栏通知与震动桥 ---------------- */
let localNotifReady = false;
const seenNotifIds = new Set();

async function initNativeNotifications() {
  const LN = Cap?.Plugins?.LocalNotifications;
  if (!IS_NATIVE || !LN) return;
  try {
    await LN.requestPermissions();
    await LN.createChannel({
      id: "lovespace_high_v3",
      name: "LoveSpace · 纪念日与消息提醒",
      description: "恋爱管家提醒、对方发来消息与想你了通知",
      importance: 5,
      visibility: 1,
      vibration: true
    });
    localNotifReady = true;
  } catch (_) {}
}

async function triggerHaptic(style = "LIGHT") {
  try {
    if (IS_NATIVE && Cap?.Plugins?.Haptics) {
      await Cap.Plugins.Haptics.impact({ style });
    } else if (navigator.vibrate) {
      navigator.vibrate(style === "MEDIUM" ? 28 : 16);
    }
  } catch (_) {}
}

async function fireSystemStatusBarNotification(title, body, idNum = Math.floor(Date.now() % 80000000) + 100) {
  const LN = Cap?.Plugins?.LocalNotifications;
  if (IS_NATIVE && LN) {
    try {
      const perm = await LN.checkPermissions();
      if (perm.display !== "granted") {
        const req = await LN.requestPermissions();
        if (req.display !== "granted") {
          return { ok: false, reason: "请在手机系统设置中为 LoveSpace 开启通知权限" };
        }
      }
      if (!localNotifReady) await initNativeNotifications();
      await LN.schedule({
        notifications: [
          {
            id: Math.abs(Math.floor(idNum)) % 2000000000 || 1001,
            title: String(title || "LoveSpace"),
            body: String(body || ""),
            channelId: "lovespace_high_v3",
            sound: "default",
            schedule: { at: new Date(Date.now() + 250) }
          }
        ]
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: e.message };
    }
  }
  // 桌面浏览器 Notification 兜底
  if ("Notification" in window && Notification.permission === "granted" && document.hidden) {
    try { new Notification(title, { body }); } catch (_) {}
  }
  return { ok: true };
}

function deliverIncomingNotification(n) {
  if (n.id && seenNotifIds.has(n.id)) return;
  if (n.id) seenNotifIds.add(n.id);

  // 真机上始终发系统状态栏通知，保证切后台或前台都能看到横幅
  if (!appActive || IS_NATIVE || n.kind === "ai_remind" || n.kind === "butler_push" || n.kind === "anniv_cron" || n.kind === "period_comfort") {
    fireSystemStatusBarNotification(n.title, n.body, n.id ? 10000 + (n.id % 40000) : undefined);
  }

  playSfx("notify");
  // 如果正在小窝聊天页且收到普通聊天消息，不重复弹顶部遮挡条
  if (activeTab === "chat" && (n.kind === "chat_msg" || n.kind === "butler_reply") && appActive) {
    triggerHaptic("LIGHT");
    return;
  }
  notify(n.title, n.body);
  triggerHaptic("MEDIUM");
}

async function pullPendingNotifications() {
  if (!authToken) return;
  try {
    const r = await api("/api/notifications/pull");
    for (const n of r.notifications || []) {
      deliverIncomingNotification(n);
    }
  } catch (_) {}
}

// 同步安卓原生后台常驻推送守护服务（像 QQ 一样锁屏/退后台/关界面也能弹横幅提醒）
function syncNativePushService() {
  try {
    const bridge = window.LoveSpaceNative;
    if (!bridge) {
      if ($("keepAliveStatus")) $("keepAliveStatus").textContent = IS_NATIVE ? "已就绪" : "仅安卓端";
      return;
    }
    if (activeServerUrl && authToken) {
      bridge.configurePush(activeServerUrl, authToken, APP_CLIENT_SECRET);
      bridge.setForeground(Boolean(appActive));
    } else if (!authToken && bridge.stopPush) {
      bridge.stopPush();
    }
    if ($("keepAliveStatus") && bridge.isIgnoringBatteryOptimizations) {
      const ignored = Boolean(bridge.isIgnoringBatteryOptimizations());
      $("keepAliveStatus").textContent = ignored ? "常驻守护中 ✓" : "点此防杀后台 ›";
    }
  } catch (_) {}
}

async function scheduleLocalAnniversaryAlarms() {
  const LN = Cap?.Plugins?.LocalNotifications;
  if (!IS_NATIVE || !LN || !localNotifReady) return;
  try {
    const upcoming = allUpcoming().slice(0, 8);
    const toSchedule = [];
    let idx = 0;
    for (const ev of upcoming) {
      for (const offsetDays of [3, 0]) {
        const fireAt = new Date(ev.date.getFullYear(), ev.date.getMonth(), ev.date.getDate() - offsetDays, 9, 30, 0);
        if (fireAt.getTime() > Date.now() + 60000) {
          toSchedule.push({
            id: 81000 + idx++,
            title: offsetDays === 0 ? `今天是 · ${ev.title} 🌸` : `还有 3 天 · ${ev.title}`,
            body: offsetDays === 0 ? "记得给彼此一个大大的拥抱，拍张照片收进 LoveSpace 相册吧～" : "恋爱管家提醒：重要日子快到啦，可以悄悄准备小惊喜咯～",
            channelId: "lovespace_high_v3",
            schedule: { at: fireAt }
          });
        }
      }
    }
    if (toSchedule.length) await LN.schedule({ notifications: toSchedule });
  } catch (_) {}
}

/* ---------------- 图片/GIF压缩与大文件流式直传工具 ---------------- */
function compressImageFile(file, maxSide = 1440, quality = 0.84) {
  return new Promise((resolve, reject) => {
    const isGif = file.type === "image/gif" || /\.gif$/i.test(file.name || "");
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.onload = () => {
      // GIF 动图直接保留原始帧序列，绝不经 Canvas 压成静态图！
      if (isGif) {
        if (file.size > 18 * 1024 * 1024) {
          reject(new Error("GIF 动图超过 18MB 上限"));
          return;
        }
        resolve(reader.result);
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error("图片格式不支持"));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          if (width >= height) {
            height = Math.round((height * maxSide) / width);
            width = maxSide;
          } else {
            width = Math.round((width * maxSide) / height);
            height = maxSide;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function uploadRawFile(file, prefix = "file") {
  if (!activeServerUrl) await resolveBestServer();
  const r = await fetch(
    `${activeServerUrl}/api/upload/raw?name=${encodeURIComponent(file.name || "file")}&prefix=${encodeURIComponent(prefix)}`,
    {
      method: "POST",
      headers: {
        "X-LoveSpace-Client": APP_CLIENT_SECRET,
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
      },
      body: file
    }
  );
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.ok === false) throw new Error(data.error || `上传失败 (${r.status})`);
  return data;
}

/* ---------------- 顶部横幅与弹层 ---------------- */
let notifyTimer;
function notify(title, msg) {
  $("notifyTitle").textContent = title;
  $("notifyMsg").textContent = msg;
  const el = $("notify");
  el.classList.remove("show");
  void el.offsetWidth;
  el.classList.add("show");
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => el.classList.remove("show"), 4600);
}

function openSheet(id) {
  $(id).hidden = false;
  const f = $(id).querySelector("textarea, input[type=text], input[type=password]");
  if (f) setTimeout(() => f.focus(), 260);
}
function closeSheet(el) {
  const mask = el.closest(".sheet-mask");
  if (mask) mask.hidden = true;
}

/* ---------------- 主题（4 套氛围皮肤） ---------------- */
const ALL_THEMES = ["sakura", "academy", "sunset", "starlight"];
const THEME_META = {
  sakura:    { hero: "photos/cover-hero.svg", color: "#FBF8F3" },
  academy:   { hero: "photos/cover-sunset.svg",      color: "#FBF7F6" },
  sunset:    { hero: "photos/cover-sunset.svg",    color: "#FDF6EF" },
  starlight: { hero: "photos/cover-funbox.svg",  color: "#161829" }
};

let lastWallpaperCacheKey = "";
function applyChatWallpaper() {
  const el = $("chatBackdropBg");
  if (!el) return;
  const isDark = document.documentElement.dataset.theme === "starlight";
  const rawWp = state.chatWallpaper || "";
  const nextKey = `${isDark ? "1" : "0"}|${rawWp}`;
  if (nextKey === lastWallpaperCacheKey) return;
  lastWallpaperCacheKey = nextKey;

  if (rawWp) {
    const fullUrl = mediaUrl(rawWp);
    const veil = isDark
      ? "linear-gradient(180deg, rgba(22,24,41,.68) 0%, rgba(22,24,41,.48) 40%, rgba(22,24,41,.88) 84%, var(--paper) 100%)"
      : "linear-gradient(180deg, rgba(251,248,243,.66) 0%, rgba(251,248,243,.44) 40%, rgba(251,248,243,.86) 84%, var(--paper) 100%)";
    const pre = new Image();
    pre.onload = () => {
      if (lastWallpaperCacheKey === nextKey) {
        el.style.backgroundImage = `${veil}, url("${fullUrl}")`;
      }
    };
    pre.onerror = () => {
      el.style.backgroundImage = `${veil}, url("${fullUrl}")`;
    };
    pre.src = fullUrl;
  } else {
    el.style.backgroundImage = "";
  }
}

function applyThemeVisual(theme) {
  const safe = ALL_THEMES.includes(theme) ? theme : "sakura";
  const cfg = THEME_META[safe];
  document.documentElement.dataset.theme = safe;
  if ($("heroImg")) $("heroImg").src = cfg.hero;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = cfg.color;
  document.querySelectorAll("#themeSwitcher .seg").forEach((b) => b.classList.toggle("active", b.dataset.themeTarget === safe));
  document.querySelectorAll("#themePicks [data-theme-pick]").forEach((b) => b.classList.toggle("active", b.dataset.themePick === safe));
  applyChatWallpaper();
}

async function switchTheme(theme) {
  applyThemeVisual(theme);
  if (state.users?.[currentRole]) state.users[currentRole].theme = theme;
  saveCachedState();
  if (authToken) {
    try { await api("/api/profile", { method: "POST", body: { theme } }); } catch (_) {}
  }
}

/* ---------------- 首页渲染 ---------------- */
function greeting() {
  const h = new Date().getHours();
  const p = h < 5 ? "夜深啦" : h < 11 ? "早上好" : h < 13 ? "中午好" : h < 18 ? "下午好" : h < 23 ? "晚上好" : "夜深啦";
  const partnerNick = partnerDisplayName();
  const myNick = userObj(currentRole).nick;
  if (currentRole === "partner") return h >= 23 || h < 5 ? `夜深啦，${myNick}早点睡` : `${p}，${myNick}`;
  return h >= 23 || h < 5 ? `夜深啦，想${partnerNick}了吗` : `${p}，今天也想${partnerNick}`;
}

function renderHome() {
  const n = dayNo();
  const t = today();
  const span = togetherSpan();
  $("todayLabel").textContent = `${t.getMonth() + 1}月${t.getDate()}日 · 星期${WEEK[t.getDay()]}`;
  $("greetText").textContent = greeting();
  $("heroDays").textContent = n;
  $("heroMeta").textContent = `${span.y} 年 ${span.m} 个月 ${span.d} 天 · 自 2025.01.01`;

  const next = allUpcoming()[0];
  if (next) {
    const nd = diffDays(next.date, t);
    $("heroChip").textContent = nd === 0 ? `今天是 · ${next.title}` : `距${next.title.replace("在一起", "")}还有 ${nd} 天`;
  }

  const [L, R] = [currentRole, other()];
  const persons = document.querySelectorAll(".duo .person");
  [[persons[0], L], [persons[1], R]].forEach(([el, r]) => {
    const s = userObj(r);
    const mood = MOODS[s.mood] || MOODS.sweet;
    el.dataset.person = r;
    el.classList.toggle("mine", r === currentRole);
    el.querySelector(".person-av").innerHTML = `${avatarHtml(r)}<i class="person-mood">${mood.e}</i>`;
    el.querySelector(".person-name").innerHTML = `${esc(nickOf(r))} ${r === currentRole ? icon("i-pen", "ic xs edit-ic") : ""}`;
    el.querySelector(".person-text").textContent = s.text || mood.t;
    el.querySelector(".meter").className = `meter ${r === "partner" ? "warm" : ""}`;
    el.querySelector(".meter i").style.width = `${s.battery ?? 85}%`;
    el.querySelector(".meter-num").innerHTML = s.charging ? `⚡ 充电中 <b>${s.battery ?? 85}</b>%` : `手机电量 <b>${s.battery ?? 85}</b>%`;
  });

  $("missLine").innerHTML = state.missToday ? `今天互相想了 <b>${state.missToday}</b> 次` : "今天还没有说想你哦";
  updateConnUi(Boolean(ws && ws.readyState === 1));

  // 同步登录门与侧边抽屉头像、昵称
  $("gateAvMe").innerHTML = avatarHtml("me");
  $("gateAvPartner").innerHTML = avatarHtml("partner");
  $("gateNameMe").textContent = userObj("me").nick || "伴侣A";
  $("gateNamePartner").textContent = userObj("partner").nick || "伴侣B";
  if ($("drawerAv")) $("drawerAv").innerHTML = avatarHtml(currentRole);
  if ($("drawerNick")) {
    const alias = partnerDisplayName();
    $("drawerNick").textContent = `${userObj(currentRole).nick} · 爱着${alias}`;
  }

  renderQuestion();
  renderWhisper();
  renderNotes();
  renderUpcomingHome();
}

function renderQuestion() {
  const q = state.question || {};
  $("qText").textContent = q.text || "如果明天突然多出一天假期，最想和对方做什么？";
  const slot = (label, bodyHtml) => `<div class="q-ans"><div class="q-who">${esc(label)}</div>${bodyHtml}</div>`;
  let html = "";
  html += q.mine
    ? slot("我的答案", `<p class="q-body">${esc(q.mine)}</p>`)
    : `<button class="q-ans cta" id="btnAnswer">写下我的答案<small>答完就能解锁 TA 的</small></button>`;

  if (q.unlocked && q.partnerAnswer) {
    html += slot(`${poss(other())}答案`, `<p class="q-body">${esc(q.partnerAnswer)}</p>`);
  } else if (q.partnerAnswered) {
    html += slot(`${poss(other())}答案`, `<p class="q-body locked">已经写好答案等你解锁啦</p>`);
  } else {
    html += slot(`${poss(other())}答案`, `<p class="q-body" style="color:var(--ink-3)">还在认真思考呢…</p>`);
  }
  $("qAnswers").innerHTML = html;
  const btn = $("btnAnswer");
  if (btn) btn.onclick = () => { $("answerQ").textContent = q.text; openSheet("sheetAnswer"); };
}

function defaultWhisperText() {
  if (state.cachedWhisper) return state.cachedWhisper;
  const up = allUpcoming()[0];
  const fd = up ? diffDays(up.date, today()) : 0;
  const p = userObj(other());
  return `再过 ${fd} 天就是「${up ? up.title : "纪念日"}」啦。${p.nick}此刻的状态是“${p.text}”，电量 ${p.battery}%，去小窝里和 TA 说句话吧。`;
}

function renderWhisper() {
  $("whisperText").textContent = defaultWhisperText();
  $("whisperTo").textContent = currentRole === "partner" ? userObj("partner").nick : "你";
}

function renderNotes() {
  const list = state.notes || [];
  $("notes").innerHTML = list.length ? list.slice(0, 8).map((n, i) => `
    <div class="note ${esc(n.paper || "cream")}" style="--tilt:${n.tilt ?? 0}deg; animation-delay:${i * 50}ms">
      <p class="note-text">${esc(n.text)}</p>
      <div class="note-meta">
        <span class="note-from">${avatarHtml(n.from)}${esc(nickOf(n.from))}</span>
        <span>${relTime(n.ts)} ${n.from === currentRole ? `<button class="note-del" data-del-note="${n.id}" title="揭下">${icon("i-close", "ic xs")}</button>` : ""}</span>
      </div>
    </div>`).join("") : `<p class="empty" style="grid-column:1/-1">还没有贴纸条，贴上第一张吧～</p>`;
}

function renderUpcomingHome() {
  const t = today();
  $("upcomingHome").innerHTML = allUpcoming().slice(0, 6).map((e) => {
    const d = diffDays(e.date, t);
    return `<div class="up"><p class="up-n">${d === 0 ? "今天" : d}${d === 0 ? "" : "<small>天</small>"}</p><p class="up-t">${esc(e.title)}</p><p class="up-d">${dotDate(e.date)} · 周${WEEK[e.date.getDay()]}</p></div>`;
  }).join("");
}

/* ---------------- 三人专属群聊（我们仨的小窝） ---------------- */
function renderChatHeader() {
  $("chatHeaderAvatars").innerHTML = `<span class="c-av">${avatarHtml(currentRole)}</span><span class="c-av">${avatarHtml(other())}</span><span class="c-av">${avatarHtml("butler")}</span>`;
  const pOnline = (state.onlineRoles || []).includes(other());
  const pName = userObj(other()).nick;
  $("chatPresenceSub").textContent = pOnline
    ? `● ${pName}在线 · 恋爱管家随时待命`
    : `${pName} · @小管家 可记日程/贴便签`;
}

function renderTypingIndicator() {
  const bar = $("chatTypingBar");
  const txt = $("chatTypingText");
  if (butlerTyping) {
    bar.hidden = false;
    txt.textContent = "✦ 恋爱管家正在认真思考并整理手账…";
  } else if (partnerTyping) {
    bar.hidden = false;
    txt.textContent = `${userObj(other()).nick}正在输入…`;
  } else {
    bar.hidden = true;
  }
}

function renderChatMessages(scrollToBottom = false) {
  renderChatHeader();
  const box = $("chatMessages");
  const msgs = state.messages || [];
  box.innerHTML = msgs.map((m) => {
    const isMine = m.sender === currentRole;
    const isButler = m.sender === "butler";
    const senderLabel = isButler ? "恋爱管家" : nickOf(m.sender);

    if (m.recalled) {
      return `<div class="msg-recalled">${isMine ? "你撤回了一条消息" : `${esc(senderLabel)}撤回了一条消息`}</div>`;
    }

    const rowCls = isMine ? "mine" : isButler ? "butler" : "partner";

    const actionsHtml = (m.actions && m.actions.length)
      ? `<div class="msg-actions">${m.actions.map((a) => `<button class="msg-action-chip" data-goto="${esc(a.tab || "home")}">✦ ${esc(a.summary)}</button>`).join("")}</div>`
      : "";

    const isSticker = m.msgType === "sticker";
    const imgHtml = m.imageUrl
      ? (isSticker
          ? `<img class="msg-sticker" src="${esc(mediaUrl(m.imageUrl))}" alt="表情" data-lb="${esc(mediaUrl(m.imageUrl))}" data-lb-raw="${esc(m.imageUrl)}" data-lb-title="${esc(senderLabel)}的表情包" data-lb-date="${relTime(m.ts)}" />`
          : `<img class="msg-img" src="${esc(mediaUrl(m.imageUrl))}" alt="" data-lb="${esc(mediaUrl(m.imageUrl))}" data-lb-raw="${esc(m.imageUrl)}" data-lb-title="${esc(senderLabel)}分享的图片" data-lb-date="${relTime(m.ts)}" />`)
      : "";

    const vidHtml = m.videoUrl
      ? `<div class="msg-video-card" data-open-video="${esc(mediaUrl(m.videoUrl))}" data-vid-title="${esc(m.content || `${senderLabel}分享的视频`)}">
          <video src="${esc(mediaUrl(m.videoUrl))}#t=0.1" muted playsinline preload="metadata"></video>
          <span class="msg-vid-play">▶</span>
        </div>`
      : "";

    const fmtSize = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b > 1024 ? `${Math.round(b / 1024)} KB` : "");
    const fileExt = m.fileName ? m.fileName.split(".").pop().toUpperCase() : "DOC";
    const fileHtml = m.fileUrl
      ? `<button type="button" class="msg-file-card" data-open-doc="${esc(m.fileUrl)}" data-doc-name="${esc(m.fileName || "文档")}">
          <span class="msg-file-ic">📄</span>
          <div class="msg-file-info">
            <div class="msg-file-name">${esc(m.fileName || "未命名文档")}</div>
            <div class="msg-file-sub">${esc(fileExt)} 文档${m.fileSize ? ` · ${fmtSize(m.fileSize)}` : ""} · 点击阅读</div>
          </div>
        </button>`
      : "";

    const voiceHtml = m.audioUrl
      ? `<div class="msg-bubble"><button type="button" class="voice-bubble" data-play-voice="${esc(mediaUrl(m.audioUrl))}" data-voice-id="${m.id}">
          <span class="voice-play-ic">▶</span>
          <span class="voice-waves"><i></i><i></i><i></i><i></i><i></i></span>
          <span class="voice-dur">${Math.max(1, Number(m.audioDur || 1))}"</span>
        </button></div>`
      : "";

    const reactEntries = Object.entries(m.reactions || {}).filter(([, roles]) => Array.isArray(roles) && roles.length);
    const reactsHtml = reactEntries.length
      ? `<div class="msg-reactions">${reactEntries.map(([em, roles]) => {
          const mineOn = roles.includes(currentRole);
          const names = roles.map((r) => (r === currentRole ? "我" : nickOf(r))).join("、");
          return `<button type="button" class="msg-react-chip ${mineOn ? "mine-on" : ""}" data-toggle-msg-react="${m.id}" data-emoji="${esc(em)}">${esc(em)} <span>${esc(names)}</span></button>`;
        }).join("")}</div>`
      : "";

    return `
      <div class="msg-row ${rowCls}" data-msg-row="${m.id}" data-msg-stk="${esc(m.imageUrl || "")}">
        <span class="msg-av">${avatarHtml(m.sender)}</span>
        <div class="msg-col">
          <div class="msg-meta">
            ${isButler ? `<span class="butler-tag">✦ 恋爱管家</span>` : `<span>${esc(senderLabel)}</span>`}
            <span>${relTime(m.ts)}</span>
            ${isMine ? `<button class="msg-recall-btn" data-recall-msg="${m.id}">撤回</button>` : ""}
          </div>
          ${imgHtml}
          ${vidHtml}
          ${fileHtml}
          ${voiceHtml}
          ${m.content ? `<div class="msg-bubble">${esc(m.content)}</div>` : ""}
          ${reactsHtml}
          ${actionsHtml}
        </div>
      </div>`;
  }).join("");

  if (scrollToBottom) {
    requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
  }
}

/* ---------------- 日记渲染 ---------------- */
function renderDiary() {
  const diaries = state.diaries || [];
  const t = today();
  let week = "";
  for (let i = 6; i >= 0; i--) {
    const d = new Date(t.getFullYear(), t.getMonth(), t.getDate() - i);
    const key = ymd(d);
    const entry = diaries.find((x) => x.from === currentRole && ymd(new Date(x.ts)) === key)
      || diaries.find((x) => ymd(new Date(x.ts)) === key);
    const m = entry && MOODS[entry.mood];
    week += `<div class="mw-day ${i === 0 ? "today" : ""}"><span class="mw-dot ${m ? "on" : ""}" style="${m ? `--mood-bg:${m.bg}` : ""}">${m ? m.e : ""}</span>${i === 0 ? "今天" : "周" + WEEK[d.getDay()]}</div>`;
  }
  $("moodWeek").innerHTML = week;

  const used = [...new Set(diaries.map((d) => d.mood).filter((k) => MOODS[k]))];
  $("diaryFilters").innerHTML = [
    `<button class="filter ${diaryFilter === "all" ? "active" : ""}" data-filter="all">全部</button>`,
    `<button class="filter ${diaryFilter === "mine" ? "active" : ""}" data-filter="mine">只看我</button>`,
    `<button class="filter ${diaryFilter === "theirs" ? "active" : ""}" data-filter="theirs">${esc(userObj(other()).nick)}</button>`,
    ...used.map((k) => `<button class="filter ${diaryFilter === k ? "active" : ""}" data-filter="${k}">${MOODS[k].e} ${MOODS[k].t}</button>`)
  ].join("");

  const list = diaries.filter((d) =>
    diaryFilter === "all" ? true
      : diaryFilter === "mine" ? d.from === currentRole
      : diaryFilter === "theirs" ? d.from !== currentRole
      : d.mood === diaryFilter
  );

  $("diaryList").innerHTML = list.length ? list.map((d, i) => {
    const m = MOODS[d.mood] || MOODS.happy;
    const pUrl = d.photo ? mediaUrl(d.photo) : "";
    return `<article class="entry" style="animation-delay:${i * 45}ms">
      ${pUrl ? `<img class="entry-photo" src="${esc(pUrl)}" alt="" data-lb="${esc(pUrl)}" data-lb-title="${esc(d.title || "日记配图")}" data-lb-date="${relTime(d.ts)}" />` : ""}
      <div class="entry-body">
        <div class="entry-top">
          <div class="entry-who">${avatarHtml(d.from)}<div><div class="entry-name">${esc(nickOf(d.from))}</div><div class="entry-time">${relTime(d.ts)}</div></div></div>
          <span class="mood-tag" style="--mood-bg:${m.bg};--mood-ink:${m.ink}">${m.e} ${m.t}</span>
        </div>
        ${d.title ? `<h4 class="entry-title">${esc(d.title)}</h4>` : ""}
        <p class="entry-text">${esc(d.text)}</p>
        <div class="entry-foot" style="gap:8px;align-items:center;justify-content:space-between">
          <div class="diary-react-bar">
            ${d.from !== currentRole
              ? DIARY_REACTIONS.map((r) => `<button class="react-pill ${d.reactions?.[r.key] ? "on" : ""}" data-react-diary="${d.id}" data-react-key="${r.key}">${r.e} ${r.t}</button>`).join("")
              : DIARY_REACTIONS.filter((r) => d.reactions?.[r.key]).map((r) => `<span class="react-pill on">${r.e} ${esc(partnerDisplayName())}${r.t}了你</span>`).join("")}
          </div>
          ${d.from === currentRole ? `<div style="display:flex;gap:6px;flex-shrink:0"><button class="item-del" data-edit-diary="${d.id}" title="编辑日记">${icon("i-pen", "ic xs")}</button><button class="item-del" data-del-diary="${d.id}" title="删除日记">${icon("i-trash", "ic xs")}</button></div>` : ""}
        </div>
      </div>
    </article>`;
  }).join("") : `<p class="empty">这里还空空的，写下第一篇心情吧</p>`;
}

/* ---------------- 纪念日渲染 ---------------- */
function eventsOnDate(d) {
  const key = ymd(d);
  const out = [];
  if (d.getMonth() === 0 && d.getDate() === 1 && d.getFullYear() >= 2025) {
    out.push({ title: d.getFullYear() === 2025 ? "我们在一起的那天" : `${d.getFullYear() - 2025} 周年纪念日`, kind: "a", auto: true });
  }
  const n = dayNo(d);
  if (n > 0 && (n % 100 === 0 || n === 520 || n === 1314)) {
    out.push({ title: `在一起第 ${n} 天`, kind: "m", auto: true });
  }
  (state.events || []).forEach((e) => {
    if (e.date === key) out.push({ id: e.id, title: e.title, kind: "c", remind: e.remind, auto: false });
  });
  const p = state.period;
  if (p) {
    if (p.nextPredictedDate === key) {
      out.push({ title: "🌙 预计生理期到来（记得多喝温水）", kind: "p", auto: true });
    }
    for (const log of p.logs || []) {
      if (log.startDate === key) out.push({ title: "🌙 生理期开始日", kind: "p", auto: true });
    }
  }
  return out;
}

function renderCalendar() {
  $("originDays").textContent = dayNo();
  $("calTitle").textContent = `${calY} 年 ${calM + 1} 月`;
  const first = new Date(calY, calM, 1).getDay();
  const total = new Date(calY, calM + 1, 0).getDate();
  const t = today();
  let html = "";
  for (let i = 0; i < first; i++) html += `<div class="cd blank"></div>`;
  for (let d = 1; d <= total; d++) {
    const date = new Date(calY, calM, d);
    const evs = eventsOnDate(date);
    const isT = ymd(date) === ymd(t);
    const sel = calSel === ymd(date);
    html += `<button class="cd ${isT ? "today" : ""} ${sel ? "sel" : ""}" data-day="${ymd(date)}">${d}${evs.length ? `<span class="cd-mark">${evs.slice(0, 3).map((e) => `<i class="${e.kind}"></i>`).join("")}</span>` : ""}</button>`;
  }
  $("calGrid").innerHTML = html;

  const kindIcon = (k) => (k === "a" ? "i-gift" : k === "m" ? "i-spark" : "i-cal");
  $("countdowns").innerHTML = allUpcoming().slice(0, 10).map((e) => {
    const d = diffDays(e.date, t);
    return `<div class="cdn"><span class="cdn-ic ${e.kind}">${icon(kindIcon(e.kind))}</span>
      <div class="cdn-main"><div class="cdn-t">${esc(e.title)}</div><div class="cdn-d">${dotDate(e.date)} · 周${WEEK[e.date.getDay()]}${e.kind === "c" && e.remind ? " · 小管家提前提醒" : e.auto ? " · 自动铭记" : ""}</div></div>
      <div class="cdn-r" style="display:flex;align-items:center;gap:8px">
        <div><div class="cdn-n">${d === 0 ? "今天" : d}</div><div class="cdn-u">${d === 0 ? "就是今天" : "天后"}</div></div>
        ${!e.auto && e.id ? `<button class="item-del" data-del-event="${e.id}" title="删除">${icon("i-trash", "ic xs")}</button>` : ""}
      </div></div>`;
  }).join("");
}

function showDayInfo(key) {
  const d = parseYmd(key);
  const n = dayNo(d);
  const evs = eventsOnDate(d).filter((e) => e.title !== `在一起第 ${n} 天`);
  const special = n > 0 && (n % 100 === 0 || n === 520 || n === 1314) ? "✦ 值得庆祝的整数日子，小管家会提前提醒" : "";
  const head = `<b>${d.getMonth() + 1}月${d.getDate()}日</b>${n > 0 ? ` · 在一起第 ${n} 天` : " · 那时我们还没遇见"}`;
  const lines = [...evs.map((e) => `✦ ${esc(e.title)}`), special].filter(Boolean);
  $("calInfo").innerHTML = lines.length ? `${head}<br>${lines.join("　")}` : `${head}<br>这一天还没有特别的记号`;
}

/* ---------------- 相册按时间线与分类渲染 ---------------- */
const ALBUM_CATEGORIES = ["全部", "日常", "约会", "旅行", "古风", "纪念"];

function photoMonthKey(p) {
  if (p.ts) {
    const d = new Date(p.ts);
    if (!Number.isNaN(d.getTime())) {
      return `${d.getFullYear()}年 ${d.getMonth() + 1}月`;
    }
  }
  return "美好收藏";
}

function renderAlbum() {
  const photos = state.photos || [];
  $("photoCount").textContent = photos.length;

  $("albumFilters").innerHTML = ALBUM_CATEGORIES.map((cat) => {
    const cnt = cat === "全部" ? photos.length : photos.filter((p) => (p.category || "日常") === cat).length;
    return `<button class="filter ${albumFilter === cat ? "active" : ""}" data-album-cat="${cat}">${cat}${cnt ? ` (${cnt})` : ""}</button>`;
  }).join("");

  const filtered = albumFilter === "全部"
    ? photos
    : photos.filter((p) => (p.category || "日常") === albumFilter);

  if (!filtered.length) {
    $("album").innerHTML = `<p class="empty">「${esc(albumFilter)}」分类里还没有照片，点右上角上传一张吧～</p>`;
    return;
  }

  // 按年月时间线分组
  const groups = new Map();
  for (const p of filtered) {
    const key = photoMonthKey(p);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }

  let html = "";
  for (const [monthLabel, items] of groups.entries()) {
    html += `
      <div class="timeline-group">
        <div class="timeline-month">
          <h4>${esc(monthLabel)}</h4>
          <span>${items.length} 张瞬间</span>
        </div>
        <div class="album">
          ${items.map((p, i) => {
            const u = mediaUrl(p.src);
            const cat = p.category || "日常";
            const isVid = p.mediaType === "video" || /\.(mp4|webm|mov|m4v)$/i.test(p.src || "");
            if (isVid) {
              return `<figure class="polaroid" style="animation-delay:${i * 35}ms" data-open-video="${esc(u)}" data-vid-title="${esc(p.title)}" data-vid-id="${p.id}">
                <span class="pol-cat-badge">${esc(cat)}</span>
                <span class="pol-vid-badge">▶ 视频</span>
                <video src="${esc(u)}#t=0.1" muted playsinline preload="metadata" style="width:100%;aspect-ratio:1/1;object-fit:cover;border-radius:4px"></video>
                <figcaption><p class="pol-t">${esc(p.title)}</p><p class="pol-d">${esc(p.date || "")}</p></figcaption>
              </figure>`;
            }
            return `<figure class="polaroid" style="animation-delay:${i * 35}ms" data-lb="${esc(u)}" data-lb-raw="${esc(p.src)}" data-lb-id="${p.id}" data-lb-title="${esc(p.title)}" data-lb-date="${esc(p.date || "")}" data-lb-story="${esc(p.story || "")}">
              <span class="pol-cat-badge">${esc(cat)}</span>
              <img src="${esc(u)}" alt="${esc(p.title)}" loading="lazy" />
              <figcaption><p class="pol-t">${esc(p.title)}</p><p class="pol-d">${esc(p.date || "")}</p></figcaption>
            </figure>`;
          }).join("")}
        </div>
      </div>`;
  }
  html += `<button class="upload-tile" id="tileNewPhoto" style="width:100%;height:100px">${icon("i-upload")}添加新的回忆</button>`;
  $("album").innerHTML = html;

  const tile = $("tileNewPhoto");
  if (tile) tile.onclick = () => openSheet("sheetPhoto");
}

/* ---------------- 经期小暖炉 & 专属日历渲染 ---------------- */
let pCalY = new Date().getFullYear();
let pCalM = new Date().getMonth();
let pCalSel = "";

function classifyPeriodDay(key) {
  const p = state.period || { cycleDays: 28, durationDays: 5, logs: [] };
  const cycleDays = Number(p.cycleDays || 28);
  const durDays = Number(p.durationDays || 5);
  const logs = p.logs || [];

  // 1. 检查是否属于已记录的实际经期
  for (const log of logs) {
    const start = parseYmd(log.startDate);
    const end = log.endDate ? parseYmd(log.endDate) : new Date(start.getFullYear(), start.getMonth(), start.getDate() + durDays - 1);
    const cur = parseYmd(key);
    const dFromStart = diffDays(cur, start);
    if (dFromStart >= 0 && cur <= end) {
      return {
        phase: "period",
        label: `🌸 经期第 ${dFromStart + 1} 天`,
        tip: "这几天不许碰冰的，乖乖贴暖宝宝、喝热红糖姜茶，多抱抱多休息～"
      };
    }
  }

  // 2. 基于 DeepSeek 预测（或下次预测日）推算未来/当前周期的预测经期、排卵期、安全期
  const nextStr = p.aiForecast?.nextStartDate || p.nextPredictedDate;
  if (!nextStr) return { phase: "none", label: "未记录周期", tip: "点右上角「🌙 经期来了」记录一次，DeepSeek 会自动推算完整周期日历～" };

  const cur = parseYmd(key);
  const baseNext = parseYmd(nextStr);
  // 向前后推算 ±3 个周期，确保翻阅上下月都能清晰标注
  for (let k = -2; k <= 4; k++) {
    const pStart = new Date(baseNext.getFullYear(), baseNext.getMonth(), baseNext.getDate() + k * cycleDays);
    const diff = diffDays(cur, pStart);
    if (diff >= 0 && diff < durDays) {
      return {
        phase: "pred",
        label: `🌸 预测经期第 ${diff + 1} 天`,
        tip: p.aiForecast?.careTip || "预计生理期可能来访，提前备好暖宝宝和红糖姜茶哦～"
      };
    }
    // 排卵日 = 下次经期开始前 14 天；排卵期 = 排卵日前 5 天至后 4 天
    const ovulDiff = diff + 14;
    if (ovulDiff === 0) {
      return {
        phase: "ovul-peak",
        label: "💜 预计排卵日",
        tip: "今天是排卵日，注意照顾身体、保持好心情与规律作息哦～"
      };
    }
    if (ovulDiff >= -5 && ovulDiff <= 4) {
      return {
        phase: "ovul",
        label: "💜 排卵期（易孕窗口）",
        tip: "处于排卵期窗口，情绪可能更敏感细腻，多给彼此温柔陪伴～"
      };
    }
  }
  return {
    phase: "safe",
    label: "🌿 安全期",
    tip: "处于相对舒适的安全期，元气满满，适合安排开心的小约会～"
  };
}

function renderPeriodCalendar() {
  if (!$("pCalGrid")) return;
  $("pCalTitle").textContent = `${pCalY} 年 ${pCalM + 1} 月`;
  const first = new Date(pCalY, pCalM, 1).getDay();
  const total = new Date(pCalY, pCalM + 1, 0).getDate();
  const tKey = ymd(today());

  let html = "";
  for (let i = 0; i < first; i++) html += `<div class="cd blank"></div>`;
  for (let d = 1; d <= total; d++) {
    const key = ymd(new Date(pCalY, pCalM, d));
    const info = classifyPeriodDay(key);
    const dotCls = info.phase === "period" ? "period"
      : info.phase === "pred" ? "pred"
      : (info.phase === "ovul" || info.phase === "ovul-peak") ? "ovul"
      : info.phase === "safe" ? "safe" : "";
    html += `<button class="pcd phase-${info.phase} ${key === tKey ? "today" : ""} ${pCalSel === key ? "sel" : ""}" data-pday="${key}">
      <span>${d}</span>
      ${dotCls ? `<i class="pcd-dot ${dotCls}"></i>` : ""}
    </button>`;
  }
  $("pCalGrid").innerHTML = html;

  const p = state.period || {};
  const fc = p.aiForecast;
  if ($("periodAiSummary")) {
    if (p.activeLog) {
      $("periodAiSummary").innerHTML = `当前处于 <b>经期第 ${p.dayInPeriod} 天</b> · 预计周期约 ${p.cycleDays || 28} 天`;
    } else if (fc?.nextStartDate) {
      $("periodAiSummary").innerHTML = `下次预计经期：<b>${fc.nextStartDate}</b>（排卵日约 <b>${fc.ovulationDate || "推算中"}</b> · 易孕窗 ${fc.fertileStart?.slice(5) || ""}~${fc.fertileEnd?.slice(5) || ""}）`;
    } else if (p.nextPredictedDate) {
      $("periodAiSummary").innerHTML = `下次预计经期：<b>${p.nextPredictedDate}</b>（还有 ${Math.max(0, p.daysToNext ?? 0)} 天）`;
    } else {
      $("periodAiSummary").textContent = "记录一次经期后，DeepSeek 将每日定时为你推算经期、排卵期与安全期～";
    }
  }
  if ($("periodAiTip")) {
    $("periodAiTip").textContent = fc?.careTip
      ? `💡 ${fc.careTip}${fc.source === "deepseek" ? `（DeepSeek 已于 ${fc.updatedAt} 更新）` : ""}`
      : "💡 粉色实心点=经期，粉色空心点=预测经期，紫点=排卵期，绿点=安全期。";
  }
}

function renderPeriod() {
  const p = state.period || { cycleDays: 28, durationDays: 5, logs: [] };
  const btn = $("btnPeriodAction");
  const box = $("periodStatusBox");
  const painTags = ["😌 很轻松", "🫧 轻微酸胀", "🥺 有点难受", "💗 比较痛需要多哄哄"];

  if (p.activeLog) {
    if (btn) { btn.textContent = "✓ 经期结束"; btn.dataset.mode = "end"; }
    const pt = painTags[p.activeLog.painLevel ?? 1] || painTags[1];
    box.innerHTML = `
      <div>当前处于 <strong>经期第 ${p.dayInPeriod} 天</strong> · ${pt}</div>
      <div style="font-size:12px;color:var(--ink-2);margin-top:4px">${p.activeLog.note ? `备注：${esc(p.activeLog.note)}` : "这几天不许吃冰的，乖乖贴好暖宝宝、多喝温水哦～"}</div>
    `;
  } else {
    if (btn) { btn.textContent = "🌙 经期来了"; btn.dataset.mode = "start"; }
    if (p.nextPredictedDate) {
      const d = p.daysToNext;
      const ovStr = p.aiForecast?.ovulationDate ? ` · 排卵日约 ${p.aiForecast.ovulationDate.slice(5)}` : "";
      box.innerHTML = d <= 0
        ? `<div>预计生理期 <strong>就在这两天</strong>（${p.nextPredictedDate}）</div><div style="font-size:12px;color:var(--ink-2);margin-top:4px">提前备好红糖姜茶和暖宝宝，点上方封面查看完整经期日历～</div>`
        : `<div>距离下次预计还有 <strong>${d} 天</strong>（${p.nextPredictedDate}）</div><div style="font-size:12px;color:var(--ink-2);margin-top:4px">DeepSeek 智能周期 ${p.cycleDays} 天${ovStr} · 点上方看粉点日历</div>`;
    } else {
      box.innerHTML = `<div>还没有记录过周期哦</div><div style="font-size:12px;color:var(--ink-2);margin-top:4px">点上方封面进入经期日历，记录一次后 DeepSeek 会自动推算经期/排卵期/安全期～</div>`;
    }
  }

  const histHtml = (p.logs || []).slice(0, 6).map((l) => `
    <div class="period-log-row">
      <span>🌙 ${l.startDate}${l.endDate ? ` ～ ${l.endDate}` : "（进行中）"}${l.note ? ` · ${esc(l.note.slice(0, 14))}` : ""}</span>
      <button class="item-del" data-del-period="${l.id}" title="删除记录">${icon("i-close", "ic xs")}</button>
    </div>`).join("");
  if ($("periodHistory")) $("periodHistory").innerHTML = histHtml;
  if ($("periodStageHistory")) $("periodStageHistory").innerHTML = histHtml || `<p class="empty">还没有历史记录哦</p>`;
  renderPeriodCalendar();
}

/* ---------------- 我们页面渲染 ---------------- */
function renderUs() {
  renderPeriod();

  const wishes = state.wishes || [];
  const done = wishes.filter((w) => w.done).length;
  if ($("wishDoneCard")) $("wishDoneCard").textContent = done;
  if ($("wishTotalCard")) $("wishTotalCard").textContent = wishes.length;
  if ($("wishDone")) $("wishDone").textContent = done;
  if ($("wishTotal")) $("wishTotal").textContent = wishes.length;
  if ($("wishBar")) $("wishBar").style.width = wishes.length ? `${(done / wishes.length) * 100}%` : "0%";

  $("wishes").innerHTML = wishes.length ? wishes.map((w) => {
    const covUrl = w.coverPhoto ? mediaUrl(w.coverPhoto) : "";
    const doneUrl = w.donePhoto ? mediaUrl(w.donePhoto) : "";
    return `
      <article class="wish-card-v5 ${w.done ? "done" : ""}">
        ${covUrl ? `<div class="wc5-cover" data-lb="${esc(covUrl)}" data-lb-raw="${esc(w.coverPhoto)}" data-lb-title="${esc(w.text)}" data-lb-date="心愿封面">
          <img src="${esc(covUrl)}" alt="" loading="lazy" />
          ${w.done ? `<span class="wc5-stamp">✦ 已圆梦${w.doneAt ? ` · ${esc(w.doneAt)}` : ""}</span>` : ""}
        </div>` : ""}
        <div class="wc5-main">
          <button type="button" class="wc5-check" data-wish-open-complete="${w.id}" aria-label="完成或记录感言">${icon("i-check")}</button>
          <button type="button" class="wc5-title" data-wish-open-complete="${w.id}">${esc(w.text)}</button>
          <button type="button" class="wc5-edit-btn" data-wish-open-complete="${w.id}">${w.done ? "✨ 感言/纪念" : "去点亮"}</button>
          <button type="button" class="item-del" data-del-wish="${w.id}" title="删除愿望">${icon("i-close", "ic xs")}</button>
        </div>
        ${w.done && (doneUrl || w.doneNote || w.doneAt) ? `
          <div class="wc5-memory">
            ${doneUrl ? `<img class="wc5-done-img" src="${esc(doneUrl)}" alt="" data-lb="${esc(doneUrl)}" data-lb-raw="${esc(w.donePhoto)}" data-lb-title="圆梦纪念 · ${esc(w.text)}" data-lb-date="${esc(w.doneAt || "")}" data-lb-story="${esc(w.doneNote || "")}" />` : ""}
            <div class="wc5-note-body">
              <div class="wc5-note-date">✦ ${esc(w.doneAt || "已圆梦")} · 圆梦感言</div>
              <div class="wc5-note-txt">${esc(w.doneNote || "这件事，我们已经手牵手一起做到啦～")}</div>
            </div>
          </div>` : ""}
      </article>`;
  }).join("") : `<p class="empty">还没有写下想一起做的事，点右上角「+ 添一件」配张封面图吧～</p>`;

  if ($("aiChannelTag")) {
    $("aiChannelTag").textContent = state.aiChannel?.enabled ? `备用(${state.aiChannel.model || "已启用"})` : "内置默认";
  }
  syncNativePushService();

  renderFoodManageList();
  renderCoupons();
  renderFootprints();
  $("btnToggleSfx").textContent = sfxEnabled ? "🔊 音效：开" : "🔇 音效：关";

  // 时光胶囊
  const caps = state.capsules || [];
  const t = today();
  $("capsuleList").innerHTML = caps.length ? caps.map((c) => {
    const daysLeft = diffDays(parseYmd(c.unlockDate), t);
    return `<button class="cap-item" data-cap-id="${c.id}">
      <div>
        <div class="cap-item-title">${esc(c.title)}</div>
        <div class="cap-item-sub">来自 ${esc(nickOf(c.from))} · ${c.unlocked ? "已到解锁日" : `${c.unlockDate} 解锁`}</div>
      </div>
      <span class="cap-badge">${c.unlocked ? "🔓 拆阅" : `🔒 剩 ${Math.max(1, daysLeft)} 天`}</span>
    </button>`;
  }).join("") : `<p class="empty">还没有封存信件，给未来的对方写一封吧</p>`;

  // 恋爱月刊
  const mags = state.magazines || [];
  $("magList").innerHTML = mags.length ? mags.map((m) => `
    <div class="mag-row-wrap">
      <button class="mag-item" data-mag-id="${m.id}">
        <div>
          <div class="mag-item-title">📖 《${esc(m.title)}》</div>
          <div class="mag-item-sub">点击翻阅 / 重写本月专属手账</div>
        </div>
        <span class="cap-badge">翻阅 ›</span>
      </button>
      <button class="item-del" data-del-mag="${m.id}" title="删除月刊">${icon("i-trash", "ic xs")}</button>
    </div>`).join("") : `<p class="empty" style="padding:14px 4px">点右上角「生成本月」，让小管家为你们执笔第一期月刊～</p>`;

  // AI 提醒开关
  const s = state.aiSettings || {};
  $("swAnniv").checked = s.annivRemind !== false;
  $("swMood").checked = s.moodCare !== false;
  $("swMag").checked = s.monthlyMag !== false;
}

function renderFoodManageList() {
  const list = state.foods && state.foods.length ? state.foods : FOODS.map(([e, n], i) => ({ id: -(i + 1), emoji: e, name: n }));
  const box = $("foodManageList");
  if (!box) return;
  box.innerHTML = list.map((f) => `
    <div class="food-manage-item">
      <span>${esc(f.emoji)} ${esc(f.name)}</span>
      ${f.id > 0 ? `<button class="item-del" data-del-food="${f.id}" title="移除">${icon("i-close", "ic xs")}</button>` : ""}
    </div>`).join("");
}

function renderCoupons() {
  const box = $("couponList");
  if (!box) return;
  const list = state.coupons || [];
  if (!list.length) {
    box.innerHTML = `<p class="empty">还没有宠爱券，点右上角给 TA 发一张专属特权吧～</p>`;
    return;
  }
  box.innerHTML = list.map((c) => {
    const isUsed = c.status === "used";
    const fromName = c.from === currentRole ? "我" : nickOf(c.from);
    const toName = c.to === currentRole ? "我" : nickOf(c.to);
    return `
      <div class="coupon-ticket ${isUsed ? "used" : ""}">
        <span class="coupon-emoji">${esc(c.emoji || "🎟️")}</span>
        <div class="coupon-main">
          <div class="coupon-title">${esc(c.title)}</div>
          ${c.desc ? `<div class="coupon-desc">${esc(c.desc)}</div>` : ""}
          <div class="coupon-meta">${esc(fromName)} 送给 ${esc(toName)}${isUsed && c.usedAt ? ` · ${relTime(c.usedAt)}已核销` : ""}</div>
        </div>
        <div class="coupon-right">
          ${isUsed
            ? `<span class="coupon-used-stamp">已核销</span>`
            : `<button class="coupon-use-btn" data-use-coupon="${c.id}">立即核销</button>`}
          <button class="item-del" data-del-coupon="${c.id}" title="删除">${icon("i-close", "ic xs")}</button>
        </div>
      </div>`;
  }).join("");
}

function renderFootprints() {
  const box = $("footprintList");
  if (!box) return;
  const list = state.footprints || [];
  const cities = new Set(list.map((f) => f.city).filter(Boolean));
  if ($("footprintStats")) {
    $("footprintStats").textContent = list.length
      ? `已点亮 ${cities.size} 座城市 · ${list.length} 处浪漫足迹`
      : "一起走过的城市与宝藏地点";
  }
  if (!list.length) {
    box.innerHTML = `<p class="empty">还没有打卡足迹，记下你们一起去过的第一个地方吧～</p>`;
    return;
  }
  box.innerHTML = list.map((f) => {
    const pUrl = f.photo ? mediaUrl(f.photo) : "";
    const stars = "★".repeat(Math.max(1, Math.min(5, Number(f.rating || 5))));
    return `
      <div class="fp-item">
        ${pUrl ? `<img class="fp-thumb" src="${esc(pUrl)}" alt="" data-lb="${esc(pUrl)}" data-lb-title="${esc(f.place)}" data-lb-date="${esc(f.city)} · ${esc(f.visitDate)}" data-lb-story="${esc(f.note || "")}" />` : ""}
        <div class="fp-body">
          <div class="fp-top">
            <span class="fp-city">📍 ${esc(f.city || "我们的城市")}</span>
            <span class="fp-stars">${stars}</span>
          </div>
          <div class="fp-place">${esc(f.place)}</div>
          ${f.note ? `<div class="fp-note">${esc(f.note)}</div>` : ""}
          <div class="fp-foot">
            <span>${esc(f.visitDate)} · ${esc(nickOf(f.from))}记录</span>
            <button class="item-del" data-del-fp="${f.id}" title="删除">${icon("i-trash", "ic xs")}</button>
          </div>
        </div>
      </div>`;
  }).join("");
}

let stickerManageMode = false;
function renderEmojiTray() {
  const eGrid = $("emojiGrid");
  const sGrid = $("stickerGrid");
  if (eGrid) {
    eGrid.innerHTML = CHAT_EMOJIS.map((e) => `<button type="button" class="emoji-btn" data-emoji="${e}">${e}</button>`).join("");
  }
  if (sGrid) {
    const list = state.stickers || [];
    sGrid.innerHTML =
      `<button type="button" class="stk-add-tile" id="btnAddStickerTile"><span style="font-size:20px">＋</span><span>添加表情</span></button>` +
      list.map((s) => `
        <div class="stk-tile">
          <button type="button" style="width:100%;height:100%" data-send-sticker="${esc(s.src)}">
            <img src="${esc(mediaUrl(s.src))}" alt="表情" loading="lazy" />
          </button>
          ${stickerManageMode ? `<button type="button" class="stk-del-badge" data-del-sticker="${s.id}">×</button>` : ""}
        </div>`).join("");
    const addTile = $("btnAddStickerTile");
    if (addTile) addTile.onclick = () => $("stickerAddInput")?.click();
  }
}

async function checkAppUpdate(manual = false) {
  try {
    if (!activeServerUrl) await resolveBestServer();
    const r = await fetch(`${activeServerUrl}/api/version`, { signal: AbortSignal.timeout(6000) });
    if (!r.ok) return;
    const v = await r.json();
    latestUpdateInfo = v;
    if (v.versionCode > APP_VERSION_CODE) {
      if ($("sideDrawer")) $("sideDrawer").hidden = true;
      $("updateNotes").textContent = `发现新版本 v${v.versionName}（当前 v${APP_VERSION_NAME}）：\n${v.notes || "带来更多温馨体验优化～"}`;
      openSheet("sheetUpdate");
    } else if (manual) {
      if ($("sideDrawer")) $("sideDrawer").hidden = true;
      notify("已是最新版本 ✨", `当前已经是最新版 LoveSpace v${APP_VERSION_NAME} 啦～`);
    }
  } catch (_) {
    if (manual) notify("检查更新失败", "请稍后再试");
  }
}

function renderMoodGrids() {
  $("diaryMoodGrid").innerHTML = Object.entries(MOODS).map(([k, m]) =>
    `<button class="mood ${k === pickDiaryMood ? "active" : ""}" data-dmood="${k}" style="--mood-bg:${m.bg};--mood-ink:${m.ink}"><span>${m.e}</span>${m.t}</button>`).join("");
  $("statusMoodGrid").innerHTML = STATUS_PRESETS.map((p, i) => {
    const m = MOODS[p.mood];
    return `<button class="mood ${i === pickStatusIdx ? "active" : ""}" data-smood="${i}" style="--mood-bg:${m.bg};--mood-ink:${m.ink}"><span>${m.e}</span>${m.t}</button>`;
  }).join("");
}

/* ---------------- 飘浮爱心 ---------------- */
function burstHearts(fromEl) {
  if (!fromEl) return;
  const layer = $("fxLayer");
  const pr = $("phone").getBoundingClientRect();
  const r = fromEl.getBoundingClientRect();
  const cx = r.left - pr.left + r.width / 2;
  const cy = r.top - pr.top + r.height / 2;
  for (let i = 0; i < 8; i++) {
    const h = document.createElement("span");
    h.className = "fx-heart";
    h.innerHTML = `<svg viewBox="0 0 24 24"><use href="#i-us"/></svg>`;
    const size = 12 + Math.random() * 12;
    Object.assign(h.style, { left: `${cx - size / 2}px`, top: `${cy - size / 2}px`, width: `${size}px`, height: `${size}px`, animationDelay: `${i * 55}ms` });
    h.style.setProperty("--dx", `${(Math.random() - 0.5) * 120}px`);
    h.style.setProperty("--rot", `${(Math.random() - 0.5) * 60}deg`);
    if (i % 3 === 0) h.style.color = "var(--gold)";
    layer.appendChild(h);
    setTimeout(() => h.remove(), 1900);
  }
  triggerHaptic();
}

/* ---------------- 烟花爆炸庆祝特效 + 震动反馈 ---------------- */
function burstFireworks() {
  const colors = ["#ff7aa2", "#ffd166", "#ff9e7d", "#b592ff", "#6ce5c8", "#fff0a6"];
  const w = window.innerWidth || 390;
  const h = window.innerHeight || 844;
  const centers = [
    { x: w * 0.5, y: h * 0.36, delay: 0 },
    { x: w * 0.28, y: h * 0.28, delay: 170 },
    { x: w * 0.72, y: h * 0.30, delay: 320 }
  ];
  centers.forEach(({ x, y, delay }) => {
    setTimeout(() => {
      for (let i = 0; i < 24; i++) {
        const sp = document.createElement("span");
        sp.className = "fx-fw-spark";
        const angle = (Math.PI * 2 * i) / 24 + (Math.random() - 0.5) * 0.2;
        const dist = 58 + Math.random() * 96;
        sp.style.left = `${x}px`;
        sp.style.top = `${y}px`;
        sp.style.setProperty("--tx", `${(Math.cos(angle) * dist).toFixed(1)}px`);
        sp.style.setProperty("--ty", `${(Math.sin(angle) * dist + 24).toFixed(1)}px`);
        sp.style.setProperty("--sz", `${(5 + Math.random() * 5).toFixed(1)}px`);
        sp.style.setProperty("--dur", `${(0.75 + Math.random() * 0.35).toFixed(2)}s`);
        sp.style.setProperty("--col", colors[i % colors.length]);
        document.body.appendChild(sp);
        setTimeout(() => sp.remove(), 1200);
      }
    }, delay);
  });
  playSfx("chime");
  triggerHaptic("HEAVY");
  if (navigator.vibrate) {
    try { navigator.vibrate([35, 45, 70, 40, 50]); } catch (_) {}
  }
}

/* ---------------- 登录门与身份 ---------------- */
function lockGate() {
  $("gate").classList.remove("closed");
  $("gatePassword").value = "";
  $("gateError").innerHTML = "&nbsp;";
}

async function loadPublicProfiles() {
  try {
    const r = await api("/api/public-profiles");
    if (r.profiles) {
      if (r.profiles.me) {
        $("gateNameMe").textContent = r.profiles.me.nick + (r.profiles.me.bound ? " 🔒" : "");
      }
      if (r.profiles.partner) {
        $("gateNamePartner").textContent = r.profiles.partner.nick + (r.profiles.partner.bound ? " 🔒" : "");
      }
    }
  } catch (_) {}
}

async function tryUnlock() {
  const pwd = $("gatePassword").value.trim();
  if (!pwd) {
    $("gateError").textContent = "先输入我们的专属暗号哦";
    return;
  }
  const btn = $("btnUnlock");
  btn.disabled = true;
  btn.textContent = "正在推开小门…";
  $("gateError").innerHTML = "&nbsp;";

  try {
    const res = await api("/api/auth/login", {
      method: "POST",
      body: {
        role: currentRole,
        password: pwd,
        deviceId: DEVICE_ID,
        deviceInfo: navigator.userAgent.slice(0, 100)
      }
    });
    authToken = res.token;
    currentRole = res.role;
    localStorage.setItem(TOKEN_KEY, authToken);
    localStorage.setItem(ROLE_KEY, currentRole);
    state = { ...state, ...res.state };
    saveCachedState();

    if (state.users?.[currentRole]?.theme) {
      applyThemeVisual(state.users[currentRole].theme);
    }
    renderAll();
    $("gate").classList.add("closed");
    $("gatePassword").blur();

    await initNativeNotifications();
    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
    connectWebSocket();
    scheduleLocalAnniversaryAlarms();
    initBatteryWatcher();

    setTimeout(() => {
      notify(
        currentRole === "partner" ? `欢迎回家，${userObj("partner").nick}` : "欢迎回家",
        `已连上专属双人云空间 · 相爱的第 ${dayNo()} 天`
      );
    }, 380);
  } catch (err) {
    const card = $("gateCard");
    card.classList.remove("shake"); void card.offsetWidth; card.classList.add("shake");
    $("gateError").textContent = err.message || "暗号不太对，想想我们的纪念日？";
  } finally {
    btn.disabled = false;
    btn.textContent = "推开小门";
  }
}

/* ---------------- 自动同步真实手机电量 ---------------- */
async function syncRealBattery(force = false) {
  if (!authToken || !navigator.getBattery) return;
  try {
    const bm = await navigator.getBattery();
    const level = Math.round(bm.level * 100);
    const charging = Boolean(bm.charging);
    if (force || Math.abs(level - lastSyncedBattery) >= 2 || charging !== lastSyncedCharging) {
      lastSyncedBattery = level;
      lastSyncedCharging = charging;
      api("/api/battery", { method: "POST", body: { battery: level, charging } }).catch(() => {});
    }
  } catch (_) {}
}

async function initBatteryWatcher() {
  if (!navigator.getBattery) return;
  try {
    const bm = await navigator.getBattery();
    bm.addEventListener("levelchange", () => syncRealBattery(false));
    bm.addEventListener("chargingchange", () => syncRealBattery(true));
    syncRealBattery(true);
  } catch (_) {}
}

async function bootstrapWithSavedToken() {
  await resolveBestServer();
  loadPublicProfiles();
  checkAppUpdate(false);
  if (!authToken) return;
  try {
    const res = await api("/api/bootstrap");
    currentRole = res.role;
    state = { ...state, ...res.state };
    saveCachedState();
    if (state.users?.[currentRole]?.theme) {
      applyThemeVisual(state.users[currentRole].theme);
    }
    renderAll();
    $("gate").classList.add("closed");
    await initNativeNotifications();
    connectWebSocket();
    scheduleLocalAnniversaryAlarms();
    initBatteryWatcher();
    initBatteryWatcher();
  } catch (_) {}
}

/* ---------------- 视图切换 ---------------- */
function switchTab(tab) {
  playTabNote(tab);
  triggerHaptic("LIGHT");
  activeTab = tab;
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));

  if (tab === "chat") {
    $("scroll").style.display = "none";
    $("view-chat").hidden = false;
    $("chatUnreadDot").hidden = true;
    renderChatMessages(true);
  } else {
    document.documentElement.classList.remove("chat-kb-open");
    $("view-chat").hidden = true;
    $("scroll").style.display = "";
    document.querySelectorAll(".scroll .view").forEach((v) => v.classList.toggle("active", v.id === `view-${tab}`));
    $("scroll").scrollTop = 0;
  }
}

/* ---------------- 事件绑定 ---------------- */
function bind() {
  // 底部 6 栏导航
  document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));

  // 主题切换（支持 4 套氛围皮肤）
  document.querySelectorAll("#themeSwitcher .seg").forEach((b) => b.addEventListener("click", () => switchTheme(b.dataset.themeTarget)));
  $("btnTheme").addEventListener("click", () => {
    const cur = document.documentElement.dataset.theme || "sakura";
    const next = ALL_THEMES[(ALL_THEMES.indexOf(cur) + 1) % ALL_THEMES.length];
    switchTheme(next);
  });
  if ($("themePicks")) {
    $("themePicks").addEventListener("click", (e) => {
      const b = e.target.closest("[data-theme-pick]");
      if (!b) return;
      switchTheme(b.dataset.themePick);
    });
  }

  // 开屏动画与登录门
  $("btnReplaySplash").addEventListener("click", () => playSplash(true));
  $("splash").addEventListener("click", dismissSplash);
  $("btnPreviewLogin").addEventListener("click", lockGate);
  $("btnSwitchAccount").addEventListener("click", () => { $("sideDrawer").hidden = true; lockGate(); });

  document.querySelectorAll("#gateWho .who").forEach((b) => b.addEventListener("click", () => {
    currentRole = b.dataset.loginRole;
    localStorage.setItem(ROLE_KEY, currentRole);
    document.querySelectorAll("#gateWho .who").forEach((x) => x.classList.toggle("active", x === b));
  }));
  $("btnUnlock").addEventListener("click", tryUnlock);
  $("gatePassword").addEventListener("keydown", (e) => { if (e.key === "Enter") tryUnlock(); });
  $("btnTogglePwd").addEventListener("click", () => {
    const i = $("gatePassword");
    i.type = i.type === "password" ? "text" : "password";
  });

  // 连续轻点 3 次 SINCE 2025 · 01 · 01 可打开服务器配置
  let sinceTapCount = 0, sinceTapTimer = null;
  $("gateSinceTap").addEventListener("click", () => {
    sinceTapCount++;
    clearTimeout(sinceTapTimer);
    sinceTapTimer = setTimeout(() => { sinceTapCount = 0; }, 900);
    if (sinceTapCount >= 3) {
      sinceTapCount = 0;
      $("serverUrlInput").value = localStorage.getItem(CUSTOM_SERVER_KEY) || activeServerUrl;
      openSheet("sheetServer");
    }
  });

  // 触发真实 AI 状态栏通知测试（真机同时直发本地状态栏弹窗，确保立刻可见）
  const triggerTestPush = async () => {
    playSfx("pop");
    if (!authToken) {
      notify("请先推开小门登录", "登录后即可测试真实 DeepSeek 状态栏提醒");
      return;
    }
    try {
      const localRes = await fireSystemStatusBarNotification("LoveSpace · 弹窗测试成功 ✨", "系统状态栏提醒通道已就绪，以后小管家和对方消息都会这样弹窗哦～");
      if (!localRes.ok) {
        notify("需要开启通知权限", localRes.reason);
      } else {
        notify("小管家正在准备提醒…", "正在调用 DeepSeek 生成贴心通知并推送到状态栏");
      }
      await api("/api/ai/test-push", { method: "POST", body: {} });
    } catch (e) {
      notify("提醒发送失败", e.message);
    }
  };
  ["btnPreviewNotify", "btnBell", "btnTestNotify"].forEach((id) => $(id).addEventListener("click", triggerTestPush));

  // 想你了拍一拍
  $("btnMiss").addEventListener("click", async (e) => {
    playSfx("pop");
    burstHearts(e.currentTarget);
    try {
      const r = await api("/api/miss", { method: "POST", body: {} });
      state.missToday = r.missToday;
      $("missLine").innerHTML = `今天互相想了 <b>${state.missToday}</b> 次`;
      notify(`已轻轻拍了拍${userObj(other()).nick}`, `TA 的手机状态栏会收到你的想念（今日第 ${state.missToday} 次）`);
    } catch (err) {
      notify("网络开小差啦", err.message);
    }
  });

  // 修改自己的心情与电量
  document.querySelectorAll(".duo .person").forEach((el) => el.addEventListener("click", () => {
    if (el.dataset.person !== currentRole) {
      const p = userObj(el.dataset.person);
      notify(`${p.nick}此刻`, `${(MOODS[p.mood] || MOODS.sweet).e} ${p.text}（电量 ${p.battery}%）`);
      return;
    }
    const me = userObj(currentRole);
    pickStatusIdx = Math.max(0, STATUS_PRESETS.findIndex((p) => p.mood === me.mood));
    $("statusCustomText").value = me.text || STATUS_PRESETS[pickStatusIdx].text;
    renderMoodGrids();
    openSheet("sheetStatus");
  }));
  $("btnSaveStatus").addEventListener("click", async (e) => {
    const preset = STATUS_PRESETS[pickStatusIdx] || STATUS_PRESETS[0];
    const customText = $("statusCustomText").value.trim() || preset.text;
    try {
      await api("/api/status", { method: "POST", body: { mood: preset.mood, text: customText } });
      syncRealBattery(true);
      playSfx("chime");
      closeSheet(e.target);
      notify("状态已同步", `${partnerDisplayName()}那边已经实时更新啦`);
    } catch (err) {
      notify("保存失败", err.message);
    }
  });

  // 今日一问提交
  $("btnSaveAnswer").addEventListener("click", async (e) => {
    const v = $("answerText").value.trim();
    if (!v) return;
    try {
      await api("/api/questions/answer", { method: "POST", body: { answer: v } });
      $("answerText").value = "";
      closeSheet(e.target);
    } catch (err) {
      notify("提交失败", err.message);
    }
  });

  // 让 DeepSeek 重写一句悄悄话
  $("btnNextWhisper").addEventListener("click", async () => {
    const el = $("whisperText");
    const btn = $("btnNextWhisper");
    btn.disabled = true;
    btn.textContent = "正在构思…";
    el.classList.add("fade");
    try {
      const r = await api("/api/ai/whisper", { method: "POST", body: {} });
      state.cachedWhisper = r.whisper;
      saveCachedState();
      el.textContent = r.whisper;
    } catch (err) {
      notify("小管家打了个盹", err.message);
    } finally {
      el.classList.remove("fade");
      btn.disabled = false;
      btn.textContent = "让小管家重写一句";
    }
  });

  // 贴新便签
  let selectedPaper = "cream";
  $("btnNewNote").addEventListener("click", () => openSheet("sheetNote"));
  $("paperPicks").addEventListener("click", (e) => {
    const b = e.target.closest(".paper");
    if (!b) return;
    selectedPaper = b.dataset.paper;
    document.querySelectorAll(".paper").forEach((x) => x.classList.toggle("active", x === b));
  });
  $("btnSaveNote").addEventListener("click", async (e) => {
    const v = $("noteText").value.trim();
    if (!v) return;
    try {
      await api("/api/notes", { method: "POST", body: { text: v, paper: selectedPaper } });
      $("noteText").value = "";
      closeSheet(e.target);
    } catch (err) {
      notify("贴纸条失败", err.message);
    }
  });

  // 写/编辑心情日记（支持照片）
  $("btnNewDiary").addEventListener("click", () => {
    editingDiaryId = null;
    removeDiaryPhotoFlag = false;
    pendingDiaryPhoto = null;
    $("sheetDiary").querySelector("h3").textContent = "今天的心情是";
    $("btnSaveDiary").textContent = "收进日记本";
    $("diaryTitle").value = "";
    $("diaryBody").value = "";
    $("diaryPhotoLabel").textContent = "配一张照片（可选）";
    $("btnClearDiaryPhoto").hidden = true;
    renderMoodGrids();
    openSheet("sheetDiary");
  });
  $("diaryPhotoInput").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      pendingDiaryPhoto = await compressImageFile(f, 1440, 0.84);
      removeDiaryPhotoFlag = false;
      $("diaryPhotoLabel").textContent = "已选好 1 张配图 ✓";
      $("btnClearDiaryPhoto").hidden = false;
    } catch (err) {
      notify("图片处理失败", err.message);
    }
    e.target.value = "";
  });
  $("btnClearDiaryPhoto").addEventListener("click", () => {
    pendingDiaryPhoto = null;
    removeDiaryPhotoFlag = true;
    $("diaryPhotoLabel").textContent = "配一张照片（可选）";
    $("btnClearDiaryPhoto").hidden = true;
  });
  $("diaryFilters").addEventListener("click", (e) => {
    const b = e.target.closest(".filter");
    if (!b) return;
    diaryFilter = b.dataset.filter;
    renderDiary();
  });
  $("btnSaveDiary").addEventListener("click", async (e) => {
    const text = $("diaryBody").value.trim();
    if (!text) return;
    const btn = $("btnSaveDiary");
    btn.disabled = true;
    btn.textContent = "正在保存…";
    try {
      if (editingDiaryId) {
        await api(`/api/diaries/${editingDiaryId}`, {
          method: "PUT",
          body: {
            mood: pickDiaryMood,
            title: $("diaryTitle").value.trim(),
            text,
            photoData: pendingDiaryPhoto,
            removePhoto: removeDiaryPhotoFlag
          }
        });
        notify("日记已修改", "新的内容已同步到云端");
      } else {
        await api("/api/diaries", {
          method: "POST",
          body: {
            mood: pickDiaryMood,
            title: $("diaryTitle").value.trim(),
            text,
            photoData: pendingDiaryPhoto
          }
        });
      }
      editingDiaryId = null;
      removeDiaryPhotoFlag = false;
      $("diaryTitle").value = "";
      $("diaryBody").value = "";
      pendingDiaryPhoto = null;
      closeSheet(e.target);
    } catch (err) {
      notify("保存日记失败", err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = editingDiaryId ? "保存修改" : "收进日记本";
    }
  });

  // 纪念日日历
  $("calPrev").addEventListener("click", () => { if (--calM < 0) { calM = 11; calY--; } renderCalendar(); });
  $("calNext").addEventListener("click", () => { if (++calM > 11) { calM = 0; calY++; } renderCalendar(); });
  $("btnNewEvent").addEventListener("click", () => {
    $("eventDate").value = ymd(new Date(Date.now() + 7 * DAY));
    openSheet("sheetEvent");
  });
  $("btnSaveEvent").addEventListener("click", async (e) => {
    const title = $("eventTitle").value.trim();
    const date = $("eventDate").value;
    if (!title || !date) return;
    try {
      await api("/api/events", { method: "POST", body: { title, date, remind: $("eventRemind").checked } });
      $("eventTitle").value = "";
      closeSheet(e.target);
    } catch (err) {
      notify("保存失败", err.message);
    }
  });

  // 相册分类筛选 + 上传（含分类）
  $("albumFilters").addEventListener("click", (e) => {
    const b = e.target.closest("[data-album-cat]");
    if (!b) return;
    playSfx("tap");
    albumFilter = b.dataset.albumCat;
    renderAlbum();
  });
  $("uploadPhotoCats").addEventListener("click", (e) => {
    const b = e.target.closest("[data-cat]");
    if (!b) return;
    playSfx("tap");
    uploadPhotoCat = b.dataset.cat;
    document.querySelectorAll("#uploadPhotoCats .cat-opt").forEach((x) => x.classList.toggle("active", x === b));
  });
  $("editPhotoCats").addEventListener("click", (e) => {
    const b = e.target.closest("[data-cat]");
    if (!b) return;
    playSfx("tap");
    editPhotoCat = b.dataset.cat;
    document.querySelectorAll("#editPhotoCats .cat-opt").forEach((x) => x.classList.toggle("active", x === b));
  });

  let pendingAlbumVideoFile = null;
  $("btnNewPhoto").addEventListener("click", () => {
    pendingAlbumPhoto = null;
    pendingAlbumVideoFile = null;
    uploadPhotoCat = albumFilter === "全部" ? "日常" : albumFilter;
    document.querySelectorAll("#uploadPhotoCats .cat-opt").forEach((x) => x.classList.toggle("active", x.dataset.cat === uploadPhotoCat));
    $("photoPreviewImg").hidden = true;
    if ($("photoPreviewVideo")) { $("photoPreviewVideo").hidden = true; $("photoPreviewVideo").src = ""; }
    $("photoDropHint").hidden = false;
    $("photoTitleInput").value = "";
    $("photoStoryInput").value = "";
    openSheet("sheetPhoto");
  });
  $("albumPhotoInput").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      if (f.type.startsWith("video/") || /\.(mp4|webm|mov|m4v)$/i.test(f.name || "")) {
        pendingAlbumVideoFile = f;
        pendingAlbumPhoto = null;
        $("photoPreviewImg").hidden = true;
        if ($("photoPreviewVideo")) {
          $("photoPreviewVideo").src = URL.createObjectURL(f);
          $("photoPreviewVideo").hidden = false;
          $("photoPreviewVideo").play().catch(() => {});
        }
        $("photoDropHint").hidden = true;
      } else {
        pendingAlbumVideoFile = null;
        if ($("photoPreviewVideo")) { $("photoPreviewVideo").hidden = true; $("photoPreviewVideo").src = ""; }
        pendingAlbumPhoto = await compressImageFile(f, 1600, 0.86);
        $("photoPreviewImg").src = pendingAlbumPhoto;
        $("photoPreviewImg").hidden = false;
        $("photoDropHint").hidden = true;
      }
    } catch (err) {
      notify("读取媒体失败", err.message);
    }
    e.target.value = "";
  });
  $("btnSavePhoto").addEventListener("click", async (e) => {
    if (!pendingAlbumPhoto && !pendingAlbumVideoFile) {
      notify("请先选照片、GIF 或视频", "点上方虚线框即可从手机选择");
      return;
    }
    const btn = $("btnSavePhoto");
    btn.disabled = true;
    btn.textContent = "正在加密上传…";
    try {
      let videoUrl = null;
      if (pendingAlbumVideoFile) {
        const up = await uploadRawFile(pendingAlbumVideoFile, "albumvid");
        videoUrl = up.url;
      }
      await api("/api/photos", {
        method: "POST",
        body: {
          photoData: pendingAlbumPhoto || undefined,
          videoUrl: videoUrl || undefined,
          mediaType: videoUrl ? "video" : "image",
          title: $("photoTitleInput").value.trim() || (videoUrl ? "甜蜜小视频" : "甜蜜瞬间"),
          story: $("photoStoryInput").value.trim(),
          category: uploadPhotoCat
        }
      });
      pendingAlbumPhoto = null;
      pendingAlbumVideoFile = null;
      playSfx("chime");
      closeSheet(e.target);
      notify("已存入私密相册", `${partnerDisplayName()}也能实时看到啦`);
    } catch (err) {
      notify("上传失败", err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "存入私密相册";
    }
  });

  // 今天吃什么（使用云端自定义菜单库）
  $("btnEditFoods").addEventListener("click", () => {
    playSfx("tap");
    renderFoodManageList();
    openSheet("sheetFoods");
  });
  $("btnAddFood").addEventListener("click", async () => {
    const emoji = $("foodEmojiInput").value.trim() || "🍽️";
    const name = $("foodNameInput").value.trim();
    if (!name) return;
    try {
      await api("/api/foods", { method: "POST", body: { emoji, name } });
      $("foodNameInput").value = "";
      playSfx("chime");
    } catch (err) {
      notify("添加失败", err.message);
    }
  });
  $("btnFood").addEventListener("click", () => {
    const pool = state.foods && state.foods.length
      ? state.foods.map((f) => [f.emoji, f.name])
      : FOODS;
    const box = $("foodBox");
    box.classList.remove("done");
    box.classList.add("rolling");
    let k = 0;
    const timer = setInterval(() => {
      const [em, nm] = pool[Math.floor(Math.random() * pool.length)];
      $("foodEmoji").textContent = em;
      $("foodName").textContent = nm;
      playSfx("tap");
      if (++k > 12) {
        clearInterval(timer);
        box.classList.remove("rolling");
        box.classList.add("done");
        playSfx("chime");
        triggerHaptic("MEDIUM");
      }
    }, 85);
  });

  // 独立全屏：想和你一起做的事（海边夕阳专属页）
  const openWishStage = () => {
    playSfx("pop");
    $("wishStage").hidden = false;
    const sc = $("wishStage").querySelector(".wish-stage-scroll");
    if (sc) sc.scrollTop = 0;
  };
  const closeWishStage = () => {
    $("wishStage").hidden = true;
  };
  if ($("btnOpenWishStage")) $("btnOpenWishStage").addEventListener("click", (e) => { e.stopPropagation(); openWishStage(); });
  if ($("wishCard")) $("wishCard").addEventListener("click", openWishStage);
  if ($("btnCloseWishStage")) $("btnCloseWishStage").addEventListener("click", closeWishStage);


  // 音效开关 & OTA 检查更新
  $("btnToggleSfx").addEventListener("click", () => {
    sfxEnabled = !sfxEnabled;
    localStorage.setItem(SFX_KEY, sfxEnabled ? "1" : "0");
    $("btnToggleSfx").textContent = sfxEnabled ? "🔊 音效：开" : "🔇 音效：关";
    if (sfxEnabled) playSfx("chime");
  });
  $("btnCheckUpdate").addEventListener("click", () => {
    playSfx("tap");
    checkAppUpdate(true);
  });
  $("btnDownloadUpdate").addEventListener("click", () => {
    if (!latestUpdateInfo) return;
    const url = `${activeServerUrl}${latestUpdateInfo.downloadPath || "/download/love-space.apk"}`;
    window.open(url, "_blank");
  });

  // 愿望清单新增（支持配精美封面图 + 烟花爆炸特效 + 手机震动！）& 圆梦感言纪念照
  let pendingWishCover = null;
  $("btnNewWish").addEventListener("click", () => {
    pendingWishCover = null;
    $("wishInput").value = "";
    if ($("wishCoverPreview")) $("wishCoverPreview").hidden = true;
    if ($("wishCoverHint")) $("wishCoverHint").hidden = false;
    if ($("btnClearWishCover")) $("btnClearWishCover").hidden = true;
    openSheet("sheetWish");
  });
  if ($("wishCoverInput")) {
    $("wishCoverInput").addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        pendingWishCover = await compressImageFile(f, 1440, 0.85);
        $("wishCoverPreview").src = pendingWishCover;
        $("wishCoverPreview").hidden = false;
        $("wishCoverHint").hidden = true;
        $("btnClearWishCover").hidden = false;
      } catch (err) {
        notify("读取封面失败", err.message);
      }
      e.target.value = "";
    });
  }
  if ($("btnClearWishCover")) {
    $("btnClearWishCover").addEventListener("click", () => {
      pendingWishCover = null;
      $("wishCoverPreview").hidden = true;
      $("wishCoverHint").hidden = false;
      $("btnClearWishCover").hidden = true;
    });
  }
  $("btnSaveWish").addEventListener("click", async (e) => {
    const v = $("wishInput").value.trim();
    if (!v) return;
    const btn = $("btnSaveWish");
    btn.disabled = true;
    try {
      await api("/api/wishes", { method: "POST", body: { text: v, coverData: pendingWishCover || undefined } });
      pendingWishCover = null;
      $("wishInput").value = "";
      closeSheet(e.target);
      burstFireworks();
      notify("愿望已许下 🎆", `「${v.slice(0, 18)}」已收进你们的海边之约～`);
    } catch (err) {
      notify("添加失败", err.message);
    } finally {
      btn.disabled = false;
    }
  });

  // 伴侣B专属：完成心愿时上传圆梦合照 & 写下感言
  let completingWishId = null;
  let pendingWcPhoto = null;
  let removeWcPhotoFlag = false;
  const openWishCompleteSheet = (w) => {
    completingWishId = w.id;
    pendingWcPhoto = null;
    removeWcPhotoFlag = false;
    $("wcWishTitle").textContent = `🌅 「${w.text}」`;
    $("wcDateInput").value = w.doneAt || ymd(today());
    $("wcNoteInput").value = w.doneNote || "";
    if (w.donePhoto) {
      $("wcPhotoPreview").src = mediaUrl(w.donePhoto);
      $("wcPhotoPreview").hidden = false;
      $("wcPhotoHint").hidden = true;
      $("btnClearWcPhoto").hidden = false;
    } else {
      $("wcPhotoPreview").hidden = true;
      $("wcPhotoHint").hidden = false;
      $("btnClearWcPhoto").hidden = true;
    }
    $("wcSheetHead").textContent = w.done ? "✨ 编辑圆梦纪念与感言" : "🎆 点亮心愿 · 写下圆梦感言";
    $("btnSaveWishComplete").textContent = w.done ? "保存纪念与感言" : "🎆 点亮心愿并珍藏感言";
    $("btnUncheckWish").hidden = !w.done;
    openSheet("sheetWishComplete");
  };
  if ($("wcPhotoInput")) {
    $("wcPhotoInput").addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        pendingWcPhoto = await compressImageFile(f, 1440, 0.86);
        removeWcPhotoFlag = false;
        $("wcPhotoPreview").src = pendingWcPhoto;
        $("wcPhotoPreview").hidden = false;
        $("wcPhotoHint").hidden = true;
        $("btnClearWcPhoto").hidden = false;
      } catch (err) {
        notify("读取照片失败", err.message);
      }
      e.target.value = "";
    });
  }
  if ($("btnClearWcPhoto")) {
    $("btnClearWcPhoto").addEventListener("click", () => {
      pendingWcPhoto = null;
      removeWcPhotoFlag = true;
      $("wcPhotoPreview").hidden = true;
      $("wcPhotoHint").hidden = false;
      $("btnClearWcPhoto").hidden = true;
    });
  }
  if ($("btnSaveWishComplete")) {
    $("btnSaveWishComplete").addEventListener("click", async (e) => {
      if (!completingWishId) return;
      const btn = $("btnSaveWishComplete");
      btn.disabled = true;
      try {
        await api(`/api/wishes/${completingWishId}/complete`, {
          method: "POST",
          body: {
            doneAt: $("wcDateInput").value || ymd(today()),
            doneNote: $("wcNoteInput").value.trim(),
            donePhotoData: pendingWcPhoto || undefined,
            removeDonePhoto: removeWcPhotoFlag
          }
        });
        pendingWcPhoto = null;
        closeSheet(e.target);
        burstFireworks();
        notify("已珍藏圆梦时刻 🎆", "愿你们把想做的事一件件都变成共同的回忆！");
      } catch (err) {
        notify("保存失败", err.message);
      } finally {
        btn.disabled = false;
      }
    });
  }
  if ($("btnUncheckWish")) {
    $("btnUncheckWish").addEventListener("click", async (e) => {
      if (!completingWishId) return;
      await api(`/api/wishes/${completingWishId}/toggle`, { method: "POST", body: {} }).catch(() => {});
      closeSheet(e.target);
      notify("已改回未完成", "随时可以再次点亮～");
    });
  }

  // 时光胶囊新增
  $("btnNewCapsule").addEventListener("click", () => openSheet("sheetCapsule"));
  $("btnSaveCapsule").addEventListener("click", async (e) => {
    const title = $("capTitleInput").value.trim() || "写给未来的你";
    const unlockDate = $("capDateInput").value;
    const content = $("capBodyInput").value.trim();
    if (!content || !unlockDate) return;
    try {
      await api("/api/capsules", { method: "POST", body: { title, unlockDate, content } });
      $("capTitleInput").value = "";
      $("capBodyInput").value = "";
      closeSheet(e.target);
      notify("时光胶囊已封存 💌", `在 ${unlockDate} 到来前，服务器会严密守护这个秘密`);
    } catch (err) {
      notify("封存失败", err.message);
    }
  });

  // 生成 / 重写 / 删除恋爱月刊
  $("btnGenMag").addEventListener("click", async () => {
    const btn = $("btnGenMag");
    btn.disabled = true;
    btn.textContent = "编撰中…";
    try {
      const r = await api("/api/ai/magazine", { method: "POST", body: {} });
      currentReaderMag = r.magazine;
      $("readerTitle").textContent = `《${r.magazine.title}》`;
      $("readerBody").textContent = r.magazine.content;
      $("btnReaderRewrite").hidden = false;
      $("btnReaderDelete").hidden = false;
      openSheet("sheetReader");
    } catch (err) {
      notify("生成月刊失败", err.message);
    } finally {
      btn.disabled = false;
      btn.innerHTML = `${icon("i-spark", "ic xs")}生成本月`;
    }
  });
  $("btnReaderRewrite").addEventListener("click", async () => {
    if (!currentReaderMag) return;
    const btn = $("btnReaderRewrite");
    btn.disabled = true;
    btn.textContent = "重写中…";
    try {
      const r = await api("/api/ai/magazine", { method: "POST", body: { monthKey: currentReaderMag.monthKey } });
      currentReaderMag = r.magazine;
      $("readerTitle").textContent = `《${r.magazine.title}》`;
      $("readerBody").textContent = r.magazine.content;
      notify("月刊已重写完成", "小管家已经重新执笔排版啦～");
    } catch (err) {
      notify("重写失败", err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "🔄 重写";
    }
  });
  $("btnReaderDelete").addEventListener("click", async (e) => {
    if (!currentReaderMag) return;
    if (!confirm("确定删除这期恋爱月刊吗？删除后可以随时重新生成。")) return;
    await api(`/api/magazines/${currentReaderMag.id}`, { method: "DELETE" }).catch(() => {});
    currentReaderMag = null;
    closeSheet(e.target);
    notify("已删除月刊", "随时可以点「生成本月」重新编撰");
  });

  // 经期小暖炉独立全屏界面 + 专属经期日历 + DeepSeek 定时预测
  const openPeriodStage = () => {
    playSfx("pop");
    pCalY = today().getFullYear();
    pCalM = today().getMonth();
    pCalSel = ymd(today());
    renderPeriodCalendar();
    const info = classifyPeriodDay(pCalSel);
    if ($("pCalInfo")) $("pCalInfo").innerHTML = `<b>今天（${pCalSel}）</b> · ${info.label}<br>${esc(info.tip)}`;
    $("periodStage").hidden = false;
  };
  if ($("btnOpenPeriodStage")) $("btnOpenPeriodStage").addEventListener("click", openPeriodStage);
  if ($("btnClosePeriodStage")) $("btnClosePeriodStage").addEventListener("click", () => { $("periodStage").hidden = true; });
  if ($("pCalPrev")) $("pCalPrev").addEventListener("click", () => { if (--pCalM < 0) { pCalM = 11; pCalY--; } renderPeriodCalendar(); });
  if ($("pCalNext")) $("pCalNext").addEventListener("click", () => { if (++pCalM > 11) { pCalM = 0; pCalY++; } renderPeriodCalendar(); });
  if ($("btnPeriodAiPredict")) {
    $("btnPeriodAiPredict").addEventListener("click", async () => {
      const btn = $("btnPeriodAiPredict");
      btn.disabled = true;
      btn.textContent = "DeepSeek 推算中…";
      try {
        await api("/api/period/ai-predict", { method: "POST", body: {} });
        playSfx("chime");
        notify("DeepSeek 预测已更新 ✨", "经期、排卵期与安全期已重新标注在日历中～");
      } catch (err) {
        notify("预测失败", err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = "↻ 重新预测";
      }
    });
  }
  if ($("btnStageTea")) $("btnStageTea").addEventListener("click", () => $("btnComfortTea").click());
  if ($("btnStageAi")) $("btnStageAi").addEventListener("click", () => $("btnComfortAi").click());

  // 经期小暖炉交互
  $("btnPeriodAction").addEventListener("click", async () => {
    const p = state.period || {};
    if (p.activeLog) {
      await api("/api/period/end", { method: "POST", body: { id: p.activeLog.id } }).catch(() => {});
      notify("辛苦啦 🌙", "已记录本次经期结束，记得继续注意保暖哦～");
    } else {
      $("periodStartInput").value = ymd(today());
      $("periodNoteInput").value = "";
      selectedPainLevel = 1;
      document.querySelectorAll("#painPicks .pain-opt").forEach((b) => b.classList.toggle("active", Number(b.dataset.pain) === 1));
      openSheet("sheetPeriod");
    }
  });
  $("painPicks").addEventListener("click", (e) => {
    const b = e.target.closest(".pain-opt");
    if (!b) return;
    selectedPainLevel = Number(b.dataset.pain);
    document.querySelectorAll("#painPicks .pain-opt").forEach((x) => x.classList.toggle("active", x === b));
  });
  $("btnSavePeriodStart").addEventListener("click", async (e) => {
    const startDate = $("periodStartInput").value || ymd(today());
    const note = $("periodNoteInput").value.trim();
    await api("/api/period/start", { method: "POST", body: { startDate, painLevel: selectedPainLevel, note } }).catch(() => {});
    closeSheet(e.target);
    notify("已记录到经期小暖炉 🌙", "已经温柔通知对方这几天要加倍照顾你啦～");
  });
  $("btnComfortTea").addEventListener("click", async () => {
    try {
      const r = await api("/api/period/comfort", { method: "POST", body: { kind: "tea", sendToChat: true } });
      const box = $("periodComfortMsg");
      box.textContent = r.comfort;
      box.hidden = false;
      notify("温暖已送达 ☕", "红糖姜茶与暖宝宝提醒已经发给对方啦～");
    } catch (err) {
      notify("发送失败", err.message);
    }
  });
  $("btnComfortAi").addEventListener("click", async () => {
    const btn = $("btnComfortAi");
    btn.disabled = true;
    btn.textContent = "💗 正在安慰…";
    playSfx("tap");
    try {
      const r = await api("/api/period/comfort", { method: "POST", body: { kind: "ai", sendToChat: true } });
      const box = $("periodComfortMsg");
      box.textContent = r.comfort;
      box.hidden = false;
      playSfx("chime");
      notify("安慰已送达 💗", r.comfort.slice(0, 48));
    } catch (err) {
      notify("请求失败", err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "💗 求安慰";
    }
  });

  // 相册/日记/树洞灯箱：保存原图下载 + 相册编辑与删除
  let currentLightboxUrl = "";
  let currentLightboxTitle = "";
  if ($("btnLbDownload")) {
    $("btnLbDownload").addEventListener("click", async () => {
      if (!currentLightboxUrl) return;
      playSfx("pop");
      const sep = currentLightboxUrl.includes("?") ? "&" : "?";
      const dlUrl = `${currentLightboxUrl}${sep}download=1`;
      const safeTitle = (currentLightboxTitle || "LoveSpace").replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 24);

      if (IS_NATIVE) {
        // 安卓原生端直接调起系统下载通道保存至手机相册/下载目录
        window.open(dlUrl, "_system") || window.open(dlUrl, "_blank");
        notify("正在保存原图 ⬇", "已调起系统下载，保存到手机下载/相册目录");
        return;
      }
      try {
        const resp = await fetch(currentLightboxUrl);
        if (!resp.ok) throw new Error("fetch failed");
        const blob = await resp.blob();
        const ext = (blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
        const objUrl = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = objUrl;
        a.download = `LoveSpace-${safeTitle}-${Date.now().toString().slice(-4)}.${ext}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
        notify("原图已开始下载 ⬇", "已为你保存高清原图到本地");
      } catch (_) {
        window.open(dlUrl, "_blank");
      }
    });
  }

  $("btnLbEdit").addEventListener("click", () => {
    const p = (state.photos || []).find((x) => x.id === currentLightboxPhotoId);
    if (!p) return;
    $("editPhotoTitle").value = p.title || "";
    $("editPhotoStory").value = p.story || "";
    editPhotoCat = p.category || "日常";
    document.querySelectorAll("#editPhotoCats .cat-opt").forEach((x) => x.classList.toggle("active", x.dataset.cat === editPhotoCat));
    $("lightbox").hidden = true;
    openSheet("sheetEditPhoto");
  });
  $("btnSaveEditPhoto").addEventListener("click", async (e) => {
    if (!currentLightboxPhotoId) return;
    await api(`/api/photos/${currentLightboxPhotoId}`, {
      method: "PATCH",
      body: {
        title: $("editPhotoTitle").value.trim(),
        story: $("editPhotoStory").value.trim(),
        category: editPhotoCat
      }
    }).catch((err) => notify("修改失败", err.message));
    playSfx("chime");
    closeSheet(e.target);
    notify("照片文字已更新", "标题、分类与故事已同步到云端");
  });
  $("btnLbDelete").addEventListener("click", async () => {
    if (!currentLightboxPhotoId) return;
    if (!confirm("确定从私密相册删除这张照片吗？")) return;
    await api(`/api/photos/${currentLightboxPhotoId}`, { method: "DELETE" }).catch(() => {});
    currentLightboxPhotoId = null;
    $("lightbox").hidden = true;
    notify("已删除照片", "相册已实时同步");
  });

  // AI 提醒开关同步
  ["swAnniv", "swMood", "swMag"].forEach((id) => {
    $(id).addEventListener("change", () => {
      api("/api/ai/settings", {
        method: "POST",
        body: {
          annivRemind: $("swAnniv").checked,
          moodCare: $("swMood").checked,
          monthlyMag: $("swMag").checked
        }
      }).catch(() => {});
    });
  });

  // 侧边抽屉（跟手拖拽卡片感 + 流畅垂直滚动 + 齿轮按钮打开 + 我们的小事快捷跳转）
  const drawerMask = $("sideDrawer");
  const drawerPanel = drawerMask ? drawerMask.querySelector(".drawer-panel") : null;
  let drawerOpenState = false;

  const openDrawer = () => {
    if (!drawerMask || !drawerPanel) return;
    playSfx("tap");
    drawerOpenState = true;
    drawerPanel.classList.remove("dragging", "snap");
    drawerPanel.style.transform = "";
    drawerMask.style.background = "";
    drawerMask.hidden = false;
  };
  const closeDrawer = () => {
    if (!drawerMask || !drawerPanel || drawerMask.hidden) return;
    drawerOpenState = false;
    drawerPanel.classList.remove("dragging");
    drawerPanel.classList.add("snap");
    drawerPanel.style.transform = "translateX(100%)";
    drawerMask.style.background = "rgba(36, 26, 20, 0)";
    setTimeout(() => {
      if (!drawerOpenState) {
        drawerMask.hidden = true;
        drawerPanel.classList.remove("snap");
        drawerPanel.style.transform = "";
        drawerMask.style.background = "";
      }
    }, 260);
  };
  if ($("btnOpenDrawerHome")) $("btnOpenDrawerHome").addEventListener("click", openDrawer);
  if ($("btnOpenDrawerUs")) $("btnOpenDrawerUs").addEventListener("click", openDrawer);
  if ($("btnCloseDrawer")) $("btnCloseDrawer").addEventListener("click", closeDrawer);
  if (drawerMask) {
    drawerMask.addEventListener("click", (e) => {
      if (e.target === drawerMask) closeDrawer();
    });
  }
  document.querySelectorAll("[data-jump-card]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cardId = btn.dataset.jumpCard;
      closeDrawer();
      if (cardId === "wishCard") {
        setTimeout(() => {
          $("wishStage").hidden = false;
          const sc = $("wishStage").querySelector(".wish-stage-scroll");
          if (sc) sc.scrollTop = 0;
        }, 140);
        return;
      }
      switchTab("us");
      setTimeout(() => {
        const el = $(cardId);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 160);
    });
  });

  // 跟手卡片拖拽手势（仅当水平位移明显大于垂直位移时接管，绝不阻断抽屉内部垂直滚动）
  let dragStartX = 0, dragStartY = 0, dragStartTime = 0;
  let dragMode = ""; // "opening" | "closing" | ""
  let dragLocked = false; // "x" | "y" | false
  let dragPanelW = 312;
  let lastDragOffset = 0;

  $("phone").addEventListener("touchstart", (e) => {
    const t = e.touches?.[0];
    if (!t || !drawerMask || !drawerPanel) return;
    if (!$("gate").classList.contains("closed")) return;
    const rect = $("phone").getBoundingClientRect();
    dragStartX = t.clientX;
    dragStartY = t.clientY;
    dragStartTime = Date.now();
    dragLocked = false;
    dragMode = "";
    lastDragOffset = 0;

    if (drawerMask.hidden) {
      if ((rect.right - t.clientX) <= 44) {
        dragMode = "opening";
        dragPanelW = Math.min(312, rect.width * 0.84);
      }
    } else {
      dragMode = "closing";
      dragPanelW = drawerPanel.getBoundingClientRect().width || Math.min(312, rect.width * 0.84);
    }
  }, { passive: true });

  $("phone").addEventListener("touchmove", (e) => {
    if (!dragMode || !drawerMask || !drawerPanel) return;
    const t = e.touches?.[0];
    if (!t) return;
    const dx = t.clientX - dragStartX;
    const dy = t.clientY - dragStartY;

    if (!dragLocked) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) >= Math.abs(dx) * 0.95) {
        // 用户在上下滑动，立即放行垂直滚动
        dragLocked = "y";
        dragMode = "";
        return;
      }
      if (dragMode === "opening" && dx > 0) { dragMode = ""; return; }
      if (dragMode === "closing" && dx < 0) { dragMode = ""; return; }
      dragLocked = "x";
      if (dragMode === "opening") {
        drawerMask.hidden = false;
        drawerPanel.classList.remove("snap");
        drawerPanel.classList.add("dragging");
        drawerPanel.style.transform = `translateX(${dragPanelW}px)`;
      } else {
        drawerPanel.classList.remove("snap");
        drawerPanel.classList.add("dragging");
      }
    }

    if (dragLocked === "x") {
      if (dragMode === "opening") {
        const offset = Math.max(0, Math.min(dragPanelW, dragPanelW + dx));
        lastDragOffset = offset;
        const prog = 1 - offset / dragPanelW;
        drawerPanel.style.transform = `translateX(${offset}px)`;
        drawerMask.style.background = `rgba(36, 26, 20, ${(0.34 * prog).toFixed(3)})`;
      } else if (dragMode === "closing") {
        const offset = Math.max(0, Math.min(dragPanelW, dx));
        lastDragOffset = offset;
        const prog = 1 - offset / dragPanelW;
        drawerPanel.style.transform = `translateX(${offset}px)`;
        drawerMask.style.background = `rgba(36, 26, 20, ${(0.34 * prog).toFixed(3)})`;
      }
    }
  }, { passive: true });

  const finishDrawerDrag = () => {
    if (!dragMode || dragLocked !== "x" || !drawerMask || !drawerPanel) {
      dragMode = "";
      dragLocked = false;
      return;
    }
    const elapsed = Math.max(1, Date.now() - dragStartTime);
    const ratio = lastDragOffset / dragPanelW;
    const shouldOpen = dragMode === "opening"
      ? (ratio < 0.72 || (elapsed < 220 && ratio < 0.9))
      : (ratio < 0.28 && !(elapsed < 220 && ratio > 0.1));

    drawerPanel.classList.remove("dragging");
    drawerPanel.classList.add("snap");
    if (shouldOpen) {
      drawerOpenState = true;
      drawerPanel.style.transform = "translateX(0)";
      drawerMask.style.background = "rgba(36, 26, 20, .34)";
      playSfx("tap");
      setTimeout(() => {
        if (drawerOpenState) {
          drawerPanel.classList.remove("snap");
          drawerPanel.style.transform = "";
          drawerMask.style.background = "";
        }
      }, 280);
    } else {
      closeDrawer();
    }
    dragMode = "";
    dragLocked = false;
  };
  $("phone").addEventListener("touchend", finishDrawerDrag, { passive: true });
  $("phone").addEventListener("touchcancel", finishDrawerDrag, { passive: true });

  // 四季全应用氛围特效切换
  if ($("seasonPicks")) {
    $("seasonPicks").addEventListener("click", (e) => {
      const b = e.target.closest("[data-season]");
      if (!b) return;
      playSfx("tap");
      applySeasonFx(b.dataset.season);
    });
  }

  // 树洞右上角三横线菜单 & 伴侣B柔光背景开关
  const closeChatMenu = () => {
    if ($("chatMenuPop")) $("chatMenuPop").hidden = true;
  };
  if ($("btnChatMenu")) {
    $("btnChatMenu").addEventListener("click", (e) => {
      e.stopPropagation();
      playSfx("tap");
      $("chatMenuPop").hidden = !$("chatMenuPop").hidden;
    });
  }
  document.addEventListener("click", (e) => {
    if ($("chatMenuPop") && !$("chatMenuPop").hidden && !e.target.closest(".chat-menu-anchor")) {
      closeChatMenu();
    }
  });
  const applyChatBg = (on) => {
    if ($("chatBackdropBg")) $("chatBackdropBg").classList.toggle("off", !on);
    if ($("btnToggleChatBg")) $("btnToggleChatBg").textContent = on ? "🌸 树洞背景：开" : "🌸 树洞背景：关";
  };
  applyChatBg(localStorage.getItem(CHAT_BG_KEY) !== "0");
  if ($("btnToggleChatBg")) {
    $("btnToggleChatBg").addEventListener("click", () => {
      const next = localStorage.getItem(CHAT_BG_KEY) === "0";
      localStorage.setItem(CHAT_BG_KEY, next ? "1" : "0");
      applyChatBg(next);
      closeChatMenu();
    });
  }
  if ($("chatWpInput")) {
    $("chatWpInput").addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      closeChatMenu();
      try {
        const imgData = await compressImageFile(f, 1440, 0.86);
        await api("/api/chat/wallpaper", { method: "POST", body: { imageData: imgData } });
        localStorage.setItem(CHAT_BG_KEY, "1");
        applyChatBg(true);
        playSfx("chime");
        notify("树洞壁纸已更换 🖼️", "新的专属背景已同步到云端啦～");
      } catch (err) {
        notify("更换壁纸失败", err.message);
      }
      e.target.value = "";
    });
  }
  if ($("btnResetChatWp")) {
    $("btnResetChatWp").addEventListener("click", async () => {
      closeChatMenu();
      await api("/api/chat/wallpaper", { method: "POST", body: { reset: true } }).catch(() => {});
      notify("已恢复默认壁纸 🌸", "树洞已切回默认伴侣B柔光背景");
    });
  }

  // 树洞清空聊天记录（需输入管理员清空密码）
  $("btnClearChatOpen").addEventListener("click", () => {
    closeChatMenu();
    playSfx("tap");
    $("clearChatPwdInput").value = "";
    openSheet("sheetClearChat");
  });
  $("btnConfirmClearChat").addEventListener("click", async (e) => {
    const password = $("clearChatPwdInput").value.trim();
    if (!password) {
      notify("请输入清除权限密码", "需要正确密码才能清空全部记录");
      return;
    }
    const btn = $("btnConfirmClearChat");
    btn.disabled = true;
    try {
      await api("/api/chat/clear", { method: "POST", body: { password } });
      $("clearChatPwdInput").value = "";
      playSfx("chime");
      closeSheet(e.target);
      notify("树洞已打扫干净 🌸", "所有历史聊天记录已安全清空");
    } catch (err) {
      notify("验证未通过 🔒", err.message);
    } finally {
      btn.disabled = false;
    }
  });

  // 资料、爱称备注、暗号修改与本机解绑
  $("btnOpenProfile").addEventListener("click", () => {
    closeDrawer();
    pendingAvatarPhoto = null;
    $("profileAvPreview").innerHTML = avatarHtml(currentRole);
    $("profileNickInput").value = userObj(currentRole).nick || "";
    $("profileAliasInput").value = userObj(currentRole).partnerAlias || "";
    $("profileNewPwd").value = "";
    $("profileSecAnswer").value = "";
    openSheet("sheetProfile");
  });
  $("profileAvInput").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      pendingAvatarPhoto = await compressImageFile(f, 512, 0.86);
      $("profileAvPreview").innerHTML = `<img src="${pendingAvatarPhoto}" alt="" />`;
    } catch (err) {
      notify("读取头像失败", err.message);
    }
    e.target.value = "";
  });
  $("btnSaveProfile").addEventListener("click", async (e) => {
    const newPwd = $("profileNewPwd").value.trim();
    const secAns = $("profileSecAnswer").value.trim();
    if (newPwd && !secAns) {
      notify("密保验证未通过 🔒", "请填写正确的密保答案哦～");
      return;
    }
    const btn = $("btnSaveProfile");
    btn.disabled = true;
    try {
      await api("/api/profile", {
        method: "POST",
        body: {
          nick: $("profileNickInput").value.trim(),
          partnerAlias: $("profileAliasInput").value.trim(),
          avatarData: pendingAvatarPhoto,
          newPassword: newPwd || undefined,
          securityAnswer: secAns || undefined
        }
      });
      pendingAvatarPhoto = null;
      playSfx("chime");
      closeSheet(e.target);
      notify("资料已更新", "昵称、爱称备注与设置已同步到云端");
    } catch (err) {
      notify("保存失败", err.message);
    } finally {
      btn.disabled = false;
    }
  });
  $("btnUnbindDevice").addEventListener("click", async (e) => {
    if (!confirm("确定解除当前账号与本机的绑定吗？解除后将退回登录门，你可以换新手机登录或切换身份。")) return;
    try {
      await api("/api/auth/unbind-device", { method: "POST", body: {} });
      authToken = "";
      localStorage.removeItem(TOKEN_KEY);
      if (ws) { ws.onclose = null; ws.close(); }
      closeSheet(e.target);
      lockGate();
      loadPublicProfiles();
      notify("已解除本机绑定", "现在可以在新手机登录或切换身份啦");
    } catch (err) {
      notify("解绑失败", err.message);
    }
  });

  // 服务器线路配置
  $("btnOpenServerCfg").addEventListener("click", () => {
    $("sideDrawer").hidden = true;
    $("serverUrlInput").value = localStorage.getItem(CUSTOM_SERVER_KEY) || activeServerUrl;
    openSheet("sheetServer");
  });
  $("btnResetServerUrl").addEventListener("click", async (e) => {
    localStorage.removeItem(CUSTOM_SERVER_KEY);
    await resolveBestServer();
    if (authToken) connectWebSocket();
    closeSheet(e.target);
    notify("已恢复自动线路", `当前连接：${activeServerUrl}`);
  });
  $("btnSaveServerUrl").addEventListener("click", async (e) => {
    const v = $("serverUrlInput").value.trim().replace(/\/+$/, "");
    if (v) localStorage.setItem(CUSTOM_SERVER_KEY, v);
    else localStorage.removeItem(CUSTOM_SERVER_KEY);
    await resolveBestServer();
    if (authToken) connectWebSocket();
    closeSheet(e.target);
    notify("线路已更新", `当前连接：${activeServerUrl}`);
  });

  // ================= 三人专属群聊交互 =================
  const insertButlerPrompt = (promptStr) => {
    const inp = $("chatInput");
    if (promptStr.endsWith("：") || promptStr.endsWith(" ")) {
      inp.value = promptStr;
      inp.focus();
    } else {
      inp.value = promptStr;
      sendChatMessage();
    }
  };
  $("butlerChips").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-prompt]");
    if (chip) insertButlerPrompt(chip.dataset.prompt);
  });

  let lastTypingSent = 0;
  $("chatInput").addEventListener("input", () => {
    const inp = $("chatInput");
    inp.style.height = "auto";
    inp.style.height = `${Math.min(92, inp.scrollHeight)}px`;
    if (ws && ws.readyState === 1 && Date.now() - lastTypingSent > 1800) {
      lastTypingSent = Date.now();
      ws.send(JSON.stringify({ type: "typing" }));
    }
  });

  $("chatInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendChatMessage();
    }
  });
  $("btnSendChat").addEventListener("click", () => sendChatMessage());

  // 树洞发送照片 / GIF动图 / 视频 / Word与文本文件
  $("chatImgInput").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      if (f.type.startsWith("video/") || /\.(mp4|webm|mov|m4v)$/i.test(f.name || "")) {
        notify("正在上传视频 🎬", "请稍候，上传后双方即可直接在树洞播放");
        const up = await uploadRawFile(f, "chatvid");
        await api("/api/chat/send", { method: "POST", body: { content: $("chatInput").value.trim(), videoUrl: up.url } });
      } else {
        const imgData = await compressImageFile(f, 1440, 0.85);
        await api("/api/chat/send", { method: "POST", body: { content: $("chatInput").value.trim(), imageData: imgData } });
      }
      $("chatInput").value = "";
      $("chatInput").style.height = "auto";
      playSfx("pop");
    } catch (err) {
      notify("发送失败", err.message);
    }
    e.target.value = "";
  });

  if ($("chatFileInput")) {
    $("chatFileInput").addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        if (f.type === "image/gif" || /\.gif$/i.test(f.name || "")) {
          const gifData = await compressImageFile(f, 1440, 0.9);
          await api("/api/chat/send", { method: "POST", body: { content: $("chatInput").value.trim(), imageData: gifData } });
        } else if (f.type.startsWith("video/") || /\.(mp4|webm|mov|m4v)$/i.test(f.name || "")) {
          notify("正在上传视频 🎬", "正在流式上传视频到树洞…");
          const up = await uploadRawFile(f, "chatvid");
          await api("/api/chat/send", { method: "POST", body: { content: $("chatInput").value.trim(), videoUrl: up.url } });
        } else {
          notify("正在上传文档 📄", `正在发送《${f.name}》…`);
          const up = await uploadRawFile(f, "chatdoc");
          await api("/api/chat/send", {
            method: "POST",
            body: { content: $("chatInput").value.trim(), fileUrl: up.url, fileName: up.fileName, fileSize: up.size }
          });
        }
        $("chatInput").value = "";
        $("chatInput").style.height = "auto";
        playSfx("pop");
      } catch (err) {
        notify("文件发送失败", err.message);
      }
      e.target.value = "";
    });
  }

  // 小窝聊天记录全套搜索（支持关键词、发送人、图片、日期，保留3个月）
  let chatSearchFilter = "all";
  async function runChatSearch() {
    const q = $("chatSearchInput").value.trim();
    const date = $("chatSearchDate").value;
    let sender = "all";
    let type = "all";
    if (chatSearchFilter === "me") sender = currentRole;
    else if (chatSearchFilter === "partner") sender = other();
    else if (chatSearchFilter === "butler") sender = "butler";
    else if (chatSearchFilter === "image") type = "image";

    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (sender !== "all") params.set("sender", sender);
    if (type !== "all") params.set("type", type);
    if (date) params.set("date", date);

    const box = $("chatSearchResults");
    box.innerHTML = `<p class="empty">正在检索近 3 个月记录…</p>`;
    try {
      const r = await api(`/api/chat/search?${params.toString()}`);
      const rows = r.results || [];
      if (!rows.length) {
        box.innerHTML = `<p class="empty">近 3 个月内没有找到匹配的聊天记录</p>`;
        return;
      }
      const highlight = (text) => {
        const safe = esc(text);
        if (!q) return safe;
        const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
        return safe.replace(re, (m) => `<mark>${m}</mark>`);
      };
      box.innerHTML = rows.map((m) => {
        const label = m.sender === "butler" ? "✦ 恋爱管家" : nickOf(m.sender);
        const imgUrl = m.imageUrl ? mediaUrl(m.imageUrl) : "";
        return `<div class="cs-item">
          <span class="cs-av">${avatarHtml(m.sender)}</span>
          <div class="cs-body">
            <div class="cs-head"><span>${esc(label)}</span><span>${relTime(m.ts)}</span></div>
            ${m.content ? `<div class="cs-text">${highlight(m.content)}</div>` : ""}
            ${imgUrl ? `<img class="cs-thumb" src="${esc(imgUrl)}" alt="" data-lb="${esc(imgUrl)}" data-lb-title="${esc(label)}分享的图片" data-lb-date="${relTime(m.ts)}" />` : ""}
          </div>
        </div>`;
      }).join("");
    } catch (err) {
      box.innerHTML = `<p class="empty">检索失败：${esc(err.message)}</p>`;
    }
  }

  $("btnChatSearch").addEventListener("click", () => {
    closeChatMenu();
    playSfx("tap");
    $("csPartnerBtn").textContent = partnerDisplayName();
    $("chatSearchInput").value = "";
    $("chatSearchDate").value = "";
    chatSearchFilter = "all";
    document.querySelectorAll("#chatSearchFilters .filter").forEach((x) => x.classList.toggle("active", x.dataset.csFilter === "all"));
    openSheet("sheetChatSearch");
    runChatSearch();
  });
  $("btnRunChatSearch").addEventListener("click", () => { playSfx("tap"); runChatSearch(); });
  $("chatSearchInput").addEventListener("keydown", (e) => { if (e.key === "Enter") runChatSearch(); });
  $("chatSearchDate").addEventListener("change", () => runChatSearch());
  $("chatSearchFilters").addEventListener("click", (e) => {
    const b = e.target.closest("[data-cs-filter]");
    if (!b) return;
    playSfx("tap");
    chatSearchFilter = b.dataset.csFilter;
    document.querySelectorAll("#chatSearchFilters .filter").forEach((x) => x.classList.toggle("active", x === b));
    runChatSearch();
  });

  // 小窝 Emoji 面板 & 手机输入法唤醒零间距贴合控制
  renderEmojiTray();
  const scrollChatBottomSoon = () => {
    const box = $("chatMessages");
    if (!box) return;
    requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; });
    setTimeout(() => { box.scrollTop = box.scrollHeight; }, 160);
  };

  let maxViewportH = Math.max(window.innerHeight || 0, window.visualViewport?.height || 0);
  let kbShrunkActive = false;

  const setChatKbState = (open) => {
    document.documentElement.classList.toggle("chat-kb-open", open);
    if (open) {
      $("emojiTray").hidden = true;
      scrollChatBottomSoon();
    }
  };

  const syncViewportKeyboard = () => {
    const curH = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    if (!curH) return;
    const activeEl = document.activeElement;
    const isTextFocused = Boolean(activeEl && (activeEl.tagName === "TEXTAREA" || (activeEl.tagName === "INPUT" && !["checkbox", "file", "button", "radio"].includes(activeEl.type))));
    if (!isTextFocused && curH > maxViewportH) {
      maxViewportH = curH;
    } else if (curH > maxViewportH) {
      maxViewportH = curH;
    }
    const shrunk = (maxViewportH - curH) > 120;
    if (shrunk) {
      kbShrunkActive = true;
      document.documentElement.classList.add("kb-open");
      if (activeTab === "chat") setChatKbState(true);
    } else if (kbShrunkActive) {
      // 用户通过输入法收起键或返回手势关闭了软键盘
      kbShrunkActive = false;
      document.documentElement.classList.remove("kb-open");
      setChatKbState(false);
      if (document.activeElement === $("chatInput")) {
        $("chatInput").blur();
      }
    }
  };
  window.addEventListener("resize", syncViewportKeyboard, { passive: true });
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", syncViewportKeyboard, { passive: true });
  }

  $("btnToggleEmoji").addEventListener("click", () => {
    playSfx("tap");
    const willOpen = $("emojiTray").hidden;
    if (willOpen) {
      $("chatInput").blur();
      setChatKbState(false);
    }
    $("emojiTray").hidden = !willOpen;
  });
  $("chatInput").addEventListener("focus", () => {
    setChatKbState(true);
  });
  $("chatInput").addEventListener("blur", () => {
    setTimeout(() => {
      if (document.activeElement !== $("chatInput") && !kbShrunkActive) {
        setChatKbState(false);
      }
    }, 80);
  });
  $("chatInput").addEventListener("click", () => {
    $("emojiTray").hidden = true;
    setChatKbState(true);
  });
  // 点发送按钮时保持不无故闪烁，发送后仍可顺畅继续输入或轻点空白处收起键盘
  $("btnSendChat").addEventListener("pointerdown", (e) => {
    if (document.activeElement === $("chatInput")) {
      e.preventDefault();
    }
  });
  $("chatMessages").addEventListener("click", () => {
    if (document.activeElement === $("chatInput")) {
      $("chatInput").blur();
      kbShrunkActive = false;
      document.documentElement.classList.remove("kb-open");
      setChatKbState(false);
    }
  });
  $("emojiTray").addEventListener("click", async (e) => {
    const tabBtn = e.target.closest("[data-et-tab]");
    if (tabBtn) {
      const mode = tabBtn.dataset.etTab;
      document.querySelectorAll("#emojiTray .et-tab").forEach((b) => b.classList.toggle("active", b === tabBtn));
      $("emojiGrid").hidden = mode !== "emoji";
      $("stickerGrid").hidden = mode !== "sticker";
      $("btnManageStickers").hidden = mode !== "sticker";
      return;
    }
    if (e.target.id === "btnManageStickers") {
      stickerManageMode = !stickerManageMode;
      $("btnManageStickers").textContent = stickerManageMode ? "完成" : "管理";
      renderEmojiTray();
      return;
    }
    const delStk = e.target.closest("[data-del-sticker]");
    if (delStk) {
      await api(`/api/stickers/${delStk.dataset.delSticker}`, { method: "DELETE" }).catch(() => {});
      return;
    }
    const sendStk = e.target.closest("[data-send-sticker]");
    if (sendStk) {
      $("emojiTray").hidden = true;
      playSfx("pop");
      await api("/api/chat/send", { method: "POST", body: { stickerUrl: sendStk.dataset.sendSticker } })
        .catch((err) => notify("发送表情失败", err.message));
      return;
    }
    const b = e.target.closest("[data-emoji]");
    if (!b) return;
    playSfx("tap");
    const inp = $("chatInput");
    inp.value += b.dataset.emoji;
  });

  if ($("stickerAddInput")) {
    $("stickerAddInput").addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const imgData = await compressImageFile(f, 512, 0.88);
        await api("/api/stickers", { method: "POST", body: { imageData: imgData } });
        playSfx("chime");
        notify("已收入收藏表情包 ⭐", "随时点开表情栏就能像 QQ 一样一键发出啦～");
      } catch (err) {
        notify("收藏失败", err.message);
      }
      e.target.value = "";
    });
  }

  // 树洞长按消息气泡弹出表情回应栏 + 收藏图片为表情包
  let mrpTargetMsgId = null;
  let mrpTargetStkSrc = "";
  let lpTimer = null;
  const openMsgReactPop = (msgId, stkSrc, clientX, clientY) => {
    mrpTargetMsgId = Number(msgId);
    mrpTargetStkSrc = stkSrc || "";
    const pop = $("msgReactPop");
    if (!pop) return;
    $("btnMrpSaveSticker").hidden = !mrpTargetStkSrc;
    pop.hidden = false;
    const x = Math.max(12, Math.min((window.innerWidth || 390) - 292, clientX - 130));
    const y = Math.max(58, Math.min((window.innerHeight || 800) - 110, clientY - 58));
    pop.style.left = `${x}px`;
    pop.style.top = `${y}px`;
    triggerHaptic("MEDIUM");
    playSfx("pop");
  };
  const closeMsgReactPop = () => {
    if ($("msgReactPop")) $("msgReactPop").hidden = true;
  };
  $("chatMessages").addEventListener("touchstart", (e) => {
    const row = e.target.closest("[data-msg-row]");
    if (!row) return;
    const t = e.touches?.[0];
    if (!t) return;
    const cx = t.clientX, cy = t.clientY;
    clearTimeout(lpTimer);
    lpTimer = setTimeout(() => {
      openMsgReactPop(row.dataset.msgRow, row.dataset.msgStk || "", cx, cy);
    }, 430);
  }, { passive: true });
  ["touchend", "touchmove", "touchcancel"].forEach((ev) => {
    $("chatMessages").addEventListener(ev, () => clearTimeout(lpTimer), { passive: true });
  });
  $("chatMessages").addEventListener("contextmenu", (e) => {
    const row = e.target.closest("[data-msg-row]");
    if (!row) return;
    e.preventDefault();
    openMsgReactPop(row.dataset.msgRow, row.dataset.msgStk || "", e.clientX, e.clientY);
  });
  if ($("mrpEmojis")) {
    $("mrpEmojis").addEventListener("click", async (e) => {
      const b = e.target.closest("[data-mrp]");
      if (!b || !mrpTargetMsgId) return;
      const emoji = b.dataset.mrp;
      closeMsgReactPop();
      playSfx("chime");
      await api(`/api/chat/react/${mrpTargetMsgId}`, { method: "POST", body: { emoji } }).catch(() => {});
    });
  }
  if ($("btnMrpSaveSticker")) {
    $("btnMrpSaveSticker").addEventListener("click", async () => {
      const src = mrpTargetStkSrc;
      closeMsgReactPop();
      if (!src) return;
      await api("/api/stickers", { method: "POST", body: { src } })
        .then(() => { playSfx("chime"); notify("已存为专属表情 ⭐", "打开树洞表情栏 → 收藏表情包即可发送"); })
        .catch((err) => notify("收藏失败", err.message));
    });
  }
  document.addEventListener("click", (e) => {
    if ($("msgReactPop") && !$("msgReactPop").hidden && !e.target.closest("#msgReactPop")) {
      closeMsgReactPop();
    }
  });

  async function sendChatMessage() {
    const inp = $("chatInput");
    const text = inp.value.trim();
    if (!text) return;
    $("emojiTray").hidden = true;
    playSfx("pop");
    triggerHaptic("LIGHT");
    inp.value = "";
    inp.style.height = "auto";
    try {
      await api("/api/chat/send", { method: "POST", body: { content: text } });
    } catch (err) {
      inp.value = text;
      notify("发送失败", err.message);
    }
  }

  // ================= V3.8 新增：宠爱券 · 足迹本 · 约会抽签真心话 · 树洞语音 =================
  // 1. 宠爱兑换券
  if ($("btnNewCoupon")) {
    $("btnNewCoupon").addEventListener("click", () => {
      $("couponEmojiInput").value = "🎟️";
      $("couponTitleInput").value = "";
      $("couponDescInput").value = "";
      openSheet("sheetCoupon");
    });
  }
  if ($("btnSaveCoupon")) {
    $("btnSaveCoupon").addEventListener("click", async (e) => {
      const emoji = $("couponEmojiInput").value.trim() || "🎟️";
      const title = $("couponTitleInput").value.trim();
      const desc = $("couponDescInput").value.trim();
      if (!title) { notify("请填写宠爱券名称", "例如：无条件原谅券 / 抱抱券"); return; }
      try {
        await api("/api/coupons", { method: "POST", body: { emoji, title, desc } });
        playSfx("chime");
        closeSheet(e.target);
        notify("宠爱券已送出 🎟️", `已放进${partnerDisplayName()}的券包里啦～`);
      } catch (err) {
        notify("发送失败", err.message);
      }
    });
  }

  // 2. 恋爱足迹打卡本
  let pendingFpPhoto = null;
  let selectedFpStar = 5;
  const syncFpStars = () => {
    document.querySelectorAll("#fpStarsPick .fp-star").forEach((s) => {
      s.classList.toggle("active", Number(s.dataset.star) <= selectedFpStar);
    });
  };
  if ($("btnNewFootprint")) {
    $("btnNewFootprint").addEventListener("click", () => {
      pendingFpPhoto = null;
      selectedFpStar = 5;
      syncFpStars();
      $("fpCityInput").value = "";
      $("fpPlaceInput").value = "";
      $("fpDateInput").value = ymd(today());
      $("fpNoteInput").value = "";
      $("fpPhotoLabel").textContent = "配一张打卡照（可选）";
      $("btnClearFpPhoto").hidden = true;
      openSheet("sheetFootprint");
    });
  }
  if ($("fpStarsPick")) {
    $("fpStarsPick").addEventListener("click", (e) => {
      const b = e.target.closest(".fp-star");
      if (!b) return;
      selectedFpStar = Number(b.dataset.star) || 5;
      syncFpStars();
    });
  }
  if ($("fpPhotoInput")) {
    $("fpPhotoInput").addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        pendingFpPhoto = await compressImageFile(f, 1440, 0.85);
        $("fpPhotoLabel").textContent = "已选打卡照 ✓";
        $("btnClearFpPhoto").hidden = false;
      } catch (err) {
        notify("读取照片失败", err.message);
      }
      e.target.value = "";
    });
  }
  if ($("btnClearFpPhoto")) {
    $("btnClearFpPhoto").addEventListener("click", () => {
      pendingFpPhoto = null;
      $("fpPhotoLabel").textContent = "配一张打卡照（可选）";
      $("btnClearFpPhoto").hidden = true;
    });
  }
  if ($("btnSaveFootprint")) {
    $("btnSaveFootprint").addEventListener("click", async (e) => {
      const place = $("fpPlaceInput").value.trim();
      if (!place) { notify("请填写地点名", "记下一起去过的宝藏地点吧～"); return; }
      const btn = $("btnSaveFootprint");
      btn.disabled = true;
      btn.textContent = "正在点亮…";
      try {
        await api("/api/footprints", {
          method: "POST",
          body: {
            city: $("fpCityInput").value.trim() || "我们的城市",
            place,
            visitDate: $("fpDateInput").value || ymd(today()),
            rating: selectedFpStar,
            note: $("fpNoteInput").value.trim(),
            photoData: pendingFpPhoto
          }
        });
        pendingFpPhoto = null;
        playSfx("chime");
        closeSheet(e.target);
        notify("新足迹已点亮 🗺️", "又多了一处属于你们的回忆坐标！");
      } catch (err) {
        notify("保存失败", err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = "点亮这处足迹";
      }
    });
  }

  // 3. 约会抽签盒 & 睡前真心话
  let funMode = "date";
  let currentFunText = "";
  if ($("funTabs")) {
    $("funTabs").addEventListener("click", (e) => {
      const b = e.target.closest("[data-fun]");
      if (!b) return;
      funMode = b.dataset.fun;
      document.querySelectorAll("#funTabs .fun-tab").forEach((x) => x.classList.toggle("active", x === b));
      $("funTag").textContent = funMode === "date" ? "🎲 周末约会灵感" : "🌙 睡前默契真心话";
      $("funText").textContent = funMode === "date" ? "点下方按钮，抽一张属于今天的小安排～" : "点下方按钮，抽一道今晚睡前的小问题～";
      currentFunText = "";
    });
  }
  if ($("btnDrawFun")) {
    $("btnDrawFun").addEventListener("click", () => {
      const pool = funMode === "date" ? DATE_IDEAS : TRUTH_QUESTIONS;
      const box = $("funStage");
      box.classList.add("rolling");
      let k = 0;
      const timer = setInterval(() => {
        const pick = pool[Math.floor(Math.random() * pool.length)];
        $("funText").textContent = pick;
        playSfx("tap");
        if (++k > 8) {
          clearInterval(timer);
          box.classList.remove("rolling");
          currentFunText = $("funText").textContent;
          playSfx("chime");
          triggerHaptic("MEDIUM");
        }
      }, 75);
    });
  }
  if ($("btnSendFunToChat")) {
    $("btnSendFunToChat").addEventListener("click", async () => {
      const text = currentFunText || $("funText").textContent;
      if (!text || text.includes("点下方按钮")) {
        notify("先抽一张吧 🎲", "抽中喜欢的约会或真心话就能一键发去树洞聊～");
        return;
      }
      const prefix = funMode === "date" ? "🎲 约会抽签抽中了：" : "🌙 今晚睡前真心话：";
      try {
        await api("/api/chat/send", { method: "POST", body: { content: `${prefix}${text}` } });
        playSfx("pop");
        switchTab("chat");
      } catch (err) {
        notify("发送失败", err.message);
      }
    });
  }

  // 4. 树洞语音条录制与回听播放
  let mediaRecorder = null;
  let voiceChunks = [];
  let voiceStartTs = 0;
  let voiceTimer = null;
  let voiceStream = null;
  let voiceShouldSend = false;

  const stopVoiceStream = () => {
    clearInterval(voiceTimer);
    if (voiceStream) {
      voiceStream.getTracks().forEach((t) => t.stop());
      voiceStream = null;
    }
    if ($("voiceRecBar")) $("voiceRecBar").hidden = true;
    if ($("btnVoiceRecord")) $("btnVoiceRecord").classList.remove("recording");
  };

  const startVoiceRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      notify("当前环境不支持录音", "请更新至最新版 LoveSpace 安卓端并授予麦克风权限");
      return;
    }
    try {
      voiceStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeCandidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"];
      const pickedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";
      mediaRecorder = pickedMime ? new MediaRecorder(voiceStream, { mimeType: pickedMime }) : new MediaRecorder(voiceStream);
      voiceChunks = [];
      voiceShouldSend = false;
      voiceStartTs = Date.now();

      mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) voiceChunks.push(ev.data);
      };
      mediaRecorder.onstop = async () => {
        const durSec = Math.max(1, Math.round((Date.now() - voiceStartTs) / 1000));
        const shouldSend = voiceShouldSend;
        const mimeType = mediaRecorder?.mimeType || "audio/webm";
        const chunks = voiceChunks.slice();
        stopVoiceStream();
        if (!shouldSend || !chunks.length) return;
        const blob = new Blob(chunks, { type: mimeType });
        const reader = new FileReader();
        reader.onloadend = async () => {
          try {
            await api("/api/chat/send", {
              method: "POST",
              body: { audioData: reader.result, audioDur: durSec }
            });
            playSfx("pop");
          } catch (err) {
            notify("语音发送失败", err.message);
          }
        };
        reader.readAsDataURL(blob);
      };

      mediaRecorder.start();
      $("emojiTray").hidden = true;
      $("voiceRecBar").hidden = false;
      $("btnVoiceRecord").classList.add("recording");
      $("voiceRecTime").textContent = "0:00";
      playSfx("tap");
      voiceTimer = setInterval(() => {
        const sec = Math.floor((Date.now() - voiceStartTs) / 1000);
        $("voiceRecTime").textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
        if (sec >= 60 && mediaRecorder?.state === "recording") {
          voiceShouldSend = true;
          mediaRecorder.stop();
        }
      }, 250);
    } catch (err) {
      stopVoiceStream();
      notify("无法启动麦克风 🎙️", "请允许 LoveSpace 使用麦克风权限后重试");
    }
  };

  if ($("btnVoiceRecord")) {
    $("btnVoiceRecord").addEventListener("click", () => {
      if (mediaRecorder && mediaRecorder.state === "recording") {
        voiceShouldSend = true;
        mediaRecorder.stop();
      } else {
        startVoiceRecording();
      }
    });
  }
  if ($("btnVoiceCancel")) {
    $("btnVoiceCancel").addEventListener("click", () => {
      voiceShouldSend = false;
      if (mediaRecorder && mediaRecorder.state === "recording") mediaRecorder.stop();
      else stopVoiceStream();
    });
  }
  if ($("btnVoiceSend")) {
    $("btnVoiceSend").addEventListener("click", () => {
      voiceShouldSend = true;
      if (mediaRecorder && mediaRecorder.state === "recording") mediaRecorder.stop();
    });
  }

  let activeAudioEl = null;
  let activeVoiceBtn = null;
  function toggleVoicePlayback(btn) {
    const url = btn.dataset.playVoice;
    if (!url) return;
    if (activeVoiceBtn === btn && activeAudioEl && !activeAudioEl.paused) {
      activeAudioEl.pause();
      btn.classList.remove("playing");
      btn.querySelector(".voice-play-ic").textContent = "▶";
      return;
    }
    if (activeAudioEl) {
      activeAudioEl.pause();
      if (activeVoiceBtn) {
        activeVoiceBtn.classList.remove("playing");
        const ic = activeVoiceBtn.querySelector(".voice-play-ic");
        if (ic) ic.textContent = "▶";
      }
    }
    const audio = new Audio(url);
    activeAudioEl = audio;
    activeVoiceBtn = btn;
    btn.classList.add("playing");
    btn.querySelector(".voice-play-ic").textContent = "❚❚";
    audio.onended = () => {
      btn.classList.remove("playing");
      btn.querySelector(".voice-play-ic").textContent = "▶";
    };
    audio.onerror = () => {
      btn.classList.remove("playing");
      btn.querySelector(".voice-play-ic").textContent = "▶";
      notify("语音播放失败", "请检查网络连接后重试");
    };
    audio.play().catch(() => {
      btn.classList.remove("playing");
      btn.querySelector(".voice-play-ic").textContent = "▶";
    });
  }

  // ================= V5.0 新增：内置视频播放器 · Word/文本阅读器 · AI 备用通道 · 后台常驻守护 =================
  let currentVideoUrl = "";
  let currentVideoPhotoId = null;
  const openVideoPlayer = (url, title = "视频回放", photoId = null) => {
    currentVideoUrl = url;
    currentVideoPhotoId = photoId ? Number(photoId) : null;
    $("vidModalTitle").textContent = title || "视频回放";
    const vp = $("lyVideoPlayer");
    vp.src = url;
    vp.playbackRate = 1;
    document.querySelectorAll("#vidRates .vid-rate").forEach((b) => b.classList.toggle("active", b.dataset.rate === "1"));
    $("videoModal").hidden = false;
    vp.play().catch(() => {});
  };
  const closeVideoPlayer = () => {
    const vp = $("lyVideoPlayer");
    if (vp) { vp.pause(); vp.removeAttribute("src"); vp.load(); }
    $("videoModal").hidden = true;
  };
  if ($("btnCloseVideo")) $("btnCloseVideo").addEventListener("click", closeVideoPlayer);
  if ($("videoModal")) $("videoModal").addEventListener("click", (e) => { if (e.target.id === "videoModal") closeVideoPlayer(); });
  if ($("vidRates")) {
    $("vidRates").addEventListener("click", (e) => {
      const b = e.target.closest("[data-rate]");
      if (!b) return;
      const r = Number(b.dataset.rate || 1);
      $("lyVideoPlayer").playbackRate = r;
      document.querySelectorAll("#vidRates .vid-rate").forEach((x) => x.classList.toggle("active", x === b));
    });
  }
  if ($("btnDownloadVideo")) {
    $("btnDownloadVideo").addEventListener("click", () => {
      if (!currentVideoUrl) return;
      const sep = currentVideoUrl.includes("?") ? "&" : "?";
      const dlUrl = `${currentVideoUrl}${sep}download=1`;
      if (IS_NATIVE) {
        window.open(dlUrl, "_system") || window.open(dlUrl, "_blank");
        notify("正在保存视频 ⬇", "已调起系统下载保存至手机相册/下载目录");
      } else {
        window.open(dlUrl, "_blank");
      }
    });
  }

  let currentDocDownloadUrl = "";
  const openDocReader = async (rawUrl, name = "文档阅读") => {
    $("docStageTitle").textContent = name;
    $("docStageBody").innerHTML = `<p class="empty">正在解析文档内容…</p>`;
    const fullMedia = mediaUrl(rawUrl);
    const sep = fullMedia.includes("?") ? "&" : "?";
    currentDocDownloadUrl = `${fullMedia}${sep}download=1`;
    $("docStage").hidden = false;
    try {
      const r = await api(`/api/doc/read?url=${encodeURIComponent(rawUrl)}&name=${encodeURIComponent(name)}`);
      $("docStageBody").innerHTML = r.html || `<p class="empty">文档为空</p>`;
    } catch (err) {
      $("docStageBody").innerHTML = `<p class="empty">无法在线解析（${esc(err.message)}），可点击右上角「⬇ 下载」用手机打开</p>`;
    }
  };
  if ($("btnCloseDoc")) $("btnCloseDoc").addEventListener("click", () => { $("docStage").hidden = true; });
  if ($("btnDownloadDoc")) {
    $("btnDownloadDoc").addEventListener("click", () => {
      if (!currentDocDownloadUrl) return;
      window.open(currentDocDownloadUrl, IS_NATIVE ? "_system" : "_blank") || window.open(currentDocDownloadUrl, "_blank");
    });
  }

  // AI 备用通道设置与连通性测试
  if ($("btnOpenAiCfg")) {
    $("btnOpenAiCfg").addEventListener("click", () => {
      $("sideDrawer").hidden = true;
      const ch = state.aiChannel || {};
      $("swCustomAi").checked = Boolean(ch.enabled);
      $("aiBaseUrlInput").value = ch.baseUrl || "https://api.deepseek.com/v1";
      $("aiApiKeyInput").value = "";
      $("aiModelInput").value = ch.model || "deepseek-chat";
      $("aiSavedKeyHint").textContent = ch.hasKey ? `已保存密钥：${ch.maskedKey}（不改可留空）` : "关闭则使用服务器内置通道";
      openSheet("sheetAiCfg");
    });
  }
  if ($("aiPresetPicks")) {
    $("aiPresetPicks").addEventListener("click", (e) => {
      const b = e.target.closest("[data-ai-url]");
      if (!b) return;
      $("aiBaseUrlInput").value = b.dataset.aiUrl;
      $("aiModelInput").value = b.dataset.aiModel;
      $("swCustomAi").checked = true;
    });
  }
  if ($("btnTestAiCfg")) {
    $("btnTestAiCfg").addEventListener("click", async () => {
      const btn = $("btnTestAiCfg");
      btn.disabled = true;
      btn.textContent = "正在测试…";
      try {
        const r = await api("/api/ai/config/test", {
          method: "POST",
          body: {
            useDefault: !$("swCustomAi").checked,
            baseUrl: $("aiBaseUrlInput").value.trim(),
            apiKey: $("aiApiKeyInput").value.trim(),
            model: $("aiModelInput").value.trim()
          }
        });
        playSfx("chime");
        notify("通道连接成功 ⚡", `模型 ${r.model} 响应：${r.reply}`);
      } catch (err) {
        notify("通道测试未通过", err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = "⚡ 测试连通性";
      }
    });
  }
  if ($("btnSaveAiCfg")) {
    $("btnSaveAiCfg").addEventListener("click", async (e) => {
      try {
        await api("/api/ai/config", {
          method: "POST",
          body: {
            enabled: $("swCustomAi").checked,
            baseUrl: $("aiBaseUrlInput").value.trim(),
            apiKey: $("aiApiKeyInput").value.trim() || undefined,
            model: $("aiModelInput").value.trim()
          }
        });
        playSfx("chime");
        closeSheet(e.target);
        notify("AI 通道已更新 🤖", $("swCustomAi").checked ? "已切换至自定义备用大模型通道" : "已切回服务器内置默认通道");
      } catch (err) {
        notify("保存失败", err.message);
      }
    });
  }
  if ($("btnResetAiCfg")) {
    $("btnResetAiCfg").addEventListener("click", async (e) => {
      await api("/api/ai/config", { method: "POST", body: { reset: true } }).catch(() => {});
      closeSheet(e.target);
      notify("已恢复默认通道 🤖", "小管家已切回内置默认 API 通道");
    });
  }

  // 安卓后台常驻弹窗守护（引导加入电池无限制白名单，像 QQ 一样不杀后台）
  if ($("btnBatteryKeepAlive")) {
    $("btnBatteryKeepAlive").addEventListener("click", () => {
      $("sideDrawer").hidden = true;
      syncNativePushService();
      if (window.LoveSpaceNative?.requestIgnoreBatteryOptimizations) {
        window.LoveSpaceNative.requestIgnoreBatteryOptimizations();
        notify("已开启后台常驻守护 🔔", "请在系统弹窗中选择「允许/无限制」，锁屏或退到桌面也能像 QQ 一样收到弹窗啦～");
      } else {
        notify("后台提醒说明 🔔", "安装最新版安卓 APK 后即可开启原生常驻守护，锁屏或关闭界面也能实时弹出消息框！");
      }
    });
  }

  // 灯箱一键收藏为表情包
  let currentLightboxRawSrc = "";
  if ($("btnLbSticker")) {
    $("btnLbSticker").addEventListener("click", async () => {
      const raw = currentLightboxRawSrc || (currentLightboxUrl ? new URL(currentLightboxUrl, location.href).pathname : "");
      if (!raw) return;
      await api("/api/stickers", { method: "POST", body: { src: raw } })
        .then(() => { playSfx("chime"); notify("已收入收藏表情包 ⭐", "打开树洞表情面板 → 收藏表情包即可发送！"); })
        .catch((err) => notify("收藏失败", err.message));
    });
  }

  // 全局事件委托（心情网格、抱抱、愿望勾选、删除、胶囊与月刊阅读、灯箱、跳转）
  document.addEventListener("click", async (e) => {
    const gotoEl = e.target.closest("[data-goto]");
    if (gotoEl) { switchTab(gotoEl.dataset.goto); return; }

    const dm = e.target.closest("[data-dmood]");
    if (dm) { pickDiaryMood = dm.dataset.dmood; renderMoodGrids(); return; }

    const sm = e.target.closest("[data-smood]");
    if (sm) {
      pickStatusIdx = Number(sm.dataset.smood);
      $("statusCustomText").value = STATUS_PRESETS[pickStatusIdx].text;
      renderMoodGrids();
      return;
    }

    const reactBtn = e.target.closest("[data-react-diary]");
    if (reactBtn) {
      playSfx("chime");
      burstHearts(reactBtn);
      await api(`/api/diaries/${reactBtn.dataset.reactDiary}/react`, {
        method: "POST",
        body: { key: reactBtn.dataset.reactKey }
      }).catch(() => {});
      return;
    }

    const delFood = e.target.closest("[data-del-food]");
    if (delFood) {
      playSfx("tap");
      await api(`/api/foods/${delFood.dataset.delFood}`, { method: "DELETE" }).catch(() => {});
      return;
    }

    const hug = e.target.closest("[data-hug]");
    if (hug) {
      playSfx("chime");
      burstHearts(hug);
      await api(`/api/diaries/${hug.dataset.hug}/hug`, { method: "POST", body: {} }).catch(() => {});
      return;
    }

    const wishOpen = e.target.closest("[data-wish-open-complete]");
    if (wishOpen) {
      const w = (state.wishes || []).find((x) => x.id === Number(wishOpen.dataset.wishOpenComplete));
      if (w) openWishCompleteSheet(w);
      return;
    }

    const msgReactChip = e.target.closest("[data-toggle-msg-react]");
    if (msgReactChip) {
      playSfx("tap");
      await api(`/api/chat/react/${msgReactChip.dataset.toggleMsgReact}`, {
        method: "POST",
        body: { emoji: msgReactChip.dataset.emoji }
      }).catch(() => {});
      return;
    }

    const openVid = e.target.closest("[data-open-video]");
    if (openVid) {
      openVideoPlayer(openVid.dataset.openVideo, openVid.dataset.vidTitle || "视频回放", openVid.dataset.vidId || null);
      return;
    }

    const openDoc = e.target.closest("[data-open-doc]");
    if (openDoc) {
      openDocReader(openDoc.dataset.openDoc, openDoc.dataset.docName || "文档阅读");
      return;
    }

    const wish = e.target.closest("[data-wish]");
    if (wish) {
      const willBeDone = !wish.classList.contains("done");
      if (willBeDone) burstFireworks();
      else { playSfx("tap"); burstHearts(wish.querySelector(".wish-box")); }
      await api(`/api/wishes/${wish.dataset.wish}/toggle`, { method: "POST", body: {} }).catch(() => {});
      return;
    }

    const delNote = e.target.closest("[data-del-note]");
    if (delNote) {
      await api(`/api/notes/${delNote.dataset.delNote}`, { method: "DELETE" }).catch(() => {});
      return;
    }

    const editDiary = e.target.closest("[data-edit-diary]");
    if (editDiary) {
      const d = (state.diaries || []).find((x) => x.id === Number(editDiary.dataset.editDiary));
      if (!d) return;
      editingDiaryId = d.id;
      removeDiaryPhotoFlag = false;
      pendingDiaryPhoto = null;
      pickDiaryMood = d.mood || "happy";
      $("sheetDiary").querySelector("h3").textContent = "修改这篇日记";
      $("btnSaveDiary").textContent = "保存修改";
      $("diaryTitle").value = d.title || "";
      $("diaryBody").value = d.text || "";
      $("diaryPhotoLabel").textContent = d.photo ? "已有配图（点击可更换）" : "配一张照片（可选）";
      $("btnClearDiaryPhoto").hidden = !d.photo;
      renderMoodGrids();
      openSheet("sheetDiary");
      return;
    }

    const delDiary = e.target.closest("[data-del-diary]");
    if (delDiary) {
      if (!confirm("确定删除这篇日记吗？")) return;
      await api(`/api/diaries/${delDiary.dataset.delDiary}`, { method: "DELETE" }).catch(() => {});
      return;
    }

    const delWish = e.target.closest("[data-del-wish]");
    if (delWish) {
      await api(`/api/wishes/${delWish.dataset.delWish}`, { method: "DELETE" }).catch(() => {});
      return;
    }

    const delMag = e.target.closest("[data-del-mag]");
    if (delMag) {
      if (!confirm("确定删除这期恋爱月刊吗？")) return;
      await api(`/api/magazines/${delMag.dataset.delMag}`, { method: "DELETE" }).catch(() => {});
      return;
    }

    const delPeriod = e.target.closest("[data-del-period]");
    if (delPeriod) {
      await api(`/api/period/${delPeriod.dataset.delPeriod}`, { method: "DELETE" }).catch(() => {});
      return;
    }

    const recallMsg = e.target.closest("[data-recall-msg]");
    if (recallMsg) {
      await api(`/api/chat/recall/${recallMsg.dataset.recallMsg}`, { method: "POST", body: {} }).catch((err) => notify("撤回失败", err.message));
      return;
    }

    const delEv = e.target.closest("[data-del-event]");
    if (delEv) {
      await api(`/api/events/${delEv.dataset.delEvent}`, { method: "DELETE" }).catch(() => {});
      return;
    }

    const capBtn = e.target.closest("[data-cap-id]");
    if (capBtn) {
      const c = (state.capsules || []).find((x) => x.id === Number(capBtn.dataset.capId));
      if (!c) return;
      if (!c.unlocked) {
        notify("还没到解锁日哦 🔒", `《${c.title}》将在 ${c.unlockDate} 准时为你开启`);
      } else {
        currentReaderMag = null;
        $("btnReaderRewrite").hidden = true;
        $("btnReaderDelete").hidden = true;
        $("readerTitle").textContent = `💌 ${c.title}`;
        $("readerBody").textContent = c.content || "";
        openSheet("sheetReader");
      }
      return;
    }

    const magBtn = e.target.closest("[data-mag-id]");
    if (magBtn) {
      const m = (state.magazines || []).find((x) => x.id === Number(magBtn.dataset.magId));
      if (m) {
        currentReaderMag = m;
        $("btnReaderRewrite").hidden = false;
        $("btnReaderDelete").hidden = false;
        $("readerTitle").textContent = `📖 《${m.title}》`;
        $("readerBody").textContent = m.content;
        openSheet("sheetReader");
      }
      return;
    }

    const lb = e.target.closest("[data-lb]");
    if (lb) {
      currentLightboxPhotoId = lb.dataset.lbId ? Number(lb.dataset.lbId) : null;
      currentLightboxUrl = lb.dataset.lb || "";
      currentLightboxRawSrc = lb.dataset.lbRaw || "";
      currentLightboxTitle = lb.dataset.lbTitle || "LoveSpace";
      $("lbImg").src = currentLightboxUrl;
      $("lbTitle").textContent = lb.dataset.lbTitle || "";
      $("lbDate").textContent = lb.dataset.lbDate || "";
      $("lbStory").textContent = lb.dataset.lbStory || "";
      if ($("btnLbEdit")) $("btnLbEdit").hidden = !currentLightboxPhotoId;
      if ($("btnLbDelete")) $("btnLbDelete").hidden = !currentLightboxPhotoId;
      $("lbActions").hidden = false;
      $("lightbox").hidden = false;
      return;
    }

    const useCoupon = e.target.closest("[data-use-coupon]");
    if (useCoupon) {
      if (!confirm("确定核销使用这张宠爱券吗？核销后会立刻通知对方兑现哦～")) return;
      playSfx("chime");
      burstHearts(useCoupon);
      await api(`/api/coupons/${useCoupon.dataset.useCoupon}/use`, { method: "POST", body: {} })
        .then(() => notify("核销成功 🎟️", `已经发消息提醒${partnerDisplayName()}兑现承诺啦～`))
        .catch((err) => notify("核销失败", err.message));
      return;
    }

    const delCoupon = e.target.closest("[data-del-coupon]");
    if (delCoupon) {
      if (!confirm("确定删除这张宠爱券吗？")) return;
      await api(`/api/coupons/${delCoupon.dataset.delCoupon}`, { method: "DELETE" }).catch(() => {});
      return;
    }

    const delFp = e.target.closest("[data-del-fp]");
    if (delFp) {
      if (!confirm("确定删除这处恋爱足迹吗？")) return;
      await api(`/api/footprints/${delFp.dataset.delFp}`, { method: "DELETE" }).catch(() => {});
      return;
    }

    const playVoice = e.target.closest("[data-play-voice]");
    if (playVoice) {
      toggleVoicePlayback(playVoice);
      return;
    }

    const pday = e.target.closest("[data-pday]");
    if (pday) {
      pCalSel = pday.dataset.pday;
      renderPeriodCalendar();
      const info = classifyPeriodDay(pCalSel);
      if ($("pCalInfo")) $("pCalInfo").innerHTML = `<b>${pCalSel}</b> · ${info.label}<br>${esc(info.tip)}`;
      return;
    }

    const day = e.target.closest("[data-day]");
    if (day) {
      calSel = day.dataset.day;
      renderCalendar();
      showDayInfo(calSel);
    }
  });

  $("lbClose").addEventListener("click", () => ($("lightbox").hidden = true));
  $("lightbox").addEventListener("click", (e) => { if (e.target.id === "lightbox") $("lightbox").hidden = true; });

  document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => closeSheet(b)));
  document.querySelectorAll(".sheet-mask").forEach((m) => m.addEventListener("click", (e) => { if (e.target === m) m.hidden = true; }));

  // 全局触碰音效（为所有互动按钮、卡片、开关补充轻柔触感音，已播放专属音阶或音效的不重复）
  document.addEventListener("click", (e) => {
    const el = e.target.closest(
      "button, .chip-btn, .icon-btn, .filter, .mood, .polaroid, .cap-item, .mag-item, .drawer-item, .drawer-jump, .season-opt, .chat-menu-item, .wish-entry-card, .person, .cd, input[type='checkbox']"
    );
    if (!el || el.classList.contains("tab") || el.disabled) return;
    playSfx("tap");
  }, true);

  // 安卓物理/手势返回键优先逐层关闭输入法/表情栏、弹层、侧边栏、全屏页，避免误退出 APP
  const handleHardwareBack = () => {
    if (document.documentElement.classList.contains("chat-kb-open") || document.documentElement.classList.contains("kb-open")) {
      document.documentElement.classList.remove("kb-open", "chat-kb-open");
      if (document.activeElement && typeof document.activeElement.blur === "function") document.activeElement.blur();
      return true;
    }
    if ($("emojiTray") && !$("emojiTray").hidden) {
      $("emojiTray").hidden = true;
      return true;
    }
    if ($("msgReactPop") && !$("msgReactPop").hidden) {
      $("msgReactPop").hidden = true;
      return true;
    }
    if ($("videoModal") && !$("videoModal").hidden) {
      closeVideoPlayer();
      return true;
    }
    if ($("docStage") && !$("docStage").hidden) {
      $("docStage").hidden = true;
      return true;
    }
    if ($("lightbox") && !$("lightbox").hidden) {
      $("lightbox").hidden = true;
      return true;
    }
    const openSheets = [...document.querySelectorAll(".sheet-mask")].filter((m) => !m.hidden);
    if (openSheets.length) {
      openSheets[openSheets.length - 1].hidden = true;
      return true;
    }
    if ($("chatMenuPop") && !$("chatMenuPop").hidden) {
      $("chatMenuPop").hidden = true;
      return true;
    }
    if ($("sideDrawer") && !$("sideDrawer").hidden) {
      closeDrawer();
      return true;
    }
    if ($("periodStage") && !$("periodStage").hidden) {
      $("periodStage").hidden = true;
      return true;
    }
    if ($("wishStage") && !$("wishStage").hidden) {
      $("wishStage").hidden = true;
      return true;
    }
    if (activeTab !== "home") {
      switchTab("home");
      return true;
    }
    return false;
  };

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") handleHardwareBack();
  });

  // 前后台状态切换与定时补拉通知（联动安卓原生后台常驻服务，前台防重复，后台秒弹横幅）
  document.addEventListener("visibilitychange", () => {
    appActive = !document.hidden;
    syncNativePushService();
    if (appActive && authToken) {
      pullPendingNotifications();
      if (!ws || ws.readyState !== 1) connectWebSocket();
    }
  });
  if (IS_NATIVE && Cap?.Plugins?.App) {
    Cap.Plugins.App.addListener("appStateChange", ({ isActive }) => {
      appActive = isActive;
      syncNativePushService();
      if (isActive && authToken) {
        pullPendingNotifications();
        if (!ws || ws.readyState !== 1) connectWebSocket();
      }
    });
    Cap.Plugins.App.addListener("backButton", () => {
      if (!handleHardwareBack()) {
        Cap.Plugins.App.exitApp();
      }
    });
  }
  setInterval(() => {
    if (authToken) pullPendingNotifications();
  }, 25000);
}

/* ---------------- 四季全应用氛围粒子引擎 ---------------- */
function detectCurrentSeason() {
  const m = new Date().getMonth() + 1;
  if (m >= 3 && m <= 5) return "spring";
  if (m >= 6 && m <= 8) return "summer";
  if (m >= 9 && m <= 11) return "autumn";
  return "winter";
}

function applySeasonFx(mode) {
  const pref = mode || localStorage.getItem(SEASON_KEY) || "auto";
  localStorage.setItem(SEASON_KEY, pref);

  document.querySelectorAll("#seasonPicks .season-opt").forEach((b) => {
    b.classList.toggle("active", b.dataset.season === pref);
  });

  const layer = $("seasonFx");
  if (!layer) return;
  layer.innerHTML = "";
  if (pref === "off") return;

  const actual = pref === "auto" ? detectCurrentSeason() : pref;
  const frag = document.createDocumentFragment();

  if (actual === "summer") {
    const ray = document.createElement("div");
    ray.className = "summer-ray";
    frag.appendChild(ray);
    for (let i = 0; i < 16; i++) {
      const p = document.createElement("span");
      p.className = "sf-p summer";
      p.style.left = `${(Math.random() * 94 + 3).toFixed(1)}%`;
      p.style.top = `${(Math.random() * 84 + 6).toFixed(1)}%`;
      p.style.setProperty("--sz", `${(6 + Math.random() * 8).toFixed(1)}px`);
      p.style.setProperty("--dur", `${(3.2 + Math.random() * 3.4).toFixed(2)}s`);
      p.style.setProperty("--del", `-${(Math.random() * 5).toFixed(2)}s`);
      frag.appendChild(p);
    }
  } else {
    const count = actual === "autumn" ? 13 : 16;
    const leaves = ["🍁", "🍂", "🍁"];
    for (let i = 0; i < count; i++) {
      const p = document.createElement("span");
      p.className = `sf-p ${actual}`;
      if (actual === "autumn") p.textContent = leaves[i % leaves.length];
      p.style.left = `${(Math.random() * 96 + 2).toFixed(1)}%`;
      const sz = actual === "winter" ? (5 + Math.random() * 6) : actual === "autumn" ? (12 + Math.random() * 6) : (9 + Math.random() * 6);
      p.style.setProperty("--sz", `${sz.toFixed(1)}px`);
      p.style.setProperty("--dur", `${(7.5 + Math.random() * 6.5).toFixed(2)}s`);
      p.style.setProperty("--del", `-${(Math.random() * 12).toFixed(2)}s`);
      p.style.setProperty("--dx", `${(-55 + Math.random() * 110).toFixed(0)}px`);
      p.style.setProperty("--rot", `${(140 + Math.random() * 260).toFixed(0)}deg`);
      p.style.setProperty("--op", `${(0.42 + Math.random() * 0.34).toFixed(2)}`);
      frag.appendChild(p);
    }
  }
  layer.appendChild(frag);
}

/* ---------------- 开屏动画 ---------------- */
let splashTimer = null;
function dismissSplash() {
  clearTimeout(splashTimer);
  const el = $("splash");
  if (el) el.classList.add("done");
}

function playSplash(forceReplay = false) {
  const el = $("splash");
  clearTimeout(splashTimer);
  if (forceReplay) {
    el.classList.remove("done");
    const clone = el.cloneNode(true);
    el.parentNode.replaceChild(clone, el);
    clone.addEventListener("click", dismissSplash);
  } else {
    el.classList.remove("done");
  }
  splashTimer = setTimeout(dismissSplash, 3000);
}

/* ---------------- 启动初始化 ---------------- */
function tickClock() {
  const d = new Date();
  const el = $("statusTime");
  if (el) el.textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderAll() {
  renderHome();
  renderChatMessages(false);
  applyChatWallpaper();
  renderEmojiTray();
  renderDiary();
  renderCalendar();
  renderAlbum();
  renderUs();
  renderMoodGrids();
}

const t0 = today();
calY = t0.getFullYear();
calM = t0.getMonth();

document.querySelectorAll("#gateWho .who").forEach((x) => x.classList.toggle("active", x.dataset.loginRole === currentRole));
// 已登录过的号直接跳过登录门，开屏动画淡出后零停顿进入首页
if (authToken) {
  $("gate").classList.add("closed");
}
applyThemeVisual(state.users?.[currentRole]?.theme || "sakura");
applySeasonFx();
renderAll();
bind();
tickClock();
setInterval(tickClock, 15000);
playSplash(false);
bootstrapWithSavedToken();
