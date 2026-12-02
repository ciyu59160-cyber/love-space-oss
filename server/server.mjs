import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import {
  initDatabase,
  shanghaiNow,
  shanghaiYmd,
  daysSinceStart,
  diffYmdDays,
  questionForDate,
  getAllUpcomingEvents,
  hashPassword,
  verifyPassword,
  sha256Hex
} from "./db.mjs";
import { createAiEngine } from "./ai.mjs";
import { convertDocxBufferToHtml, convertPlainOrMarkdownToHtml } from "./docx.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

// Load .env if present
const envPath = path.join(__dirname, ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
    }
  }
}

const PORT = Number(process.env.PORT || 18808);
const DATA_DIR = process.env.LOVE_SPACE_DATA_DIR || path.join(ROOT_DIR, "data");
const WWW_DIR = fs.existsSync(path.join(ROOT_DIR, "www", "index.html"))
  ? path.join(ROOT_DIR, "www")
  : ROOT_DIR;
const BUILTIN_PHOTOS_DIR = fs.existsSync(path.join(WWW_DIR, "photos"))
  ? path.join(WWW_DIR, "photos")
  : path.join(ROOT_DIR, "photos");

const APP_CLIENT_SECRET = process.env.APP_CLIENT_SECRET || "replace_with_your_random_client_secret";
const MEDIA_SIGN_SECRET = process.env.MEDIA_SIGN_SECRET || "replace_with_your_random_media_secret";
const INITIAL_PASSWORDS = (process.env.INITIAL_COUPLE_PASSWORDS || "123456")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const db = initDatabase(DATA_DIR, INITIAL_PASSWORDS);
const ai = createAiEngine({
  baseUrl: process.env.AI_BASE_URL,
  apiKey: process.env.AI_API_KEY,
  model: process.env.AI_MODEL,
  fallbackModel: process.env.AI_FALLBACK_MODEL,
  sessionId: process.env.AI_SESSION_ID,
  getCustomConfig: () => safeParseJson(getKv("custom_ai_config", "null"), null)
});

// Brute-force limiter: ip -> { count, lockedUntil }
const loginAttempts = new Map();

function getClientIp(req) {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) return xff.split(",")[0].trim();
  return req.socket.remoteAddress || "unknown";
}

function createMediaToken() {
  // Quantize expiration to 6-hour buckets so media URLs stay 100% stable across state:sync (prevents wallpaper/image cache invalidation flicker!)
  const sixHourBucket = Math.floor(Date.now() / (6 * 3600 * 1000));
  const exp = (sixHourBucket + 12) * 6 * 3600; // 3 days validity, rotates only once every 6 hours
  const sig = crypto.createHmac("sha256", MEDIA_SIGN_SECRET).update(String(exp)).digest("hex").slice(0, 32);
  return `${exp}.${sig}`;
}

function maskSecret(k) {
  const s = String(k || "").trim();
  if (!s) return "";
  if (s.length <= 8) return "****";
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

function verifyMediaToken(token) {
  if (!token || typeof token !== "string") return false;
  const [expStr, sig] = token.split(".");
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const expected = crypto.createHmac("sha256", MEDIA_SIGN_SECRET).update(expStr).digest("hex").slice(0, 32);
  return sig && sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

function authSessionFromToken(rawToken) {
  if (!rawToken) return null;
  const th = sha256Hex(rawToken);
  const row = db.prepare("SELECT role, expires_at FROM sessions WHERE token_hash = ?").get(th);
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(th);
    return null;
  }
  return row.role;
}

function getKv(k, fallback = null) {
  const row = db.prepare("SELECT v FROM kv WHERE k = ?").get(k);
  return row ? row.v : fallback;
}

function setKv(k, v) {
  db.prepare("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(k, String(v));
}

function getAiSettings() {
  try {
    return JSON.parse(getKv("ai_settings", "{}"));
  } catch (_) {
    return { annivRemind: true, moodCare: true, monthlyMag: true };
  }
}

function ensureTodayMissCounter() {
  const today = shanghaiYmd();
  if (getKv("miss_today_date") !== today) {
    setKv("miss_today_date", today);
    setKv("miss_today_count", "0");
  }
  return Number(getKv("miss_today_count", "0"));
}

function saveBase64Image(dataUrl, prefix = "img") {
  const m = String(dataUrl || "").match(/^data:(image\/(jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) throw new Error("Invalid image data");
  const ext = m[2].toLowerCase() === "jpeg" ? "jpg" : m[2].toLowerCase();
  const buf = Buffer.from(m[3], "base64");
  if (buf.length > 20 * 1024 * 1024) throw new Error("图片或 GIF 大小超过 20MB 上限");
  const filename = `${prefix}_${Date.now()}_${crypto.randomBytes(5).toString("hex")}.${ext}`;
  fs.writeFileSync(path.join(DATA_DIR, "uploads", filename), buf);
  return `/uploads/${filename}`;
}

const ALLOWED_RAW_EXTS = new Set([
  ".jpg", ".jpeg", ".png", ".webp", ".gif",
  ".mp4", ".webm", ".mov", ".m4v",
  ".mp3", ".m4a", ".wav", ".ogg",
  ".docx", ".doc", ".txt", ".md", ".csv", ".json", ".pdf"
]);

function readRawBuffer(req, maxBytes = 60 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("文件大小超过 60MB 上限"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function saveBase64Audio(dataUrl, prefix = "voice") {
  const m = String(dataUrl || "").match(/^data:audio\/(webm|mp4|m4a|ogg|mpeg|wav|aac)(?:;[^,]*)?;base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) throw new Error("Invalid audio data");
  const rawExt = m[1].toLowerCase();
  const ext = rawExt === "mpeg" ? "mp3" : rawExt === "mp4" ? "m4a" : rawExt;
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > 6 * 1024 * 1024) throw new Error("语音文件过大（上限 6MB）");
  const filename = `${prefix}_${Date.now()}_${crypto.randomBytes(5).toString("hex")}.${ext}`;
  fs.writeFileSync(path.join(DATA_DIR, "uploads", filename), buf);
  return `/uploads/${filename}`;
}

function buildPeriodState(today) {
  const cycleDays = Math.max(20, Math.min(45, Number(getKv("period_cycle_days", "28")) || 28));
  const durationDays = Math.max(2, Math.min(10, Number(getKv("period_duration_days", "5")) || 5));
  const logs = db.prepare("SELECT id, start_date AS startDate, end_date AS endDate, pain_level AS painLevel, note, created_at AS ts FROM period_logs ORDER BY start_date DESC, id DESC LIMIT 24").all();

  const latest = logs[0] || null;
  let activeLog = null;
  let dayInPeriod = 0;
  let nextPredictedDate = null;
  let daysToNext = null;
  const aiForecast = safeParseJson(getKv("period_ai_forecast", "null"), null);

  if (latest) {
    const sinceStart = diffYmdDays(today, latest.startDate) + 1;
    if (!latest.endDate && sinceStart >= 1 && sinceStart <= 12) {
      activeLog = latest;
      dayInPeriod = sinceStart;
    } else if (latest.endDate && today >= latest.startDate && today <= latest.endDate) {
      activeLog = latest;
      dayInPeriod = sinceStart;
    }
    const useCycle = aiForecast?.predictedCycleDays || cycleDays;
    const [sy, sm, sd] = latest.startDate.split("-").map(Number);
    let nextDt = new Date(Date.UTC(sy, sm - 1, sd + useCycle));
    const [ty, tm, td] = today.split("-").map(Number);
    const todayUtc = Date.UTC(ty, tm - 1, td);
    while (nextDt.getTime() < todayUtc && !activeLog) {
      nextDt = new Date(nextDt.getTime() + useCycle * 86400000);
    }
    const calcNext = `${nextDt.getUTCFullYear()}-${String(nextDt.getUTCMonth() + 1).padStart(2, "0")}-${String(nextDt.getUTCDate()).padStart(2, "0")}`;
    nextPredictedDate = (aiForecast?.nextStartDate && aiForecast.nextStartDate >= today) ? aiForecast.nextStartDate : calcNext;
    daysToNext = diffYmdDays(nextPredictedDate, today);
  }

  return {
    cycleDays: aiForecast?.predictedCycleDays || cycleDays,
    durationDays: aiForecast?.predictedDurationDays || durationDays,
    logs,
    activeLog,
    dayInPeriod,
    nextPredictedDate,
    daysToNext,
    aiForecast
  };
}

async function refreshDeepSeekPeriodForecast(force = false) {
  const today = shanghaiYmd();
  const existing = safeParseJson(getKv("period_ai_forecast", "null"), null);
  if (!force && existing?.updatedAt === today && existing?.source === "deepseek") {
    return existing;
  }
  const p = buildPeriodState(today);
  const forecast = await ai.predictPeriodWithDeepSeek({
    logs: p.logs,
    cycleDays: p.cycleDays,
    durationDays: p.durationDays,
    today
  });
  setKv("period_ai_forecast", JSON.stringify(forecast));
  broadcastStateSync();
  return forecast;
}


function buildHydratedState(viewerRole) {
  const today = shanghaiYmd();
  const missToday = ensureTodayMissCounter();
  const usersRows = db.prepare("SELECT role, nick, partner_alias, bound_device_id, avatar, mood, status_text, battery, charging, theme, updated_at FROM users").all();
  const users = {};
  for (const u of usersRows) {
    users[u.role] = {
      role: u.role,
      nick: u.nick,
      partnerAlias: u.partner_alias || "",
      bound: Boolean(u.bound_device_id),
      avatar: u.avatar,
      mood: u.mood,
      text: u.status_text,
      battery: u.battery,
      charging: Boolean(u.charging),
      theme: u.theme
    };
  }

  const notes = db.prepare("SELECT id, from_role AS 'from', text, paper, tilt, created_at AS ts FROM notes ORDER BY id DESC LIMIT 30").all();
  const diaries = db.prepare("SELECT id, from_role AS 'from', mood, title, text, photo, hugged, reactions_json AS reactionsJson, created_at AS ts FROM diaries ORDER BY id DESC LIMIT 60").all()
    .map((d) => {
      const reactions = safeParseJson(d.reactionsJson || "{}", {});
      if (d.hugged && !reactions.hug) reactions.hug = true;
      return {
        id: d.id,
        from: d.from,
        mood: d.mood,
        title: d.title,
        text: d.text,
        photo: d.photo,
        hugged: Boolean(d.hugged || reactions.hug),
        reactions,
        ts: d.ts
      };
    });
  const events = db.prepare("SELECT id, title, date, remind, created_by AS createdBy FROM events ORDER BY date ASC").all()
    .map((e) => ({ ...e, remind: Boolean(e.remind) }));
  const photos = db.prepare("SELECT id, src, title, story, category, media_type AS mediaType, date_label AS date, from_role AS 'from', created_at AS ts FROM photos ORDER BY created_at DESC, id DESC LIMIT 200").all()
    .map((p) => ({
      ...p,
      mediaType: p.mediaType || (/\.(mp4|webm|mov|m4v)$/i.test(p.src) ? "video" : "image"),
      category: p.category || (p.src.includes("classic") ? "古风" : "日常")
    }));
  const wishes = db.prepare("SELECT id, text, done, cover_photo AS coverPhoto, done_photo AS donePhoto, done_note AS doneNote, done_at AS doneAt FROM wishes ORDER BY id ASC").all()
    .map((w) => ({
      id: w.id,
      text: w.text,
      done: Boolean(w.done),
      coverPhoto: w.coverPhoto || null,
      donePhoto: w.donePhoto || null,
      doneNote: w.doneNote || "",
      doneAt: w.doneAt || null
    }));
  const foods = db.prepare("SELECT id, emoji, name FROM foods ORDER BY id ASC").all();
  const stickers = db.prepare("SELECT id, from_role AS 'from', src, created_at AS ts FROM stickers ORDER BY id DESC LIMIT 120").all();

  // Time capsules: enforce server-side lock until unlock_date!
  const capsules = db.prepare("SELECT id, from_role AS 'from', to_role AS 'to', title, content, unlock_date AS unlockDate, created_at AS ts FROM capsules ORDER BY unlock_date ASC").all()
    .map((c) => {
      const unlocked = today >= c.unlockDate;
      return {
        id: c.id,
        from: c.from,
        to: c.to,
        title: c.title,
        unlockDate: c.unlockDate,
        unlocked,
        content: unlocked ? c.content : null
      };
    });

  // Today's question: enforce blind-until-both-answered!
  const qRows = db.prepare("SELECT role, answer FROM questions WHERE q_date = ?").all(today);
  const ansMap = {};
  for (const r of qRows) ansMap[r.role] = r.answer;
  const bothAnswered = Boolean(ansMap.me && ansMap.partner);
  const partnerRole = viewerRole === "me" ? "partner" : "me";
  const question = {
    date: today,
    text: questionForDate(today),
    mine: ansMap[viewerRole] || null,
    partnerAnswered: Boolean(ansMap[partnerRole]),
    partnerAnswer: bothAnswered ? ansMap[partnerRole] : null,
    unlocked: bothAnswered
  };

  const messages = db.prepare("SELECT id, sender, msg_type AS msgType, content, image_url AS imageUrl, audio_url AS audioUrl, audio_dur AS audioDur, video_url AS videoUrl, file_url AS fileUrl, file_name AS fileName, file_size AS fileSize, reactions_json AS reactionsJson, reply_to AS replyTo, actions_json AS actionsJson, recalled, created_at AS ts FROM messages ORDER BY id DESC LIMIT 90").all()
    .reverse()
    .map((m) => ({
      id: m.id,
      sender: m.sender,
      msgType: m.msgType,
      content: m.recalled ? "" : m.content,
      imageUrl: m.recalled ? null : m.imageUrl,
      audioUrl: m.recalled ? null : (m.audioUrl || null),
      audioDur: m.recalled ? 0 : (m.audioDur || 0),
      videoUrl: m.recalled ? null : (m.videoUrl || null),
      fileUrl: m.recalled ? null : (m.fileUrl || null),
      fileName: m.recalled ? "" : (m.fileName || ""),
      fileSize: m.recalled ? 0 : (m.fileSize || 0),
      reactions: m.recalled ? {} : safeParseJson(m.reactionsJson || "{}", {}),
      replyTo: m.replyTo,
      recalled: Boolean(m.recalled),
      actions: m.recalled ? [] : (m.actionsJson ? safeParseJson(m.actionsJson, []) : []),
      ts: m.ts
    }));

  const magazines = db.prepare("SELECT id, month_key AS monthKey, title, content, created_at AS ts FROM magazines ORDER BY month_key DESC LIMIT 12").all();
  const coupons = db.prepare("SELECT id, from_role AS 'from', to_role AS 'to', emoji, title, desc, status, created_at AS ts, used_at AS usedAt FROM coupons ORDER BY CASE WHEN status='active' THEN 0 ELSE 1 END, id DESC LIMIT 50").all();
  const footprints = db.prepare("SELECT id, from_role AS 'from', city, place, visit_date AS visitDate, rating, note, photo, created_at AS ts FROM footprints ORDER BY visit_date DESC, id DESC LIMIT 100").all();
  const rawAiCfg = safeParseJson(getKv("custom_ai_config", "null"), null);
  const aiChannel = {
    enabled: Boolean(rawAiCfg?.enabled),
    baseUrl: rawAiCfg?.baseUrl || "",
    model: rawAiCfg?.model || "",
    fallbackModel: rawAiCfg?.fallbackModel || "",
    hasKey: Boolean(rawAiCfg?.apiKey),
    maskedKey: rawAiCfg?.apiKey ? maskSecret(rawAiCfg.apiKey) : ""
  };

  return {
    serverToday: today,
    daysTogether: daysSinceStart(today),
    mediaToken: createMediaToken(),
    onlineRoles: getOnlineRoles(),
    missToday,
    users,
    notes,
    diaries,
    events,
    photos,
    wishes,
    foods,
    stickers,
    coupons,
    footprints,
    capsules,
    question,
    messages,
    magazines,
    period: buildPeriodState(today),
    chatWallpaper: getKv("chat_wallpaper", ""),
    aiSettings: getAiSettings(),
    aiChannel,
    cachedWhisper: getKv(`whisper_${viewerRole}_${today}`, null)
  };
}

function safeParseJson(s, fallback) {
  try { return JSON.parse(s); } catch (_) { return fallback; }
}

// ---------------- WebSocket Hub ----------------
const clients = new Set(); // { ws, role }

function getOnlineRoles() {
  const set = new Set();
  for (const c of clients) {
    if (c.ws.readyState === 1) set.add(c.role);
  }
  return [...set];
}

function wsSend(ws, payload) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastAll(payload) {
  const msg = JSON.stringify(payload);
  for (const c of clients) {
    if (c.ws.readyState === 1) c.ws.send(msg);
  }
}

function broadcastStateSync() {
  for (const c of clients) {
    if (c.ws.readyState === 1) {
      wsSend(c.ws, { type: "state:sync", data: buildHydratedState(c.role) });
    }
  }
}

function queueNotification({ targetRole = "both", kind = "info", title, body, dedupKey = null }) {
  try {
    if (dedupKey) {
      const exists = db.prepare("SELECT id FROM notifications WHERE dedup_key = ?").get(dedupKey);
      if (exists) return null;
    }
    const now = Date.now();
    const deliveredMe = targetRole === "partner" ? 1 : 0;
    const deliveredPartner = targetRole === "me" ? 1 : 0;
    const info = db.prepare(`
      INSERT INTO notifications (target_role, kind, title, body, dedup_key, delivered_me, delivered_partner, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(targetRole, kind, title, body, dedupKey, deliveredMe, deliveredPartner, now);

    const id = Number(info.lastInsertRowid);
    for (const c of clients) {
      if (c.ws.readyState === 1 && (targetRole === "both" || targetRole === c.role)) {
        wsSend(c.ws, {
          type: "notify:push",
          notification: { id, kind, title, body, createdAt: now }
        });
        if (c.role === "me") db.prepare("UPDATE notifications SET delivered_me = 1 WHERE id = ?").run(id);
        if (c.role === "partner") db.prepare("UPDATE notifications SET delivered_partner = 1 WHERE id = ?").run(id);
      }
    }
    return id;
  } catch (_) {
    return null;
  }
}

function insertChatMessage({ sender, msgType = "text", content = "", imageUrl = null, audioUrl = null, audioDur = 0, videoUrl = null, fileUrl = null, fileName = "", fileSize = 0, replyTo = null, actions = null }) {
  const ts = new Date().toISOString();
  const actionsJson = actions && actions.length ? JSON.stringify(actions) : null;
  const info = db.prepare(`
    INSERT INTO messages (sender, msg_type, content, image_url, audio_url, audio_dur, video_url, file_url, file_name, file_size, reply_to, actions_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(sender, msgType, content, imageUrl, audioUrl, Math.round(Number(audioDur || 0)), videoUrl, fileUrl, String(fileName || ""), Math.round(Number(fileSize || 0)), replyTo, actionsJson, ts);

  const message = {
    id: Number(info.lastInsertRowid),
    sender,
    msgType,
    content,
    imageUrl,
    audioUrl,
    audioDur: Math.round(Number(audioDur || 0)),
    videoUrl,
    fileUrl,
    fileName: String(fileName || ""),
    fileSize: Math.round(Number(fileSize || 0)),
    reactions: {},
    replyTo,
    actions: actions || [],
    ts
  };
  broadcastAll({ type: "chat:new", message });
  return message;
}

// ---------------- HTTP Helpers ----------------
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, x-lovespace-client"
};

function sendJson(res, status, obj) {
  res.writeHead(status, {
    ...CORS_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(obj));
}

function readBody(req, maxBytes = 14 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webm": "video/webm",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".m4v": "video/mp4",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".aac": "audio/aac",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".doc": "application/msword",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".apk": "application/vnd.android.package-archive"
};

function serveFile(res, filePath, extraHeaders = {}, req = null) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { ...CORS_HEADERS, "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const stat = fs.statSync(filePath);
  const contentType = MIME[ext] || "application/octet-stream";
  const rangeHeader = req?.headers?.range;

  if (rangeHeader && stat.size > 0) {
    const m = String(rangeHeader).match(/bytes=(\d*)-(\d*)/);
    if (m) {
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(stat.size - 1, Number(m[2])) : stat.size - 1;
      if (start <= end && start < stat.size) {
        res.writeHead(206, {
          ...CORS_HEADERS,
          "Content-Type": contentType,
          "Content-Range": `bytes ${start}-${end}/${stat.size}`,
          "Accept-Ranges": "bytes",
          "Content-Length": end - start + 1,
          ...extraHeaders
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
        return;
      }
    }
  }

  res.writeHead(200, {
    ...CORS_HEADERS,
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Content-Length": stat.size,
    ...extraHeaders
  });
  fs.createReadStream(filePath).pipe(res);
}

// ---------------- HTTP Server ----------------
const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "OPTIONS") {
      res.writeHead(204, CORS_HEADERS);
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = parsedUrl.pathname;

    // 1. Public health ping & OTA version check
    if (pathname === "/api/ping" && req.method === "GET") {
      sendJson(res, 200, { ok: true, app: "love-space", version: "5.0.0", versionCode: 50, ts: Date.now() });
      return;
    }

    if (pathname === "/api/version" && req.method === "GET") {
      sendJson(res, 200, {
        ok: true,
        versionCode: 50,
        versionName: "5.0.0",
        notes: "LoveSpace V5.0 重大升级：安卓锁屏/后台常驻 QQ 级弹窗提醒、树洞长按气泡贴表情、自定义收藏表情包（支持GIF动图）、视频上传与内置播放器、Word/文本阅读器、AI 备用通道切换、树洞壁纸零闪烁修复、以及伴侣B专属精美封面愿望卡与圆梦纪念照感言！",
        downloadPath: "/download/love-space.apk"
      });
      return;
    }

    // 2. Convenient APK direct download if built
    if (pathname === "/download/love-space.apk" && (req.method === "GET" || req.method === "HEAD")) {
      const candidates = [
        path.join(ROOT_DIR, "LoveSpace-v5.0.apk"),
        path.join(ROOT_DIR, "LoveSpace-v5.0.apk"),
        path.join(DATA_DIR, "LoveSpace-v5.0.apk"),
        path.join(ROOT_DIR, "LoveSpace-v4.0.apk"),
        path.join(ROOT_DIR, "LoveSpace-v4.0.apk")
      ];
      const target = candidates.find((p) => fs.existsSync(p)) || candidates[0];
      if (!fs.existsSync(target)) {
        res.writeHead(404, { ...CORS_HEADERS, "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not Found");
        return;
      }
      const stat = fs.statSync(target);
      res.writeHead(200, {
        ...CORS_HEADERS,
        "Content-Type": "application/vnd.android.package-archive",
        "Content-Length": stat.size,
        "Content-Disposition": "attachment; filename=\"LoveSpace-v5.0.apk\"",
        "Cache-Control": "no-cache"
      });
      if (req.method === "HEAD") { res.end(); return; }
      fs.createReadStream(target).pipe(res);
      return;
    }



    // 3. Protected private photos (/uploads/* and /builtin-photos/*)
    if (pathname.startsWith("/uploads/") || pathname.startsWith("/builtin-photos/")) {
      const mt = parsedUrl.searchParams.get("mt");
      const bearer = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
      const authorized = verifyMediaToken(mt) || Boolean(authSessionFromToken(bearer));
      if (!authorized) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not Found");
        return;
      }
      const baseDir = pathname.startsWith("/uploads/") ? path.join(DATA_DIR, "uploads") : BUILTIN_PHOTOS_DIR;
      const relName = path.basename(pathname);
      const extraHeaders = { "Cache-Control": "private, max-age=86400" };
      if (parsedUrl.searchParams.get("download") === "1") {
        const safeName = relName.replace(/[^A-Za-z0-9._-]/g, "_");
        extraHeaders["Content-Disposition"] = `attachment; filename="LoveSpace-${safeName}"`;
      }
      serveFile(res, path.join(baseDir, relName), extraHeaders, req);
      return;
    }

    // 4. API Routes (stealth protected by x-lovespace-client)
    if (pathname.startsWith("/api/")) {
      if (req.headers["x-lovespace-client"] !== APP_CLIENT_SECRET) {
        res.writeHead(404, { ...CORS_HEADERS, "Content-Type": "text/plain" });
        res.end("Not Found");
        return;
      }

      // Minimal public profile info for login gate (no secrets/data exposed)
      if (pathname === "/api/public-profiles" && req.method === "GET") {
        const rows = db.prepare("SELECT role, nick, bound_device_id FROM users").all();
        const online = new Set(getOnlineRoles());
        const profiles = {};
        for (const r of rows) {
          profiles[r.role] = {
            nick: r.nick,
            bound: Boolean(r.bound_device_id),
            online: online.has(r.role)
          };
        }
        sendJson(res, 200, { ok: true, profiles });
        return;
      }

      // Login endpoint (no registration exists! + strict single-device account exclusivity)
      if (pathname === "/api/auth/login" && req.method === "POST") {
        const ip = getClientIp(req);
        const rec = loginAttempts.get(ip);
        if (rec && rec.lockedUntil > Date.now()) {
          sendJson(res, 429, { ok: false, error: "尝试次数过多，请 15 分钟后再试哦" });
          return;
        }

        const body = await readBody(req);
        const role = body.role === "partner" ? "partner" : "me";
        const otherRole = role === "partner" ? "me" : "partner";
        const password = String(body.password || "").trim();
        const deviceId = String(body.deviceId || "").trim().slice(0, 80);
        const user = db.prepare("SELECT * FROM users WHERE role = ?").get(role);
        const otherUser = db.prepare("SELECT * FROM users WHERE role = ?").get(otherRole);

        const validPrimary = user && verifyPassword(password, user.pass_salt, user.pass_hash);
        const validAlt = user && user.alt_pass_hash && verifyPassword(password, user.alt_pass_salt, user.alt_pass_hash);

        if (!validPrimary && !validAlt) {
          const count = (rec?.count || 0) + 1;
          loginAttempts.set(ip, {
            count,
            lockedUntil: count >= 6 ? Date.now() + 15 * 60 * 1000 : 0
          });
          sendJson(res, 401, { ok: false, error: "暗号不太对，想想我们的纪念日？" });
          return;
        }

        // Strict device exclusivity:
        // 1) If this role is already bound to ANOTHER device, block & alert!
        if (deviceId && user.bound_device_id && user.bound_device_id !== deviceId) {
          queueNotification({
            targetRole: "both",
            kind: "security_alert",
            title: "⚠️ 拦截到陌生设备尝试登录",
            body: `有人试图从另一台设备登录「${user.nick}」，已被设备锁拦截。若是本人换机请先在原手机解绑。`
          });
          sendJson(res, 403, {
            ok: false,
            error: `「${user.nick}」已锁定在专属手机上，无法从其他设备顶号登录哦～`
          });
          return;
        }

        // 2) Prevent the SAME phone from logging into BOTH accounts (no duplicate partner login!)
        if (deviceId && otherUser?.bound_device_id && otherUser.bound_device_id === deviceId) {
          sendJson(res, 403, {
            ok: false,
            error: `这台手机已绑定「${otherUser.nick}」，不能同时登录对方的号哦～如需切换请先在「我们 → 资料与守护」解绑本机`
          });
          return;
        }

        loginAttempts.delete(ip);
        if (deviceId && !user.bound_device_id) {
          db.prepare("UPDATE users SET bound_device_id = ?, updated_at = ? WHERE role = ?")
            .run(deviceId, new Date().toISOString(), role);
        }

        // Keep single active session per role to prevent duplicate logins
        db.prepare("DELETE FROM sessions WHERE role = ?").run(role);

        const rawToken = crypto.randomBytes(32).toString("hex");
        const now = Date.now();
        db.prepare("INSERT INTO sessions (token_hash, role, device_id, device_info, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
          .run(sha256Hex(rawToken), role, deviceId || null, String(body.deviceInfo || "").slice(0, 120), now, now + 90 * 86400 * 1000);

        sendJson(res, 200, {
          ok: true,
          token: rawToken,
          role,
          state: buildHydratedState(role)
        });
        return;
      }

      // All other /api/* require valid session token
      const bearer = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
      const role = authSessionFromToken(bearer);
      if (!role) {
        sendJson(res, 401, { ok: false, error: "登录已过期，请重新输入暗号" });
        return;
      }
      const partnerRole = role === "me" ? "partner" : "me";
      const myUser = db.prepare("SELECT nick FROM users WHERE role = ?").get(role);
      const myNick = myUser?.nick || (role === "partner" ? "伴侣B" : "伴侣A");

      if (pathname === "/api/bootstrap" && req.method === "GET") {
        sendJson(res, 200, { ok: true, role, state: buildHydratedState(role) });
        return;
      }

      if (pathname === "/api/auth/unbind-device" && req.method === "POST") {
        db.prepare("UPDATE users SET bound_device_id = NULL, updated_at = ? WHERE role = ?")
          .run(new Date().toISOString(), role);
        db.prepare("DELETE FROM sessions WHERE role = ?").run(role);
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/profile" && req.method === "POST") {
        const body = await readBody(req);
        if (body.nick && String(body.nick).trim()) {
          db.prepare("UPDATE users SET nick = ?, updated_at = ? WHERE role = ?")
            .run(String(body.nick).trim().slice(0, 16), new Date().toISOString(), role);
        }
        if (body.partnerAlias !== undefined) {
          db.prepare("UPDATE users SET partner_alias = ?, updated_at = ? WHERE role = ?")
            .run(String(body.partnerAlias || "").trim().slice(0, 16), new Date().toISOString(), role);
        }
        if (body.theme && ["sakura", "academy", "sunset", "starlight"].includes(body.theme)) {
          db.prepare("UPDATE users SET theme = ?, updated_at = ? WHERE role = ?")
            .run(body.theme, new Date().toISOString(), role);
        }
        if (body.avatarData) {
          const avatarUrl = saveBase64Image(body.avatarData, `av_${role}`);
          db.prepare("UPDATE users SET avatar = ?, updated_at = ? WHERE role = ?")
            .run(avatarUrl, new Date().toISOString(), role);
        }
        if (body.newPassword && String(body.newPassword).trim().length >= 4) {
          const ans = String(body.securityAnswer || "").trim();
          if (ans !== (process.env.SECURITY_ANSWER || "2")) {
            sendJson(res, 403, { ok: false, error: "密保答案不对哦～密保问题答案不正确" });
            return;
          }
          const hp = hashPassword(String(body.newPassword).trim());
          db.prepare("UPDATE users SET pass_salt = ?, pass_hash = ?, alt_pass_salt = NULL, alt_pass_hash = NULL, updated_at = ?")
            .run(hp.salt, hp.hash, new Date().toISOString());
        }
        broadcastStateSync();
        sendJson(res, 200, { ok: true, state: buildHydratedState(role) });
        return;
      }

      if (pathname === "/api/battery" && req.method === "POST") {
        const body = await readBody(req);
        const battery = Math.max(0, Math.min(100, Math.round(Number(body.battery ?? 85))));
        const charging = body.charging ? 1 : 0;
        const cur = db.prepare("SELECT battery, charging FROM users WHERE role = ?").get(role);
        if (!cur || cur.battery !== battery || cur.charging !== charging) {
          db.prepare("UPDATE users SET battery = ?, charging = ?, updated_at = ? WHERE role = ?")
            .run(battery, charging, new Date().toISOString(), role);
          broadcastStateSync();
          const settings = getAiSettings();
          if (settings.moodCare && !charging && battery <= 15) {
            const sixHourSlot = Math.floor(Date.now() / (6 * 3600000));
            queueNotification({
              targetRole: partnerRole,
              kind: "low_battery",
              title: `${myNick}手机电量只剩 ${battery}% 啦 🔋`,
              body: `记得提醒 ${myNick} 快去给手机充个电哦～`,
              dedupKey: `lowbat_${role}_${sixHourSlot}`
            });
          }
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/status" && req.method === "POST") {
        const body = await readBody(req);
        const mood = String(body.mood || "sweet").slice(0, 16);
        const text = String(body.text || "").slice(0, 24);
        db.prepare("UPDATE users SET mood = ?, status_text = ?, updated_at = ? WHERE role = ?")
          .run(mood, text, new Date().toISOString(), role);

        broadcastStateSync();

        // Low mood gentle alert to partner
        const settings = getAiSettings();
        if (settings.moodCare && ["tired", "wronged", "grumpy"].includes(mood)) {
          const sixHourSlot = Math.floor(Date.now() / (6 * 3600000));
          queueNotification({
            targetRole: partnerRole,
            kind: "mood_care",
            title: `${myNick}需要抱抱啦`,
            body: `${myNick}刚刚把状态改成了「${text}」，快去小窝里哄哄 TA 吧～`,
            dedupKey: `care_${role}_${sixHourSlot}`
          });
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/miss" && req.method === "POST") {
        const nextCount = ensureTodayMissCounter() + 1;
        setKv("miss_today_count", String(nextCount));
        broadcastStateSync();
        queueNotification({
          targetRole: partnerRole,
          kind: "miss_you",
          title: `${myNick}刚刚想了你一下 💗`,
          body: `轻轻拍了拍你 · 今天你们已经互相想念 ${nextCount} 次啦`
        });
        sendJson(res, 200, { ok: true, missToday: nextCount });
        return;
      }

      if (pathname === "/api/notes" && req.method === "POST") {
        const body = await readBody(req);
        const text = String(body.text || "").trim().slice(0, 100);
        if (!text) return sendJson(res, 400, { ok: false, error: "便签内容不能为空" });
        const paper = ["cream", "blush", "mint", "lilac"].includes(body.paper) ? body.paper : "cream";
        const tilt = +((Math.random() - 0.5) * 3).toFixed(1);
        db.prepare("INSERT INTO notes (from_role, text, paper, tilt, created_at) VALUES (?, ?, ?, ?, ?)")
          .run(role, text, paper, tilt, new Date().toISOString());
        broadcastStateSync();
        queueNotification({
          targetRole: partnerRole,
          kind: "new_note",
          title: `${myNick}贴了一张新纸条 📝`,
          body: text.slice(0, 48)
        });
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.startsWith("/api/notes/") && req.method === "DELETE") {
        const id = Number(pathname.split("/").pop());
        db.prepare("DELETE FROM notes WHERE id = ?").run(id);
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/diaries" && req.method === "POST") {
        const body = await readBody(req);
        const text = String(body.text || "").trim().slice(0, 2000);
        if (!text) return sendJson(res, 400, { ok: false, error: "写两句再收进日记本吧" });
        const mood = String(body.mood || "happy").slice(0, 16);
        const title = String(body.title || "").trim().slice(0, 32);
        const photo = body.photoData ? saveBase64Image(body.photoData, "diary") : null;
        db.prepare("INSERT INTO diaries (from_role, mood, title, text, photo, hugged, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)")
          .run(role, mood, title, text, photo, new Date().toISOString());
        broadcastStateSync();
        queueNotification({
          targetRole: partnerRole,
          kind: "new_diary",
          title: `${myNick}写了一篇新心情日记 📖`,
          body: title ? `《${title}》：${text.slice(0, 34)}` : text.slice(0, 42)
        });
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.match(/^\/api\/diaries\/\d+\/react$/) && req.method === "POST") {
        const id = Number(pathname.split("/")[3]);
        const body = await readBody(req);
        const key = String(body.key || "hug");
        const labels = {
          hug: "抱了抱你 🤍",
          kiss: "亲了亲你 💋",
          snuggle: "蹭过来贴贴 🫶",
          pat: "温柔摸了摸你的头 🥰",
          praise: "疯狂夸夸你 ✨"
        };
        if (!labels[key]) return sendJson(res, 400, { ok: false, error: "未知回应" });
        const row = db.prepare("SELECT * FROM diaries WHERE id = ?").get(id);
        if (row) {
          const reactions = safeParseJson(row.reactions_json || "{}", {});
          if (row.hugged && !reactions.hug) reactions.hug = true;
          reactions[key] = !reactions[key];
          if (!reactions[key]) delete reactions[key];
          db.prepare("UPDATE diaries SET reactions_json = ?, hugged = ? WHERE id = ?")
            .run(JSON.stringify(reactions), reactions.hug ? 1 : 0, id);
          broadcastStateSync();
          if (reactions[key] && row.from_role !== role) {
            queueNotification({
              targetRole: row.from_role,
              kind: "diary_react",
              title: `${myNick}${labels[key]}`,
              body: row.title ? `回应了你的日记《${row.title}》` : "刚刚回应了你的心情日记"
            });
          }
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/foods" && req.method === "POST") {
        const body = await readBody(req);
        const name = String(body.name || "").trim().slice(0, 28);
        const emoji = String(body.emoji || "🍽️").trim().slice(0, 4) || "🍽️";
        if (!name) return sendJson(res, 400, { ok: false, error: "请填写想吃的菜名或店名" });
        db.prepare("INSERT INTO foods (emoji, name, created_at) VALUES (?, ?, ?)").run(emoji, name, new Date().toISOString());
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.match(/^\/api\/foods\/\d+$/) && req.method === "DELETE") {
        const id = Number(pathname.split("/")[3]);
        db.prepare("DELETE FROM foods WHERE id = ?").run(id);
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.match(/^\/api\/diaries\/\d+\/hug$/) && req.method === "POST") {
        const id = Number(pathname.split("/")[3]);
        const row = db.prepare("SELECT * FROM diaries WHERE id = ?").get(id);
        if (row) {
          const nextHug = row.hugged ? 0 : 1;
          db.prepare("UPDATE diaries SET hugged = ? WHERE id = ?").run(nextHug, id);
          broadcastStateSync();
          if (nextHug && row.from_role !== role) {
            queueNotification({
              targetRole: row.from_role,
              kind: "diary_hug",
              title: `${myNick}抱了抱你的日记 🤍`,
              body: row.title ? `给《${row.title}》送来一个温暖的拥抱` : "轻轻抱了抱那天的你"
            });
          }
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.match(/^\/api\/diaries\/\d+$/) && req.method === "PUT") {
        const id = Number(pathname.split("/")[3]);
        const existing = db.prepare("SELECT * FROM diaries WHERE id = ?").get(id);
        if (!existing) return sendJson(res, 404, { ok: false, error: "日记不存在" });
        const body = await readBody(req);
        const text = String(body.text || "").trim().slice(0, 2000);
        if (!text) return sendJson(res, 400, { ok: false, error: "日记内容不能为空" });
        const mood = String(body.mood || existing.mood).slice(0, 16);
        const title = String(body.title ?? existing.title).trim().slice(0, 32);
        let photo = existing.photo;
        if (body.removePhoto) photo = null;
        if (body.photoData) photo = saveBase64Image(body.photoData, "diary");
        db.prepare("UPDATE diaries SET mood = ?, title = ?, text = ?, photo = ? WHERE id = ?")
          .run(mood, title, text, photo, id);
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.match(/^\/api\/diaries\/\d+$/) && req.method === "DELETE") {
        const id = Number(pathname.split("/")[3]);
        db.prepare("DELETE FROM diaries WHERE id = ?").run(id);
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/events" && req.method === "POST") {
        const body = await readBody(req);
        const title = String(body.title || "").trim().slice(0, 32);
        const date = String(body.date || "").trim();
        if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          return sendJson(res, 400, { ok: false, error: "请填好日子名称与日期" });
        }
        const remind = body.remind !== false ? 1 : 0;
        db.prepare("INSERT INTO events (title, date, remind, created_by, created_at) VALUES (?, ?, ?, ?, ?)")
          .run(title, date, remind, role, new Date().toISOString());
        broadcastStateSync();
        queueNotification({
          targetRole: partnerRole,
          kind: "new_event",
          title: `${myNick}记下了一个重要日子 📅`,
          body: `${date} · ${title}`
        });
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.match(/^\/api\/events\/\d+$/) && req.method === "DELETE") {
        const id = Number(pathname.split("/")[3]);
        db.prepare("DELETE FROM events WHERE id = ?").run(id);
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/photos" && req.method === "POST") {
        const body = await readBody(req, 26 * 1024 * 1024);
        if (!body.photoData && !body.videoUrl && !body.mediaUrl) {
          return sendJson(res, 400, { ok: false, error: "请选择照片、GIF 或视频" });
        }
        const isVideo = Boolean(body.videoUrl || body.mediaType === "video");
        const src = body.videoUrl
          ? String(body.videoUrl)
          : body.mediaUrl
            ? String(body.mediaUrl)
            : saveBase64Image(body.photoData, "album");
        if (!src.startsWith("/uploads/") && !src.startsWith("/builtin-photos/")) {
          return sendJson(res, 400, { ok: false, error: "无效媒体路径" });
        }
        const mediaType = isVideo ? "video" : "image";
        const title = String(body.title || (isVideo ? "甜蜜小视频" : "新的甜蜜回忆")).trim().slice(0, 32);
        const story = String(body.story || "").trim().slice(0, 200);
        const category = String(body.category || "日常").trim().slice(0, 10) || "日常";
        const dateLabel = `${myNick} · ${shanghaiYmd().slice(5).replace("-", "月")}日`;
        db.prepare("INSERT INTO photos (src, title, story, category, media_type, date_label, from_role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .run(src, title, story, category, mediaType, dateLabel, role, new Date().toISOString());
        broadcastStateSync();
        queueNotification({
          targetRole: partnerRole,
          kind: "new_photo",
          title: `${myNick}往相册传了新${isVideo ? "视频 🎬" : "照片 🖼️"}`,
          body: `[${category}]《${title}》${story ? "：" + story.slice(0, 24) : ""}`
        });
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.match(/^\/api\/photos\/\d+$/) && req.method === "PATCH") {
        const id = Number(pathname.split("/")[3]);
        const existing = db.prepare("SELECT * FROM photos WHERE id = ?").get(id);
        if (!existing) return sendJson(res, 404, { ok: false, error: "照片不存在" });
        const body = await readBody(req);
        const title = String(body.title ?? existing.title).trim().slice(0, 32) || existing.title;
        const story = String(body.story ?? existing.story).trim().slice(0, 200);
        const category = String(body.category ?? existing.category ?? "日常").trim().slice(0, 10) || "日常";
        db.prepare("UPDATE photos SET title = ?, story = ?, category = ? WHERE id = ?").run(title, story, category, id);
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.match(/^\/api\/photos\/\d+$/) && req.method === "DELETE") {
        const id = Number(pathname.split("/")[3]);
        db.prepare("DELETE FROM photos WHERE id = ?").run(id);
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/wishes" && req.method === "POST") {
        const body = await readBody(req, 26 * 1024 * 1024);
        const text = String(body.text || "").trim().slice(0, 80);
        if (!text) return sendJson(res, 400, { ok: false, error: "写下想一起做的事吧" });
        let coverPhoto = null;
        if (body.coverUrl && String(body.coverUrl).startsWith("/uploads/")) {
          coverPhoto = String(body.coverUrl);
        } else if (body.coverData) {
          coverPhoto = saveBase64Image(body.coverData, "wish_cov");
        }
        db.prepare("INSERT INTO wishes (text, done, cover_photo, created_at) VALUES (?, 0, ?, ?)")
          .run(text, coverPhoto, new Date().toISOString());
        broadcastStateSync();
        queueNotification({
          targetRole: partnerRole,
          kind: "new_wish",
          title: `${myNick}许下了一个新愿望 🌅`,
          body: `「${text}」`
        });
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.match(/^\/api\/wishes\/\d+\/complete$/) && req.method === "POST") {
        const id = Number(pathname.split("/")[3]);
        const row = db.prepare("SELECT * FROM wishes WHERE id = ?").get(id);
        if (!row) return sendJson(res, 404, { ok: false, error: "愿望不存在" });
        const body = await readBody(req, 26 * 1024 * 1024);
        let donePhoto = row.done_photo || null;
        if (body.removeDonePhoto) donePhoto = null;
        if (body.donePhotoUrl && String(body.donePhotoUrl).startsWith("/uploads/")) {
          donePhoto = String(body.donePhotoUrl);
        } else if (body.donePhotoData) {
          donePhoto = saveBase64Image(body.donePhotoData, "wish_done");
        }
        let coverPhoto = row.cover_photo || null;
        if (body.coverUrl && String(body.coverUrl).startsWith("/uploads/")) {
          coverPhoto = String(body.coverUrl);
        } else if (body.coverData) {
          coverPhoto = saveBase64Image(body.coverData, "wish_cov");
        }
        const text = body.text ? String(body.text).trim().slice(0, 80) : row.text;
        const doneNote = String(body.doneNote ?? row.done_note ?? "").trim().slice(0, 400);
        const doneAt = /^\d{4}-\d{2}-\d{2}$/.test(body.doneAt) ? body.doneAt : (row.done_at || shanghaiYmd());
        const wasDone = Boolean(row.done);
        db.prepare("UPDATE wishes SET text = ?, done = 1, cover_photo = ?, done_photo = ?, done_note = ?, done_at = ? WHERE id = ?")
          .run(text, coverPhoto, donePhoto, doneNote, doneAt, id);
        broadcastStateSync();
        queueNotification({
          targetRole: partnerRole,
          kind: "wish_done",
          title: wasDone ? `${myNick}更新了圆梦纪念卡 ✨` : `🎆 一起点亮了一个愿望！`,
          body: doneNote ? `「${text}」：${doneNote.slice(0, 40)}` : `已完成：「${text}」`
        });
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.match(/^\/api\/wishes\/\d+\/toggle$/) && req.method === "POST") {
        const id = Number(pathname.split("/")[3]);
        const row = db.prepare("SELECT * FROM wishes WHERE id = ?").get(id);
        if (row) {
          const next = row.done ? 0 : 1;
          const doneAt = next ? (row.done_at || shanghaiYmd()) : row.done_at;
          db.prepare("UPDATE wishes SET done = ?, done_at = ? WHERE id = ?").run(next, doneAt, id);
          broadcastStateSync();
          if (next) {
            queueNotification({
              targetRole: partnerRole,
              kind: "wish_done",
              title: "一起点亮了一个愿望 ✨",
              body: `已完成：「${row.text}」`
            });
          }
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.match(/^\/api\/wishes\/\d+$/) && req.method === "DELETE") {
        const id = Number(pathname.split("/")[3]);
        db.prepare("DELETE FROM wishes WHERE id = ?").run(id);
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.match(/^\/api\/magazines\/\d+$/) && req.method === "DELETE") {
        const id = Number(pathname.split("/")[3]);
        db.prepare("DELETE FROM magazines WHERE id = ?").run(id);
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/chat/wallpaper" && req.method === "POST") {
        const body = await readBody(req);
        if (body.reset) {
          setKv("chat_wallpaper", "");
        } else if (body.imageData) {
          const url = saveBase64Image(body.imageData, "chatbg");
          setKv("chat_wallpaper", url);
        } else {
          return sendJson(res, 400, { ok: false, error: "请选择一张壁纸图片" });
        }
        broadcastStateSync();
        sendJson(res, 200, { ok: true, chatWallpaper: getKv("chat_wallpaper", "") });
        return;
      }

      if (pathname === "/api/period/ai-predict" && req.method === "POST") {
        const forecast = await refreshDeepSeekPeriodForecast(true);
        sendJson(res, 200, { ok: true, forecast });
        return;
      }

      // 60MB 流式大文件直传（视频 / GIF / Word / PDF / 文本）
      if (pathname === "/api/upload/raw" && req.method === "POST") {
        const origName = String(parsedUrl.searchParams.get("name") || "file").trim();
        const prefix = String(parsedUrl.searchParams.get("prefix") || "file").replace(/[^a-z0-9_]/gi, "").slice(0, 12) || "file";
        const ext = path.extname(origName).toLowerCase();
        if (!ALLOWED_RAW_EXTS.has(ext)) {
          return sendJson(res, 400, { ok: false, error: `暂不支持 ${ext || "该"} 文件类型哦` });
        }
        const buf = await readRawBuffer(req, 60 * 1024 * 1024);
        if (!buf.length) return sendJson(res, 400, { ok: false, error: "文件内容为空" });
        const filename = `${prefix}_${Date.now()}_${crypto.randomBytes(5).toString("hex")}${ext}`;
        fs.writeFileSync(path.join(DATA_DIR, "uploads", filename), buf);
        sendJson(res, 200, {
          ok: true,
          url: `/uploads/${filename}`,
          fileName: path.basename(origName).slice(0, 80),
          size: buf.length,
          ext
        });
        return;
      }

      // 内置文档阅读器解析（支持 .docx / .txt / .md / .csv / .json / .log）
      if (pathname === "/api/doc/read" && req.method === "GET") {
        const rawUrl = String(parsedUrl.searchParams.get("url") || "").trim();
        const title = String(parsedUrl.searchParams.get("name") || "").trim();
        if (!rawUrl.startsWith("/uploads/")) {
          return sendJson(res, 400, { ok: false, error: "无效文档路径" });
        }
        const rel = path.basename(rawUrl);
        const fullPath = path.join(DATA_DIR, "uploads", rel);
        if (!fs.existsSync(fullPath)) {
          return sendJson(res, 404, { ok: false, error: "文档文件不存在" });
        }
        const ext = path.extname(rel).toLowerCase();
        const buf = fs.readFileSync(fullPath);
        if (ext === ".docx") {
          const html = convertDocxBufferToHtml(buf);
          return sendJson(res, 200, { ok: true, kind: "html", title: title || rel, ext, html });
        }
        if ([".txt", ".md", ".csv", ".json", ".log"].includes(ext)) {
          const html = convertPlainOrMarkdownToHtml(buf.toString("utf8"), ext);
          return sendJson(res, 200, { ok: true, kind: "html", title: title || rel, ext, html });
        }
        return sendJson(res, 200, {
          ok: true,
          kind: "external",
          title: title || rel,
          ext,
          html: `<p style="text-align:center;padding:24px 10px">该文档格式（<b>${ext}</b>）建议点击右上角「⬇ 下载原文件」使用系统阅读器打开～</p>`
        });
      }

      // ⭐ QQ 风收藏表情包接口
      if (pathname === "/api/stickers" && req.method === "POST") {
        const body = await readBody(req, 24 * 1024 * 1024);
        let src = "";
        if (body.src && (String(body.src).startsWith("/uploads/") || String(body.src).startsWith("/builtin-photos/"))) {
          src = String(body.src).split("?")[0];
        } else if (body.url && String(body.url).startsWith("/uploads/")) {
          src = String(body.url);
        } else if (body.imageData) {
          src = saveBase64Image(body.imageData, "stk");
        } else {
          return sendJson(res, 400, { ok: false, error: "请选择一张表情图或 GIF" });
        }
        const exists = db.prepare("SELECT id FROM stickers WHERE src = ?").get(src);
        if (!exists) {
          db.prepare("INSERT INTO stickers (from_role, src, created_at) VALUES (?, ?, ?)").run(role, src, new Date().toISOString());
          broadcastStateSync();
        }
        sendJson(res, 200, { ok: true, src });
        return;
      }

      if (pathname.match(/^\/api\/stickers\/\d+$/) && req.method === "DELETE") {
        const id = Number(pathname.split("/")[3]);
        db.prepare("DELETE FROM stickers WHERE id = ?").run(id);
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      // 🔑 AI 备用大模型通道配置与连通性测试
      if (pathname === "/api/ai/config" && req.method === "POST") {
        const body = await readBody(req);
        if (body.reset) {
          setKv("custom_ai_config", "");
          broadcastStateSync();
          return sendJson(res, 200, { ok: true });
        }
        const prev = safeParseJson(getKv("custom_ai_config", "null"), null) || {};
        const nextCfg = {
          enabled: Boolean(body.enabled),
          baseUrl: String(body.baseUrl ?? prev.baseUrl ?? "").trim().replace(/\/+$/, ""),
          apiKey: body.apiKey ? String(body.apiKey).trim() : (prev.apiKey || ""),
          model: String(body.model ?? prev.model ?? "deepseek-chat").trim(),
          fallbackModel: String(body.fallbackModel ?? prev.fallbackModel ?? "").trim()
        };
        if (nextCfg.enabled && (!nextCfg.baseUrl || !nextCfg.apiKey)) {
          return sendJson(res, 400, { ok: false, error: "启用备用通道时请填写 API 地址与密钥" });
        }
        setKv("custom_ai_config", JSON.stringify(nextCfg));
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/ai/config/test" && req.method === "POST") {
        const body = await readBody(req);
        const saved = safeParseJson(getKv("custom_ai_config", "null"), null) || {};
        const overrideCfg = body.useDefault
          ? null
          : {
              enabled: true,
              baseUrl: String(body.baseUrl || saved.baseUrl || "").trim().replace(/\/+$/, ""),
              apiKey: String(body.apiKey || saved.apiKey || "").trim(),
              model: String(body.model || saved.model || "deepseek-chat").trim(),
              fallbackModel: String(body.fallbackModel || saved.fallbackModel || "").trim()
            };
        try {
          const r = await ai.testConnection(overrideCfg);
          sendJson(res, 200, r);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err.message || "连接测试失败" });
        }
        return;
      }

      // 💬 树洞长按消息气泡添加表情回应
      if (pathname.match(/^\/api\/chat\/react\/\d+$/) && req.method === "POST") {
        const id = Number(pathname.split("/")[4]);
        const body = await readBody(req);
        const emoji = String(body.emoji || "").trim().slice(0, 8);
        if (!emoji) return sendJson(res, 400, { ok: false, error: "请选择表情" });
        const msg = db.prepare("SELECT * FROM messages WHERE id = ?").get(id);
        if (!msg || msg.recalled) return sendJson(res, 404, { ok: false, error: "消息不存在" });
        const reactions = safeParseJson(msg.reactions_json || "{}", {});
        const arr = Array.isArray(reactions[emoji]) ? reactions[emoji] : [];
        const idx = arr.indexOf(role);
        let added = false;
        if (idx >= 0) {
          arr.splice(idx, 1);
          if (!arr.length) delete reactions[emoji];
          else reactions[emoji] = arr;
        } else {
          arr.push(role);
          reactions[emoji] = arr;
          added = true;
        }
        db.prepare("UPDATE messages SET reactions_json = ? WHERE id = ?").run(JSON.stringify(reactions), id);
        broadcastStateSync();
        if (added && msg.sender !== role && msg.sender !== "butler") {
          queueNotification({
            targetRole: msg.sender,
            kind: "chat_react",
            title: `${myNick}回应了你的树洞消息 ${emoji}`,
            body: msg.content ? `“${msg.content.slice(0, 32)}”` : "给你贴了一个可爱的表情回应～"
          });
        }
        sendJson(res, 200, { ok: true, reactions });
        return;
      }

      if (pathname === "/api/chat/clear" && req.method === "POST") {
        const body = await readBody(req);
        const pwd = String(body.password || "").trim();
        if (pwd !== (process.env.CLEAR_CHAT_PASSWORD || "000000")) {
          sendJson(res, 403, { ok: false, error: "清除权限密码不对哦～" });
          return;
        }
        db.prepare("DELETE FROM messages").run();
        insertChatMessage({
          sender: "butler",
          msgType: "text",
          content: "树洞已经打扫得干干净净啦 🌸 新的故事，从这一刻重新写起～"
        });
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.match(/^\/api\/chat\/recall\/\d+$/) && req.method === "POST") {
        const id = Number(pathname.split("/")[4]);
        const msg = db.prepare("SELECT * FROM messages WHERE id = ?").get(id);
        if (!msg) return sendJson(res, 404, { ok: false, error: "消息不存在" });
        if (msg.sender !== role) return sendJson(res, 403, { ok: false, error: "只能撤回自己发的消息哦" });
        db.prepare("UPDATE messages SET recalled = 1, content = '', image_url = NULL, audio_url = NULL, audio_dur = 0, video_url = NULL, file_url = NULL, file_name = '', file_size = 0, reactions_json = '{}', actions_json = NULL WHERE id = ?").run(id);
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      // Period care & comfort module (伴侣B的经期小暖炉)
      if (pathname === "/api/period/start" && req.method === "POST") {
        const body = await readBody(req);
        const startDate = /^\d{4}-\d{2}-\d{2}$/.test(body.startDate) ? body.startDate : shanghaiYmd();
        const painLevel = Math.max(0, Math.min(3, Math.round(Number(body.painLevel ?? 1))));
        const note = String(body.note || "").trim().slice(0, 120);
        db.prepare("INSERT INTO period_logs (start_date, end_date, pain_level, note, created_at) VALUES (?, NULL, ?, ?, ?)")
          .run(startDate, painLevel, note, new Date().toISOString());
        broadcastStateSync();
        refreshDeepSeekPeriodForecast(true).catch(() => {});
        const partnerNick = db.prepare("SELECT nick FROM users WHERE role = 'partner'").get()?.nick || "伴侣B";
        queueNotification({
          targetRole: "me",
          kind: "period_start",
          title: `🌙 ${partnerNick}生理期来啦`,
          body: "记得提醒她多喝温水、备好红糖姜茶和暖宝宝，这几天要加倍温柔哄她哦～"
        });
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/period/end" && req.method === "POST") {
        const body = await readBody(req);
        const endDate = /^\d{4}-\d{2}-\d{2}$/.test(body.endDate) ? body.endDate : shanghaiYmd();
        const targetId = Number(body.id || 0);
        if (targetId) {
          db.prepare("UPDATE period_logs SET end_date = ? WHERE id = ?").run(endDate, targetId);
        } else {
          const latest = db.prepare("SELECT id FROM period_logs ORDER BY start_date DESC, id DESC LIMIT 1").get();
          if (latest) db.prepare("UPDATE period_logs SET end_date = ? WHERE id = ?").run(endDate, latest.id);
        }
        broadcastStateSync();
        refreshDeepSeekPeriodForecast(true).catch(() => {});
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.match(/^\/api\/period\/\d+$/) && req.method === "DELETE") {
        const id = Number(pathname.split("/")[3]);
        db.prepare("DELETE FROM period_logs WHERE id = ?").run(id);
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/period/settings" && req.method === "POST") {
        const body = await readBody(req);
        if (body.cycleDays) setKv("period_cycle_days", String(Math.max(20, Math.min(45, Number(body.cycleDays)))));
        if (body.durationDays) setKv("period_duration_days", String(Math.max(2, Math.min(10, Number(body.durationDays)))));
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/period/comfort" && req.method === "POST") {
        const body = await readBody(req);
        const periodState = buildPeriodState(shanghaiYmd());
        const partnerNick = db.prepare("SELECT nick FROM users WHERE role = 'partner'").get()?.nick || "伴侣B";
        let text = "";
        if (body.kind === "ai") {
          text = await ai.craftPeriodComfort({
            partnerNick,
            dayInPeriod: periodState.dayInPeriod,
            painLevel: periodState.activeLog?.painLevel ?? 1,
            note: periodState.activeLog?.note || "",
            requesterRole: role
          });
        } else if (body.kind === "tea") {
          text = `${myNick}给你递来一杯热乎乎的红糖姜茶和暖宝宝～肚子不舒服就乖乖躺着，不许碰冰的哦！`;
        } else {
          text = String(body.customText || "").trim() || `${myNick}隔着屏幕给了你一个超暖的抱抱，这几天什么都不用操心，安心被偏爱就好～`;
        }
        queueNotification({
          targetRole: role === "me" ? "partner" : "both",
          kind: "period_comfort",
          title: "🌙 经期小暖炉 · 贴心安慰",
          body: text
        });
        if (body.sendToChat) {
          insertChatMessage({
            sender: role === "me" ? "me" : "butler",
            msgType: "text",
            content: `🌙 ${text}`
          });
        }
        sendJson(res, 200, { ok: true, comfort: text });
        return;
      }

      // 🎟️ 宠爱兑换券 / 吵架和好券
      if (pathname === "/api/coupons" && req.method === "POST") {
        const body = await readBody(req);
        const emoji = String(body.emoji || "🎟️").trim().slice(0, 8) || "🎟️";
        const title = String(body.title || "").trim().slice(0, 32);
        const desc = String(body.desc || "").trim().slice(0, 140);
        if (!title) return sendJson(res, 400, { ok: false, error: "给这张宠爱券起个名字吧" });
        db.prepare("INSERT INTO coupons (from_role, to_role, emoji, title, desc, status, created_at) VALUES (?, ?, ?, ?, ?, 'active', ?)")
          .run(role, partnerRole, emoji, title, desc, new Date().toISOString());
        broadcastStateSync();
        queueNotification({
          targetRole: partnerRole,
          kind: "coupon_new",
          title: `${myNick}送了你一张专属券 ${emoji}`,
          body: `「${title}」已放进你的券包，随时可以核销使用哦～`
        });
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.match(/^\/api\/coupons\/\d+\/use$/) && req.method === "POST") {
        const id = Number(pathname.split("/")[3]);
        const c = db.prepare("SELECT * FROM coupons WHERE id = ?").get(id);
        if (!c) return sendJson(res, 404, { ok: false, error: "这张券不存在" });
        if (c.status === "used") return sendJson(res, 400, { ok: false, error: "这张券已经核销过了哦" });
        db.prepare("UPDATE coupons SET status = 'used', used_at = ? WHERE id = ?").run(new Date().toISOString(), id);
        broadcastStateSync();
        queueNotification({
          targetRole: partnerRole,
          kind: "coupon_use",
          title: `🎟️ ${myNick}核销了「${c.title}」`,
          body: c.desc || "快快兑现承诺，认真宠爱 TA 吧～"
        });
        insertChatMessage({
          sender: role,
          msgType: "text",
          content: `${c.emoji || "🎟️"} 我刚刚核销了一张「${c.title}」！快快兑现承诺吧～`
        });
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.match(/^\/api\/coupons\/\d+$/) && req.method === "DELETE") {
        const id = Number(pathname.split("/")[3]);
        db.prepare("DELETE FROM coupons WHERE id = ?").run(id);
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      // 🗺️ 恋爱足迹地图 / 约会打卡本
      if (pathname === "/api/footprints" && req.method === "POST") {
        const body = await readBody(req);
        const city = String(body.city || "").trim().slice(0, 24) || "我们的城市";
        const place = String(body.place || "").trim().slice(0, 48);
        const visitDate = /^\d{4}-\d{2}-\d{2}$/.test(body.visitDate) ? body.visitDate : shanghaiYmd();
        const rating = Math.max(1, Math.min(5, Math.round(Number(body.rating ?? 5))));
        const note = String(body.note || "").trim().slice(0, 240);
        const photo = body.photoData ? saveBase64Image(body.photoData, "fp") : null;
        if (!place) return sendJson(res, 400, { ok: false, error: "请填写一起去过的地点名" });
        db.prepare("INSERT INTO footprints (from_role, city, place, visit_date, rating, note, photo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .run(role, city, place, visitDate, rating, note, photo, new Date().toISOString());
        broadcastStateSync();
        queueNotification({
          targetRole: partnerRole,
          kind: "footprint_new",
          title: `🗺️ ${myNick}点亮了新足迹`,
          body: `${city} · ${place}（${"★".repeat(rating)}）`
        });
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.match(/^\/api\/footprints\/\d+$/) && req.method === "DELETE") {
        const id = Number(pathname.split("/")[3]);
        db.prepare("DELETE FROM footprints WHERE id = ?").run(id);
        broadcastStateSync();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/capsules" && req.method === "POST") {
        const body = await readBody(req);
        const title = String(body.title || "写给未来的信").trim().slice(0, 36);
        const content = String(body.content || "").trim().slice(0, 3000);
        const unlockDate = String(body.unlockDate || "").trim();
        if (!content || !/^\d{4}-\d{2}-\d{2}$/.test(unlockDate)) {
          return sendJson(res, 400, { ok: false, error: "请填写信件内容与解锁日期" });
        }
        db.prepare("INSERT INTO capsules (from_role, to_role, title, content, unlock_date, created_at) VALUES (?, ?, ?, ?, ?, ?)")
          .run(role, partnerRole, title, content, unlockDate, new Date().toISOString());
        broadcastStateSync();
        queueNotification({
          targetRole: partnerRole,
          kind: "new_capsule",
          title: `${myNick}封存了一颗时光胶囊 💌`,
          body: `《${title}》将在 ${unlockDate} 解锁`
        });
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/questions/answer" && req.method === "POST") {
        const body = await readBody(req);
        const answer = String(body.answer || "").trim().slice(0, 200);
        if (!answer) return sendJson(res, 400, { ok: false, error: "写下你的答案吧" });
        const today = shanghaiYmd();
        db.prepare(`
          INSERT INTO questions (q_date, role, answer, created_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(q_date, role) DO UPDATE SET answer = excluded.answer, created_at = excluded.created_at
        `).run(today, role, answer, new Date().toISOString());

        const rows = db.prepare("SELECT role FROM questions WHERE q_date = ?").all(today);
        broadcastStateSync();
        if (rows.length >= 2) {
          queueNotification({
            targetRole: partnerRole,
            kind: "question_unlock",
            title: "今日一问答案解锁啦 🔓",
            body: `${myNick}也交卷啦，快回来看看彼此的答案！`
          });
        } else {
          queueNotification({
            targetRole: partnerRole,
            kind: "question_invite",
            title: `${myNick}答完了今日一问`,
            body: "你也答完就能解锁看到 TA 的答案啦～"
          });
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      // Full 3-month (90-day) couple chat history search (excludes butler messages)
      if (pathname === "/api/chat/search" && req.method === "GET") {
        const q = (parsedUrl.searchParams.get("q") || "").trim().slice(0, 60);
        const sender = (parsedUrl.searchParams.get("sender") || "all").trim();
        const type = (parsedUrl.searchParams.get("type") || "all").trim();
        const date = (parsedUrl.searchParams.get("date") || "").trim();
        const cutoffIso = new Date(Date.now() - 90 * 86400000).toISOString();

        const where = ["recalled = 0", "sender != 'butler'", "created_at >= ?"];
        const params = [cutoffIso];
        if (q) {
          where.push("content LIKE ?");
          params.push(`%${q}%`);
        }
        if (["me", "partner"].includes(sender)) {
          where.push("sender = ?");
          params.push(sender);
        }
        if (type === "image") {
          where.push("image_url IS NOT NULL AND image_url != ''");
        }
        if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          where.push("substr(created_at, 1, 10) = ?");
          params.push(date);
        }

        const rows = db.prepare(`
          SELECT id, sender, msg_type AS msgType, content, image_url AS imageUrl, created_at AS ts
          FROM messages
          WHERE ${where.join(" AND ")}
          ORDER BY id DESC
          LIMIT 100
        `).all(...params);

        sendJson(res, 200, { ok: true, count: rows.length, retentionDays: 90, results: rows });
        return;
      }

      // 3-person Group Chat (支持文字 / 图片 / GIF / 收藏表情包 / 语音条 / 视频 / Word与文本文件)
      if (pathname === "/api/chat/send" && req.method === "POST") {
        const body = await readBody(req, 26 * 1024 * 1024);
        const content = String(body.content || "").trim().slice(0, 1500);
        const stickerUrl = body.stickerUrl && (String(body.stickerUrl).startsWith("/uploads/") || String(body.stickerUrl).startsWith("/builtin-photos/"))
          ? String(body.stickerUrl).split("?")[0]
          : null;
        const imageUrl = stickerUrl
          ? stickerUrl
          : (body.imageUrl && String(body.imageUrl).startsWith("/uploads/")
              ? String(body.imageUrl)
              : (body.imageData ? saveBase64Image(body.imageData, "chat") : null));
        const audioUrl = body.audioData ? saveBase64Audio(body.audioData, "voice") : null;
        const audioDur = Math.max(1, Math.min(120, Math.round(Number(body.audioDur || 0))));
        const videoUrl = body.videoUrl && String(body.videoUrl).startsWith("/uploads/") ? String(body.videoUrl) : null;
        const fileUrl = body.fileUrl && String(body.fileUrl).startsWith("/uploads/") ? String(body.fileUrl) : null;
        const fileName = fileUrl ? String(body.fileName || path.basename(fileUrl)).trim().slice(0, 80) : "";
        const fileSize = fileUrl ? Math.max(0, Math.round(Number(body.fileSize || 0))) : 0;

        if (!content && !imageUrl && !audioUrl && !videoUrl && !fileUrl) {
          return sendJson(res, 400, { ok: false, error: "消息不能为空" });
        }

        const msgType = stickerUrl ? "sticker"
          : videoUrl ? "video"
          : fileUrl ? "file"
          : audioUrl ? "audio"
          : imageUrl ? "image"
          : "text";

        const userMsg = insertChatMessage({
          sender: role,
          msgType,
          content,
          imageUrl,
          audioUrl,
          audioDur: audioUrl ? audioDur : 0,
          videoUrl,
          fileUrl,
          fileName,
          fileSize,
          replyTo: body.replyTo || null
        });

        // Notify partner on Android status bar (even when app is closed via Native KeepAlive Service!)
        const notifPreview = stickerUrl ? "[动画表情]"
          : videoUrl ? (content ? `[视频] ${content}` : "[发来一段视频 🎬]")
          : fileUrl ? `[文件] ${fileName}`
          : audioUrl ? `[语音 ${audioDur}"]`
          : imageUrl ? (content ? `[图片] ${content}` : "[发来一张图片]")
          : content.slice(0, 60);

        queueNotification({
          targetRole: partnerRole,
          kind: "chat_msg",
          title: `${myNick}（我们的树洞）`,
          body: notifPreview
        });

        // Check if @小管家 / @管家 / @恋爱管家 / @AI is mentioned
        const mentionsButler = /@(小管家|恋爱管家|管家|AI|ai)/i.test(content);
        if (mentionsButler) {
          broadcastAll({ type: "chat:butler_typing", active: true });
          // Run asynchronously so sender's message returns immediately
          ai.handleGroupButlerReply({
            db,
            senderRole: role,
            userText: content,
            broadcastState: broadcastStateSync,
            queueNotification
          })
            .then((reply) => {
              broadcastAll({ type: "chat:butler_typing", active: false });
              insertChatMessage({
                sender: "butler",
                msgType: "text",
                content: reply.content,
                replyTo: userMsg.id,
                actions: reply.actions
              });
              queueNotification({
                targetRole: "both",
                kind: "butler_reply",
                title: "✦ 恋爱管家",
                body: reply.content.slice(0, 64)
              });
            })
            .catch((err) => {
              broadcastAll({ type: "chat:butler_typing", active: false });
              insertChatMessage({
                sender: "butler",
                msgType: "text",
                content: `小管家刚刚打了个小盹（${err.message.slice(0, 40)}），再喊我一声试试呀～`
              });
            });
        }

        sendJson(res, 200, { ok: true, message: userMsg });
        return;
      }

      if (pathname === "/api/ai/whisper" && req.method === "POST") {
        const today = shanghaiYmd();
        const text = await ai.generateWhisper(db, role);
        setKv(`whisper_${role}_${today}`, text);
        sendJson(res, 200, { ok: true, whisper: text });
        return;
      }

      if (pathname === "/api/ai/magazine" && req.method === "POST") {
        const body = await readBody(req);
        const mk = /^\d{4}-\d{2}$/.test(body.monthKey) ? body.monthKey : shanghaiYmd().slice(0, 7);
        const mag = await ai.createOrUpdateMagazine(db, mk);
        broadcastStateSync();
        sendJson(res, 200, { ok: true, magazine: mag });
        return;
      }

      if (pathname === "/api/ai/settings" && req.method === "POST") {
        const body = await readBody(req);
        const next = { ...getAiSettings(), ...body };
        setKv("ai_settings", JSON.stringify(next));
        broadcastStateSync();
        sendJson(res, 200, { ok: true, aiSettings: next });
        return;
      }

      if (pathname === "/api/ai/test-push" && req.method === "POST") {
        const today = shanghaiYmd();
        const up = getAllUpcomingEvents(db, today)[0];
        const d = up ? diffYmdDays(up.date, today) : 0;
        const bodyText = await ai.craftProactiveReminder({
          titleHint: up ? `距离「${up.title}」还有 ${d} 天` : `在一起第 ${daysSinceStart(today)} 天`,
          contextLine: `给 ${myNick} 和伴侣发一条温柔的状态栏提醒，提醒纪念日渐近、记得给对方一个小拥抱。`
        });
        queueNotification({
          targetRole: "both",
          kind: "ai_remind",
          title: up ? `还有 ${d} 天 · ${up.title}` : "✦ 恋爱管家的悄悄提醒",
          body: bodyText
        });
        sendJson(res, 200, { ok: true, body: bodyText });
        return;
      }

      if (pathname === "/api/notifications/pull" && req.method === "GET") {
        const col = role === "me" ? "delivered_me" : "delivered_partner";
        const rows = db.prepare(`
          SELECT id, kind, title, body, created_at AS createdAt
          FROM notifications
          WHERE (target_role = 'both' OR target_role = ?) AND ${col} = 0
          ORDER BY id ASC LIMIT 10
        `).all(role);

        if (rows.length) {
          const stmt = db.prepare(`UPDATE notifications SET ${col} = 1 WHERE id = ?`);
          for (const r of rows) stmt.run(r.id);
        }
        sendJson(res, 200, { ok: true, notifications: rows });
        return;
      }

      sendJson(res, 404, { ok: false, error: "Unknown API" });
      return;
    }

    // 5. Static Web UI (for local/browser preview)
    const rel = pathname === "/" ? "/index.html" : pathname;
    const safeRel = path.normalize(rel).replace(/^(\.\.[/\\])+/, "");
    const candidateInWww = path.join(WWW_DIR, safeRel);
    if (candidateInWww.startsWith(WWW_DIR) && fs.existsSync(candidateInWww) && !fs.statSync(candidateInWww).isDirectory()) {
      serveFile(res, candidateInWww, { "Cache-Control": "no-cache" });
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err.message || "Server error" });
  }
});

// ---------------- WebSocket Upgrade ----------------
const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  try {
    const parsed = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (parsed.pathname !== "/ws") {
      socket.destroy();
      return;
    }
    const token = parsed.searchParams.get("token") || "";
    const role = authSessionFromToken(token);
    if (!role) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      const client = { ws, role };
      clients.add(client);
      broadcastAll({ type: "presence", onlineRoles: getOnlineRoles() });

      ws.on("message", (raw) => {
        try {
          const data = JSON.parse(String(raw));
          if (data.type === "typing") {
            for (const c of clients) {
              if (c !== client && c.ws.readyState === 1) {
                wsSend(c.ws, { type: "chat:typing", role });
              }
            }
          } else if (data.type === "ping") {
            wsSend(ws, { type: "pong", ts: Date.now() });
          }
        } catch (_) {}
      });

      ws.on("close", () => {
        clients.delete(client);
        broadcastAll({ type: "presence", onlineRoles: getOnlineRoles() });
      });
    });
  } catch (_) {
    socket.destroy();
  }
});

// ---------------- Proactive AI Cron Scheduler ----------------
async function runProactiveCheck() {
  try {
    // 90-day rolling cache for couple messages; prune butler messages older than 7 days
    const cutoff90d = new Date(Date.now() - 90 * 86400000).toISOString();
    const cutoff7d = new Date(Date.now() - 7 * 86400000).toISOString();
    db.prepare("DELETE FROM messages WHERE created_at < ? AND id > 1").run(cutoff90d);
    db.prepare("DELETE FROM messages WHERE sender = 'butler' AND created_at < ? AND id > 1").run(cutoff7d);

    const now = shanghaiNow();
    const hour = now.getHours();
    if (hour < 9 || hour > 22) return; // Respect sleeping hours

    const today = shanghaiYmd(now);
    const settings = getAiSettings();

    // Daily scheduled DeepSeek period prediction & gentle 2-day advance heads-up
    const forecast = await refreshDeepSeekPeriodForecast(false).catch(() => null);
    if (forecast?.nextStartDate) {
      const daysUntilPeriod = diffYmdDays(forecast.nextStartDate, today);
      if (daysUntilPeriod === 2) {
        const pDedup = `period_ai_pre_${forecast.nextStartDate}`;
        if (!db.prepare("SELECT id FROM notifications WHERE dedup_key = ?").get(pDedup)) {
          const partnerNick = db.prepare("SELECT nick FROM users WHERE role = 'partner'").get()?.nick || "伴侣B";
          queueNotification({
            targetRole: "both",
            kind: "period_predict",
            title: `🌙 DeepSeek 经期温柔提醒`,
            body: `预计 2 天后（${forecast.nextStartDate}）${partnerNick}生理期可能到来，${forecast.careTip || "提前备好红糖姜茶和暖宝宝哦～"}`,
            dedupKey: pDedup
          });
        }
      }
    }

    if (settings.annivRemind) {
      const upcoming = getAllUpcomingEvents(db, today);
      for (const ev of upcoming) {
        if (!ev.remind) continue;
        const daysLeft = diffYmdDays(ev.date, today);
        if ([7, 3, 1, 0].includes(daysLeft)) {
          const dedupKey = `anniv_${ev.id}_d${daysLeft}_${today}`;
          const exists = db.prepare("SELECT id FROM notifications WHERE dedup_key = ?").get(dedupKey);
          if (!exists) {
            const title = daysLeft === 0 ? `今天是 · ${ev.title} 🌸` : `还有 ${daysLeft} 天 · ${ev.title}`;
            const body = await ai.craftProactiveReminder({
              titleHint: title,
              contextLine: daysLeft === 0
                ? `今天就是「${ev.title}」（${ev.date}）啦！祝他们纪念日快乐，记得拍照留念写进手账。`
                : `距离「${ev.title}」（${ev.date}）还有 ${daysLeft} 天，温柔提醒他们提前准备约会或小惊喜。`
            });
            queueNotification({ targetRole: "both", kind: "anniv_cron", title, body, dedupKey });
            insertChatMessage({
              sender: "butler",
              msgType: "text",
              content: `🔔 ${title}\n${body}`,
              actions: [{ type: "event", summary: `${ev.date} · ${ev.title}`, tab: "calendar" }]
            });
          }
        }
      }
    }

    // Auto monthly magazine on the 28th-31st evening if not yet created for current month
    if (settings.monthlyMag && now.getDate() >= 28 && hour >= 20) {
      const mk = today.slice(0, 7);
      const existsMag = db.prepare("SELECT id FROM magazines WHERE month_key = ?").get(mk);
      if (!existsMag) {
        const mag = await ai.createOrUpdateMagazine(db, mk);
        queueNotification({
          targetRole: "both",
          kind: "monthly_mag",
          title: `《${mag.title}》出炉啦 ✨`,
          body: "小管家把你们这个月的日记、便签与心愿编成了专属月刊，快打开看看吧～",
          dedupKey: `mag_${mk}`
        });
        insertChatMessage({
          sender: "butler",
          msgType: "text",
          content: `📖 你们的《${mag.title}》我已经整理好啦！去「我们」页面就能翻阅这一整个月的小确幸～`,
          actions: [{ type: "magazine", summary: `翻阅《${mag.title}》`, tab: "us" }]
        });
      }
    }
  } catch (err) {
    console.error("[scheduler]", err.message);
  }
}

setInterval(runProactiveCheck, 20 * 60 * 1000);
setTimeout(runProactiveCheck, 15000);

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[LoveSpace V3 Server] listening on http://0.0.0.0:${PORT} (data: ${DATA_DIR})`);
});
