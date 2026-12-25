"use strict";

(() => {
  // =========================================================================
  // 内置演示配置（发给老师或公网部署前，只需填写下面其中一行即可）：
  // 1) 推荐：填云函数中转地址（如 "https://xxx.workers.dev"），密钥藏在云端
  const BUILTIN_PROXY_URL = "";
  // 2) 临时演示：填一把小额临时 DeepSeek Key（用完去后台删掉即可；界面绝不显示字符）
  const BUILTIN_DEMO_KEY = "";
  const BUILTIN_DEFAULT_MODEL = "deepseek-flash";
  const BUILTIN_AGENT_EFFORT = "high";
  const BUILTIN_EXPORT_EFFORT = "low";
  // =========================================================================

  const DEFAULT_DEEPSEEK_ENDPOINT = "https://api.deepseek.com/chat/completions";
  const LOCAL_CONFIG_KEY = "shiyebiji.deepseek.config.v1";

  const DEEPSEEK_MODELS = [
    { id: "deepseek-flash", name: "DeepSeek-V4.1-Flash", badge: "1214", shortName: "V4.1-Flash", desc: "快速高性价比 · 推荐" },
    { id: "deepseek-v4-pro", name: "DeepSeek-V4-Pro", badge: "0813", shortName: "V4-Pro", desc: "旗舰深度创作" },
    { id: "deepseek-chat", name: "DeepSeek-Chat", badge: "V3", shortName: "V3-Chat", desc: "经典通用别名", legacy: true },
    { id: "deepseek-reasoner", name: "DeepSeek-Reasoner", badge: "R1", shortName: "R1", desc: "经典推理别名", legacy: true },
  ];

  const REASONING_EFFORTS = [
    { id: "none", label: "None", shortLabel: "Off", cn: "关闭思考", desc: "直出正文，响应最快" },
    { id: "low", label: "Low", shortLabel: "Low", cn: "轻量", desc: "快想快写，适合改稿润色" },
    { id: "high", label: "High", shortLabel: "High", cn: "深度", desc: "深度推理（官方默认）" },
    { id: "max", label: "Max", shortLabel: "Max", cn: "极限", desc: "最高推理预算，适合复杂大纲" },
  ];

  const VALID_EFFORT_IDS = new Set(REASONING_EFFORTS.map(e => e.id));
  function normalizeEffort(val, fallback = BUILTIN_AGENT_EFFORT) {
    const s = String(val || "").trim().toLowerCase();
    return VALID_EFFORT_IDS.has(s) ? s : fallback;
  }
  function getModelMeta(modelId, remoteList = []) {
    const clean = String(modelId || "").trim() || BUILTIN_DEFAULT_MODEL;
    const preset = DEEPSEEK_MODELS.find(m => m.id === clean);
    if (preset) return preset;
    const remote = Array.isArray(remoteList) ? remoteList.find(id => id === clean) : null;
    const shortName = clean.replace(/^deepseek-/i, "").slice(0, 18) || clean;
    return { id: clean, name: clean, badge: remote ? "官方" : "自定义", shortName, desc: remote ? "官方接口已启用模型" : "自定义模型 ID" };
  }
  function getEffortMeta(effortId) {
    return REASONING_EFFORTS.find(e => e.id === effortId) || REASONING_EFFORTS[2];
  }
  function modelSupportsEffort(modelId) {
    const id = String(modelId || "").toLowerCase();
    // Classic V3/R1 fixed-mode aliases don't take V4 reasoning_effort
    return id !== "deepseek-chat" && id !== "deepseek-reasoner";
  }

  const workspace = $("workspace");
  let opened = false, drag = null, skipClick = false;
  let historyOpen = false, settingsOpen = false;
  let task = "inspire", renderedThread = null, renderedBoard = null;
  let blankPress = null;
  let activeStream = null; // { controller, thread, message, board, raf }

  // @mention state synced with canvas selection + manual @ picker
  let lastCanvasSelectionKey = "";
  let dismissedSelectionIds = new Set();
  let manualMentionIds = [];
  let mentionPickerState = null; // { startIndex, query, activeIndex, items }

  const tasks = {
    polish: {
      title: "润色文字",
      detail: "保留语气，回答与建议分开呈现",
      icon: "pen-line",
      prompt: "帮我润色这段文字，保留原有语气和叙事视角。",
    },
    inspire: {
      title: "扩展灵感",
      detail: "围绕选中纸片发散新纸片并连线",
      icon: "agent-spark",
      prompt: "围绕当前内容继续往下延伸，给我一段可直接放到画布上的新内容，并列出你可以继续追问我的方向。",
    },
    assets: {
      title: "角色与道具",
      detail: "语义拆分实体，一键连线并入资产库",
      icon: "agent-people",
      prompt: "帮我从内容中拆分关键的角色、场景和重要道具（忽略无关日常物件），整理关系并准备生成实体纸片。",
    },
    outline: {
      title: "梳理情节",
      detail: "理清冲突转折，可一键新建剪辑版本",
      icon: "list",
      prompt: "帮我梳理这些段落的情节节奏与冲突转折，并给出一种更抓人的重新剪辑顺序。",
    },
  };

  paperIcons["agent-spark"] = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 2.7 6.3L21 12l-6.3 2.7L12 21l-2.7-6.3L3 12l6.3-2.7L12 3Z"/><path d="m20 2 .6 1.4L22 4l-1.4.6L20 6l-.6-1.4L18 4l1.4-.6L20 2Z"/></svg>';
  paperIcons["agent-people"] = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6M18 15a5 5 0 0 1 3 5"/></svg>';
  paperIcons["agent-send"] = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5m-6 6 6-6 6 6"/></svg>';
  paperIcons["agent-stop"] = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>';
  paperIcons["agent-settings"] = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l-.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1Z"/></svg>';
  paperIcons["agent-canvas-link"] = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="12" height="15" rx="2"/><path d="M12 11h8m-3-3 3 3-3 3"/></svg>';

  // ---- Local-only API configuration (never stored in workspace `state` or exported backups) ----
  const pickerListeners = new Set();
  function notifyConfigListeners() {
    for (const fn of pickerListeners) {
      try { fn(); } catch {}
    }
  }

  function loadLocalConfig() {
    const defaults = {
      schemaV2: true,
      userKey: "",
      model: BUILTIN_DEFAULT_MODEL,
      agentEffort: BUILTIN_AGENT_EFFORT,
      exportModel: BUILTIN_DEFAULT_MODEL,
      exportEffort: BUILTIN_EXPORT_EFFORT,
      customBaseUrl: "",
      remoteModels: [],
    };
    try {
      const raw = localStorage.getItem(LOCAL_CONFIG_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      let agentModel = String(parsed?.model || BUILTIN_DEFAULT_MODEL).trim() || BUILTIN_DEFAULT_MODEL;
      let agentEffort = normalizeEffort(parsed?.agentEffort, BUILTIN_AGENT_EFFORT);
      // One-time smooth upgrade from v1 config ("deepseek-chat" / "deepseek-reasoner") to V4.1-Flash + effort
      if (!parsed?.schemaV2) {
        if (agentModel === "deepseek-chat") {
          agentModel = "deepseek-flash";
          agentEffort = BUILTIN_AGENT_EFFORT;
        } else if (agentModel === "deepseek-reasoner") {
          agentModel = "deepseek-flash";
          agentEffort = "high";
        }
      }
      const exportModel = String(parsed?.exportModel || agentModel || BUILTIN_DEFAULT_MODEL).trim() || BUILTIN_DEFAULT_MODEL;
      const exportEffort = normalizeEffort(parsed?.exportEffort, BUILTIN_EXPORT_EFFORT);
      const remoteModels = Array.isArray(parsed?.remoteModels)
        ? [...new Set(parsed.remoteModels.map(x => String(x || "").trim()).filter(Boolean))].slice(0, 30)
        : [];
      return {
        schemaV2: true,
        userKey: String(parsed?.userKey || "").trim(),
        model: agentModel,
        agentEffort,
        exportModel,
        exportEffort,
        customBaseUrl: String(parsed?.customBaseUrl || "").trim(),
        remoteModels,
      };
    } catch {
      return defaults;
    }
  }
  function saveLocalConfig(next) {
    const cur = loadLocalConfig();
    const clean = {
      schemaV2: true,
      userKey: next?.userKey !== undefined ? String(next.userKey || "").trim() : cur.userKey,
      model: String((next?.model !== undefined ? next.model : cur.model) || BUILTIN_DEFAULT_MODEL).trim() || BUILTIN_DEFAULT_MODEL,
      agentEffort: normalizeEffort(next?.agentEffort !== undefined ? next.agentEffort : cur.agentEffort, BUILTIN_AGENT_EFFORT),
      exportModel: String((next?.exportModel !== undefined ? next.exportModel : cur.exportModel) || BUILTIN_DEFAULT_MODEL).trim() || BUILTIN_DEFAULT_MODEL,
      exportEffort: normalizeEffort(next?.exportEffort !== undefined ? next.exportEffort : cur.exportEffort, BUILTIN_EXPORT_EFFORT),
      customBaseUrl: next?.customBaseUrl !== undefined ? String(next.customBaseUrl || "").trim() : cur.customBaseUrl,
      remoteModels: Array.isArray(next?.remoteModels)
        ? [...new Set(next.remoteModels.map(x => String(x || "").trim()).filter(Boolean))].slice(0, 30)
        : cur.remoteModels,
    };
    try {
      localStorage.setItem(LOCAL_CONFIG_KEY, JSON.stringify(clean));
    } catch {}
    return clean;
  }
  function normalizeChatEndpoint(raw) {
    const s = String(raw || "").trim();
    if (!s) return DEFAULT_DEEPSEEK_ENDPOINT;
    try {
      const u = new URL(s);
      const isLocal = u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "::1";
      if (u.protocol !== "https:" && !(u.protocol === "http:" && isLocal)) return DEFAULT_DEEPSEEK_ENDPOINT;
      const clean = u.href.replace(/\/+$/, "");
      return /\/chat\/completions$/i.test(clean) ? clean : `${clean}/chat/completions`;
    } catch {
      return DEFAULT_DEEPSEEK_ENDPOINT;
    }
  }
  function normalizeModelsEndpoint(raw) {
    const chatEp = normalizeChatEndpoint(raw);
    return chatEp.replace(/\/chat\/completions$/i, "/models");
  }
  function formatSceneCapsuleText(modelId, effortId, remoteModels = []) {
    const m = getModelMeta(modelId, remoteModels);
    if (!modelSupportsEffort(m.id)) return m.shortName;
    const ef = getEffortMeta(effortId);
    return `${m.shortName} · ${ef.label}`;
  }
  function resolveChannel(scene = "agent") {
    const cfg = loadLocalConfig();
    const isExport = scene === "export";
    const model = isExport ? cfg.exportModel : cfg.model;
    const effort = isExport ? cfg.exportEffort : cfg.agentEffort;
    const mMeta = getModelMeta(model, cfg.remoteModels);
    const efMeta = getEffortMeta(effort);
    const capsule = formatSceneCapsuleText(model, effort, cfg.remoteModels);
    const fullTag = modelSupportsEffort(model) ? `${mMeta.name} (${efMeta.label})` : mMeta.name;
    if (cfg.userKey) {
      return {
        mode: "user",
        live: true,
        endpoint: normalizeChatEndpoint(cfg.customBaseUrl),
        apiKey: cfg.userKey,
        model,
        effort,
        label: fullTag,
        shortLabel: capsule,
        note: `当前模型：${fullTag} · Key 仅存于当前设备本地`,
      };
    }
    if (String(BUILTIN_PROXY_URL || "").trim()) {
      return {
        mode: "builtin-proxy",
        live: true,
        endpoint: String(BUILTIN_PROXY_URL).trim(),
        apiKey: "",
        model,
        effort,
        label: `${fullTag} · 内置通道`,
        shortLabel: capsule,
        note: `当前使用内置体验通道（${fullTag}）· 可在设置中切换为你自己的 Key`,
      };
    }
    if (String(BUILTIN_DEMO_KEY || "").trim()) {
      return {
        mode: "builtin-key",
        live: true,
        endpoint: DEFAULT_DEEPSEEK_ENDPOINT,
        apiKey: String(BUILTIN_DEMO_KEY).trim(),
        model,
        effort,
        label: `${fullTag} · 内置通道`,
        shortLabel: capsule,
        note: `当前使用内置体验通道（${fullTag}）· 可在设置中切换为你自己的 Key`,
      };
    }
    return {
      mode: "preview",
      live: false,
      endpoint: "",
      apiKey: "",
      model,
      effort,
      label: "本地交互示例",
      shortLabel: capsule,
      note: "未填写 DeepSeek Key · 当前为本地交互示例（点模型胶囊或右上角设置填入即可启用真 AI）",
    };
  }

  async function refreshRemoteModels({ customBaseUrl, apiKey } = {}) {
    const cfg = loadLocalConfig();
    const key = String(apiKey !== undefined ? apiKey : cfg.userKey).trim() || String(BUILTIN_DEMO_KEY || "").trim();
    if (!key) return [];
    const url = normalizeModelsEndpoint(customBaseUrl !== undefined ? customBaseUrl : cfg.customBaseUrl);
    const resp = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const json = await resp.json();
    const ids = Array.isArray(json?.data)
      ? json.data.map(item => String(item?.id || "").trim()).filter(Boolean)
      : [];
    if (ids.length) {
      saveLocalConfig({ remoteModels: ids });
      notifyConfigListeners();
    }
    return ids;
  }

  function buildDeepSeekRequestBody({ model, effort, messages, stream = false, temperature = 0.7, useJsonFormat = false, stripEffortParams = false } = {}) {
    const payload = { model, messages, stream };
    const supportsEffort = !stripEffortParams && modelSupportsEffort(model);
    if (supportsEffort) {
      const ef = normalizeEffort(effort, BUILTIN_AGENT_EFFORT);
      payload.reasoning_effort = ef;
      payload.thinking = { type: ef === "none" ? "disabled" : "enabled" };
      // Per DeepSeek V4 API docs: thinking mode ignores/disallows temperature; non-thinking mode accepts response_format.
      if (ef === "none" && useJsonFormat) {
        payload.response_format = { type: "json_object" };
      }
    } else {
      if (model !== "deepseek-reasoner" && typeof temperature === "number") {
        payload.temperature = temperature;
      }
      if (useJsonFormat && model !== "deepseek-reasoner") {
        payload.response_format = { type: "json_object" };
      }
    }
    return payload;
  }

  async function fetchDeepSeekWithFallback(endpoint, headers, opts, signal) {
    let curModel = opts.model;
    let resp = await fetch(endpoint, {
      method: "POST",
      headers,
      signal,
      body: JSON.stringify(buildDeepSeekRequestBody({ ...opts, model: curModel })),
    });
    if (resp.status === 400 || resp.status === 404 || resp.status === 422) {
      const errClone = await resp.clone().text().catch(() => "");
      // 1) If an account/proxy has not rolled out V4 model IDs yet, fallback gracefully to V3/R1 classic model ID
      if (/model.*(?:not\s*(?:exist|found)|invalid|unknown)|does\s*not\s*exist/i.test(errClone)) {
        const fallbackModel = (curModel === "deepseek-flash" || curModel === "deepseek-v4-pro")
          ? (opts.effort === "none" || opts.effort === "low" ? "deepseek-chat" : "deepseek-reasoner")
          : "";
        if (fallbackModel) {
          curModel = fallbackModel;
          resp = await fetch(endpoint, {
            method: "POST",
            headers,
            signal,
            body: JSON.stringify(buildDeepSeekRequestBody({ ...opts, model: curModel, stripEffortParams: true })),
          });
        }
      }
      // 2) If a compatible proxy rejects `thinking` / `reasoning_effort` / `response_format` fields with 400, retry cleanly without them
      if ((resp.status === 400 || resp.status === 422) && (modelSupportsEffort(curModel) || opts.useJsonFormat)) {
        resp = await fetch(endpoint, {
          method: "POST",
          headers,
          signal,
          body: JSON.stringify(buildDeepSeekRequestBody({ ...opts, model: curModel, stripEffortParams: true, useJsonFormat: false })),
        });
      }
    }
    return { resp, usedModel: curModel };
  }

  // ---- Build DOM ----
  function iconButton(label, glyph, action) {
    const node = button("", action, "agent-icon", glyph);
    node.type = "button";
    node.title = label;
    node.setAttribute("aria-label", label);
    return node;
  }

  const panel = make("aside", "agent-drawer");
  panel.id = "agent-drawer";
  panel.setAttribute("aria-label", "写作 Agent");
  const handle = iconButton("向左拉出写作助手", "agent-spark", () => { if (!skipClick) setOpen(!opened); });
  handle.id = "agent-handle";
  handle.setAttribute("aria-controls", "agent-content");
  handle.setAttribute("aria-expanded", "false");

  const content = make("div", "agent-content");
  content.id = "agent-content";
  content.inert = true;

  const header = make("header", "agent-header");
  const headerTools = make("div", "agent-header-tools");
  const history = iconButton("对话历史", "clock", () => {
    historyOpen = !historyOpen;
    settingsOpen = false;
    render();
  });
  history.id = "agent-history-toggle";
  history.setAttribute("aria-controls", "agent-history");
  const newChat = iconButton("新建对话", "plus", () => {
    abortActiveStream();
    const data = boardData();
    data.activeId = null;
    data.draft = "";
    data.task = task = "inspire";
    input.value = "";
    input.style.height = "";
    manualMentionIds = [];
    dismissedSelectionIds.clear();
    closeMentionPicker();
    historyOpen = false;
    settingsOpen = false;
    save();
    render();
    input.focus({ preventScroll: true });
  });
  newChat.id = "agent-new-chat";
  headerTools.append(history, newChat);

  const heading = make("span", "agent-heading");
  const headingDot = make("span", "agent-status-dot");
  const headingText = make("span", "", "写作助手");
  heading.append(headingDot, headingText);

  const headerRight = make("div", "agent-header-right");
  const settingsBtn = iconButton("DeepSeek 接口与 Key 设置", "agent-settings", () => {
    settingsOpen = !settingsOpen;
    historyOpen = false;
    render();
  });
  settingsBtn.id = "agent-settings-toggle";
  settingsBtn.setAttribute("aria-controls", "agent-settings");
  const close = iconButton("收起写作助手", "x", () => { setOpen(false); handle.focus({ preventScroll: true }); });
  close.id = "agent-close";
  headerRight.append(settingsBtn, close);
  header.append(headerTools, heading, headerRight);

  const historyList = make("section", "agent-history");
  historyList.id = "agent-history";
  historyList.hidden = true;
  historyList.setAttribute("aria-label", "当前画布的对话历史");

  const settingsPane = make("section", "agent-settings");
  settingsPane.id = "agent-settings";
  settingsPane.hidden = true;
  settingsPane.setAttribute("aria-label", "DeepSeek 接口与模型设置");

  const body = make("div", "agent-body");
  const welcome = make("div", "agent-welcome");
  const emblem = make("div", "agent-emblem");
  emblem.append(icon("agent-spark"));
  const welcomeHints = make("ul", "agent-welcome-hints");
  welcomeHints.setAttribute("aria-label", "常见写作方向提示");
  for (const item of Object.values(tasks)) {
    const li = make("li", "agent-welcome-hint");
    li.append(make("strong", "", item.title), make("span", "", item.detail));
    welcomeHints.append(li);
  }
  const welcomeCta = button("填入 DeepSeek Key 开启真 AI", () => openSettingsPane(), "agent-welcome-cta");
  welcomeCta.type = "button";
  welcome.append(
    emblem,
    make("p", "agent-eyebrow", "写作的下一步，一起想"),
    make("h2", "", "让想法慢慢成形"),
    make("p", "agent-welcome-copy", "选中纸片自动 @ 进输入框；回答一键成片连线，建议等你拍板。"),
    welcomeHints,
    welcomeCta
  );
  const messages = make("div", "agent-messages");
  messages.id = "agent-messages";
  messages.setAttribute("role", "log");
  messages.setAttribute("aria-label", "写作对话");
  messages.setAttribute("aria-live", "polite");
  body.append(welcome, messages);

  const bottom = make("div", "agent-bottom");
  const reference = make("div", "agent-reference");
  reference.id = "agent-reference";

  const composerWrap = make("div", "agent-composer-wrap");
  const mentionPicker = make("div", "agent-mention-picker");
  mentionPicker.id = "agent-mention-picker";
  mentionPicker.hidden = true;
  mentionPicker.setAttribute("role", "listbox");
  mentionPicker.setAttribute("aria-label", "选择要 @ 引用的纸片");

  const form = make("form", "agent-composer");
  form.id = "agent-composer";

  const mentionsBar = make("div", "agent-mentions");
  mentionsBar.id = "agent-mentions";
  mentionsBar.hidden = true;
  mentionsBar.setAttribute("aria-label", "已 @ 引用的纸片");

  const input = make("textarea");
  input.id = "agent-input";
  input.rows = 3;
  input.maxLength = 8000;
  input.placeholder = "输入想法，或输入 @ 选择画布纸片…";
  input.setAttribute("aria-label", "给写作助手的消息");

  const footer = make("div", "agent-composer-footer");
  const footerTools = make("div", "agent-compose-tools");

  const scope = make("select");
  scope.id = "agent-scope";
  scope.setAttribute("aria-label", "引用范围");
  for (const [value, label] of [["auto", "自动引用"], ["selected", "已选纸片"], ["manuscript", "文稿"], ["canvas", "整个画布"], ["none", "不引用"]]) {
    const option = make("option", "", label);
    option.value = value;
    scope.append(option);
  }
  footerTools.append(scope);

  function listSelectableModels(cfg = loadLocalConfig()) {
    const seen = new Set();
    const out = [];
    for (const m of DEEPSEEK_MODELS) {
      seen.add(m.id);
      out.push(m);
    }
    for (const id of cfg.remoteModels || []) {
      if (!seen.has(id)) {
        seen.add(id);
        out.push(getModelMeta(id, cfg.remoteModels));
      }
    }
    for (const curId of [cfg.model, cfg.exportModel]) {
      if (curId && !seen.has(curId)) {
        seen.add(curId);
        out.push(getModelMeta(curId, cfg.remoteModels));
      }
    }
    return out;
  }

  let activeOpenPickerClose = null;
  document.addEventListener("pointerdown", ev => {
    if (!activeOpenPickerClose) return;
    if (ev.target?.closest?.(".ds-picker-wrap, .ds-picker-popover")) return;
    activeOpenPickerClose();
  });

  function createDeepSeekModelPicker({ scene = "agent", buttonId = "", showKeyAction = false } = {}) {
    const isExport = scene === "export";
    const wrap = make("div", `ds-picker-wrap ds-picker-${scene}`);
    const trigger = make("button", "agent-mode ds-picker-trigger");
    trigger.type = "button";
    if (buttonId) trigger.id = buttonId;
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-expanded", "false");

    const triggerDot = make("span", "ds-picker-dot");
    const triggerLabel = make("span", "ds-picker-label");
    const triggerCaret = make("span", "ds-picker-caret");
    triggerCaret.innerHTML = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3"/></svg>';
    trigger.append(triggerDot, triggerLabel, triggerCaret);

    const menu = make("div", `ds-picker-popover ds-picker-popover-${scene}`);
    menu.hidden = true;
    menu.setAttribute("role", "dialog");
    menu.setAttribute("aria-label", isExport ? "导出修改模型与推理等级" : "写作助手模型与推理等级");
    document.body.append(menu);

    let expandedRow = null; // null | "model" | "effort" | "custom"

    const closeMenu = () => {
      if (menu.hidden) return;
      menu.hidden = true;
      expandedRow = null;
      trigger.setAttribute("aria-expanded", "false");
      if (activeOpenPickerClose === closeMenu) activeOpenPickerClose = null;
    };

    const positionMenu = () => {
      if (menu.hidden) return;
      const tr = trigger.getBoundingClientRect();
      const popW = menu.offsetWidth || 296;
      const popH = menu.offsetHeight || 110;
      let left = isExport ? tr.left : (tr.right - popW);
      left = clamp(Math.round(left), 12, Math.max(12, innerWidth - popW - 12));
      const aboveTop = tr.top - popH - 8;
      const belowTop = tr.bottom + 8;
      const top = (aboveTop >= 12 || aboveTop > innerHeight - belowTop)
        ? Math.max(12, aboveTop)
        : Math.min(Math.max(12, innerHeight - popH - 12), belowTop);
      menu.style.left = `${left}px`;
      menu.style.top = `${Math.round(top)}px`;
    };

    const updateTrigger = () => {
      const ch = resolveChannel(scene);
      triggerLabel.textContent = ch.shortLabel;
      trigger.classList.toggle("is-live", ch.live);
      triggerDot.classList.toggle("is-live", ch.live);
      trigger.title = `${isExport ? "导出改稿模型" : "写作助手模型"}：${ch.shortLabel}（点击切换模型与推理等级）`;
    };

    const saveScenePatch = patch => {
      if (isExport) {
        const mapped = {};
        if (patch.model !== undefined) mapped.exportModel = patch.model;
        if (patch.effort !== undefined) mapped.exportEffort = patch.effort;
        window.AgentPanel?.saveApiConfig?.(mapped);
      } else {
        const mapped = {};
        if (patch.model !== undefined) mapped.model = patch.model;
        if (patch.effort !== undefined) mapped.agentEffort = patch.effort;
        window.AgentPanel?.saveApiConfig?.(mapped);
      }
    };

    const renderMenu = () => {
      menu.replaceChildren();
      const cfg = loadLocalConfig();
      const ch = resolveChannel(scene);
      const curModelId = isExport ? cfg.exportModel : cfg.model;
      const curEffortId = isExport ? cfg.exportEffort : cfg.agentEffort;
      const mMeta = getModelMeta(curModelId, cfg.remoteModels);
      const efMeta = getEffortMeta(curEffortId);
      const effortSupported = modelSupportsEffort(curModelId);

      // Row 1 (Fig. 1 style): 模型   DeepSeek-V4.1-Flash [1214]  >
      const modelRow = make("button", `ds-fig-row${expandedRow === "model" ? " is-active" : ""}`);
      modelRow.type = "button";
      modelRow.dataset.dsRow = "model";
      const modelLeft = make("span", "ds-fig-row-title", "模型");
      const modelRight = make("span", "ds-fig-row-val");
      modelRight.append(make("span", "ds-fig-model-name", mMeta.name));
      if (mMeta.badge) modelRight.append(make("span", "ds-fig-badge", mMeta.badge));
      const mArrow = make("span", `ds-fig-chevron${expandedRow === "model" ? " is-open" : ""}`);
      mArrow.innerHTML = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5"/></svg>';
      modelRight.append(mArrow);
      modelRow.append(modelLeft, modelRight);
      modelRow.addEventListener("click", ev => {
        ev.stopPropagation();
        expandedRow = expandedRow === "model" ? null : "model";
        renderMenu();
      });
      menu.append(modelRow);

      if (expandedRow === "model" || expandedRow === "custom") {
        const listWrap = make("div", "ds-sublist");
        for (const item of listSelectableModels(cfg)) {
          const opt = make("button", `ds-sub-option${item.id === curModelId ? " is-selected" : ""}`);
          opt.type = "button";
          opt.dataset.dsModel = item.id;
          const mainLine = make("span", "ds-sub-option-main");
          mainLine.append(make("span", "ds-sub-option-name", item.name));
          if (item.badge) mainLine.append(make("span", "ds-fig-badge", item.badge));
          const subDesc = make("span", "ds-sub-option-desc", item.desc || item.id);
          opt.append(mainLine, subDesc);
          opt.addEventListener("click", ev => {
            ev.stopPropagation();
            saveScenePatch({ model: item.id });
            expandedRow = null;
            renderMenu();
          });
          listWrap.append(opt);
        }
        const toolsBar = make("div", "ds-sub-tools");
        const customToggle = make("button", "ds-sub-tool-btn", "自定义模型 ID…");
        customToggle.type = "button";
        customToggle.addEventListener("click", ev => {
          ev.stopPropagation();
          expandedRow = expandedRow === "custom" ? "model" : "custom";
          renderMenu();
        });
        toolsBar.append(customToggle);
        if (ch.live) {
          const refreshBtn = make("button", "ds-sub-tool-btn", "刷新官方列表");
          refreshBtn.type = "button";
          refreshBtn.addEventListener("click", async ev => {
            ev.stopPropagation();
            refreshBtn.disabled = true;
            refreshBtn.textContent = "刷新中…";
            try {
              const ids = await refreshRemoteModels();
              showToast?.(ids.length ? `已同步 ${ids.length} 个官方可用模型` : "未获取到额外模型");
            } catch {
              showToast?.("拉取模型列表失败，可直接手填模型 ID");
            }
            renderMenu();
          });
          toolsBar.append(refreshBtn);
        }
        listWrap.append(toolsBar);

        if (expandedRow === "custom") {
          const customBox = make("div", "ds-custom-box");
          const cInput = make("input", "ds-custom-input");
          cInput.type = "text";
          cInput.placeholder = "输入模型 ID（如 deepseek-flash）";
          cInput.value = curModelId;
          const cApply = make("button", "agent-mini-btn primary", "使用");
          cApply.type = "button";
          const commitCustom = () => {
            const v = cInput.value.trim();
            if (!v) return;
            saveScenePatch({ model: v });
            expandedRow = null;
            renderMenu();
          };
          cApply.addEventListener("click", ev => { ev.stopPropagation(); commitCustom(); });
          cInput.addEventListener("keydown", ev => {
            if (ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); commitCustom(); }
          });
          customBox.append(cInput, cApply);
          listWrap.append(customBox);
          setTimeout(() => cInput.focus({ preventScroll: true }), 15);
        }
        menu.append(listWrap);
      }

      menu.append(make("div", "ds-fig-divider"));

      // Row 2 (Fig. 1 style): 推理等级                      High  >
      const effortRow = make("button", `ds-fig-row${expandedRow === "effort" ? " is-active" : ""}${!effortSupported ? " is-disabled" : ""}`);
      effortRow.type = "button";
      effortRow.dataset.dsRow = "effort";
      const efLeft = make("span", "ds-fig-row-title", "推理等级");
      const efRight = make("span", "ds-fig-row-val");
      efRight.append(make("span", "ds-fig-effort-name", effortSupported ? efMeta.label : (curModelId === "deepseek-reasoner" ? "内置开启" : "不适用")));
      const eArrow = make("span", `ds-fig-chevron${expandedRow === "effort" ? " is-open" : ""}`);
      eArrow.innerHTML = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5"/></svg>';
      efRight.append(eArrow);
      effortRow.append(efLeft, efRight);
      effortRow.addEventListener("click", ev => {
        ev.stopPropagation();
        if (!effortSupported) return;
        expandedRow = expandedRow === "effort" ? null : "effort";
        renderMenu();
      });
      menu.append(effortRow);

      if (expandedRow === "effort" && effortSupported) {
        const efList = make("div", "ds-sublist");
        for (const ef of REASONING_EFFORTS) {
          const opt = make("button", `ds-sub-option${ef.id === curEffortId ? " is-selected" : ""}`);
          opt.type = "button";
          opt.dataset.dsEffort = ef.id;
          const mainLine = make("span", "ds-sub-option-main");
          mainLine.append(make("span", "ds-sub-option-name", ef.label), make("span", "ds-sub-option-cn", ef.cn));
          opt.append(mainLine, make("span", "ds-sub-option-desc", ef.desc));
          opt.addEventListener("click", ev => {
            ev.stopPropagation();
            saveScenePatch({ effort: ef.id });
            closeMenu();
          });
          efList.append(opt);
        }
        menu.append(efList);
      }

      if (showKeyAction) {
        menu.append(make("div", "ds-fig-divider"));
        const foot = make("div", "ds-fig-foot");
        const keyBtn = make("button", "ds-fig-foot-btn", ch.live ? "接口与密钥设置…" : "粘贴 DeepSeek Key 开启真 AI…");
        keyBtn.type = "button";
        keyBtn.addEventListener("click", ev => {
          ev.stopPropagation();
          closeMenu();
          openSettingsPane();
        });
        foot.append(keyBtn);
        menu.append(foot);
      }
      requestAnimationFrame(positionMenu);
    };

    trigger.addEventListener("click", ev => {
      ev.stopPropagation();
      if (!menu.hidden) {
        closeMenu();
        return;
      }
      if (activeOpenPickerClose && activeOpenPickerClose !== closeMenu) activeOpenPickerClose();
      activeOpenPickerClose = closeMenu;
      expandedRow = null;
      menu.hidden = false;
      renderMenu();
      positionMenu();
      trigger.setAttribute("aria-expanded", "true");
    });

    const onSync = () => {
      updateTrigger();
      if (!menu.hidden) renderMenu();
    };
    pickerListeners.add(onSync);
    updateTrigger();

    wrap.append(trigger);
    return { element: wrap, trigger, close: closeMenu, refresh: onSync };
  }

  const agentModelPicker = createDeepSeekModelPicker({ scene: "agent", buttonId: "agent-mode-btn", showKeyAction: true });
  const mode = agentModelPicker.trigger;

  const send = iconButton("发送消息", "agent-send");
  send.id = "agent-send";
  send.type = "submit";
  send.disabled = true;

  footer.append(footerTools, agentModelPicker.element, send);
  form.append(mentionsBar, input, footer);
  composerWrap.append(mentionPicker, form);
  const notice = make("p", "agent-preview-note");
  bottom.append(reference, composerWrap, notice);

  content.append(header, historyList, settingsPane, body, bottom);
  panel.append(handle, content);
  workspace.append(panel);

  function openSettingsPane() {
    settingsOpen = true;
    historyOpen = false;
    closeMentionPicker();
    render();
  }

  function boardData() {
    return active.agent ||= { threads: [], activeId: null, draft: "", scope: "auto" };
  }
  function threadFor() {
    const data = boardData();
    return data.threads.find(thread => thread.id === data.activeId);
  }

  // ---- @Mention Synchronization (Canvas Selection + Manual @ Picker) ----
  function noteDisplayLabel(note) {
    if (!note) return "未命名纸片";
    const t = String(note.paperTitle || note.title || "").trim();
    if (t) return t.slice(0, 26);
    const bodyLine = String(paperText(note) || "").trim().split("\n")[0];
    return bodyLine ? bodyLine.slice(0, 22) : "未命名纸片";
  }

  function activeMentionNotes() {
    if (!active) return [];
    const currentSel = window.PaperControls?.getSelectedIds?.() || [];
    const selKey = `${active.id}:${currentSel.join(",")}`;
    if (selKey !== lastCanvasSelectionKey) {
      lastCanvasSelectionKey = selKey;
      dismissedSelectionIds.clear();
    }
    const orderedIds = [];
    const seen = new Set();
    const pushId = id => {
      if (!id || seen.has(id)) return;
      if (!active.notes.some(n => n.id === id)) return;
      seen.add(id);
      orderedIds.push(id);
    };
    const scopeVal = boardData().scope;
    if (scopeVal !== "none") {
      for (const id of currentSel) {
        if (!dismissedSelectionIds.has(id)) pushId(id);
      }
      for (const id of manualMentionIds) pushId(id);
    }
    manualMentionIds = manualMentionIds.filter(id => active.notes.some(n => n.id === id));
    return orderedIds.map(id => active.notes.find(n => n.id === id)).filter(Boolean);
  }

  function renderMentionsBar() {
    if (!active) { mentionsBar.hidden = true; return; }
    const mentioned = activeMentionNotes();
    mentionsBar.replaceChildren();
    mentionsBar.hidden = !mentioned.length;
    if (!mentioned.length) return;
    for (const note of mentioned) {
      const chip = make("span", "agent-mention-chip");
      chip.dataset.mentionNoteId = note.id;
      const at = make("span", "agent-mention-chip-at", "@");
      const label = noteDisplayLabel(note);
      const nameBtn = make("span", "agent-mention-chip-name", label);
      nameBtn.title = `已 @ 引用纸片「${label}」（点击在画布选中）`;
      nameBtn.addEventListener("click", () => {
        window.PaperControls?.select(note.id);
      });
      const removeBtn = button("×", () => {
        dismissedSelectionIds.add(note.id);
        manualMentionIds = manualMentionIds.filter(id => id !== note.id);
        renderMentionsBar();
        renderReference();
      }, "agent-mention-chip-remove");
      removeBtn.type = "button";
      removeBtn.title = `移除 @${label}`;
      removeBtn.setAttribute("aria-label", `移除 @${label}`);
      chip.append(at, nameBtn, removeBtn);
      mentionsBar.append(chip);
    }
  }

  function closeMentionPicker() {
    mentionPickerState = null;
    mentionPicker.hidden = true;
    mentionPicker.replaceChildren();
  }

  function pickMentionNote(note) {
    if (!note || !mentionPickerState) return;
    const val = input.value;
    const caret = input.selectionStart ?? val.length;
    const before = val.slice(0, mentionPickerState.startIndex);
    const after = val.slice(caret);
    input.value = `${before}${after}`;
    const nextPos = before.length;
    input.setSelectionRange(nextPos, nextPos);
    boardData().draft = input.value;
    dismissedSelectionIds.delete(note.id);
    if (!manualMentionIds.includes(note.id)) manualMentionIds.push(note.id);
    if (boardData().scope === "none") boardData().scope = "auto";
    closeMentionPicker();
    renderMentionsBar();
    renderReference();
    syncSendButton();
    input.focus({ preventScroll: true });
  }

  function updateMentionPicker() {
    if (!active || !active.notes.length) { closeMentionPicker(); return; }
    const caret = input.selectionStart ?? 0;
    const before = input.value.slice(0, caret);
    const match = before.match(/(?:^|[\s，。！？、])@([^\s@]{0,20})$/);
    if (!match) { closeMentionPicker(); return; }
    const query = match[1].trim().toLowerCase();
    const startIndex = before.lastIndexOf("@");
    const items = active.notes
      .filter(n => {
        if (!query) return true;
        return noteDisplayLabel(n).toLowerCase().includes(query) || paperText(n).toLowerCase().includes(query);
      })
      .slice(0, 8);
    if (!items.length) { closeMentionPicker(); return; }
    const prevIdx = mentionPickerState?.activeIndex || 0;
    mentionPickerState = { startIndex, query, activeIndex: Math.min(prevIdx, items.length - 1), items };
    renderMentionPicker();
  }

  function renderMentionPicker() {
    if (!mentionPickerState || !mentionPickerState.items.length) { closeMentionPicker(); return; }
    mentionPicker.replaceChildren();
    mentionPicker.hidden = false;
    mentionPickerState.items.forEach((note, idx) => {
      const opt = button("", () => pickMentionNote(note), `agent-mention-option${idx === mentionPickerState.activeIndex ? " is-active" : ""}`);
      opt.type = "button";
      opt.setAttribute("role", "option");
      const kind = typeof normalizeEntityKind === "function" ? normalizeEntityKind(note.entityKind) : "";
      const tag = kind && entityKinds?.[kind] ? entityKinds[kind].label : "纸片";
      opt.append(make("span", "", `@${noteDisplayLabel(note)}`), make("small", "", tag));
      mentionPicker.append(opt);
    });
  }

  // ---- Style Inheritance from Selected / Source Paper Note ----
  function readSourceStyleInfo(sourceNote) {
    if (!sourceNote) {
      const def = typeof textStyle === "function" ? textStyle() : { fontSize: 19, fontFamily: "serif" };
      return { bodyStyle: def, width: 320, useIndent: false, hasBody: false };
    }
    const bodyStyle = typeof paperBodyStyle === "function"
      ? paperBodyStyle(sourceNote)
      : { fontSize: 19, fontFamily: "serif" };
    const sourceText = paperText(sourceNote);
    const nonEmptyLines = sourceText.split("\n").filter(l => l.trim());
    const useIndent = nonEmptyLines.length > 0 && nonEmptyLines.some(l => l.startsWith("\u3000\u3000"));
    const hasBody = sourceText.trim().length > 0;
    const width = Number(sourceNote.width) || 320;
    return { bodyStyle, width, useIndent, hasBody };
  }

  function formatStylePill(sourceNote) {
    if (!sourceNote) return "";
    const info = readSourceStyleInfo(sourceNote);
    const fontLabel = (typeof textFonts === "object" && textFonts?.[info.bodyStyle.fontFamily]?.label) || "宋体";
    return `沿用原纸片样式 · ${Math.round(info.bodyStyle.fontSize)}px ${fontLabel}`;
  }

  function buildStyledPaperNote({ title = "", body = "", sourceNote = null, entityKind = "", linkTerms = "", tilt = 0 }) {
    const info = readSourceStyleInfo(sourceNote);
    const cleanTitle = String(title || "").trim().slice(0, 60);
    let cleanBody = String(body || "").trim();
    if (cleanBody && info.useIndent && typeof applyDefaultParagraphIndent === "function") {
      cleanBody = applyDefaultParagraphIndent(cleanBody);
    }

    const bodyStyle = { ...info.bodyStyle };
    const targetWidth = cleanBody
      ? (info.hasBody ? clamp(Math.round(info.width), 200, 760) : Math.max(300, Math.round(info.width)))
      : (entityKind ? 160 : clamp(Math.round(info.width), 160, 420));
    const innerW = Math.max(120, targetWidth - 40);

    const contents = cleanBody
      ? [{
        id: createId(),
        kind: "text",
        ...bodyStyle,
        x: 0,
        y: 0,
        w: innerW,
        h: textHeight(cleanBody, innerW, bodyStyle, true),
        text: cleanBody,
      }]
      : [];

    const note = {
      id: createId(),
      title: cleanTitle || (cleanBody ? cleanBody.split("\n")[0].replace(/^\u3000+/, "").slice(0, 26) : "AI 纸片"),
      paperTitle: cleanTitle,
      body: cleanBody,
      textStyle: { ...bodyStyle },
      indentReady: true,
      contents,
      ...(entityKind ? { entityKind } : {}),
      ...(linkTerms ? { linkTerms } : {}),
      x: 0,
      y: 0,
      width: targetWidth,
      tilt,
    };
    normalizePaperNote(note);
    return note;
  }

  // ---- Rich Canvas Context Collector ----
  function references() {
    const mentioned = activeMentionNotes();
    const mentionedIds = mentioned.map(n => n.id);
    let kind = boardData().scope;
    if (kind === "auto") kind = mentionedIds.length ? "selected" : active.order.length ? "manuscript" : "canvas";
    const ids = kind === "selected" ? mentionedIds : kind === "manuscript" ? active.order : kind === "none" ? [] : active.notes.map(note => note.id);
    const refs = ids
      .map(id => active.notes.find(note => note.id === id))
      .filter(Boolean)
      .map(note => ({
        id: note.id,
        title: noteDisplayLabel(note),
        entityKind: typeof normalizeEntityKind === "function" ? normalizeEntityKind(note.entityKind) : "",
        text: paperText(note),
        ink: (note.contents || []).some(item => item.kind === "ink"),
        hasImage: !!note.image,
      }));
    if (kind === "canvas") {
      for (const item of active.items || []) {
        refs.push({
          id: item.id,
          title: item.kind === "ink" ? "画布笔迹" : "画布文字",
          entityKind: "",
          text: item.text || "",
          ink: item.kind === "ink",
          hasImage: false,
          isRawItem: true,
        });
      }
    }
    const idSet = new Set(refs.map(r => r.id));
    const connections = (active.connections || [])
      .filter(link => idSet.has(link.from) || idSet.has(link.to))
      .map(link => {
        const a = active.notes.find(n => n.id === link.from);
        const b = active.notes.find(n => n.id === link.to);
        if (!a || !b) return null;
        return {
          fromId: a.id,
          fromTitle: noteDisplayLabel(a),
          toId: b.id,
          toTitle: noteDisplayLabel(b),
          relation: String(link.text || "").trim() || "关联",
        };
      })
      .filter(Boolean);

    const draft = typeof ensureBoardDrafts === "function" ? ensureBoardDrafts(active) : null;
    const draftOrder = (draft?.order || active.order || [])
      .map(id => active.notes.find(n => n.id === id))
      .filter(Boolean)
      .map(n => ({ id: n.id, title: noteDisplayLabel(n) }));

    const corpus = refs.map(r => `${r.title} ${r.text}`).join("\n");
    const boardTitle = String(active.title || "").trim();
    const matchedAssets = (state.assets || []).filter(asset => {
      if (!asset?.name) return false;
      if (boardTitle && String(asset.project || "").trim() === boardTitle) return true;
      return corpus.includes(asset.name);
    }).slice(0, 15);

    return {
      kind,
      refs,
      mentionedIds,
      mentionedTitles: mentioned.map(n => ({ id: n.id, title: noteDisplayLabel(n) })),
      connections,
      draftName: draft?.name || "文稿一",
      draftOrder,
      matchedAssets,
    };
  }

  function buildContextBlock(ctx) {
    if (ctx.kind === "none") return "（用户本次选择了「不引用画布内容」，请直接基于用户的提问交流。）";
    const lines = [];
    lines.push(`【当前画布名称】${active.title || "未命名画布"}`);
    if (ctx.mentionedTitles.length) {
      lines.push(`【用户在输入框中 @ 选中的纸片】${ctx.mentionedTitles.map(m => `@${m.title}[id:${m.id}]`).join("、")}`);
    }
    if (ctx.refs.length) {
      lines.push(`【引用的纸片与内容（共 ${ctx.refs.length} 项）】`);
      let budget = 11000;
      for (const r of ctx.refs) {
        const kindTag = r.entityKind && entityKinds?.[r.entityKind] ? `｜${entityKinds[r.entityKind].label}` : "";
        const mediaTag = [r.hasImage ? "含配图" : "", r.ink ? "含手写笔迹" : ""].filter(Boolean).join("/");
        const headerLine = `- [id:${r.id}]《${r.title}》${kindTag}${mediaTag ? `（${mediaTag}）` : ""}`;
        const bodyText = String(r.text || "").trim();
        const clipped = bodyText.length > 1800 ? `${bodyText.slice(0, 1800)}…（已截断）` : bodyText;
        const entry = clipped ? `${headerLine}\n  ${clipped.replace(/\n/g, "\n  ")}` : `${headerLine}（无正文）`;
        if (budget - entry.length < 0 && lines.length > 3) {
          lines.push("（其余纸片因长度限制已省略，可缩小引用范围后继续）");
          break;
        }
        lines.push(entry);
        budget -= entry.length;
      }
    } else {
      lines.push("【画布内容】当前引用范围内尚无纸片内容。");
    }
    if (ctx.connections.length) {
      lines.push(`【纸片连线关系（共 ${ctx.connections.length} 条）】`);
      for (const c of ctx.connections.slice(0, 30)) {
        lines.push(`- 《${c.fromTitle}》 --(${c.relation})--> 《${c.toTitle}》`);
      }
    }
    if (ctx.draftOrder.length) {
      lines.push(`【当前文稿版本「${ctx.draftName}」的段落顺序】`);
      ctx.draftOrder.forEach((item, idx) => {
        lines.push(`${idx + 1}. [id:${item.id}]《${item.title}》`);
      });
    }
    if (ctx.matchedAssets.length) {
      lines.push(`【创作资产库中已有的相关设定】`);
      for (const a of ctx.matchedAssets) {
        const label = entityKinds?.[a.kind]?.label || "设定";
        const desc = String(a.summary || a.body || "").trim().slice(0, 140);
        lines.push(`- [${label}] ${a.name}${desc ? `：${desc}` : ""}`);
      }
    }
    return lines.join("\n");
  }

  function buildSystemPrompt(taskKey, ctx) {
    const workingOnSelected = ctx.mentionedIds.length > 0;
    const taskGuidance = {
      polish: "当前任务是「润色文字」：保持作者原有叙事视角与声音，不要写成僵硬公文或浮夸网文。在回答里直接给出润色后的完整可用正文；在建议里给出 2~3 个由作者拍板或回答的追问。",
      inspire: "当前任务是「扩展灵感」：给出具体、有画面感且贴合现有故事脉络的延伸内容，避免空洞套话。",
      assets: "当前任务是「角色与道具」：从上下文语义精准识别真正有叙事意义的角色(character)、场景(scene)、关键道具(prop)（忽略顺口提过的普通日常物件），并输出 extract_entities 动作。",
      outline: "当前任务是「梳理情节」：分析起因、冲突、转折与节奏漏洞。若画布中有多张纸片，输出 create_draft_version 动作给出一版新剪辑顺序。",
    }[taskKey] || "";

    const splitProtocol = [
      "【回答与建议分离格式】",
      workingOnSelected
        ? "用户当前 @ 选中了纸片，你必须使用以下精确起止标记把「可直接放回画布的回答」与「需要作者回答的建议」严格分开："
        : "若需要给出正文内容和给作者的追问建议，请使用以下精确起止标记将「回答」与「建议」清晰分开：",
      "===回答开始===",
      "标题：（可选，简短的新纸片标题，不需要可省略）",
      "关系：（可选，连线关系词，2~6字，如：润色版、续写、延伸）",
      "这里写回答正文（不要夹杂给作者的提问）。",
      "===回答结束===",
      "===建议开始===",
      "这里写给作者的简短判断，以及 2~3 个需要由作者来回答的具体问题（每条问题单独一行，以「问：」开头）。",
      "===建议结束===",
    ];

    const actionProtocol = [
      "【画布真实执行协议（最高优先级，绝不可省略）】",
      "你拥有直接操作「拾页笔记」画布的能力！只要用户要求你**创建/生成/新建/添加纸片、依次连接/拉线、拆出角色道具、重排文稿版本、替换纸片、批量调整字号/字体/宽度/对齐/打组/改连线关系**，你就**必须**在整段回复的最末尾输出一个独立的 ```canvas-actions 代码块（严格合法 JSON，无注释、无尾随逗号），前端会读取它并在画布上直接执行！",
      "如果不输出这个代码块，画布上就不会生效！所以凡是涉及画布操作的需求，**绝对必须**附带它：",
      "```canvas-actions",
      '{"actions":[',
      '  {"type":"modify_canvas","title":"调整画布纸片样式","operations":[{"op":"font_size","scope":"all|selected|group|noteIds","delta":10,"size":null,"noteIds":[],"groupTitle":""},{"op":"font_family","scope":"all|selected","fontFamily":"serif|sans|kai|mono"},{"op":"note_width","scope":"all|selected","delta":0,"width":360},{"op":"align","scope":"selected|all","mode":"left|right|center-x|top|bottom|center-y|distribute-x|distribute-y"},{"op":"group_notes","scope":"selected","title":"分组名"},{"op":"rename_links","fromLabel":"旧关系","toLabel":"新关系"}]},',
      '  {"type":"create_notes","title":"创建 3 张递进纸片","layout":"chain","chainLinkLabel":"递进","anchorNoteId":"可选，若要从某张已有纸片发散则填其id","notes":[{"title":"纸片标题1","body":"纸片正文1"},{"title":"纸片标题2","body":"纸片正文2"},{"title":"纸片标题3","body":"纸片正文3"}],"links":[{"from":0,"to":1,"label":"递进"},{"from":1,"to":2,"label":"递进"}]},',
      '  {"type":"extract_entities","title":"提取实体并连线","sourceNoteId":"可选，已有纸片id","entities":[{"name":"名称","kind":"character|scene|prop","relation":"关系词","summary":"一句话简介","bio":"小传设定"}]},',
      '  {"type":"create_draft_version","title":"AI 重排剪辑方案","name":"新版本名称","reason":"这样剪辑的原因","noteIds":["已有纸片id1","已有纸片id2"]},',
      '  {"type":"replace_note","title":"润色改写预览","noteId":"已有纸片id","noteTitle":"原纸片标题","newText":"润色后的完整正文"}',
      "]}",
      "```",
      "动作填写规则：",
      "1. modify_canvas 用于批量改字号（delta 填增减值如 +10/-4，或 size 填目标字号 8~96）、改字体（serif 宋体 / sans 黑体 / kai 楷体 / mono 等宽）、改宽度、对齐分布、打组、批量改连线关系；operations 数组里只放本次需要的项。前端收到后会立即执行并支持撤销。",
      "2. create_notes 支持两种连线方式：① 多张新纸片**依次串联**（如 A→B→C）设 `layout:\"chain\"` 和 `chainLinkLabel:\"关系词\"`，或用 `links:[{\"from\":0,\"to\":1,\"label\":\"关系词\"}]`（数字 0,1,2 代表 notes 数组里的第几张新纸片，字符串代表已有纸片 id）；② 围绕某张已有纸片发散，设 `layout:\"radial\"` 和 `anchorNoteId` 并在每个 note 里写 `linkLabel`。",
      "3. 只输出匹配本次需求的 1~2 个动作；纯闲聊提问时可不输出。",
      "4. 已有纸片的 id 必须严格使用上下文里的真实 id，绝不编造；正文中不要提及 JSON 或协议名称。",
    ];

    return [
      "你是「拾页笔记」无限画布写作工具的内置写作助手（Agent），专门陪伴中文小说、散文、剧本与非虚构创作者。",
      "回复风格：温和、克制、具体、有文学感，直接切入创作本身，不堆砌废话与客套。",
      taskGuidance,
      "",
      buildContextBlock(ctx),
      "",
      ...splitProtocol,
      "",
      ...actionProtocol,
    ].join("\n");
  }

  // ---- Clean Markdown titles & Parse Answer / Advice Split + ```canvas-actions JSON + Multi-Card Fallback ----
  function stripMdTitle(raw) {
    return String(raw || "")
      .replace(/^\*{1,2}|\*{1,2}$/g, "")
      .replace(/^#+\s*/, "")
      .replace(/^[「《【]\s*|\s*[」》】]$/g, "")
      .trim();
  }

  function extractQuestionsFromAdvice(adviceText) {
    const qs = [];
    for (const rawLine of String(adviceText || "").split("\n")) {
      const line = rawLine.trim();
      if (!line) continue;
      const m = line.match(/^(?:[-*•]\s*|\d+[.、)\]]\s*)?(?:问[:：]\s*)(.+)$/);
      if (m && m[1].trim()) {
        qs.push(m[1].trim());
        continue;
      }
      if ((line.endsWith("？") || line.endsWith("?")) && line.length >= 6 && line.length <= 80) {
        const cleaned = line.replace(/^(?:[-*•]\s*|\d+[.、)\]]\s*)/, "").trim();
        if (cleaned) qs.push(cleaned);
      }
    }
    return [...new Set(qs)].slice(0, 4);
  }

  function parseAnswerBlock(rawBlock) {
    const lines = String(rawBlock || "").trim().split("\n");
    let title = "";
    let relation = "";
    let idx = 0;
    while (idx < lines.length && idx < 3) {
      const l = lines[idx].trim();
      if (!l) { idx++; continue; }
      const tm = l.match(/^标题[:：]\s*(.*)$/);
      if (tm && !title) { title = stripMdTitle(tm[1]); idx++; continue; }
      const rm = l.match(/^关系[:：]\s*(.*)$/);
      if (rm && !relation) { relation = rm[1].trim(); idx++; continue; }
      break;
    }
    const text = lines.slice(idx).join("\n").trim();
    return { title, relation: relation || "延伸", text };
  }

  function inferChainRelationFromPrompt(userPrompt) {
    const p = String(userPrompt || "");
    const m = p.match(/(?:连接关系|关系词|关系)(?:为|是|写成|标为|用)[「“"']?([^，。！？\s」”"']{1,12})[」”"']?/);
    if (m && m[1]) return m[1].trim();
    if (/递进/.test(p)) return "递进";
    if (/因果/.test(p)) return "因果";
    if (/转折/.test(p)) return "转折";
    if (/时间|先后|顺承/.test(p)) return "顺承";
    return "";
  }

  function synthesizeCreateNotesFromProse(text, userPrompt, mentionedIds = []) {
    const prompt = String(userPrompt || "");
    const wantsCreate = /(?:创建|生成|新建|做|加|写).{0,10}纸片|依次连接|串联.*纸片/.test(prompt);
    if (!wantsCreate) return null;

    const src = String(text || "");
    // Match headings like: **纸片一｜空着的人**, ### 纸片1：xxx, 纸片二 | xxx
    const cardHeaderRe = /(?:^|\n)\s*(?:#{1,4}\s*|\*{2})?纸片[一二三四五六七八九十\d]+\s*[｜|：:·\-—]\s*([^\n*]+?)\*{0,2}\s*\n([\s\S]*?)(?=(?:\n\s*(?:#{1,4}\s*|\*{2})?纸片[一二三四五六七八九十\d]+\s*[｜|：:·\-—])|$)/g;
    const notes = [];
    let m;
    while ((m = cardHeaderRe.exec(src)) !== null) {
      const title = stripMdTitle(m[1]);
      const body = String(m[2] || "").trim();
      if (title || body) notes.push({ title, body });
    }
    if (notes.length < 2) return null;

    const isChain = /依次|串联|顺序|连成|递进|相连|连接/.test(prompt);
    const rel = inferChainRelationFromPrompt(prompt);
    return {
      id: createId(),
      type: "create_notes",
      title: `创建 ${notes.length} 张${isChain ? "依次连接的" : ""}纸片`,
      layout: isChain ? "chain" : (mentionedIds.length ? "radial" : "row"),
      chainLinkLabel: isChain ? (rel || "关联") : "",
      anchorNoteId: !isChain && mentionedIds.length ? mentionedIds[0] : "",
      notes,
      links: isChain
        ? notes.slice(0, -1).map((_, idx) => ({ from: idx, to: idx + 1, label: rel || "关联" }))
        : [],
      applied: false,
      appliedAssets: false,
    };
  }

  function parseAssistantReply(rawText, hasSelectedSources = false, userPrompt = "", mentionedIds = []) {
    let working = String(rawText || "");
    let actions = [];

    const fenceRe = /```(?:canvas-actions|json)\s*([\s\S]*?)```\s*$/i;
    const fenceMatch = working.match(fenceRe);
    if (fenceMatch) {
      try {
        const cleanedJson = fenceMatch[1].trim().replace(/,\s*([}\]])/g, "$1");
        const parsed = JSON.parse(cleanedJson);
        const list = Array.isArray(parsed?.actions) ? parsed.actions : Array.isArray(parsed) ? parsed : [];
        const valid = list.filter(a => a && typeof a === "object" && ["modify_canvas", "create_notes", "extract_entities", "create_draft_version", "replace_note"].includes(a.type));
        if (valid.length) {
          actions = valid.map(a => ({ ...a, id: createId(), applied: false, appliedAssets: false }));
          working = working.slice(0, fenceMatch.index).trim();
        }
      } catch {}
    }

    let answer = null;
    let advice = null;
    let prose = "";

    // 1. Primary protocol markers ===回答开始=== / ===建议开始===
    const ansMarker = working.match(/===回答开始===([\s\S]*?)(?:===回答结束===|(?====建议开始===)|$)/);
    const advMarker = working.match(/===建议开始===([\s\S]*?)(?:===建议结束===|$)/);
    if (ansMarker || advMarker) {
      if (ansMarker && ansMarker[1].trim()) {
        const parsedAns = parseAnswerBlock(ansMarker[1]);
        if (parsedAns.text) answer = { ...parsedAns, placedNoteId: null, placedCount: 0 };
      }
      if (advMarker && advMarker[1].trim()) {
        const advText = advMarker[1].trim();
        advice = { text: advText, questions: extractQuestionsFromAdvice(advText) };
      }
      prose = working
        .replace(/===回答开始===[\s\S]*?(?:===回答结束===|(?====建议开始===)|$)/, "")
        .replace(/===建议开始===[\s\S]*?(?:===建议结束===|$)/, "")
        .trim();
    } else {
      // 2. Universal fallback for 【回答】/【建议】 or ## 回答 / ## 建议 (even when no note selected!)
      const headingSplit = working.match(/(?:^|\n)\s*(?:#{1,3}\s*|\*{2}|【)(?:回答|成稿|正文|改写结果)(?:】|\*{2})?\s*\n([\s\S]*?)(?:\n\s*(?:#{1,3}\s*|\*{2}|【)(?:建议|追问|下一步|给你的建议)(?:】|\*{2})?\s*\n([\s\S]*))?$/);
      if (headingSplit && headingSplit[1]?.trim()) {
        const parsedAns = parseAnswerBlock(headingSplit[1]);
        if (parsedAns.text) answer = { ...parsedAns, placedNoteId: null, placedCount: 0 };
        if (headingSplit[2]?.trim()) {
          const advText = headingSplit[2].trim();
          advice = { text: advText, questions: extractQuestionsFromAdvice(advText) };
        }
      } else if (hasSelectedSources) {
        const cleanProse = working.trim();
        if (cleanProse) {
          answer = { title: "", relation: "延伸", text: cleanProse, placedNoteId: null, placedCount: 0 };
        }
      } else {
        prose = working.trim();
      }
    }

    // 3. Bulletproof fallback: if user explicitly asked to create multiple notes and model wrote **纸片一｜...** without JSON
    if (!actions.some(a => a.type === "create_notes")) {
      const candidateText = answer?.text || prose || working;
      const synth = synthesizeCreateNotesFromProse(candidateText, userPrompt, mentionedIds);
      if (synth) actions.push(synth);
    }

    // When a multi-note create_notes action covers the response and no single note was selected, avoid duplicating all notes in an extra single-paper Answer Card
    if (!hasSelectedSources && actions.some(a => a.type === "create_notes" && (a.notes?.length || 0) >= 2)) {
      if (answer && !prose) {
        const firstLine = answer.text.split("\n")[0].trim();
        if (firstLine && !/纸片[一二三\d]/.test(firstLine)) prose = firstLine;
        answer = null;
      }
    }

    return { prose, answer, advice, actions };
  }

  function parseStreamingPreview(rawText) {
    const full = String(rawText || "");
    const fenceIdx = full.search(/```(?:canvas-actions|json)\b/i);
    const bodyPart = fenceIdx === -1 ? full : full.slice(0, fenceIdx);
    const buildingActions = fenceIdx !== -1;

    const ansStart = bodyPart.indexOf("===回答开始===");
    const advStart = bodyPart.indexOf("===建议开始===");
    if (ansStart !== -1 || advStart !== -1) {
      let answerText = "";
      let adviceText = "";
      if (ansStart !== -1) {
        const from = ansStart + "===回答开始===".length;
        const endMarker = bodyPart.indexOf("===回答结束===", from);
        const endPos = endMarker !== -1 ? endMarker : (advStart !== -1 && advStart > from ? advStart : bodyPart.length);
        answerText = parseAnswerBlock(bodyPart.slice(from, endPos)).text;
      }
      if (advStart !== -1) {
        const from = advStart + "===建议开始===".length;
        const endMarker = bodyPart.indexOf("===建议结束===", from);
        adviceText = bodyPart.slice(from, endMarker !== -1 ? endMarker : bodyPart.length).trim();
      }
      return { structured: true, answerText, adviceText, text: "", buildingActions };
    }
    return { structured: false, answerText: "", adviceText: "", text: bodyPart.trimEnd(), buildingActions };
  }

  // ---- Canvas Action Execution Engines (All checkpoint()-protected + Style Inherited!) ----
  function resolveNoteByIdOrTitle(id, title) {
    if (id) {
      const exact = active.notes.find(n => n.id === id);
      if (exact) return exact;
    }
    const t = String(title || "").trim();
    if (t) {
      const byTitle = active.notes.find(n => noteDisplayLabel(n) === t || String(n.paperTitle || n.title || "").trim() === t);
      if (byTitle) return byTitle;
    }
    return null;
  }

  function nextLinkStyleForAgent() {
    return window.PaperLinks?.defaultStyle?.()
      || structuredClone(active.linkStyle || { route: "curve", pattern: "solid", width: 4, color: "#87967b", arrows: "none" });
  }

  function placeNoteNearSources(newNote, sourceNotes) {
    const occupied = active.notes.map(n => ({ x: n.x, y: n.y, w: n.width || 300, h: n._renderedHeight || (n.contentHeight || 120) + 100 }));
    const estH = newNote.body ? (newNote.contentHeight || 100) + 90 : 112;
    const overlaps = (x, y) => occupied.some(b => x < b.x + b.w + 24 && x + newNote.width + 24 > b.x && y < b.y + b.h + 24 && y + estH + 24 > b.y);

    let tx, ty;
    if (sourceNotes.length) {
      const rightMost = Math.max(...sourceNotes.map(n => n.x + (n.width || 300)));
      const avgY = sourceNotes.reduce((sum, n) => sum + n.y, 0) / sourceNotes.length;
      tx = Math.round(rightMost + 72);
      ty = Math.round(avgY);
    } else {
      const bounds = $("viewport").getBoundingClientRect();
      const { left, right } = canvasInsets();
      const c = worldPoint(bounds.left + left + (bounds.width - left - right) / 2, bounds.top + bounds.height / 2);
      tx = Math.round(c.x - newNote.width / 2);
      ty = Math.round(c.y - estH / 2);
    }

    if (overlaps(tx, ty)) {
      for (let ring = 1; ring <= 12; ring++) {
        const step = ring * 68;
        let placed = false;
        for (const [dx, dy] of [[0, 1], [1, 0], [0, -1], [1, 1], [1, -1], [-1, 0], [-1, 1], [-1, -1]]) {
          if (!overlaps(tx + dx * step, ty + dy * step)) {
            tx += dx * step;
            ty += dy * step;
            placed = true;
            break;
          }
        }
        if (placed) break;
      }
    }
    newNote.x = tx;
    newNote.y = ty;
  }

  function putAnswerToCanvas(message) {
    if (!active || !message?.answer?.text) return null;
    finishInlinePaper();
    finishTextEditing();
    checkpoint();

    const sourceIds = Array.isArray(message.sourceNoteIds) && message.sourceNoteIds.length
      ? message.sourceNoteIds
      : (window.PaperControls?.getSelectedIds?.() || []);
    const sourceNotes = sourceIds.map(id => active.notes.find(n => n.id === id)).filter(Boolean);
    const primarySource = sourceNotes[0] || null;

    const note = buildStyledPaperNote({
      title: message.answer.title || "",
      body: message.answer.text,
      sourceNote: primarySource,
      tilt: Number((((active.notes.length % 5) - 2) * 0.45).toFixed(2)),
    });
    placeNoteNearSources(note, sourceNotes);
    active.notes.push(note);

    active.connections ||= [];
    const relLabel = String(message.answer.relation || "延伸").trim().slice(0, 18);
    for (const src of sourceNotes) {
      active.connections.push({
        id: createId(),
        from: src.id,
        to: note.id,
        text: relLabel,
        ink: [],
        style: nextLinkStyleForAgent(),
        textStyle: window.TextStyle?.linkDefaults?.() || { fontSize: 15, fontFamily: "serif" },
      });
    }

    message.answer.placedNoteId = note.id;
    message.answer.placedCount = (message.answer.placedCount || 0) + 1;
    updateEditor();
    window.PaperControls?.select(note.id);
    render();
    showToast?.(sourceNotes.length
      ? `已生成新纸片并连接到原版（沿用原纸片样式，可 Ctrl+Z 撤销）`
      : `已生成新纸片放到画布（可 Ctrl+Z 撤销）`);
    return note;
  }

  function focusNotesOnCanvas(noteIds) {
    if (!active || !Array.isArray(noteIds) || !noteIds.length) return;
    const targets = noteIds.map(id => active.notes.find(n => n.id === id)).filter(Boolean);
    if (!targets.length) return;
    const minX = Math.min(...targets.map(n => n.x));
    const minY = Math.min(...targets.map(n => n.y));
    const maxX = Math.max(...targets.map(n => n.x + (n.width || 300)));
    const maxY = Math.max(...targets.map(n => n.y + (n._renderedHeight || (n.contentHeight || 120) + 100)));
    const boxW = Math.max(120, maxX - minX);
    const boxH = Math.max(120, maxY - minY);
    const vp = $("viewport");
    const { left, right } = canvasInsets();
    const availW = Math.max(200, vp.clientWidth - left - right - 64);
    const availH = Math.max(200, vp.clientHeight - 120);
    const nextScale = clamp(Math.min(1, availW / boxW, availH / boxH), 0.25, 1.1);
    active.camera.scale = nextScale;
    active.camera.x = Math.round(left + (vp.clientWidth - left - right) / 2 - (minX + boxW / 2) * nextScale);
    active.camera.y = Math.round(vp.clientHeight / 2 - (minY + boxH / 2) * nextScale);
    applyCamera(true);
    window.PaperControls?.selectMany?.(targets.map(n => n.id));
  }

  function revertCreatedAction(action) {
    if (!active || !action) return;
    const noteSet = new Set(action.createdNoteIds || []);
    const linkSet = new Set(action.createdLinkIds || []);
    if (!noteSet.size && !linkSet.size) return;
    checkpoint();
    if (noteSet.size) {
      active.notes = active.notes.filter(n => !noteSet.has(n.id));
      if (typeof removeNoteFromAllDrafts === "function") removeNoteFromAllDrafts(active, [...noteSet]);
    }
    active.connections = (active.connections || []).filter(c => !linkSet.has(c.id) && !noteSet.has(c.from) && !noteSet.has(c.to));
    action.applied = false;
    action.appliedSummary = "";
    action.createdNoteIds = [];
    action.createdLinkIds = [];
    window.PaperControls?.clear?.();
    updateEditor();
    render();
    showToast?.("已撤回本次生成的纸片与连线");
  }

  function defaultStyleDonorNote(anchor) {
    if (anchor) return anchor;
    const textNotes = (active?.notes || []).filter(n => (n.contents || []).some(c => c.kind === "text" && c.text?.trim()));
    return textNotes[0] || active?.notes?.[0] || null;
  }

  function executeCreateNotes(action, fallbackSourceIds = [], opts = {}) {
    if (!active || !Array.isArray(action.notes) || !action.notes.length) return;
    finishInlinePaper();
    finishTextEditing();
    checkpoint();

    const selectedIds = fallbackSourceIds.length ? fallbackSourceIds : (window.PaperControls?.getSelectedIds?.() || []);
    const explicitAnchor = resolveNoteByIdOrTitle(action.anchorNoteId, action.anchorTitle);
    const isChain = action.layout === "chain"
      || Boolean(String(action.chainLinkLabel || "").trim())
      || (Array.isArray(action.links) && action.links.some(l => typeof l?.from === "number" && typeof l?.to === "number"));
    const anchor = explicitAnchor || (!isChain && selectedIds.length ? active.notes.find(n => n.id === selectedIds[0]) : null);
    const styleDonor = defaultStyleDonorNote(anchor || (selectedIds.length ? active.notes.find(n => n.id === selectedIds[0]) : null));

    const bounds = $("viewport").getBoundingClientRect();
    const { left, right } = canvasInsets();
    const fallbackCenter = worldPoint(bounds.left + left + (bounds.width - left - right) / 2, bounds.top + bounds.height / 2);
    const anchorCenter = anchor
      ? { x: anchor.x + (anchor.width || 280) / 2, y: anchor.y + ((anchor._renderedHeight || anchor.contentHeight || 160) / 2) }
      : fallbackCenter;

    const occupied = active.notes.map(n => ({ x: n.x, y: n.y, w: n.width || 300, h: n._renderedHeight || (n.contentHeight || 120) + 110 }));
    const overlaps = (x, y, w, h) => occupied.some(b => x < b.x + b.w + 26 && x + w + 26 > b.x && y < b.y + b.h + 26 && y + h + 26 > b.y);

    const items = action.notes.slice(0, 8);
    const built = [];
    const tilts = [-0.9, 0.75, -0.7, 0.95, -0.8, 0.65];

    for (let i = 0; i < items.length; i++) {
      const spec = items[i];
      const noteTitle = stripMdTitle(spec?.title || "").slice(0, 60);
      const noteBody = String(spec?.body || "").trim();
      if (!noteTitle && !noteBody) continue;
      const note = buildStyledPaperNote({
        title: noteTitle,
        body: noteBody,
        sourceNote: styleDonor,
        tilt: tilts[i % tilts.length],
      });
      const estH = noteBody ? (note.contentHeight || 90) + 100 : 112;
      built.push({ note, spec, estH });
    }
    if (!built.length) return;

    const created = [];
    const createdLinks = [];
    active.connections ||= [];

    if (isChain || action.layout === "row") {
      // Arrange cleanly in a horizontal chain/row, shifting vertically as a cohesive group to avoid existing cards
      const gapX = 110;
      const totalW = built.reduce((sum, b) => sum + b.note.width, 0) + gapX * Math.max(0, built.length - 1);
      const maxH = Math.max(...built.map(b => b.estH));
      let baseX = Math.round(anchorCenter.x - totalW / 2);
      let baseY = Math.round(anchorCenter.y - maxH / 2);

      const groupOverlaps = (gx, gy) => {
        let cx = gx;
        for (const b of built) {
          if (overlaps(cx, gy, b.note.width, b.estH)) return true;
          cx += b.note.width + gapX;
        }
        return false;
      };
      if (groupOverlaps(baseX, baseY)) {
        for (let ring = 1; ring <= 14; ring++) {
          const stepY = ring * 120;
          if (!groupOverlaps(baseX, baseY + stepY)) { baseY += stepY; break; }
          if (!groupOverlaps(baseX, baseY - stepY)) { baseY -= stepY; break; }
          if (!groupOverlaps(baseX + ring * 160, baseY)) { baseX += ring * 160; break; }
        }
      }

      let cursorX = baseX;
      for (const b of built) {
        b.note.x = cursorX;
        b.note.y = Math.round(baseY + (maxH - b.estH) / 2);
        occupied.push({ x: b.note.x, y: b.note.y, w: b.note.width, h: b.estH });
        active.notes.push(b.note);
        created.push(b.note);
        cursorX += b.note.width + gapX;
      }
    } else {
      const baseRadiusX = anchor ? Math.max(360, (anchor.width || 280) / 2 + 230) : 260;
      const baseRadiusY = anchor ? Math.max(250, ((anchor._renderedHeight || anchor.contentHeight || 160) / 2) + 170) : 200;
      for (let i = 0; i < built.length; i++) {
        const { note, estH } = built[i];
        const angle = built.length === 1 ? 0 : (-Math.PI / 2) + (i * 2 * Math.PI) / built.length;
        let tx = Math.round(anchorCenter.x + Math.cos(angle) * baseRadiusX - note.width / 2);
        let ty = Math.round(anchorCenter.y + Math.sin(angle) * baseRadiusY - estH / 2);
        if (overlaps(tx, ty, note.width, estH)) {
          for (let ring = 1; ring <= 10; ring++) {
            const step = ring * 72;
            let found = false;
            for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
              if (!overlaps(tx + dx * step, ty + dy * step, note.width, estH)) {
                tx += dx * step;
                ty += dy * step;
                found = true;
                break;
              }
            }
            if (found) break;
          }
        }
        note.x = tx;
        note.y = ty;
        occupied.push({ x: tx, y: ty, w: note.width, h: estH });
        active.notes.push(note);
        created.push(note);
      }
    }

    const addedPairs = new Set();
    const pushLink = (fromId, toId, labelText, directional = false) => {
      if (!fromId || !toId || fromId === toId) return;
      const pairKey = `${fromId}->${toId}`;
      if (addedPairs.has(pairKey)) return;
      addedPairs.add(pairKey);
      const baseStyle = nextLinkStyleForAgent();
      if (directional && baseStyle.arrows === "none") baseStyle.arrows = "end";
      const conn = {
        id: createId(),
        from: fromId,
        to: toId,
        text: String(labelText || "").trim().slice(0, 20),
        ink: [],
        style: baseStyle,
        textStyle: window.TextStyle?.linkDefaults?.() || { fontSize: 15, fontFamily: "serif" },
      };
      active.connections.push(conn);
      createdLinks.push(conn);
    };

    const resolveEndpoint = ref => {
      if (typeof ref === "number" && created[ref]) return created[ref].id;
      if (typeof ref === "string" && /^\d+$/.test(ref) && created[Number(ref)]) return created[Number(ref)].id;
      const existing = resolveNoteByIdOrTitle(ref, ref);
      return existing ? existing.id : null;
    };

    // 1. Explicit graph links array (e.g. [{ from: 0, to: 1, label: "递进" }, { from: 1, to: 2, label: "递进" }])
    if (Array.isArray(action.links) && action.links.length) {
      for (const l of action.links) {
        pushLink(resolveEndpoint(l?.from), resolveEndpoint(l?.to), l?.label || action.chainLinkLabel || "", true);
      }
    } else if (isChain && created.length >= 2) {
      // 2. Chain shortcut: connect 0 -> 1 -> 2 ...
      const chainLabel = String(action.chainLinkLabel || action.linkLabel || "").trim();
      for (let i = 0; i < created.length - 1; i++) {
        pushLink(created[i].id, created[i + 1].id, built[i]?.spec?.linkLabel || chainLabel, true);
      }
    }

    // 3. Radial links from anchor note (if anchor exists and links didn't already connect it)
    if (anchor && !isChain) {
      for (let i = 0; i < created.length; i++) {
        const spec = built[i]?.spec;
        if (spec?.linkLabel !== false) {
          pushLink(anchor.id, created[i].id, spec?.linkLabel || action.linkLabel || "", false);
        }
      }
    }

    action.applied = true;
    action.createdNoteIds = created.map(n => n.id);
    action.createdLinkIds = createdLinks.map(c => c.id);
    action.appliedSummary = `已创建 ${created.length} 张纸片${createdLinks.length ? `并建立 ${createdLinks.length} 条连线` : ""}`;
    updateEditor();
    if (opts.autoFocus) {
      focusNotesOnCanvas(action.createdNoteIds);
    } else {
      window.PaperControls?.selectMany?.(action.createdNoteIds);
    }
    render();
    showToast?.(`${action.appliedSummary}（可 Ctrl+Z 撤销）`);
  }

  function executeExtractEntitiesToCanvas(action, fallbackSourceIds = []) {
    if (!active || !Array.isArray(action.entities) || !action.entities.length) return;
    finishInlinePaper();
    finishTextEditing();

    const selectedIds = fallbackSourceIds.length ? fallbackSourceIds : (window.PaperControls?.getSelectedIds?.() || []);
    const sourceNote = resolveNoteByIdOrTitle(action.sourceNoteId, action.sourceNoteTitle)
      || (selectedIds.length ? active.notes.find(n => n.id === selectedIds[0]) : null)
      || active.notes.slice().sort((a, b) => paperText(b).length - paperText(a).length)[0]
      || null;

    checkpoint();
    active.connections ||= [];
    const occupied = active.notes.map(n => ({ x: n.x, y: n.y, w: n.width || 300, h: n._renderedHeight || (n.contentHeight || 120) + 90 }));
    const tilts = [-1.1, 0.95, -0.85, 1.1, -0.9, 0.8];
    let createdCount = 0;
    let linkedCount = 0;
    const createdIds = [];

    for (let i = 0; i < action.entities.length; i++) {
      const ent = action.entities[i];
      const name = String(ent?.name || "").trim().slice(0, 32);
      if (!name) continue;
      const kind = (typeof normalizeEntityKind === "function" && normalizeEntityKind(ent.kind)) || "character";
      const rel = String(ent?.relation || entityKinds?.[kind]?.label || "").trim().slice(0, 20);

      let targetNote = active.notes.find(n => {
        if (sourceNote && n.id === sourceNote.id) return false;
        const t = String(n.paperTitle || n.title || "").trim();
        const terms = typeof entityTermsFor === "function" ? entityTermsFor(n) : [];
        return t === name || terms.includes(name);
      });

      if (!targetNote) {
        targetNote = buildStyledPaperNote({
          title: name,
          body: "",
          sourceNote,
          entityKind: kind,
          linkTerms: name,
          tilt: tilts[i % tilts.length],
        });
        const estH = 118;
        let pos;
        if (sourceNote && typeof placeAutoLinkedCard === "function") {
          pos = placeAutoLinkedCard(sourceNote, targetNote.width, estH, occupied);
        } else {
          const bounds = $("viewport").getBoundingClientRect();
          const { left, right } = canvasInsets();
          const c = worldPoint(bounds.left + left + (bounds.width - left - right) / 2, bounds.top + bounds.height / 2);
          pos = { x: Math.round(c.x - 260 + (i % 3) * 195), y: Math.round(c.y - 120 + Math.floor(i / 3) * 145) };
        }
        targetNote.x = pos.x;
        targetNote.y = pos.y;
        occupied.push({ x: pos.x, y: pos.y, w: targetNote.width, h: estH });
        active.notes.push(targetNote);
        createdIds.push(targetNote.id);
        createdCount++;
      }

      if (sourceNote && sourceNote.id !== targetNote.id) {
        const existsLink = typeof hasConnectionBetween === "function"
          ? hasConnectionBetween(sourceNote.id, targetNote.id)
          : active.connections.some(l => (l.from === sourceNote.id && l.to === targetNote.id) || (l.from === targetNote.id && l.to === sourceNote.id));
        if (!existsLink) {
          active.connections.push({
            id: createId(),
            from: sourceNote.id,
            to: targetNote.id,
            text: rel,
            ink: [],
            style: nextLinkStyleForAgent(),
            textStyle: window.TextStyle?.linkDefaults?.() || { fontSize: 15, fontFamily: "serif" },
          });
          linkedCount++;
        }
      }
    }

    action.applied = true;
    action.appliedSummary = createdCount || linkedCount
      ? `已生成 ${createdCount} 张实体纸片、建立 ${linkedCount} 条连线`
      : "画布上已存在全部实体与连线";
    updateEditor();
    if (createdIds.length) window.PaperControls?.select(createdIds);
    render();
    showToast?.(`${action.appliedSummary}（可 Ctrl+Z 撤销）`);
  }

  function executeSaveEntitiesToAssets(action) {
    if (!Array.isArray(action.entities) || !action.entities.length) return;
    state.assets ||= [];
    let added = 0;
    const project = String(active?.title || "").trim();
    for (const ent of action.entities) {
      const name = String(ent?.name || "").trim().slice(0, 40);
      if (!name) continue;
      const kind = (typeof normalizeEntityKind === "function" && normalizeEntityKind(ent.kind)) || "character";
      const dup = state.assets.find(a => String(a.name || "").trim() === name && a.kind === kind);
      if (dup) continue;
      const summary = String(ent.summary || "").trim().slice(0, 120);
      const bio = String(ent.bio || ent.summary || "").trim();
      state.assets.unshift({
        id: createId(),
        kind,
        name,
        summary,
        project,
        body: bio,
        updated: Date.now(),
      });
      added++;
    }
    action.appliedAssets = true;
    save();
    if (typeof renderAssetDock === "function") renderAssetDock();
    if (typeof renderAssetsPage === "function" && !$("assets-page")?.hidden) renderAssetsPage();
    render();
    showToast?.(added ? `已将 ${added} 项新设定收入「创作资产库」` : "这些设定已在资产库中存在");
  }

  function executeCreateDraftVersion(action) {
    if (!active) return;
    const rawIds = Array.isArray(action.noteIds) ? action.noteIds : [];
    const resolved = [];
    for (const token of rawIds) {
      const found = resolveNoteByIdOrTitle(token, token);
      if (found && !resolved.includes(found.id)) resolved.push(found.id);
    }
    if (!resolved.length) {
      showToast?.("未匹配到画布中对应的纸片，未能创建新版本", "error");
      return;
    }
    finishInlinePaper();
    finishTextEditing();
    checkpoint();
    ensureBoardDrafts(active);
    const baseName = String(action.name || `AI 剪辑版 ${active.drafts.length + 1}`).trim().slice(0, 36);
    const newDraft = { id: createId(), name: baseName, order: resolved };
    active.drafts.push(newDraft);
    active.activeDraftId = newDraft.id;
    active.order = resolved.slice();
    action.applied = true;
    action.appliedSummary = `已新建文稿版本「${baseName}」（${resolved.length} 段）`;
    save();
    renderDraft();
    if (typeof setDrawer === "function" && !drawerOpen) setDrawer(true);
    render();
    showToast?.(`${action.appliedSummary}，原版本已完整保留`);
  }

  function executeReplaceNote(action, asNewCopy = false, fallbackSourceIds = []) {
    if (!active) return;
    const nextText = String(action.newText || "").trim();
    if (!nextText) return;
    const target = resolveNoteByIdOrTitle(action.noteId, action.noteTitle)
      || (() => {
        const sel = fallbackSourceIds.length ? fallbackSourceIds : (window.PaperControls?.getSelectedIds?.() || []);
        return sel.length >= 1 ? active.notes.find(n => n.id === sel[0]) : null;
      })();

    finishInlinePaper();
    finishTextEditing();
    checkpoint();

    if (asNewCopy || !target) {
      const copy = buildStyledPaperNote({
        title: target?.paperTitle ? `${target.paperTitle}（润色）` : (action.noteTitle || ""),
        body: nextText,
        sourceNote: target,
        tilt: Number((((active.notes.length % 5) - 2) * 0.45).toFixed(2)),
      });
      placeNoteNearSources(copy, target ? [target] : []);
      active.notes.push(copy);
      if (target) {
        active.connections ||= [];
        active.connections.push({
          id: createId(),
          from: target.id,
          to: copy.id,
          text: "润色版",
          ink: [],
          style: nextLinkStyleForAgent(),
          textStyle: window.TextStyle?.linkDefaults?.() || { fontSize: 15, fontFamily: "serif" },
        });
      }
      action.applied = true;
      action.appliedSummary = target ? "已生成润色新纸片并连线原版" : "已另存为新纸片";
      updateEditor();
      window.PaperControls?.select(copy.id);
      render();
      showToast?.(`${action.appliedSummary}（沿用原纸片样式，可 Ctrl+Z 撤销）`);
      return;
    }

    const info = readSourceStyleInfo(target);
    let formattedText = nextText;
    if (info.useIndent && typeof applyDefaultParagraphIndent === "function") {
      formattedText = applyDefaultParagraphIndent(nextText);
    }
    const innerW = Math.max(200, (target.width || 300) - 40);
    target.textStyle = { ...info.bodyStyle };
    target.contents = [{
      id: (target.contents || []).find(item => item.kind === "text")?.id || createId(),
      kind: "text",
      ...info.bodyStyle,
      x: 0,
      y: 0,
      w: innerW,
      h: textHeight(formattedText, innerW, info.bodyStyle, true),
      text: formattedText,
    }];
    target.body = formattedText;
    normalizePaperNote(target);
    action.applied = true;
    action.appliedSummary = `已更新纸片「${noteDisplayLabel(target)}」`;
    updateEditor();
    window.PaperControls?.select(target.id);
    render();
    showToast?.(`${action.appliedSummary}（可 Ctrl+Z 撤销）`);
  }

  // ---- Direct Canvas Batch Commands (modify_canvas: Immediate Execution + Instant Undo) ----
  const modifyUndoRegistry = new Map();

  function parseChineseOrArabicNumber(raw) {
    const s = String(raw || "").trim();
    if (!s) return NaN;
    if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
    const digits = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    if (s === "十") return 10;
    if (s.includes("十")) {
      const [tens, ones] = s.split("十");
      const t = tens ? (digits[tens] ?? NaN) : 1;
      const o = ones ? (digits[ones] ?? NaN) : 0;
      return Number.isFinite(t) && Number.isFinite(o) ? t * 10 + o : NaN;
    }
    return digits[s] ?? NaN;
  }

  function resolveModifyTargets(op, fallbackSourceIds = []) {
    if (!active) return [];
    const all = active.notes || [];
    const scope = String(op?.scope || "").toLowerCase();
    if (Array.isArray(op?.noteIds) && op.noteIds.length) {
      const idSet = new Set(op.noteIds);
      const exact = all.filter(n => idSet.has(n.id));
      if (exact.length) return exact;
    }
    if (scope === "group" || op?.groupId || op?.groupTitle) {
      const g = (active.groups || []).find(item =>
        (op.groupId && item.id === op.groupId)
        || (op.groupTitle && String(item.title || "").trim().includes(String(op.groupTitle).trim()))
      );
      if (g) {
        return all.filter(n => {
          const nw = n._renderedWidth || n.width || 240;
          const nh = n._renderedHeight || (n.contentHeight || 120) + 40;
          const cx = n.x + nw / 2, cy = n.y + nh / 2;
          return cx >= g.x && cx <= g.x + g.w && cy >= g.y && cy <= g.y + g.h;
        });
      }
    }
    if (scope === "selected") {
      const selIds = fallbackSourceIds.length ? fallbackSourceIds : (window.PaperControls?.getSelectedIds?.() || []);
      if (selIds.length) {
        const set = new Set(selIds);
        return all.filter(n => set.has(n.id));
      }
      return [];
    }
    if (scope === "all") return all.slice();
    const selIds = fallbackSourceIds.length ? fallbackSourceIds : (window.PaperControls?.getSelectedIds?.() || []);
    return selIds.length ? all.filter(n => selIds.includes(n.id)) : all.slice();
  }

  function executeModifyCanvas(action, fallbackSourceIds = []) {
    if (!active || !action || !Array.isArray(action.operations) || !action.operations.length) return false;
    finishInlinePaper();
    finishTextEditing();

    const beforeSnapshot = typeof serializeUndoSnapshot === "function" ? serializeUndoSnapshot() : null;
    checkpoint();

    const details = [];
    let totalChanged = 0;

    for (const op of action.operations) {
      if (!op || typeof op !== "object") continue;
      if (op.op === "font_size") {
        const targets = resolveModifyTargets(op, fallbackSourceIds);
        if (!targets.length) continue;
        const delta = Number(op.delta);
        const absSize = op.size !== null && op.size !== undefined && op.size !== "" ? Number(op.size) : NaN;
        let sampleBefore = null, sampleAfter = null;
        for (const note of targets) {
          normalizePaperNote(note);
          const curStyle = typeof paperBodyStyle === "function" ? paperBodyStyle(note) : textStyle(note.textStyle);
          const nextSize = Number.isFinite(absSize)
            ? clamp(Math.round(absSize), 8, 96)
            : clamp(Math.round(curStyle.fontSize + (Number.isFinite(delta) ? delta : 0)), 8, 96);
          if (sampleBefore === null) { sampleBefore = curStyle.fontSize; sampleAfter = nextSize; }
          note.textStyle = { ...curStyle, fontSize: nextSize };
          for (const item of note.contents || []) {
            if (item.kind !== "text") continue;
            const itemBase = textStyle(item);
            const itemNext = Number.isFinite(absSize)
              ? clamp(Math.round(absSize), 8, 96)
              : clamp(Math.round(itemBase.fontSize + (Number.isFinite(delta) ? delta : 0)), 8, 96);
            item.fontSize = itemNext;
            delete item._hMeasuredKey;
            item.h = textHeight(item.text, item.w, item, true);
          }
          delete note._renderedWidth;
          delete note._renderedHeight;
          normalizePaperNote(note);
        }
        totalChanged += targets.length;
        const scopeText = op.scope === "all" ? "全部" : op.scope === "group" && op.groupTitle ? `分组「${op.groupTitle}」内` : "选中";
        if (Number.isFinite(absSize)) {
          details.push(`已将${scopeText} ${targets.length} 张纸片字号统一设为 ${clamp(Math.round(absSize), 8, 96)}px`);
        } else if (Number.isFinite(delta)) {
          const verb = delta >= 0 ? `增加 ${delta}px` : `减小 ${Math.abs(delta)}px`;
          const rangeHint = sampleBefore !== null && sampleAfter !== null ? `（如 ${sampleBefore}px → ${sampleAfter}px）` : "";
          details.push(`已将${scopeText} ${targets.length} 张纸片字号${verb}${rangeHint}`);
        }
      } else if (op.op === "font_family") {
        const familyKey = Object.hasOwn(textFonts, op.fontFamily) ? op.fontFamily : "";
        const targets = resolveModifyTargets(op, fallbackSourceIds);
        if (!familyKey || !targets.length) continue;
        for (const note of targets) {
          normalizePaperNote(note);
          const curStyle = typeof paperBodyStyle === "function" ? paperBodyStyle(note) : textStyle(note.textStyle);
          note.textStyle = { ...curStyle, fontFamily: familyKey };
          for (const item of note.contents || []) {
            if (item.kind !== "text") continue;
            item.fontFamily = familyKey;
            delete item._hMeasuredKey;
            item.h = textHeight(item.text, item.w, item, true);
          }
          delete note._renderedWidth;
          delete note._renderedHeight;
          normalizePaperNote(note);
        }
        totalChanged += targets.length;
        details.push(`已将 ${targets.length} 张纸片字体切换为「${textFonts[familyKey].label}」`);
      } else if (op.op === "note_width") {
        const targets = resolveModifyTargets(op, fallbackSourceIds);
        if (!targets.length) continue;
        const delta = Number(op.delta);
        const absW = op.width !== null && op.width !== undefined && op.width !== "" ? Number(op.width) : NaN;
        for (const note of targets) {
          normalizePaperNote(note);
          const nextOuterW = Number.isFinite(absW)
            ? clamp(Math.round(absW), 140, 1200)
            : clamp(Math.round((note.width || 300) + (Number.isFinite(delta) ? delta : 0)), 140, 1200);
          const innerW = Math.max(80, nextOuterW - 40);
          for (const item of note.contents || []) {
            if (item.kind !== "text") continue;
            item.w = innerW;
            delete item._hMeasuredKey;
            item.h = textHeight(item.text, item.w, item, true);
          }
          note.width = nextOuterW;
          delete note._renderedWidth;
          delete note._renderedHeight;
          normalizePaperNote(note);
        }
        totalChanged += targets.length;
        details.push(Number.isFinite(absW)
          ? `已将 ${targets.length} 张纸片宽度设为 ${clamp(Math.round(absW), 140, 1200)}px`
          : `已将 ${targets.length} 张纸片宽度调整 ${delta >= 0 ? "+" : ""}${delta}px`);
      } else if (op.op === "align") {
        const targets = resolveModifyTargets(op, fallbackSourceIds);
        const validModes = ["left", "right", "center-x", "top", "bottom", "center-y", "distribute-x", "distribute-y"];
        if (targets.length >= 2 && validModes.includes(op.mode) && typeof alignSelectedPapers === "function") {
          window.PaperControls?.selectMany?.(targets.map(n => n.id));
          alignSelectedPapers(op.mode);
          totalChanged += targets.length;
          const modeLabel = { left: "左对齐", right: "右对齐", "center-x": "水平居中", top: "顶对齐", bottom: "底对齐", "center-y": "垂直居中", "distribute-x": "水平等距分布", "distribute-y": "垂直等距分布" }[op.mode];
          details.push(`已对 ${targets.length} 张纸片执行「${modeLabel}」`);
        }
      } else if (op.op === "group_notes") {
        const targets = resolveModifyTargets(op, fallbackSourceIds);
        if (targets.length && window.PaperGroups?.createFromSelection) {
          window.PaperControls?.selectMany?.(targets.map(n => n.id));
          const createdGroup = window.PaperGroups.createFromSelection();
          if (createdGroup && op.title) {
            createdGroup.title = String(op.title).trim().slice(0, 40);
          }
          totalChanged += targets.length;
          details.push(`已将 ${targets.length} 张纸片打组${op.title ? `「${op.title}」` : ""}`);
        }
      } else if (op.op === "rename_links") {
        const fromLabel = String(op.fromLabel || "").trim();
        const toLabel = String(op.toLabel || "").trim();
        if (!toLabel) continue;
        let hit = 0;
        for (const link of active.connections || []) {
          const cur = String(link.text || "").trim();
          if (!fromLabel || cur === fromLabel) {
            link.text = toLabel;
            hit++;
          }
        }
        if (hit > 0) {
          totalChanged += hit;
          details.push(fromLabel ? `已将 ${hit} 条「${fromLabel}」连线改为「${toLabel}」` : `已将 ${hit} 条连线统一改为「${toLabel}」`);
        }
      }
    }

    if (!details.length) {
      action.applied = false;
      action.appliedSummary = "当前画布没有找到符合条件的纸片或连线";
      return false;
    }

    if (beforeSnapshot) modifyUndoRegistry.set(action.id, { boardId: active.id, snapshot: beforeSnapshot });
    action.applied = true;
    action.reverted = false;
    action.details = details;
    action.appliedSummary = details.join("；");
    updateEditor();
    queuePaperPaint();
    render();
    showToast?.(`${action.appliedSummary}（可随时 Ctrl+Z 撤销）`);
    return true;
  }

  function revertModifyCanvas(action) {
    if (!active || !action) return false;
    const saved = modifyUndoRegistry.get(action.id);
    if (!saved || saved.boardId !== active.id || typeof parseUndoSnapshot !== "function") {
      if (typeof undoCanvas === "function") { undoCanvas(false); action.applied = false; action.reverted = true; render(); return true; }
      return false;
    }
    finishInlinePaper();
    finishTextEditing();
    checkpoint();
    Object.assign(active, parseUndoSnapshot(saved.snapshot));
    if (typeof ensureBoardDrafts === "function") ensureBoardDrafts(active, true);
    action.applied = false;
    action.reverted = true;
    updateEditor();
    queuePaperPaint();
    render();
    showToast?.("已撤销本次 AI 批量画布修改");
    return true;
  }

  function tryParseDirectCanvasCommand(rawText, ctx) {
    const s = String(rawText || "").trim();
    if (!s || !active) return null;
    // Skip if user is clearly asking for creative writing/discussion alongside formatting (let DeepSeek handle compound requests when live)
    if (/写一段|润色|续写|构思|分析|剧情|故事|大纲|角色|场景/.test(s) && resolveChannel().live) return null;

    const ops = [];
    const wantsAll = /所有|全部|整个画布|全画布|每张|每一张|全都/.test(s);
    const wantsSelected = /选中|这些|这几张|当前这|@/.test(s) || (!wantsAll && ctx.mentionedIds.length > 0);
    let scope = wantsAll ? "all" : wantsSelected ? "selected" : "all";
    let groupTitle = "";
    for (const g of active.groups || []) {
      const gt = String(g.title || "").trim();
      if (gt && s.includes(gt)) { scope = "group"; groupTitle = gt; break; }
    }

    // 1. Font size delta: "字号增加10", "字号+10", "字体加大6", "字号减小4", "字号-5"
    const deltaInc = s.match(/(?:字号|字体大小|字体|文字)[^0-9一二两三四五六七八九十+-]{0,6}(?:增加|加大|增大|调大|放大|加|\+)\s*([0-9]+|[一二两三四五六七八九十]+)/);
    const deltaDec = s.match(/(?:字号|字体大小|字体|文字)[^0-9一二两三四五六七八九十+-]{0,6}(?:减少|减小|缩小|调小|减|-)\s*([0-9]+|[一二两三四五六七八九十]+)/);
    const absSize = s.match(/(?:字号|字体大小)[^0-9一二两三四五六七八九十]{0,6}(?:设为|改为|改成|调成|调为|统一为|统一成|变成|为)\s*([0-9]+|[一二两三四五六七八九十]+)/);
    if (deltaInc) {
      const n = parseChineseOrArabicNumber(deltaInc[1]);
      if (Number.isFinite(n) && n > 0 && n <= 80) ops.push({ op: "font_size", scope, groupTitle, delta: n });
    } else if (deltaDec) {
      const n = parseChineseOrArabicNumber(deltaDec[1]);
      if (Number.isFinite(n) && n > 0 && n <= 80) ops.push({ op: "font_size", scope, groupTitle, delta: -n });
    } else if (absSize) {
      const n = parseChineseOrArabicNumber(absSize[1]);
      if (Number.isFinite(n) && n >= 8 && n <= 96) ops.push({ op: "font_size", scope, groupTitle, size: n });
    }

    // 2. Font family: "换成楷体 / 改为黑体 / 统一为宋体 / 等宽"
    const fontMatch = s.match(/(?:换|改|设|调|统一|变成).{0,6}(宋体|黑体|楷体|等宽)/);
    if (fontMatch) {
      const map = { 宋体: "serif", 黑体: "sans", 楷体: "kai", 等宽: "mono" };
      ops.push({ op: "font_family", scope, groupTitle, fontFamily: map[fontMatch[1]] });
    }

    // 3. Note width: "宽度设为360 / 宽度增加50 / 宽度减小40"
    const wInc = s.match(/宽度.{0,4}(?:增加|加大|加|\+)\s*(\d+)/);
    const wDec = s.match(/宽度.{0,4}(?:减少|减小|减|-)\s*(\d+)/);
    const wAbs = s.match(/宽度.{0,4}(?:设为|改为|改成|调成|统一为)\s*(\d+)/);
    if (wInc) ops.push({ op: "note_width", scope, groupTitle, delta: Number(wInc[1]) });
    else if (wDec) ops.push({ op: "note_width", scope, groupTitle, delta: -Number(wDec[1]) });
    else if (wAbs) ops.push({ op: "note_width", scope, groupTitle, width: Number(wAbs[1]) });

    // 4. Alignment / distribution
    const alignPairs = [
      [/左对齐/, "left"], [/右对齐/, "right"], [/水平居中/, "center-x"],
      [/顶对齐|顶部对齐|上对齐/, "top"], [/底对齐|底部对齐|下对齐/, "bottom"], [/垂直居中/, "center-y"],
      [/水平等距|横向等距|水平分布/, "distribute-x"], [/垂直等距|纵向等距|垂直分布/, "distribute-y"],
    ];
    for (const [re, mode] of alignPairs) {
      if (re.test(s)) { ops.push({ op: "align", scope: wantsAll ? "all" : "selected", groupTitle, mode }); break; }
    }

    // 5. Rename links: 把连线/关系「A」改成「B」
    const linkMatch = s.match(/(?:连线|关系).{0,6}[「“"']([^」”"']+)[」”"']\s*(?:改为|改成|换成|替换为)\s*[「“"']([^」”"']+)[」”"']/);
    if (linkMatch) {
      ops.push({ op: "rename_links", fromLabel: linkMatch[1].trim(), toLabel: linkMatch[2].trim() });
    }

    // 6. Group notes
    if (/(?:打组|打个组|打成一个组|建组)/.test(s) && !/取消/.test(s)) {
      const nameMatch = s.match(/(?:叫|名为|命名为?)\s*[「“"']?([^」”"'，。！？\s]{1,24})[」”"']?/);
      ops.push({ op: "group_notes", scope: wantsAll ? "all" : "selected", title: nameMatch ? nameMatch[1] : "" });
    }

    if (!ops.length) return null;
    return {
      id: createId(),
      type: "modify_canvas",
      title: "直接执行画布批量修改",
      operations: ops,
      applied: false,
      reverted: false,
      details: [],
    };
  }

  async function runConnectionTest({ apiKey, customBaseUrl, model, effort } = {}) {
    const cfg = loadLocalConfig();
    const draftKey = apiKey !== undefined ? String(apiKey || "").trim() : cfg.userKey;
    const draftEp = customBaseUrl !== undefined ? String(customBaseUrl || "").trim() : cfg.customBaseUrl;
    const draftModel = String(model || cfg.model || BUILTIN_DEFAULT_MODEL).trim();
    const draftEffort = normalizeEffort(effort || cfg.agentEffort, BUILTIN_AGENT_EFFORT);
    let endpoint = "";
    let keyToUse = "";
    if (draftKey) {
      endpoint = normalizeChatEndpoint(draftEp);
      keyToUse = draftKey;
    } else if (String(BUILTIN_PROXY_URL || "").trim()) {
      endpoint = String(BUILTIN_PROXY_URL).trim();
    } else if (String(BUILTIN_DEMO_KEY || "").trim()) {
      endpoint = DEFAULT_DEEPSEEK_ENDPOINT;
      keyToUse = String(BUILTIN_DEMO_KEY).trim();
    } else {
      throw new Error("请先粘贴一把 DeepSeek API Key 再测试。");
    }
    const t0 = performance.now();
    const headers = { "Content-Type": "application/json" };
    if (keyToUse) headers.Authorization = `Bearer ${keyToUse}`;
    const { resp, usedModel } = await fetchDeepSeekWithFallback(endpoint, headers, {
      model: draftModel,
      effort: draftEffort,
      messages: [{ role: "user", content: "请只回复：连接成功" }],
      stream: false,
      temperature: 0.3,
    });
    if (!resp.ok) {
      const detail = await readApiError(resp, !draftKey);
      throw new Error(detail);
    }
    const json = await resp.json();
    const reply = json?.choices?.[0]?.message?.content?.trim() || "OK";
    const ms = Math.round(performance.now() - t0);
    if (draftKey) refreshRemoteModels({ customBaseUrl: draftEp, apiKey: draftKey }).catch(() => {});
    return { ms, usedModel, effort: draftEffort, reply };
  }

  // ---- Render Settings Panel ----
  function renderSettingsPane() {
    settingsPane.replaceChildren();
    const cfg = loadLocalConfig();
    const ch = resolveChannel("agent");

    const head = make("div", "agent-section-label");
    head.append(
      make("span", "", "DeepSeek 模型与密钥设置"),
      button("返回对话", () => { settingsOpen = false; render(); }, "agent-mini-btn")
    );
    settingsPane.append(head);

    const statusCard = make("div", "agent-settings-card");
    const statusRow = make("div", "agent-settings-status");
    const dot = make("span", `agent-status-dot${ch.live ? " is-live" : ""}`);
    const statusText = make("span", "", ch.mode === "user"
      ? `已连接 DeepSeek · 当前写作助手：${ch.shortLabel}`
      : ch.live
        ? "当前使用：内置体验通道（无需配置，密钥隐藏不可见）"
        : "尚未连接真 AI：在下方粘贴 DeepSeek API Key 即可立即启用");
    statusRow.append(dot, statusText);
    statusCard.append(statusRow);
    settingsPane.append(statusCard);

    const formCard = make("div", "agent-settings-card");

    const buildModelSelect = (selectId, currentVal) => {
      const sel = make("select");
      sel.id = selectId;
      for (const m of listSelectableModels(cfg)) {
        const opt = make("option", "", m.badge ? `${m.name} [${m.badge}] — ${m.desc}` : `${m.name} — ${m.desc}`);
        opt.value = m.id;
        sel.append(opt);
      }
      sel.value = currentVal;
      return sel;
    };
    const buildEffortSelect = (selectId, currentVal) => {
      const sel = make("select");
      sel.id = selectId;
      for (const ef of REASONING_EFFORTS) {
        const opt = make("option", "", `${ef.label} · ${ef.cn}（${ef.desc}）`);
        opt.value = ef.id;
        sel.append(opt);
      }
      sel.value = currentVal;
      return sel;
    };

    const modelField = make("div", "agent-settings-field");
    const modelLabel = make("label", "", "写作助手 · 模型");
    modelLabel.htmlFor = "agent-cfg-model";
    const modelSel = buildModelSelect("agent-cfg-model", cfg.model);
    modelField.append(modelLabel, modelSel);

    const effortField = make("div", "agent-settings-field");
    const effortLabel = make("label", "", "写作助手 · 推理等级");
    effortLabel.htmlFor = "agent-cfg-effort";
    const effortSel = buildEffortSelect("agent-cfg-effort", cfg.agentEffort);
    effortField.append(effortLabel, effortSel);

    const exportField = make("div", "agent-settings-field");
    const exportLabel = make("label", "", "导出页 AI 修改 · 独立模型与推理等级");
    const exportGrid = make("div", "agent-key-row");
    const expModelSel = buildModelSelect("agent-cfg-export-model", cfg.exportModel);
    const expEffortSel = buildEffortSelect("agent-cfg-export-effort", cfg.exportEffort);
    exportGrid.append(expModelSel, expEffortSel);
    exportField.append(exportLabel, exportGrid);

    const syncEffortDisabling = () => {
      effortSel.disabled = !modelSupportsEffort(modelSel.value);
      expEffortSel.disabled = !modelSupportsEffort(expModelSel.value);
    };
    modelSel.addEventListener("change", syncEffortDisabling);
    expModelSel.addEventListener("change", syncEffortDisabling);
    syncEffortDisabling();

    const keyField = make("div", "agent-settings-field");
    const keyId = "agent-cfg-key";
    const keyLabel = make("label", "", "DeepSeek API Key（全局同步，只存在本机）");
    keyLabel.htmlFor = keyId;
    const keyRow = make("div", "agent-key-row");
    const keyInput = make("input");
    keyInput.id = keyId;
    keyInput.type = "password";
    keyInput.autocomplete = "off";
    keyInput.spellcheck = false;
    keyInput.placeholder = cfg.userKey
      ? `已保存密钥（${cfg.userKey.slice(0, 4)}••••${cfg.userKey.slice(-4)} · 留空保持不变，粘贴新 Key 覆盖）`
      : ch.mode.startsWith("builtin")
        ? "留空则继续使用内置体验通道；填 sk-... 可切到你自己的 Key"
        : "粘贴你的 DeepSeek Key（sk-...）";
    keyInput.value = "";
    const toggleEye = button("显示", () => {
      const showing = keyInput.type === "text";
      keyInput.type = showing ? "password" : "text";
      toggleEye.textContent = showing ? "显示" : "隐藏";
    }, "agent-mini-btn");
    toggleEye.type = "button";
    keyRow.append(keyInput, toggleEye);
    const keyHint = make("p", "agent-settings-hint", "Key 仅保存在当前设备本地，绝不会写入备份文件或画布数据。可在 platform.deepseek.com 创建。");
    keyField.append(keyLabel, keyRow, keyHint);

    const adv = make("details", "agent-settings-advanced");
    adv.append(make("summary", "", "高级选项：自定义模型 ID 与兼容接口地址"));
    const customModelField = make("div", "agent-settings-field");
    customModelField.style.marginTop = "8px";
    const customModelInput = make("input");
    customModelInput.type = "text";
    customModelInput.placeholder = "可选：手动指定模型 ID（留空使用上方下拉所选）";
    customModelField.append(customModelInput);
    const epField = make("div", "agent-settings-field");
    const epInput = make("input");
    epInput.type = "url";
    epInput.placeholder = DEFAULT_DEEPSEEK_ENDPOINT;
    epInput.value = cfg.customBaseUrl;
    epField.append(epInput);
    adv.append(customModelField, epField);

    const testOut = make("div", "agent-settings-test");
    testOut.hidden = true;

    const actions = make("div", "agent-settings-actions");
    const saveBtn = button("保存设置", () => {
      const customId = customModelInput.value.trim();
      const typedKey = keyInput.value.trim();
      const patch = {
        model: customId || modelSel.value,
        agentEffort: effortSel.value,
        exportModel: expModelSel.value,
        exportEffort: expEffortSel.value,
        customBaseUrl: epInput.value.trim(),
      };
      if (typedKey) patch.userKey = typedKey;
      window.AgentPanel.saveApiConfig(patch);
      if (typedKey) refreshRemoteModels({ customBaseUrl: epInput.value.trim(), apiKey: typedKey }).catch(() => {});
      settingsOpen = false;
      render();
      showToast?.("DeepSeek 模型与密钥设置已保存");
    }, "agent-mini-btn primary");
    saveBtn.type = "button";

    const testBtn = button("测试连接", async () => {
      testBtn.disabled = true;
      testOut.hidden = false;
      testOut.className = "agent-settings-test";
      testOut.textContent = "正在连接 DeepSeek 测试…";
      try {
        const chosenModel = customModelInput.value.trim() || modelSel.value;
        const typedKey = keyInput.value.trim();
        const res = await runConnectionTest({
          apiKey: typedKey || undefined,
          customBaseUrl: epInput.value.trim(),
          model: chosenModel,
          effort: effortSel.value,
        });
        testOut.className = "agent-settings-test is-ok";
        testOut.textContent = `连接成功（${res.ms}ms · ${res.usedModel} · 推理 ${getEffortMeta(res.effort).label}）：${res.reply}`;
      } catch (err) {
        testOut.className = "agent-settings-test is-error";
        testOut.textContent = err?.message || "连接失败，请检查网络或 Key";
      } finally {
        testBtn.disabled = false;
      }
    }, "agent-mini-btn");
    testBtn.type = "button";

    actions.append(saveBtn, testBtn);
    if (cfg.userKey || cfg.customBaseUrl) {
      const clearBtn = button("清除本地 Key", () => {
        window.AgentPanel.saveApiConfig({ userKey: "", customBaseUrl: "" });
        render();
        showToast?.("已清除本机保存的 API Key");
      }, "agent-mini-btn");
      clearBtn.type = "button";
      actions.append(clearBtn);
    }

    formCard.append(modelField, effortField, exportField, keyField, adv, actions, testOut);
    settingsPane.append(formCard);
  }

  // ---- Answer & Advice Separated Card Renderers ----
  function renderAnswerCard(message) {
    const ans = message.answer;
    if (!ans?.text) return null;
    const card = make("section", "agent-answer-card");
    const sourceIds = Array.isArray(message.sourceNoteIds) ? message.sourceNoteIds : [];
    const primarySource = sourceIds.length ? active.notes.find(n => n.id === sourceIds[0]) : null;
    const hasLinkSource = sourceIds.some(id => active.notes.some(n => n.id === id));

    const head = make("div", "agent-answer-head");
    const titleWrap = make("div", "agent-answer-title");
    titleWrap.append(make("span", "agent-answer-badge", "回答内容"));
    if (ans.title) titleWrap.append(make("span", "", ans.title));
    head.append(titleWrap);
    const styleNote = formatStylePill(primarySource);
    if (styleNote) head.append(make("span", "agent-answer-meta", styleNote));
    card.append(head);

    card.append(make("div", "agent-answer-body", ans.text));

    const foot = make("div", "agent-answer-footer");
    const alreadyPlaced = ans.placedNoteId && active.notes.some(n => n.id === ans.placedNoteId);
    const putBtn = button("", () => putAnswerToCanvas(message), `agent-put-canvas-btn${alreadyPlaced ? " is-done" : ""}`, "agent-canvas-link");
    putBtn.type = "button";
    putBtn.dataset.agentAction = "put-answer-paper";
    putBtn.append(make("span", "", alreadyPlaced
      ? (hasLinkSource ? "✓ 已放回画布并连接原版（点击可再生成一份）" : "✓ 已放到画布（点击可再生成一份）")
      : (hasLinkSource ? `放回画布成为新纸片并连接原版${ans.relation ? `（${ans.relation}）` : ""}` : "放回画布成为新纸片")));

    const copyBtn = button("复制", () => copyText(ans.text, copyBtn), "agent-mini-btn");
    copyBtn.type = "button";
    foot.append(putBtn, copyBtn);
    card.append(foot);
    return card;
  }

  function renderAdviceCard(message) {
    const adv = message.advice;
    if (!adv?.text) return null;
    const card = make("section", "agent-advice-card");
    const head = make("div", "agent-advice-head");
    head.append(
      make("span", "agent-advice-title", "给你的建议 · 待你回答"),
      make("span", "agent-advice-sub", "不进入纸片正文")
    );
    card.append(head);
    card.append(make("div", "agent-advice-body", adv.text));

    if (Array.isArray(adv.questions) && adv.questions.length) {
      const qWrap = make("div", "agent-advice-questions");
      for (const q of adv.questions) {
        const qBtn = button(`回复：${q}`, () => {
          input.value = `关于「${q}」：`;
          boardData().draft = input.value;
          syncSendButton();
          input.focus({ preventScroll: true });
          input.setSelectionRange(input.value.length, input.value.length);
        }, "agent-advice-qbtn");
        qBtn.type = "button";
        qWrap.append(qBtn);
      }
      card.append(qWrap);
    } else {
      const foot = make("div", "agent-advice-foot");
      const replyBtn = button("回答这些建议", () => {
        input.focus({ preventScroll: true });
      }, "agent-mini-btn");
      replyBtn.type = "button";
      foot.append(replyBtn);
      card.append(foot);
    }
    return card;
  }

  // ---- Action Card Renderer ----
  function renderActionCard(action, sourceNoteIds = []) {
    const card = make("section", "agent-action-card");
    card.dataset.agentActionType = action.type;
    const head = make("div", "agent-action-head");
    const typeLabels = {
      modify_canvas: "画布执行",
      create_notes: "发散纸片",
      extract_entities: "实体拆分",
      create_draft_version: "文稿剪辑",
      replace_note: "润色替换",
    };
    const titleEl = make("div", "agent-action-title", action.title || typeLabels[action.type] || "画布操作");
    const tag = make("span", "agent-action-tag", action.type === "modify_canvas" ? (action.applied ? "已直接执行" : (action.reverted ? "已撤销" : "待执行")) : (typeLabels[action.type] || "动作"));
    head.append(titleEl, tag);
    card.append(head);

    if (action.type === "modify_canvas") {
      if (Array.isArray(action.details) && action.details.length) {
        const list = make("div", "agent-action-list");
        for (const d of action.details) {
          list.append(make("div", "agent-action-item", d));
        }
        card.append(list);
      } else if (action.appliedSummary) {
        card.append(make("p", "agent-settings-hint", action.appliedSummary));
      }
      const foot = make("div", "agent-action-foot");
      if (action.applied) {
        foot.append(make("span", "agent-action-done", "✓ 已生效（支持 Ctrl+Z）"));
        const undoBtn = button("撤销此操作", () => revertModifyCanvas(action), "agent-mini-btn");
        undoBtn.type = "button";
        foot.append(undoBtn);
      } else {
        const reapplyBtn = button(action.reverted ? "重新应用" : "立即执行", () => executeModifyCanvas(action, sourceNoteIds), "agent-mini-btn primary");
        reapplyBtn.type = "button";
        foot.append(reapplyBtn);
      }
      card.append(foot);
      return card;
    }

    if (action.type === "create_notes" && Array.isArray(action.notes)) {
      const list = make("div", "agent-action-list");
      for (const n of action.notes.slice(0, 8)) {
        const row = make("div", "agent-action-item");
        if (n.title) row.append(make("strong", "", n.title));
        const excerpt = String(n.body || "").trim();
        row.append(document.createTextNode(excerpt.length > 90 ? `${excerpt.slice(0, 90)}…` : excerpt));
        list.append(row);
      }
      card.append(list);

      const foot = make("div", "agent-action-foot");
      if (action.applied && action.appliedSummary) {
        foot.append(make("span", "agent-action-done", `✓ ${action.appliedSummary}`));
        if (Array.isArray(action.createdNoteIds) && action.createdNoteIds.some(id => active.notes.some(n => n.id === id))) {
          const locateBtn = button("定位查看", () => focusNotesOnCanvas(action.createdNoteIds), "agent-mini-btn");
          locateBtn.type = "button";
          const undoBtn = button("撤回", () => revertCreatedAction(action), "agent-mini-btn");
          undoBtn.type = "button";
          foot.append(locateBtn, undoBtn);
        }
      }
      const runBtn = button(action.applied ? "再次生成" : `生成 ${action.notes.length} 张纸片并连线`, () => executeCreateNotes(action, sourceNoteIds, { autoFocus: true }), `agent-mini-btn${action.applied ? "" : " primary"}`);
      runBtn.type = "button";
      foot.append(runBtn);
      card.append(foot);
    } else if (action.type === "extract_entities" && Array.isArray(action.entities)) {
      const chips = make("div", "agent-action-chips");
      for (const ent of action.entities) {
        const kind = (typeof normalizeEntityKind === "function" && normalizeEntityKind(ent.kind)) || "character";
        const chip = make("span", "agent-entity-chip");
        chip.dataset.entityKind = kind;
        chip.append(
          make("small", "", entityKinds?.[kind]?.label || "设定"),
          make("strong", "", ent.name || "未命名")
        );
        if (ent.summary) chip.title = ent.summary;
        chips.append(chip);
      }
      card.append(chips);

      const foot = make("div", "agent-action-foot");
      if (action.applied && action.appliedSummary) {
        foot.append(make("span", "agent-action-done", `✓ ${action.appliedSummary}`));
      }
      const toCanvasBtn = button(action.applied ? "已生成实体纸片" : "生成实体纸片并连线", () => executeExtractEntitiesToCanvas(action, sourceNoteIds), "agent-mini-btn primary");
      toCanvasBtn.type = "button";
      toCanvasBtn.disabled = !!action.applied;
      const toAssetsBtn = button(action.appliedAssets ? "已收入资产库" : "同步收入资产库", () => executeSaveEntitiesToAssets(action), "agent-mini-btn");
      toAssetsBtn.type = "button";
      toAssetsBtn.disabled = !!action.appliedAssets;
      foot.append(toCanvasBtn, toAssetsBtn);
      card.append(foot);
    } else if (action.type === "create_draft_version") {
      if (action.reason) {
        const r = make("p", "agent-settings-hint", action.reason);
        r.style.marginBottom = "8px";
        card.append(r);
      }
      const list = make("div", "agent-action-list");
      (action.noteIds || []).forEach((id, idx) => {
        const found = resolveNoteByIdOrTitle(id, id);
        const row = make("div", "agent-action-item");
        row.append(make("strong", "", `${idx + 1}.`), document.createTextNode(found ? noteDisplayLabel(found) : id));
        list.append(row);
      });
      card.append(list);

      const foot = make("div", "agent-action-foot");
      if (action.applied && action.appliedSummary) {
        foot.append(make("span", "agent-action-done", `✓ ${action.appliedSummary}`));
      }
      const btn = button(action.applied ? "已新建版本" : `新建文稿版本「${action.name || "AI 剪辑版"}」`, () => executeCreateDraftVersion(action), "agent-mini-btn primary");
      btn.type = "button";
      btn.disabled = !!action.applied;
      foot.append(btn);
      card.append(foot);
    } else if (action.type === "replace_note") {
      const target = resolveNoteByIdOrTitle(action.noteId, action.noteTitle);
      if (target || action.noteTitle) {
        const hint = make("p", "agent-settings-hint", `目标纸片：${target ? noteDisplayLabel(target) : action.noteTitle}`);
        hint.style.marginBottom = "6px";
        card.append(hint);
      }
      card.append(make("div", "agent-action-diff", action.newText || ""));
      const foot = make("div", "agent-action-foot");
      if (action.applied && action.appliedSummary) {
        foot.append(make("span", "agent-action-done", `✓ ${action.appliedSummary}`));
      }
      const copyBtn = button("另存为新纸片并连线", () => executeReplaceNote(action, true, sourceNoteIds), "agent-mini-btn");
      copyBtn.type = "button";
      const applyBtn = button(action.applied ? "已应用" : "替换原纸片", () => executeReplaceNote(action, false, sourceNoteIds), "agent-mini-btn primary");
      applyBtn.type = "button";
      applyBtn.disabled = !target;
      foot.append(copyBtn, applyBtn);
      card.append(foot);
    }
    return card;
  }

  function inferTaskFromText(text) {
    const s = String(text || "");
    if (/润色|改写|修辞|语句|文笔|精简/.test(s)) return "polish";
    if (/角色|道具|场景|资产|实体|人物|拆分/.test(s)) return "assets";
    if (/情节|大纲|梳理|剪辑|节奏|冲突|顺序|重排/.test(s)) return "outline";
    return "inspire";
  }

  function renderReference() {
    renderMentionsBar();
    const ctx = references();
    const names = { selected: "已 @ 选中纸片", manuscript: "文稿", canvas: "画布内容", none: "不引用" };
    const extra = [];
    if (ctx.connections.length) extra.push(`${ctx.connections.length} 连线`);
    if (ctx.matchedAssets.length) extra.push(`${ctx.matchedAssets.length} 资产`);
    if (ctx.refs.some(item => item.ink || item.hasImage)) extra.push("含图/手写");
    reference.textContent = ctx.refs.length
      ? `${names[ctx.kind]} · ${ctx.refs.length}${extra.length ? ` · ${extra.join(" · ")}` : ""}`
      : ctx.kind === "selected" ? "在画布选中纸片，或在输入框输入 @ 引用纸片"
      : ctx.kind === "manuscript" ? "文稿中还没有内容"
      : ctx.kind === "none" ? "这次只聊输入的想法"
      : "可以先写下一点想法";
    reference.title = ctx.refs.map(item => item.title).join("、");
  }

  function syncSendButton() {
    const isStreaming = !!activeStream && activeStream.board === active;
    send.classList.toggle("is-stop", isStreaming);
    send.replaceChildren(icon(isStreaming ? "agent-stop" : "agent-send"));
    send.title = isStreaming ? "停止生成" : "发送消息";
    send.setAttribute("aria-label", send.title);
    send.type = isStreaming ? "button" : "submit";
    send.disabled = isStreaming ? false : !input.value.trim();
  }

  function render() {
    if (!active || $("editor").hidden) return;
    const data = boardData(), thread = threadFor();
    const ch = resolveChannel();

    if (renderedBoard !== active || renderedThread !== thread) {
      if (renderedBoard !== active) {
        manualMentionIds = [];
        dismissedSelectionIds.clear();
        closeMentionPicker();
      }
      input.value = data.draft || "";
      input.style.height = "";
      const savedTask = thread?.task || data.task;
      if (tasks[savedTask]) task = savedTask;
      renderedBoard = active;
      renderedThread = thread;
    }

    headingDot.classList.toggle("is-live", ch.live);
    agentModelPicker.refresh();
    notice.textContent = ch.note;
    welcomeCta.hidden = ch.live;

    scope.value = data.scope;
    syncSendButton();

    history.setAttribute("aria-expanded", String(historyOpen));
    historyList.hidden = !historyOpen;
    settingsBtn.setAttribute("aria-expanded", String(settingsOpen));
    settingsPane.hidden = !settingsOpen;

    historyList.replaceChildren();
    if (historyOpen) {
      historyList.append(make("p", "agent-section-label", "此画布的对话"));
      if (!data.threads.length) historyList.append(make("p", "agent-history-empty", "还没有对话，从一个想法开始吧。"));
      for (const t of [...data.threads].reverse()) {
        const row = button(t.title, () => {
          data.activeId = t.id;
          historyOpen = false;
          save();
          render();
          body.scrollTop = body.scrollHeight;
        }, "agent-history-item", "file-text");
        row.type = "button";
        row.setAttribute("aria-current", String(data.activeId === t.id));
        historyList.append(row);
      }
    }
    if (settingsOpen) {
      renderSettingsPane();
    }

    welcome.hidden = !!thread?.messages.length || historyOpen || settingsOpen;
    messages.hidden = historyOpen || settingsOpen || !thread?.messages.length;

    renderReference();
    messages.replaceChildren();

    for (const message of thread?.messages || []) {
      const row = make("article", `agent-message agent-message-${message.role}`);
      const labelText = message.role === "user"
        ? "你"
        : message.providerLabel || (message.isPreview ? "写作助手 · 交互示例" : "写作助手 · DeepSeek");
      row.append(make("p", "agent-message-label", labelText));

      if (message.role === "user" && Array.isArray(message.mentions) && message.mentions.length) {
        const mBar = make("div", "agent-user-mentions");
        for (const m of message.mentions) {
          mBar.append(make("span", "agent-user-mention-tag", `@${m.title}`));
        }
        row.append(mBar);
      }

      if (message.reasoning) {
        const det = make("details", "agent-reasoning");
        det.append(make("summary", "", message.streaming ? "深度思考中…" : "查看深度思考过程"));
        det.append(make("pre", "", message.reasoning));
        row.append(det);
      }

      if (message.streaming) {
        const live = parseStreamingPreview(message.rawText || message.text || "");
        if (live.structured) {
          if (live.answerText) {
            const ansLive = make("section", "agent-answer-card");
            const h = make("div", "agent-answer-head");
            h.append(make("div", "agent-answer-title", "回答内容 · 生成中"));
            ansLive.append(h, make("div", "agent-answer-body", live.answerText));
            row.append(ansLive);
          }
          if (live.adviceText) {
            const advLive = make("section", "agent-advice-card");
            const h = make("div", "agent-advice-head");
            h.append(make("span", "agent-advice-title", "给你的建议 · 待你回答"));
            advLive.append(h, make("div", "agent-advice-body", live.adviceText));
            row.append(advLive);
          }
        } else if (live.text) {
          row.append(make("p", "agent-message-text", live.text));
        }
        row.append(make("span", "agent-streaming-badge", live.buildingActions ? "正在整理画布操作方案…" : "正在写作…"));
      } else {
        if (message.text) row.append(make("p", "agent-message-text", message.text));
        if (message.answer?.text) {
          const ansCard = renderAnswerCard(message);
          if (ansCard) row.append(ansCard);
        }
        for (const action of message.actions || []) {
          row.append(renderActionCard(action, message.sourceNoteIds || []));
        }
        if (message.advice?.text) {
          const advCard = renderAdviceCard(message);
          if (advCard) row.append(advCard);
        }
      }

      if (message.error) {
        const errBox = make("div", "agent-message-error");
        errBox.append(make("span", "", message.error));
        if (message.suggestSettings) {
          const openBtn = button("打开 DeepSeek 设置填入 Key", () => openSettingsPane(), "agent-message-error-btn");
          openBtn.type = "button";
          errBox.append(openBtn);
        }
        row.append(errBox);
      }

      if (message.refs?.length && !(message.mentions?.length)) {
        row.append(make("small", "agent-message-reference", `引用 ${message.refs.length} 项内容`));
      }

      for (const output of message.outputs || []) {
        const card = make("section", "agent-result");
        card.append(make("h3", "", output.title), make("p", "", output.text));
        const actions = make("div", "agent-result-actions");
        const copy = iconButton("复制建议", "file-text", () => copyText(output.text, copy));
        copy.dataset.agentAction = "copy";
        const insert = iconButton("将建议放到画布", "plus", () => insertOutput(output));
        insert.dataset.agentAction = "insert";
        insert.disabled = active.items.some(item => item.id === output.insertedId);
        if (insert.disabled) insert.title = "已放到画布";
        actions.append(copy, insert);
        card.append(actions);
        row.append(card);
      }

      // Quick actions on completed non-separated assistant prose messages
      if (message.role === "assistant" && !message.streaming && !message.error && message.text && !message.answer && !(message.outputs?.length)) {
        const quick = make("div", "agent-msg-quickbar");
        const qCopy = button("复制回复", () => copyText(message.text, qCopy), "agent-mini-btn");
        qCopy.type = "button";
        const qInsert = button(
          active.items.some(item => item.id === message.insertedId) ? "已放到画布" : "放文字到画布",
          () => insertOutput(message),
          "agent-mini-btn"
        );
        qInsert.type = "button";
        qInsert.disabled = active.items.some(item => item.id === message.insertedId);
        quick.append(qCopy, qInsert);
        row.append(quick);
      }

      messages.append(row);
    }
  }

  // ---- Local Preview Fallback ----
  function buildLocalPreview(key, ctx, prompt) {
    const firstRef = ctx.refs.find(item => item.text.trim()) || ctx.refs[0];
    const quote = firstRef?.text?.trim() || firstRef?.title || prompt;
    const excerpt = `「${quote.slice(0, 72)}${quote.length > 72 ? "…" : ""}」`;
    if (ctx.mentionedIds.length) {
      return {
        role: "assistant",
        isPreview: true,
        sourceNoteIds: ctx.mentionedIds.slice(),
        providerLabel: "写作助手 · 本地交互示例",
        text: "",
        answer: {
          title: `${firstRef?.title || "选中纸片"} · 延续示例`,
          relation: key === "polish" ? "润色版" : "延续",
          text: `（本地示例，粘贴 DeepSeek Key 后将由真 AI 生成）\n承接 ${excerpt}：把情绪压进一个具体动作里，让下一幕从这里自然接下去。`,
          placedNoteId: null,
          placedCount: 0,
        },
        advice: {
          text: "这段回答已经和建议分开，点上方绿色按钮可以直接生成新纸片并连线回原版（自动沿用原纸片字号和字体）。\n问：这段你更想往克制留白的方向写，还是加大冲突？\n问：下一句要不要让另一位角色接话？",
          questions: [
            "这段你更想往克制留白的方向写，还是加大冲突？",
            "下一句要不要让另一位角色接话？",
          ],
        },
      };
    }
    const outputs = {
      polish: [{ title: "推敲表达（本地示例）", text: `从这段开始：${excerpt}\n\n填入 DeepSeek Key 后，助手会直接给出润色全文；选中纸片 @ 后，回答与建议会自动分离，并支持一键生成同字号新纸片连线回原版。` }],
      inspire: [{ title: "换一个方向（本地示例）", text: `以 ${excerpt} 为起点，可以尝试改变视角、增加阻力或在结尾留悬念。选中纸片后提问，可直接一键放回画布并连线。` }],
      assets: [{ title: "角色与道具拆分（本地示例）", text: "填入 DeepSeek Key 后，助手会自动从语义里挑出核心角色、场景与关键道具，并弹出「生成实体纸片并连线」和「同步收入资产库」按钮。" }],
      outline: [{ title: "情节骨架（本地示例）", text: "填入 DeepSeek Key 后，助手会结合当前画布所有纸片，在左侧文稿抽屉里直接生成一个新的剪辑版本供对比。" }],
    };
    return {
      role: "assistant",
      isPreview: true,
      providerLabel: "写作助手 · 本地交互示例",
      text: "尚未填入 DeepSeek API Key，以下为本地交互示例。点击右上角齿轮图标粘贴 Key 后，即可启用真实流式写作与画布联动。",
      outputs: outputs[key] || outputs.inspire,
    };
  }

  // ---- DeepSeek Real Streaming Call ----
  async function readApiError(resp, isBuiltin) {
    let raw = "";
    try { raw = await resp.text(); } catch {}
    let apiMsg = "";
    try {
      const j = JSON.parse(raw);
      apiMsg = j?.error?.message || j?.message || "";
    } catch {}
    if (resp.status === 401) {
      return isBuiltin
        ? "内置体验通道的演示 Key 已失效或已停用，你可以点击下方按钮填入自己的 DeepSeek Key 继续使用。"
        : "DeepSeek API Key 无效或已过期，请检查 Key 是否粘贴完整。";
    }
    if (resp.status === 402) {
      return isBuiltin
        ? "内置体验通道的演示额度已用完，你可以点击下方按钮填入自己的 DeepSeek Key 继续使用。"
        : "DeepSeek 账户余额不足，请前往 platform.deepseek.com 充值后再试。";
    }
    if (resp.status === 429) return "请求过于频繁或触发限流，请稍等几秒再试。";
    if (resp.status >= 500) return `DeepSeek 服务暂时繁忙（HTTP ${resp.status}），请稍后重试。`;
    return apiMsg ? `请求失败（HTTP ${resp.status}）：${apiMsg}` : `请求失败（HTTP ${resp.status}）`;
  }

  function abortActiveStream() {
    if (!activeStream) return;
    try { activeStream.controller.abort(); } catch {}
    if (activeStream.raf) cancelAnimationFrame(activeStream.raf);
    activeStream = null;
  }

  async function runDeepSeekStream(channel, thread, ctx, taskKey) {
    const controller = new AbortController();
    const hasSelected = ctx.mentionedIds.length > 0;
    const assistantMsg = {
      role: "assistant",
      providerLabel: `写作助手 · ${channel.label}`,
      sourceNoteIds: ctx.mentionedIds.slice(),
      text: "",
      rawText: "",
      reasoning: "",
      answer: null,
      advice: null,
      actions: [],
      streaming: true,
    };
    thread.messages.push(assistantMsg);

    const streamState = { controller, thread, message: assistantMsg, board: active, raf: 0 };
    activeStream = streamState;

    const scheduleRender = () => {
      if (streamState.raf) return;
      streamState.raf = requestAnimationFrame(() => {
        streamState.raf = 0;
        if (active === streamState.board) {
          const nearBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 140;
          render();
          if (nearBottom) body.scrollTop = body.scrollHeight;
        }
      });
    };

    render();
    body.scrollTop = body.scrollHeight;

    const historyMsgs = thread.messages
      .slice(0, -1)
      .filter(m => (m.role === "user" || m.role === "assistant") && !m.error && (m.text || m.answer?.text || m.rawText))
      .slice(-8)
      .map(m => {
        if (m.role === "user") {
          const prefix = Array.isArray(m.mentions) && m.mentions.length
            ? `${m.mentions.map(x => `@${x.title}`).join(" ")} `
            : "";
          return { role: "user", content: `${prefix}${m.text}` };
        }
        const parts = [];
        if (m.text) parts.push(m.text);
        if (m.answer?.text) parts.push(`【回答】\n${m.answer.text}`);
        if (m.advice?.text) parts.push(`【建议】\n${m.advice.text}`);
        return { role: "assistant", content: parts.join("\n\n") || m.rawText || "" };
      });

    const payloadMessages = [
      { role: "system", content: buildSystemPrompt(taskKey, ctx) },
      ...historyMsgs,
    ];

    try {
      const headers = { "Content-Type": "application/json" };
      if (channel.apiKey) headers.Authorization = `Bearer ${channel.apiKey}`;

      const { resp, usedModel } = await fetchDeepSeekWithFallback(channel.endpoint, headers, {
        model: channel.model,
        effort: channel.effort,
        messages: payloadMessages,
        stream: true,
        temperature: taskKey === "assets" || taskKey === "outline" ? 0.35 : 0.75,
      }, controller.signal);
      if (usedModel && usedModel !== channel.model) {
        const mMeta = getModelMeta(usedModel);
        assistantMsg.providerLabel = `写作助手 · ${mMeta.name}`;
      }

      if (!resp.ok) {
        const errMsg = await readApiError(resp, channel.mode !== "user");
        assistantMsg.streaming = false;
        assistantMsg.error = errMsg;
        assistantMsg.suggestSettings = resp.status === 401 || resp.status === 402;
        if (activeStream === streamState) activeStream = null;
        save();
        render();
        return;
      }

      const contentType = resp.headers.get("content-type") || "";
      if (!resp.body || contentType.includes("application/json")) {
        const json = await resp.json();
        const choice = json?.choices?.[0]?.message || {};
        assistantMsg.reasoning = choice.reasoning_content || "";
        assistantMsg.rawText = choice.content || "";
      } else {
        const reader = resp.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith("data:")) continue;
            const dataStr = line.slice(5).trim();
            if (!dataStr || dataStr === "[DONE]") continue;
            try {
              const chunk = JSON.parse(dataStr);
              const delta = chunk?.choices?.[0]?.delta;
              if (!delta) continue;
              if (typeof delta.reasoning_content === "string") {
                assistantMsg.reasoning += delta.reasoning_content;
              }
              if (typeof delta.content === "string") {
                assistantMsg.rawText += delta.content;
              }
              scheduleRender();
            } catch {}
          }
        }
      }

      const lastUserPrompt = thread.messages.slice(0, -1).reverse().find(m => m.role === "user")?.text || "";
      const parsed = parseAssistantReply(assistantMsg.rawText, hasSelected, lastUserPrompt, ctx.mentionedIds);
      assistantMsg.text = parsed.prose || (!parsed.answer && !parsed.advice && parsed.actions.length ? "已为你处理完成：" : "");
      assistantMsg.answer = parsed.answer;
      assistantMsg.advice = parsed.advice;
      assistantMsg.actions = parsed.actions;
      delete assistantMsg.rawText;
      assistantMsg.streaming = false;

      // Auto-execute direct canvas modifications & explicit creation commands immediately (100% undoable!)
      const explicitCreateCmd = /(?:创建|生成|新建|加|放|画).{0,12}纸片|依次连接|串联.{0,8}纸片/.test(lastUserPrompt);
      if (active === streamState.board) {
        for (const act of assistantMsg.actions) {
          if (act.type === "modify_canvas" && !act.applied) {
            executeModifyCanvas(act, ctx.mentionedIds);
          } else if (explicitCreateCmd && act.type === "create_notes" && !act.applied) {
            executeCreateNotes(act, ctx.mentionedIds, { autoFocus: true });
          }
        }
      }
    } catch (err) {
      assistantMsg.streaming = false;
      if (err?.name === "AbortError") {
        const partial = parseStreamingPreview(assistantMsg.rawText || "");
        assistantMsg.text = partial.text ? `${partial.text}\n\n（已停止生成）` : "（已停止生成）";
        delete assistantMsg.rawText;
      } else {
        assistantMsg.error = `网络请求失败：${err?.message || "请检查网络连接或接口配置"}`;
        assistantMsg.suggestSettings = true;
      }
    } finally {
      if (streamState.raf) cancelAnimationFrame(streamState.raf);
      if (activeStream === streamState) activeStream = null;
      save();
      if (active === streamState.board) {
        render();
        body.scrollTop = body.scrollHeight;
      }
    }
  }

  // ---- Composer & Send / Stop Events ----
  send.addEventListener("click", event => {
    if (activeStream && activeStream.board === active) {
      event.preventDefault();
      abortActiveStream();
    }
  });

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (activeStream && activeStream.board === active) {
      abortActiveStream();
      return;
    }
    const text = input.value.trim();
    if (!text || !active) return;
    closeMentionPicker();
    finishTextEditing();
    const data = boardData();
    let thread = threadFor();
    if (!thread) {
      thread = { id: createId(), title: text.slice(0, 26), messages: [] };
      data.threads.push(thread);
      data.activeId = thread.id;
    }
    const ctx = references();
    task = inferTaskFromText(text);
    thread.task = data.task = task;
    thread.messages.push({
      role: "user",
      text,
      mentions: ctx.mentionedTitles.slice(),
      refs: ctx.refs.map(({ id, title }) => ({ id, title })),
    });
    data.draft = "";
    input.value = "";
    input.style.height = "";
    historyOpen = false;
    settingsOpen = false;

    // Fast-path: immediate direct canvas batch commands (works both offline and with DeepSeek, 0ms latency, 100% undoable)
    const directCmd = tryParseDirectCanvasCommand(text, ctx);
    if (directCmd) {
      const ok = executeModifyCanvas(directCmd, ctx.mentionedIds);
      thread.messages.push({
        role: "assistant",
        providerLabel: "写作助手 · 画布直控",
        sourceNoteIds: ctx.mentionedIds.slice(),
        text: ok ? "已为你直接完成画布修改，不满意可点击下方按钮或按 Ctrl+Z 随时撤销：" : "当前画布没有找到符合条件的可修改纸片（请确认画布内已有纸片或已选中目标纸片）。",
        actions: [directCmd],
      });
      save();
      render();
      body.scrollTop = body.scrollHeight;
      input.focus({ preventScroll: true });
      return;
    }

    const channel = resolveChannel();
    if (!channel.live) {
      thread.messages.push(buildLocalPreview(task, ctx, text));
      save();
      render();
      body.scrollTop = body.scrollHeight;
      input.focus({ preventScroll: true });
      return;
    }

    save();
    runDeepSeekStream(channel, thread, ctx, task);
  });

  input.addEventListener("input", () => {
    boardData().draft = input.value;
    syncSendButton();
    input.style.height = "auto";
    input.style.height = `${Math.min(180, Math.max(74, input.scrollHeight))}px`;
    updateMentionPicker();
    save({ deferred: true, delay: 400 });
  });
  input.addEventListener("keydown", event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (mentionPickerState && !mentionPicker.hidden) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        mentionPickerState.activeIndex = (mentionPickerState.activeIndex + 1) % mentionPickerState.items.length;
        renderMentionPicker();
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        mentionPickerState.activeIndex = (mentionPickerState.activeIndex - 1 + mentionPickerState.items.length) % mentionPickerState.items.length;
        renderMentionPicker();
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        pickMentionNote(mentionPickerState.items[mentionPickerState.activeIndex]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMentionPicker();
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (!activeStream) form.requestSubmit();
    }
  });
  scope.addEventListener("change", () => {
    boardData().scope = scope.value;
    save();
    renderReference();
  });

  async function copyText(text, trigger) {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else {
        const field = make("textarea");
        field.value = text;
        field.className = "agent-copy-field";
        document.body.append(field);
        field.select();
        const ok = document.execCommand("copy");
        field.remove();
        if (!ok) throw new Error("copy");
      }
      const prev = trigger.textContent;
      trigger.title = "已复制";
      if (prev) {
        trigger.textContent = "已复制";
        setTimeout(() => { if (trigger.isConnected) trigger.textContent = prev; }, 1400);
      }
      $("announce").textContent = "建议已复制";
    } catch {
      trigger.title = "复制失败，可以选中文字复制";
      $("announce").textContent = trigger.title;
    }
  }

  function insertOutput(output) {
    if (!active || active.items.some(item => item.id === output.insertedId)) return;
    finishTextEditing();
    checkpoint();
    const viewport = $("viewport"), { left, right } = canvasInsets();
    const point = worldPoint((left + viewport.clientWidth - right) / 2, viewport.clientHeight / 2);
    const style = textStyle();
    const autoW = typeof computeCanvasTextWidth === "function" ? computeCanvasTextWidth(output.text, style) : 320;
    const item = { id: createId(), kind: "text", ...style, text: output.text, x: point.x - Math.round(autoW / 2), y: point.y - 60, w: autoW, _autoWidth: true };
    item.h = textHeight(item.text, item.w, item);
    active.items.push(item);
    output.insertedId = item.id;
    updateEditor();
    render();
    $("announce").textContent = "建议已作为文字放到画布，可以继续编辑或圈选成片";
    showToast?.("已将文字放到画布");
  }

  function layout() {
    if (!active) return;
    const width = opened ? panel.offsetWidth : 0;
    for (const node of [workspace, $("editor")]) {
      node.style.setProperty("--agent-inset", `${width}px`);
      node.classList.toggle("agent-open", opened);
    }
    const available = innerWidth - width - (drawerOpen ? $("drawer").offsetWidth : 0);
    workspace.classList.toggle("agent-canvas-tight", opened && available < 500);
    $("editor").classList.toggle("agent-canvas-covered", opened && available < 260);
    const vv = window.visualViewport;
    panel.style.top = `${vv?.offsetTop || 0}px`;
    panel.style.height = `${Math.min($("editor").clientHeight, vv?.height || innerHeight)}px`;
    window.CanvasMap?.render();
    inlineEdit?.position?.();
  }

  function setOpen(value) {
    if (!active) return;
    opened = value;
    if (opened) {
      finishTextEditing();
      closePaperMenu(false);
      window.PaperAppearance?.close();
      if (drawerOpen && innerWidth - panel.offsetWidth - $("drawer").offsetWidth < 460) setDrawer(false);
    }
    panel.classList.toggle("open", opened);
    panel.style.transform = "";
    content.inert = !opened;
    handle.setAttribute("aria-expanded", String(opened));
    handle.title = opened ? "收起写作助手（点击或向右拖动）" : "展开写作助手（点击或向左拖动）";
    handle.setAttribute("aria-label", handle.title);
    handle.replaceChildren(icon(opened ? "chevron-left" : "agent-spark"));
    handle.firstElementChild.style.transform = opened ? "scaleX(-1)" : "";
    if (!opened && content.contains(document.activeElement)) handle.focus({ preventScroll: true });
    layout();
    if (opened) render();
  }

  handle.addEventListener("pointerdown", event => {
    if (event.button !== 0 || noteDrag || drawerDrag) return;
    render();
    drag = { id: event.pointerId, x: event.clientX, opened };
    handle.setPointerCapture(event.pointerId);
    panel.classList.add("tracking");
  });
  document.addEventListener("pointermove", event => {
    if (event.pointerId !== drag?.id) return;
    panel.style.transform = `translateX(${clamp((drag.opened ? 0 : panel.offsetWidth) + event.clientX - drag.x, 0, panel.offsetWidth)}px)`;
  });
  function finishDrag(event, cancel = false) {
    if (event.pointerId !== drag?.id) return;
    const stateDrag = drag, delta = event.clientX - stateDrag.x;
    drag = null;
    panel.classList.remove("tracking");
    if (cancel || Math.abs(delta) >= 5) {
      skipClick = true;
      setTimeout(() => { skipClick = false; }, 0);
    }
    if (!cancel && Math.abs(delta) < 5) {
      panel.style.transform = "";
      return;
    }
    setOpen(cancel ? stateDrag.opened : delta < -48 ? true : delta > 48 ? false : stateDrag.opened);
  }
  document.addEventListener("pointerup", event => finishDrag(event));
  document.addEventListener("pointercancel", event => finishDrag(event, true));

  content.addEventListener("keydown", event => {
    if (event.isComposing || event.keyCode === 229) return;
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      if (mentionPickerState) { closeMentionPicker(); }
      else if (settingsOpen) { settingsOpen = false; render(); }
      else if (historyOpen) { historyOpen = false; render(); }
      else setOpen(false);
    }
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
    if (drag) { event.preventDefault(); finishDrag({ pointerId: drag.id, clientX: drag.x }, true); }
    else if (opened && !event.target?.closest?.("input,textarea,select,[contenteditable],#drawer")) {
      event.preventDefault();
      setOpen(false);
    }
  });
  content.addEventListener("wheel", event => event.stopPropagation());
  $("viewport").addEventListener("pointerdown", event => {
    blankPress = opened && event.button === 0 && !spaceHeld && !(event.pointerType === "touch" && !event.isPrimary)
      && !event.target.closest(".paper-note,.raw-item,.raw-text,#paper-links-layer,#paper-link-labels,#paper-link-editor,#paper-selection-ui")
      ? { id: event.pointerId, x: event.clientX, y: event.clientY }
      : null;
  }, true);
  document.addEventListener("pointermove", event => {
    if (event.pointerId === blankPress?.id && Math.hypot(event.clientX - blankPress.x, event.clientY - blankPress.y) >= 5) blankPress = null;
  });
  document.addEventListener("pointercancel", () => { blankPress = null; });
  $("viewport").addEventListener("click", event => {
    if (opened && blankPress && !skipPaperClick && Math.hypot(event.clientX - blankPress.x, event.clientY - blankPress.y) < 5) setOpen(false);
    blankPress = null;
  });
  window.addEventListener("resize", () => {
    if (opened && drawerOpen && innerWidth - panel.offsetWidth - $("drawer").offsetWidth < 460) setDrawer(false);
    layout();
  });
  window.visualViewport?.addEventListener("resize", layout);
  window.visualViewport?.addEventListener("scroll", layout);

  function extractJsonObject(rawText) {
    // Strip any inline <think>...</think> blocks emitted by reasoning models/relays before extracting JSON
    const stripped = String(rawText || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
    if (!stripped) throw new Error("AI 返回内容为空");
    const fenceMatch = stripped.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenceMatch ? fenceMatch[1].trim() : stripped;
    try {
      return JSON.parse(candidate);
    } catch {
      const firstBrace = candidate.indexOf("{");
      const lastBrace = candidate.lastIndexOf("}");
      if (firstBrace >= 0 && lastBrace > firstBrace) {
        return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
      }
      throw new Error("AI 返回格式无法解析，请重试");
    }
  }

  async function completeJson({ system, user, signal, temperature = 0.25, scene = "export" } = {}) {
    const ch = resolveChannel(scene);
    if (!ch.live || !ch.endpoint) {
      const err = new Error("请先配置 DeepSeek API Key 后再使用 AI 修改");
      err.code = "NO_API_KEY";
      throw err;
    }
    const headers = { "Content-Type": "application/json" };
    if (ch.apiKey) headers.Authorization = `Bearer ${ch.apiKey}`;
    const messages = [
      ...(system ? [{ role: "system", content: system }] : []),
      { role: "user", content: user },
    ];
    const { resp } = await fetchDeepSeekWithFallback(ch.endpoint, headers, {
      model: ch.model,
      effort: ch.effort,
      messages,
      stream: false,
      temperature,
      useJsonFormat: true,
    }, signal);
    if (!resp.ok) {
      const detail = await readApiError(resp, ch.mode !== "user");
      const err = new Error(detail);
      err.status = resp.status;
      throw err;
    }
    const json = await resp.json();
    const contentText = json?.choices?.[0]?.message?.content || "";
    return extractJsonObject(contentText);
  }

  window.AgentPanel = {
    render: () => { if (opened && active) render(); },
    refreshReference: () => { if (opened && active) renderReference(); },
    width: () => opened ? panel.offsetWidth : 0,
    layout,
    setOpen,
    openSettings: () => { setOpen(true); openSettingsPane(); },
    createModelPicker: createDeepSeekModelPicker,
    getModelPresets: () => listSelectableModels(),
    getEffortPresets: () => REASONING_EFFORTS.slice(),
    modelSupportsEffort,
    refreshRemoteModels,
    testConnection: runConnectionTest,
    onConfigChange: fn => { pickerListeners.add(fn); return () => pickerListeners.delete(fn); },
    getConfigStatus: (scene = "agent") => {
      const ch = resolveChannel(scene);
      const cfg = loadLocalConfig();
      return {
        mode: ch.mode,
        live: ch.live,
        model: ch.model,
        effort: ch.effort,
        shortLabel: ch.shortLabel,
        label: ch.label,
        agentModel: cfg.model,
        agentEffort: cfg.agentEffort,
        exportModel: cfg.exportModel,
        exportEffort: cfg.exportEffort,
        remoteModels: cfg.remoteModels,
        hasUserKey: Boolean(cfg.userKey),
        userKeyMasked: cfg.userKey ? `${cfg.userKey.slice(0, 4)}••••${cfg.userKey.slice(-4)}` : "",
        customBaseUrl: cfg.customBaseUrl,
      };
    },
    saveApiConfig: next => {
      const saved = saveLocalConfig(next || {});
      const ch = resolveChannel("agent");
      headingDot.classList.toggle("is-live", ch.live);
      agentModelPicker.refresh();
      notice.textContent = ch.note;
      welcomeCta.hidden = ch.live;
      notifyConfigListeners();
      if (settingsOpen) renderSettingsPane();
      if (opened && active && !$("editor")?.hidden) render();
      return { ...saved, live: ch.live, mode: ch.mode };
    },
    completeJson,
    manuscriptOpening: () => {
      if (opened && innerWidth - panel.offsetWidth - $("drawer").offsetWidth < 460) setDrawer(false);
    },
    reset: () => {
      abortActiveStream();
      agentModelPicker.close();
      if (active) setOpen(false);
      manualMentionIds = [];
      dismissedSelectionIds.clear();
      closeMentionPicker();
      historyOpen = false;
      settingsOpen = false;
      task = "inspire";
      renderedThread = renderedBoard = null;
      drag = blankPress = null;
      panel.classList.remove("tracking");
    },
  };
})();
