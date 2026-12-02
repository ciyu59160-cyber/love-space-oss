import {
  shanghaiYmd,
  daysSinceStart,
  diffYmdDays,
  getAllUpcomingEvents
} from "./db.mjs";

const MOOD_LABELS = {
  happy: "开心",
  sweet: "甜甜的",
  clingy: "想贴贴",
  full: "吃饱饱",
  calm: "平静",
  tired: "有点累",
  wronged: "委屈",
  grumpy: "小生气"
};

export function createAiEngine(config) {
  const defaultBaseUrl = (config.baseUrl || "https://api.deepseek.com/v1").replace(/\/+$/, "");
  const defaultApiKey = config.apiKey;
  const defaultPrimaryModel = config.model || "deepseek-chat";
  const defaultFallbackModel = config.fallbackModel || "deepseek-chat";
  const sessionId = config.sessionId || "ses_lovespace_default";
  const getCustomConfig = typeof config.getCustomConfig === "function" ? config.getCustomConfig : () => null;

  function resolveEffectiveAiConfig(overrideCfg = null) {
    const custom = overrideCfg || getCustomConfig();
    if (custom && custom.enabled && custom.baseUrl && custom.apiKey) {
      return {
        baseUrl: String(custom.baseUrl).trim().replace(/\/+$/, ""),
        apiKey: String(custom.apiKey).trim(),
        primaryModel: String(custom.model || "deepseek-chat").trim(),
        fallbackModel: String(custom.fallbackModel || custom.model || "deepseek-chat").trim()
      };
    }
    return {
      baseUrl: defaultBaseUrl,
      apiKey: defaultApiKey,
      primaryModel: defaultPrimaryModel,
      fallbackModel: defaultFallbackModel
    };
  }

  async function callChatCompletion({ messages, tools, maxTokens = 1200, temperature = 0.75, sessionSuffix = "", overrideCfg = null }) {
    const eff = resolveEffectiveAiConfig(overrideCfg);
    if (!eff.apiKey) throw new Error("AI API key not configured");
    const models = [...new Set([eff.primaryModel, eff.fallbackModel].filter(Boolean))];
    let lastErr = null;

    for (const model of models) {
      try {
        const body = {
          model,
          messages,
          max_tokens: maxTokens,
          temperature
        };
        if (tools && tools.length) body.tools = tools;

        const headers = {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${eff.apiKey}`
        };

        const resp = await fetch(`${eff.baseUrl}/chat/completions`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(35000)
        });

        if (!resp.ok) {
          const errText = await resp.text();
          throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 200)}`);
        }
        const data = await resp.json();
        const msg = data.choices?.[0]?.message;
        if (!msg) throw new Error("Empty choices in AI response");
        return msg;
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error("AI request failed");
  }

  async function testConnection(overrideCfg = null) {
    const eff = resolveEffectiveAiConfig(overrideCfg);
    const msg = await callChatCompletion({
      messages: [{ role: "user", content: "请只回复：连接正常✨" }],
      maxTokens: 120,
      temperature: 0.2,
      sessionSuffix: "ping_test",
      overrideCfg
    });
    return {
      ok: true,
      model: eff.primaryModel,
      baseUrl: eff.baseUrl,
      reply: (msg.content || "连接成功").trim().slice(0, 60)
    };
  }

  function buildCoupleContext(db) {
    const today = shanghaiYmd();
    const days = daysSinceStart(today);
    const users = db.prepare("SELECT role, nick, mood, status_text, battery FROM users").all();
    const me = users.find((u) => u.role === "me") || { nick: "伴侣A", mood: "sweet", status_text: "", battery: 85 };
    const partner = users.find((u) => u.role === "partner") || { nick: "伴侣B", mood: "clingy", status_text: "", battery: 80 };

    const upcoming = getAllUpcomingEvents(db, today).slice(0, 6).map((e) => {
      const d = diffYmdDays(e.date, today);
      return `${e.date}（${d === 0 ? "今天" : d + "天后"}）${e.title}`;
    });

    const diaries = db.prepare("SELECT from_role, mood, title, text, created_at FROM diaries ORDER BY id DESC LIMIT 5").all()
      .map((d) => `[${d.from_role === "partner" ? partner.nick : me.nick} · ${MOOD_LABELS[d.mood] || d.mood}] ${d.title ? d.title + "：" : ""}${d.text.slice(0, 90)}`);

    const notes = db.prepare("SELECT from_role, text FROM notes ORDER BY id DESC LIMIT 4").all()
      .map((n) => `[${n.from_role === "partner" ? partner.nick : me.nick}] ${n.text}`);

    const wishes = db.prepare("SELECT text, done FROM wishes ORDER BY id DESC LIMIT 8").all()
      .map((w) => `${w.done ? "[已完成]" : "[待实现]"} ${w.text}`);

    return {
      today,
      days,
      me,
      partner,
      summary: [
        `当前日期：${today}（两人自 2025-01-01 在一起第 ${days} 天）`,
        `男方（role=me，昵称“${me.nick}”）当前心情：${MOOD_LABELS[me.mood] || me.mood}，“${me.status_text}”，电量 ${me.battery}%`,
        `女方（role=partner，昵称“${partner.nick}”）当前心情：${MOOD_LABELS[partner.mood] || partner.mood}，“${partner.status_text}”，电量 ${partner.battery}%`,
        `近期纪念日与日程：${upcoming.join("；") || "暂无"}`,
        `最近心情日记：${diaries.join(" | ") || "暂无"}`,
        `首页便签：${notes.join(" | ") || "暂无"}`,
        `恋爱愿望清单：${wishes.join("；") || "暂无"}`
      ].join("\n")
    };
  }

  const BUTLER_TOOLS = [
    {
      type: "function",
      function: {
        name: "add_calendar_event",
        description: "将重要日子、约会、待办事务或纪念日写入情侣共享日历，并开启提醒",
        parameters: {
          type: "object",
          properties: {
            title: { type: "string", description: "日程或纪念日标题，简洁温暖" },
            date: { type: "string", description: "日期，格式必须为 YYYY-MM-DD" },
            remind: { type: "boolean", description: "是否开启提前提醒，默认 true" }
          },
          required: ["title", "date"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "add_sticky_note",
        description: "在 APP 首页贴一张写给彼此的小便签纸条",
        parameters: {
          type: "object",
          properties: {
            text: { type: "string", description: "便签内容（不超过 80 字）" },
            paper: { type: "string", enum: ["cream", "blush", "mint", "lilac"], description: "便签纸颜色" }
          },
          required: ["text"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "add_wish",
        description: "往情侣恋爱愿望清单里添加一件想一起做的事",
        parameters: {
          type: "object",
          properties: {
            text: { type: "string", description: "愿望内容" }
          },
          required: ["text"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "update_mood_status",
        description: "修改某一方当前的实时心情与电量状态",
        parameters: {
          type: "object",
          properties: {
            role: { type: "string", enum: ["me", "partner"] },
            mood: { type: "string", enum: ["happy", "sweet", "clingy", "full", "calm", "tired", "wronged", "grumpy"] },
            text: { type: "string", description: "简短状态描述（12字以内）" },
            battery: { type: "integer", description: "电量 0-100" }
          },
          required: ["role", "mood", "text"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "push_reminder",
        description: "立即向对方或双方的手机安卓状态栏发送一条温馨弹窗通知",
        parameters: {
          type: "object",
          properties: {
            target_role: { type: "string", enum: ["me", "partner", "both"], description: "接收提醒的对象" },
            title: { type: "string", description: "通知标题（16字以内）" },
            body: { type: "string", description: "通知正文（50字以内）" }
          },
          required: ["target_role", "title", "body"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "generate_monthly_magazine",
        description: "生成或更新本月的《恋爱月刊》手账回顾",
        parameters: {
          type: "object",
          properties: {
            month_key: { type: "string", description: "月份 YYYY-MM，如 2026-12" }
          }
        }
      }
    }
  ];

  async function handleGroupButlerReply({ db, senderRole, userText, broadcastState, queueNotification }) {
    const ctx = buildCoupleContext(db);
    const senderName = senderRole === "partner" ? ctx.partner.nick : ctx.me.nick;

    const recentChat = db.prepare("SELECT sender, content, created_at FROM messages ORDER BY id DESC LIMIT 14").all().reverse();
    const chatHistory = recentChat.map((m) => ({
      role: m.sender === "butler" ? "assistant" : "user",
      content: m.sender === "butler"
        ? m.content
        : `[${m.sender === "partner" ? ctx.partner.nick : ctx.me.nick}]: ${m.content}`
    }));

    const systemPrompt = [
      "你是《LoveSpace》APP 三人专属小群里的「恋爱管家」（小管家），只服务于这对情侣（男方与伴侣B，2025年1月1日相恋）。",
      "风格要求：温暖、贴心、灵动、有分寸感，像最懂他们的好朋友兼私人手账管家。每次回复控制在 2～5 句话以内，自然亲切，不要用生硬客服腔或长篇大论。",
      "行动能力：当他们让你记日子/日程/提醒、贴便签、加愿望、改状态、给对方手机弹通知、生成恋爱月刊时，请务必调用对应的工具真正落库执行，然后在回复里温柔确认。",
      `当前发言人是：${senderName}（role=${senderRole}）。`,
      "以下是两人此刻的真实手账状态：",
      ctx.summary
    ].join("\n");

    const messages = [
      { role: "system", content: systemPrompt },
      ...chatHistory
    ];

    // Ensure the latest trigger text is at the end
    if (!chatHistory.length || !chatHistory[chatHistory.length - 1].content.includes(userText)) {
      messages.push({ role: "user", content: `[${senderName}]: ${userText}` });
    }

    const actions = [];
    let stateChanged = false;

    for (let round = 0; round < 2; round++) {
      const respMsg = await callChatCompletion({
        messages,
        tools: round === 0 ? BUTLER_TOOLS : undefined,
        maxTokens: 1200,
        sessionSuffix: "chat"
      });

      if (respMsg.tool_calls && respMsg.tool_calls.length > 0) {
        messages.push({
          role: "assistant",
          content: respMsg.content || "",
          ...(respMsg.reasoning_content ? { reasoning_content: respMsg.reasoning_content } : {}),
          tool_calls: respMsg.tool_calls
        });

        for (const tc of respMsg.tool_calls) {
          let args = {};
          try { args = JSON.parse(tc.function.arguments || "{}"); } catch (_) {}
          let result = { ok: true };

          try {
            if (tc.function.name === "add_calendar_event") {
              const date = /^\d{4}-\d{2}-\d{2}$/.test(args.date) ? args.date : ctx.today;
              const title = String(args.title || "特别约定").slice(0, 32);
              const remind = args.remind !== false ? 1 : 0;
              db.prepare("INSERT INTO events (title, date, remind, created_by, created_at) VALUES (?, ?, ?, ?, ?)")
                .run(title, date, remind, senderRole, new Date().toISOString());
              actions.push({ type: "event", summary: `已记入日历：${date} · ${title}`, tab: "calendar" });
              stateChanged = true;
              result = { ok: true, date, title };
            } else if (tc.function.name === "add_sticky_note") {
              const text = String(args.text || "").slice(0, 80);
              const paper = ["cream", "blush", "mint", "lilac"].includes(args.paper) ? args.paper : "blush";
              const tilt = +((Math.random() - 0.5) * 3).toFixed(1);
              if (text) {
                db.prepare("INSERT INTO notes (from_role, text, paper, tilt, created_at) VALUES (?, ?, ?, ?, ?)")
                  .run(senderRole, text, paper, tilt, new Date().toISOString());
                actions.push({ type: "note", summary: `已贴上便签：“${text.slice(0, 18)}${text.length > 18 ? "…" : ""}”`, tab: "home" });
                stateChanged = true;
              }
            } else if (tc.function.name === "add_wish") {
              const text = String(args.text || "").slice(0, 50);
              if (text) {
                db.prepare("INSERT INTO wishes (text, done, created_at) VALUES (?, 0, ?)").run(text, new Date().toISOString());
                actions.push({ type: "wish", summary: `已加入愿望清单：${text}`, tab: "us" });
                stateChanged = true;
              }
            } else if (tc.function.name === "update_mood_status") {
              const target = args.role === "partner" ? "partner" : "me";
              const mood = MOOD_LABELS[args.mood] ? args.mood : "sweet";
              const text = String(args.text || MOOD_LABELS[mood]).slice(0, 20);
              const bat = Number.isFinite(args.battery) ? Math.max(0, Math.min(100, Math.round(args.battery))) : 80;
              db.prepare("UPDATE users SET mood = ?, status_text = ?, battery = ?, updated_at = ? WHERE role = ?")
                .run(mood, text, bat, new Date().toISOString(), target);
              actions.push({ type: "status", summary: `已更新状态：${text}（${bat}%）`, tab: "home" });
              stateChanged = true;
            } else if (tc.function.name === "push_reminder") {
              const target = ["me", "partner", "both"].includes(args.target_role) ? args.target_role : "both";
              const title = String(args.title || "恋爱管家提醒").slice(0, 28);
              const body = String(args.body || "").slice(0, 90);
              if (body) {
                queueNotification({ targetRole: target, kind: "butler_push", title, body });
                actions.push({ type: "push", summary: `已推送状态栏通知：${title}`, tab: "home" });
              }
            } else if (tc.function.name === "generate_monthly_magazine") {
              const mk = /^\d{4}-\d{2}$/.test(args.month_key) ? args.month_key : ctx.today.slice(0, 7);
              const mag = await createOrUpdateMagazine(db, mk);
              actions.push({ type: "magazine", summary: `已生成《${mag.title}》`, tab: "us" });
              stateChanged = true;
              result = { ok: true, title: mag.title };
            }
          } catch (e) {
            result = { ok: false, error: e.message };
          }

          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: JSON.stringify(result)
          });
        }
        continue;
      }

      const finalText = (respMsg.content || "").trim() || "好呀，小管家已经帮你们妥妥安排好啦～";
      if (stateChanged && broadcastState) broadcastState();
      return { content: finalText, actions };
    }

    if (stateChanged && broadcastState) broadcastState();
    return { content: "已经帮你们记好并安排妥当啦～", actions };
  }

  async function generateWhisper(db, forRole) {
    const ctx = buildCoupleContext(db);
    const listener = forRole === "partner" ? ctx.partner.nick : ctx.me.nick;
    const msg = await callChatCompletion({
      messages: [
        {
          role: "system",
          content: "你是情侣专属手账 APP《LoveSpace》里的温柔小管家。请写一段 45～75 字的私语（只写正文，不要加引号或署名），结合他们真实的纪念日倒计时、最近日记或对方此刻的心情电量，给出细腻不油腻的叮嘱或偏爱感。"
        },
        {
          role: "user",
          content: `这段话是悄悄说给「${listener}」（role=${forRole}）听的。\n${ctx.summary}`
        }
      ],
      maxTokens: 1200,
      temperature: 0.85,
      sessionSuffix: `whisper_${forRole}`
    });
    return (msg.content || "").trim().replace(/^[“"「]|[”"」]$/g, "") || `相爱的第 ${ctx.days} 天，记得给彼此一个大大的拥抱呀～`;
  }

  async function createOrUpdateMagazine(db, monthKey = shanghaiYmd().slice(0, 7)) {
    const ctx = buildCoupleContext(db);
    const diaries = db.prepare("SELECT from_role, mood, title, text, created_at FROM diaries WHERE substr(created_at, 1, 7) = ? ORDER BY id ASC").all(monthKey);
    const allDiaries = diaries.length ? diaries : db.prepare("SELECT from_role, mood, title, text, created_at FROM diaries ORDER BY id DESC LIMIT 8").all();
    const notes = db.prepare("SELECT from_role, text FROM notes ORDER BY id DESC LIMIT 6").all();
    const doneWishes = db.prepare("SELECT text FROM wishes WHERE done = 1").all();

    const promptData = [
      `月份：${monthKey}（相恋第 ${ctx.days} 天）`,
      `日记片段：${allDiaries.map((d) => `${d.from_role === "partner" ? ctx.partner.nick : ctx.me.nick}《${d.title || MOOD_LABELS[d.mood]}》：${d.text}`).join(" / ")}`,
      `便签纸条：${notes.map((n) => `${n.from_role === "partner" ? ctx.partner.nick : ctx.me.nick}：“${n.text}”`).join(" / ")}`,
      `已点亮的愿望：${doneWishes.map((w) => w.text).join("、")}`
    ].join("\n");

    const msg = await callChatCompletion({
      messages: [
        {
          role: "system",
          content: "你是《LoveSpace》杂志主编。请把这对情侣的真实日常编撰成一篇温暖治愈的《恋爱月刊》手账散文（约 220～320 字，分 3 个简短自然段，纯文本不带 Markdown 星号符号），语气克制温柔、有画面感。"
        },
        { role: "user", content: promptData }
      ],
      maxTokens: 900,
      temperature: 0.8,
      sessionSuffix: "magazine"
    });

    const title = `${monthKey.replace("-", "年")}月 · 恋爱月刊`;
    const content = (msg.content || "").trim().replace(/\*\*/g, "");
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO magazines (month_key, title, content, created_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(month_key) DO UPDATE SET title = excluded.title, content = excluded.content, created_at = excluded.created_at
    `).run(monthKey, title, content, nowIso);

    return db.prepare("SELECT * FROM magazines WHERE month_key = ?").get(monthKey);
  }

  async function craftProactiveReminder({ titleHint, contextLine }) {
    try {
      const msg = await callChatCompletion({
        messages: [
          {
            role: "system",
            content: "你是情侣专属管家。请根据事件生成一条适合手机通知栏弹出的简短温馨提醒（不超过 46 字，纯文本，不要引号，温柔贴心）。"
          },
          { role: "user", content: `${titleHint}\n${contextLine}` }
        ],
        maxTokens: 1000,
        temperature: 0.75,
        sessionSuffix: "cron"
      });
      return (msg.content || "").trim().replace(/^[“"「]|[”"」]$/g, "") || contextLine;
    } catch (_) {
      return contextLine;
    }
  }

  async function craftPeriodComfort({ partnerNick, dayInPeriod, painLevel, note, requesterRole }) {
    const painDesc = ["几乎不痛", "轻微酸胀", "有点难受", "比较痛需要好好哄"][Math.min(3, Math.max(0, Number(painLevel) || 1))];
    const fallback = `${partnerNick}乖乖，这几天辛苦你啦～快把暖宝宝贴好、喝一口热乎乎的红糖姜茶，什么都别操心，隔着屏幕先给你一个最暖的大抱抱！`;
    try {
      const prompt = requesterRole === "partner"
        ? `伴侣B（昵称「${partnerNick}」）目前在经期${dayInPeriod ? `第 ${dayInPeriod} 天` : "期间"}，体感：${painDesc}${note ? `，备注：“${note}”` : ""}。请用最温柔治愈、不敷衍的语气对她说一段 45～75 字的贴心安慰和保暖叮嘱（纯文本不要引号）。`
        : `伴侣B（昵称「${partnerNick}」）目前在经期${dayInPeriod ? `第 ${dayInPeriod} 天` : "期间"}，体感：${painDesc}${note ? `，备注：“${note}”` : ""}。请替男朋友写一段 45～75 字发给她的超甜暖心安慰话（带红糖水/暖宝宝/抱抱细节，纯文本不要引号）。`;
      const msg = await callChatCompletion({
        messages: [
          { role: "system", content: "你是温柔细腻的恋爱管家，擅长在女生生理期给予真诚温暖的陪伴与安慰。直接输出正文，不要思考前缀。" },
          { role: "user", content: prompt }
        ],
        maxTokens: 1200,
        temperature: 0.85,
        sessionSuffix: "period"
      });
      const text = (msg.content || "").trim().replace(/^[“"「]|[”"」]$/g, "");
      return text || fallback;
    } catch (_) {
      return fallback;
    }
  }

  async function predictPeriodWithDeepSeek({ logs = [], cycleDays = 28, durationDays = 5, today = shanghaiYmd() }) {
    const addDaysYmd = (ymdStr, delta) => {
      const [y, m, d] = ymdStr.split("-").map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d + delta));
      return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
    };

    const sorted = [...logs].sort((a, b) => (a.startDate > b.startDate ? 1 : -1));
    const latest = sorted[sorted.length - 1] || null;

    // Mathematical baseline fallback
    let estCycle = cycleDays;
    if (sorted.length >= 2) {
      const diffs = [];
      for (let i = 1; i < sorted.length; i++) {
        const d = diffYmdDays(sorted[i].startDate, sorted[i - 1].startDate);
        if (d >= 20 && d <= 45) diffs.push(d);
      }
      if (diffs.length) estCycle = Math.round(diffs.reduce((a, b) => a + b, 0) / diffs.length);
    }
    let estDur = durationDays;
    const durs = sorted
      .filter((l) => l.endDate)
      .map((l) => diffYmdDays(l.endDate, l.startDate) + 1)
      .filter((d) => d >= 2 && d <= 10);
    if (durs.length) estDur = Math.round(durs.reduce((a, b) => a + b, 0) / durs.length);

    let baseNext = latest ? addDaysYmd(latest.startDate, estCycle) : addDaysYmd(today, estCycle);
    while (baseNext < today) baseNext = addDaysYmd(baseNext, estCycle);
    const baseOvulation = addDaysYmd(baseNext, -14);
    const fallback = {
      nextStartDate: baseNext,
      predictedCycleDays: estCycle,
      predictedDurationDays: estDur,
      ovulationDate: baseOvulation,
      fertileStart: addDaysYmd(baseOvulation, -5),
      fertileEnd: addDaysYmd(baseOvulation, 4),
      careTip: "记得规律作息、少喝冷饮，经期前两天提前备好红糖姜茶和暖宝宝哦～",
      source: "algorithm",
      updatedAt: today
    };

    if (!latest) return fallback;

    try {
      const histStr = sorted.slice(-8).map((l) => `${l.startDate}${l.endDate ? `~${l.endDate}` : "(进行中)"}${l.note ? ` 备注:${l.note}` : ""}`).join("；");
      const msg = await callChatCompletion({
        messages: [
          {
            role: "system",
            content: "你是温柔严谨的女性生理周期健康顾问。请结合历史经期记录推算下次经期、排卵日与易孕期（排卵期），并给出一条35字以内贴心护理建议。必须严格只输出纯 JSON 对象，不要代码块或多余文字，字段为：{\"nextStartDate\":\"YYYY-MM-DD\",\"predictedCycleDays\":28,\"predictedDurationDays\":5,\"ovulationDate\":\"YYYY-MM-DD\",\"fertileStart\":\"YYYY-MM-DD\",\"fertileEnd\":\"YYYY-MM-DD\",\"careTip\":\"...\"}"
          },
          {
            role: "user",
            content: `今天日期：${today}\n基础设置周期：${cycleDays}天，经期长度：${durationDays}天\n历史记录：${histStr}`
          }
        ],
        maxTokens: 1000,
        temperature: 0.35,
        sessionSuffix: "period_predict"
      });
      const raw = (msg.content || "").trim();
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return fallback;
      const parsed = JSON.parse(jsonMatch[0]);
      const validYmd = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
      const nextStartDate = validYmd(parsed.nextStartDate) ? parsed.nextStartDate : fallback.nextStartDate;
      const ovulationDate = validYmd(parsed.ovulationDate) ? parsed.ovulationDate : addDaysYmd(nextStartDate, -14);
      return {
        nextStartDate,
        predictedCycleDays: Math.max(20, Math.min(45, Math.round(Number(parsed.predictedCycleDays) || estCycle))),
        predictedDurationDays: Math.max(2, Math.min(10, Math.round(Number(parsed.predictedDurationDays) || estDur))),
        ovulationDate,
        fertileStart: validYmd(parsed.fertileStart) ? parsed.fertileStart : addDaysYmd(ovulationDate, -5),
        fertileEnd: validYmd(parsed.fertileEnd) ? parsed.fertileEnd : addDaysYmd(ovulationDate, 4),
        careTip: String(parsed.careTip || fallback.careTip).trim().slice(0, 80),
        source: "deepseek",
        updatedAt: today
      };
    } catch (_) {
      return fallback;
    }
  }

  return {
    handleGroupButlerReply,
    generateWhisper,
    createOrUpdateMagazine,
    craftProactiveReminder,
    craftPeriodComfort,
    predictPeriodWithDeepSeek,
    testConnection
  };
}
