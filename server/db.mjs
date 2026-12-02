import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export function shanghaiNow() {
  // Always compute Asia/Shanghai wall-clock components regardless of host TZ
  const now = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
  return new Date(utcMs + 8 * 3600000);
}

export function shanghaiYmd(d = shanghaiNow()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function daysSinceStart(ymdStr = shanghaiYmd()) {
  const [y, m, d] = ymdStr.split("-").map(Number);
  const targetUtc = Date.UTC(y, m - 1, d);
  const startUtc = Date.UTC(2025, 0, 1); // 2025-01-01 = Day 1
  return Math.floor((targetUtc - startUtc) / 86400000) + 1;
}

export function dateOfLoveDay(dayNum) {
  const startUtc = Date.UTC(2025, 0, 1);
  const dt = new Date(startUtc + (dayNum - 1) * 86400000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function diffYmdDays(targetYmd, baseYmd = shanghaiYmd()) {
  const [ty, tm, td] = targetYmd.split("-").map(Number);
  const [by, bm, bd] = baseYmd.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(by, bm - 1, bd)) / 86400000);
}

export function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return { salt, hash };
}

export function verifyPassword(password, salt, expectedHash) {
  if (!salt || !expectedHash) return false;
  const actual = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function sha256Hex(str) {
  return crypto.createHash("sha256").update(String(str)).digest("hex");
}

const QUESTIONS = [
  "如果明天突然多出一天假期，最想和对方做什么？",
  "第一次见面时，你对 TA 的第一印象是什么？",
  "最近一次被对方偷偷感动到，是什么时候？",
  "如果我们一起开一家小店，会卖什么？",
  "对方身上你最想“偷”走的一个小习惯是？",
  "下一次旅行，想去哪座城市看什么风景？",
  "用三个词形容此刻的我们。",
  "最喜欢对方穿哪一套衣服或者哪个瞬间？",
  "十年后的一个普通周末，你希望我们是怎么度过的？",
  "最近有什么不好意思直接说出口的小愿望？"
];

export function questionForDate(ymdStr = shanghaiYmd()) {
  const n = Math.max(1, daysSinceStart(ymdStr));
  return QUESTIONS[n % QUESTIONS.length];
}

export function initDatabase(dataDir, initialPasswords = ["123456"]) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(dataDir, "uploads"), { recursive: true });

  const dbPath = path.join(dataDir, "love-space.sqlite");
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec("PRAGMA foreign_keys = ON;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      role TEXT PRIMARY KEY,
      nick TEXT NOT NULL,
      avatar TEXT,
      pass_salt TEXT NOT NULL,
      pass_hash TEXT NOT NULL,
      alt_pass_salt TEXT,
      alt_pass_hash TEXT,
      mood TEXT NOT NULL DEFAULT 'sweet',
      status_text TEXT NOT NULL DEFAULT '',
      battery INTEGER NOT NULL DEFAULT 85,
      theme TEXT NOT NULL DEFAULT 'sakura',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      device_info TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS kv (
      k TEXT PRIMARY KEY,
      v TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_role TEXT NOT NULL,
      text TEXT NOT NULL,
      paper TEXT NOT NULL DEFAULT 'cream',
      tilt REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS diaries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_role TEXT NOT NULL,
      mood TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL,
      photo TEXT,
      hugged INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      date TEXT NOT NULL,
      remind INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL DEFAULT 'me',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS photos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      src TEXT NOT NULL,
      title TEXT NOT NULL,
      story TEXT NOT NULL DEFAULT '',
      date_label TEXT NOT NULL,
      from_role TEXT NOT NULL DEFAULT 'me',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wishes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS capsules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_role TEXT NOT NULL,
      to_role TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      unlock_date TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS questions (
      q_date TEXT NOT NULL,
      role TEXT NOT NULL,
      answer TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (q_date, role)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender TEXT NOT NULL,
      msg_type TEXT NOT NULL DEFAULT 'text',
      content TEXT NOT NULL DEFAULT '',
      image_url TEXT,
      reply_to INTEGER,
      actions_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS magazines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      month_key TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      target_role TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      dedup_key TEXT UNIQUE,
      delivered_me INTEGER NOT NULL DEFAULT 0,
      delivered_partner INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS period_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      start_date TEXT NOT NULL,
      end_date TEXT,
      pain_level INTEGER NOT NULL DEFAULT 1,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS foods (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      emoji TEXT NOT NULL DEFAULT '🍽️',
      name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS coupons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_role TEXT NOT NULL,
      to_role TEXT NOT NULL,
      emoji TEXT NOT NULL DEFAULT '🎟️',
      title TEXT NOT NULL,
      desc TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      used_at TEXT
    );

    CREATE TABLE IF NOT EXISTS footprints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_role TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT '',
      place TEXT NOT NULL,
      visit_date TEXT NOT NULL,
      rating INTEGER NOT NULL DEFAULT 5,
      note TEXT NOT NULL DEFAULT '',
      photo TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS stickers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_role TEXT NOT NULL DEFAULT 'me',
      src TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  // Safe idempotent migrations for existing production DB
  const safeAlter = (sql) => { try { db.exec(sql); } catch (_) {} };
  safeAlter("ALTER TABLE users ADD COLUMN partner_alias TEXT NOT NULL DEFAULT ''");
  safeAlter("ALTER TABLE users ADD COLUMN bound_device_id TEXT");
  safeAlter("ALTER TABLE sessions ADD COLUMN device_id TEXT");
  safeAlter("ALTER TABLE messages ADD COLUMN recalled INTEGER NOT NULL DEFAULT 0");
  safeAlter("ALTER TABLE messages ADD COLUMN audio_url TEXT");
  safeAlter("ALTER TABLE messages ADD COLUMN audio_dur INTEGER NOT NULL DEFAULT 0");
  safeAlter("ALTER TABLE messages ADD COLUMN video_url TEXT");
  safeAlter("ALTER TABLE messages ADD COLUMN file_url TEXT");
  safeAlter("ALTER TABLE messages ADD COLUMN file_name TEXT");
  safeAlter("ALTER TABLE messages ADD COLUMN file_size INTEGER NOT NULL DEFAULT 0");
  safeAlter("ALTER TABLE messages ADD COLUMN reactions_json TEXT NOT NULL DEFAULT '{}'");
  safeAlter("ALTER TABLE diaries ADD COLUMN reactions_json TEXT NOT NULL DEFAULT '{}'");
  safeAlter("ALTER TABLE users ADD COLUMN charging INTEGER NOT NULL DEFAULT 0");
  safeAlter("ALTER TABLE photos ADD COLUMN category TEXT NOT NULL DEFAULT '日常'");
  safeAlter("ALTER TABLE photos ADD COLUMN media_type TEXT NOT NULL DEFAULT 'image'");
  safeAlter("ALTER TABLE wishes ADD COLUMN cover_photo TEXT");
  safeAlter("ALTER TABLE wishes ADD COLUMN done_photo TEXT");
  safeAlter("ALTER TABLE wishes ADD COLUMN done_note TEXT NOT NULL DEFAULT ''");
  safeAlter("ALTER TABLE wishes ADD COLUMN done_at TEXT");

  seedIfNeeded(db, initialPasswords);
  seedFoodsIfNeeded(db);
  seedCouponsIfNeeded(db);
  seedFootprintsIfNeeded(db);
  seedStickersIfNeeded(db);
  return db;
}

function seedStickersIfNeeded(db) {
  const count = db.prepare("SELECT COUNT(*) AS c FROM stickers").get().c;
  if (count > 0) return;
  const nowIso = new Date().toISOString();
  const ins = db.prepare("INSERT INTO stickers (from_role, src, created_at) VALUES (?, ?, ?)");
  ins.run("partner", "/builtin-photos/avatar-butler.svg", nowIso);
  ins.run("partner", "/builtin-photos/avatar-partner.svg", nowIso);
}

function seedCouponsIfNeeded(db) {
  const count = db.prepare("SELECT COUNT(*) AS c FROM coupons").get().c;
  if (count > 0) return;
  const nowIso = new Date().toISOString();
  const ins = db.prepare("INSERT INTO coupons (from_role, to_role, emoji, title, desc, status, created_at) VALUES (?, ?, ?, ?, ?, 'active', ?)");
  ins.run("me", "partner", "🕊️", "无条件原谅券", "闹小别扭时亮出此券，立刻停战抱抱、认真哄好，不许翻旧账～", nowIso);
  ins.run("me", "partner", "💆", "随时按摩 20 分钟券", "肩颈酸了或走累了随时召唤，全套认真捏肩捶背服务！", nowIso);
  ins.run("me", "partner", "🧋", "奶茶甜品免单券", "想喝几分糖都安排，立刻下单送到手边～", nowIso);
  ins.run("partner", "me", "🌙", "不许生隔夜气券", "不管白天有什么小委屈，睡前一定要亲亲和好再闭眼哦～", nowIso);
}

function seedFootprintsIfNeeded(db) {
  const count = db.prepare("SELECT COUNT(*) AS c FROM footprints").get().c;
  if (count > 0) return;
  const nowIso = new Date().toISOString();
  db.prepare("INSERT INTO footprints (from_role, city, place, visit_date, rating, note, photo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run("me", "我们的城市", "海滨日落步道", "2025-05-20", 5, "示例足迹：记录一起去过的城市与心动地点。", "/builtin-photos/cover-footprint.svg", nowIso);
}

function seedFoodsIfNeeded(db) {
  const count = db.prepare("SELECT COUNT(*) AS c FROM foods").get().c;
  if (count > 0) return;
  const nowIso = new Date().toISOString();
  const ins = db.prepare("INSERT INTO foods (emoji, name, created_at) VALUES (?, ?, ?)");
  const defaults = [
    ["🍲", "番茄牛肉小火锅"],
    ["🍣", "回转寿司吃到撑"],
    ["🥩", "炭火烤肉配冷面"],
    ["🍰", "草莓舒芙蕾下午茶"],
    ["🍜", "鲜虾云吞面"],
    ["🌶️", "香辣川菜配冰粉"],
    ["🍕", "芝士披萨和奶油蘑菇汤"],
    ["🥟", "一起包饺子"],
    ["🍢", "路边关东煮散步"]
  ];
  for (const [e, n] of defaults) ins.run(e, n, nowIso);
}

function seedIfNeeded(db, initialPasswords) {
  const count = db.prepare("SELECT COUNT(*) AS c FROM users").get().c;
  if (count > 0) return;

  const nowIso = new Date().toISOString();
  const p1 = hashPassword(initialPasswords[0] || "123456");
  const p2 = initialPasswords[1] ? hashPassword(initialPasswords[1]) : { salt: null, hash: null };

  const insUser = db.prepare(`
    INSERT INTO users (role, nick, avatar, pass_salt, pass_hash, alt_pass_salt, alt_pass_hash, mood, status_text, battery, theme, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insUser.run("me", "伴侣A", null, p1.salt, p1.hash, p2.salt, p2.hash, "sweet", "今天也在想你", 88, "sakura", nowIso);
  insUser.run("partner", "伴侣B", "/builtin-photos/avatar-partner.svg", p1.salt, p1.hash, p2.salt, p2.hash, "clingy", "软绵绵想贴贴", 76, "sakura", nowIso);

  const insKv = db.prepare("INSERT OR IGNORE INTO kv (k, v) VALUES (?, ?)");
  insKv.run("miss_today_date", shanghaiYmd());
  insKv.run("miss_today_count", "18");
  insKv.run("ai_settings", JSON.stringify({
    annivRemind: true,
    moodCare: true,
    monthlyMag: true
  }));

  const agoIso = (hours) => new Date(Date.now() - hours * 3600000).toISOString();

  const insNote = db.prepare("INSERT INTO notes (from_role, text, paper, tilt, created_at) VALUES (?, ?, ?, ?, ?)");
  insNote.run("partner", "明天降温啦，出门记得穿厚外套，不然要捏你的脸！", "blush", -1.5, agoIso(2));
  insNote.run("me", "周末带你去吃念叨好久的草莓舒芙蕾，已经悄悄订好位啦。", "cream", 1.2, agoIso(6));
  insNote.run("partner", "周末一起去公园散步拍照吧～", "mint", 0.8, agoIso(26));
  insNote.run("me", "今天也很喜欢伴侣B，比昨天还要多一点点。", "lilac", -1.0, agoIso(32));

  const insDiary = db.prepare("INSERT INTO diaries (from_role, mood, title, text, photo, hugged, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
  insDiary.run("partner", "clingy", "周末的浪漫约会夜", "这是示例心情日记，部署后你可以随时编辑或写下属于你们的真实故事。", "/builtin-photos/cover-footprint.svg", 1, agoIso(4));
  insDiary.run("me", "sweet", "开启我们的双人手账空间", "做了一个只属于我们两个人的小 APP，把 2025 年 1 月 1 日以后的每个纪念日、每张照片、每天的小心情，都好好收在这里。", "/builtin-photos/cover-hero.svg", 1, agoIso(22));
  insDiary.run("partner", "full", "下午茶与好心情", "喝到喜欢的饮品，记录今天的好心情～", "/builtin-photos/cover-sunset.svg", 1, agoIso(48));

  const insEvent = db.prepare("INSERT INTO events (title, date, remind, created_by, created_at) VALUES (?, ?, ?, ?, ?)");
  insEvent.run("跨年烟花之约", "2026-12-31", 1, "me", nowIso);
  insEvent.run("一起去看冬天的海", "2027-02-14", 1, "partner", nowIso);

  const insPhoto = db.prepare("INSERT INTO photos (src, title, story, date_label, from_role, created_at) VALUES (?, ?, ?, ?, ?, ?)");
  insPhoto.run("/builtin-photos/cover-hero.svg", "示例封面 · 樱花季", "示例故事：在这里记录每一张照片背后的回忆。", "古风 · 封面", "me", agoIso(30));
  insPhoto.run("/builtin-photos/avatar-partner.svg", "示例照片 · 日常心动", "示例故事：支持按时间线与分类整理你们的照片和视频。", "日常心动", "partner", agoIso(28));
  insPhoto.run("/builtin-photos/cover-footprint.svg", "示例照片 · 夜景漫步", "示例故事：点击大图可随时保存原图或收藏为表情包。", "夜景漫步", "partner", agoIso(24));
  insPhoto.run("/builtin-photos/cover-sunset.svg", "示例照片 · 双人打卡", "示例故事：双端 WebSocket 实时同步。", "学院 · 封面", "partner", agoIso(20));
  insPhoto.run("/builtin-photos/cover-funbox.svg", "示例照片 · 旅行记忆", "示例故事：把每一个值得记住的瞬间收进私密相册。", "古城漫步", "me", agoIso(16));

  const insWish = db.prepare("INSERT INTO wishes (text, done, created_at) VALUES (?, ?, ?)");
  insWish.run("一起去看一场浪漫烟花", 1, nowIso);
  insWish.run("拥有一个只属于我们两个人的专属 APP", 1, nowIso);
  insWish.run("一起看一次冬天的海边日落", 0, nowIso);
  insWish.run("一起亲手做一顿丰盛的晚餐", 0, nowIso);
  insWish.run("去游乐园坐一次夜景摩天轮", 0, nowIso);
  insWish.run("五周年纪念日那天一起拆开时光胶囊", 0, nowIso);

  const insCap = db.prepare("INSERT INTO capsules (from_role, to_role, title, content, unlock_date, created_at) VALUES (?, ?, ?, ?, ?, ?)");
  insCap.run("me", "partner", "致 未来的我们", "这是一封示例时光胶囊信件，到达解锁日期后才能在服务端解锁阅读。", "2027-01-01", nowIso);

  const insMsg = db.prepare("INSERT INTO messages (sender, msg_type, content, image_url, reply_to, actions_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
  insMsg.run(
    "butler",
    "text",
    "欢迎来到「我们的树洞」🌸 这里只有你们两个人，还有我——你们的专属恋爱管家！平时你们在这里随时聊天、发照片；需要帮忙时只要在消息里带上 @小管家（比如“@小管家 帮我们记一下周六晚上七点看电影”、“@小管家 贴张便签提醒伴侣B带伞”、“@小管家 弹个通知哄哄伴侣B”），我就会立刻照办啦～",
    null,
    null,
    null,
    agoIso(1)
  );
}

export function computeAutoMilestones(baseYmd = shanghaiYmd()) {
  const n = daysSinceStart(baseYmd);
  const list = [];
  const nextHundred = Math.ceil((n + 1) / 100) * 100;
  for (const k of [nextHundred, nextHundred + 100]) {
    list.push({ id: `auto-h-${k}`, title: `在一起第 ${k} 天`, date: dateOfLoveDay(k), kind: "m", auto: true, remind: true });
  }
  for (const k of [1314, 1800, 2000, 2500, 3000]) {
    if (k > n && !list.some((x) => x.date === dateOfLoveDay(k))) {
      list.push({
        id: `auto-s-${k}`,
        title: k === 1314 ? "第 1314 天 · 一生一世" : `在一起第 ${k} 天`,
        date: dateOfLoveDay(k),
        kind: "m",
        auto: true,
        remind: true
      });
    }
  }
  const [yr] = baseYmd.split("-").map(Number);
  let annivYear = yr;
  let annivDate = `${annivYear}-01-01`;
  if (annivDate < baseYmd) {
    annivYear += 1;
    annivDate = `${annivYear}-01-01`;
  }
  const nth = annivYear - 2025;
  const cn = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"][nth] || String(nth);
  list.push({ id: `auto-a-${annivYear}`, title: `${cn}周年纪念日`, date: annivDate, kind: "a", auto: true, remind: true });
  return list;
}

export function getAllUpcomingEvents(db, baseYmd = shanghaiYmd()) {
  const custom = db.prepare("SELECT id, title, date, remind, created_by FROM events ORDER BY date ASC").all()
    .map((e) => ({ id: e.id, title: e.title, date: e.date, kind: "c", auto: false, remind: Boolean(e.remind), createdBy: e.created_by }));
  return [...computeAutoMilestones(baseYmd), ...custom]
    .filter((e) => e.date >= baseYmd)
    .sort((a, b) => a.date.localeCompare(b.date));
}
