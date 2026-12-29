"use strict";

const $ = id => document.getElementById(id);
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
function createId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // LAN HTTP previews do not expose randomUUID in every browser.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
const papers = ["奶油素纸", "象牙横线", "雾白方格", "浅绿点阵", "棉纤维纸", "浅牛皮纸", "灰白再生纸"];
const storageKey = "paper-workspace-v1";
const currentSampleVersion = 5;
const legacySampleIds = new Set(["letters", "city", "light", "sample-diverge", "sample-shortfilm", "sample-episode", "sample-versions"]);
const legacySampleAssetIds = new Set(["asset-char-1", "asset-char-2", "asset-char-3", "asset-scene-1", "asset-scene-2", "asset-prop-1", "asset-prop-2"]);
const seed = [];
const seedAssets = [];
let state = { boards: [], recent: [], sampleVersion: currentSampleVersion, assets: [] };
let canSave = true;
let saveWarned = false;
let migratedSamples = false;
try {
  const saved = localStorage.getItem(storageKey);
  if (saved) {
    const parsed = JSON.parse(saved);
    if (Array.isArray(parsed.boards) && Array.isArray(parsed.recent)) {
      state = parsed;
      if (state.sampleVersion !== currentSampleVersion) {
        const customBoards = state.boards.filter(board => board && !legacySampleIds.has(board.id));
        state.boards = customBoards;
        state.recent = state.recent.filter(id => !legacySampleIds.has(id));
        if (Array.isArray(state.assets)) {
          state.assets = state.assets.filter(asset => asset && !legacySampleAssetIds.has(asset.id));
        } else {
          state.assets = [];
        }
        state.sampleVersion = currentSampleVersion;
        migratedSamples = true;
      }
    }
  }
} catch { canSave = false; }
let active = null;
let filter = "all";
let layout = "grid";
let drawerOpen = false;
let drawerDrag = null;
let noteDrag = null;
let skipDrawerClick = false;
let skipPaperClick = false;
let boardMenuState = null;
let touchHold = null;
let lastTouchTap = null;
let suppressedTouchPointer = null;
function cancelTouchHold() {
  if (!touchHold) return;
  clearTimeout(touchHold.timer);
  touchHold.node?.classList.remove("touch-drag-ready");
  touchHold = null;
}
const CHAPTER_UNIT_OPTIONS = [
  ["章", "按章（第一章）"],
  ["集", "按集（第一集）"],
  ["幕", "按幕（第一幕）"],
  ["节", "按节（第一节）"],
];
function toChineseNumber(num) {
  const n = Math.max(1, Math.floor(Number(num) || 1));
  const digits = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
  if (n < 10) return digits[n];
  if (n === 10) return "十";
  if (n < 20) return `十${digits[n % 10]}`;
  if (n < 100) return `${digits[Math.floor(n / 10)]}十${n % 10 ? digits[n % 10] : ""}`;
  return String(n);
}
function defaultChapterTitle(unit = "章", index = 0) {
  const u = ["章", "集", "幕", "节"].includes(unit) ? unit : "章";
  return `第${toChineseNumber(index + 1)}${u}`;
}
function normalizeDraftChapters(chapters, orderLen, unit = "章") {
  if (!Array.isArray(chapters) || !chapters.length) return [];
  const used = new Set();
  return chapters
    .filter(ch => ch && typeof ch === "object")
    .map((ch, idx) => {
      let id = String(ch.id || `ch-${idx + 1}`);
      if (used.has(id)) id = createId();
      used.add(id);
      const startIndex = clamp(Math.floor(Number(ch.startIndex) || 0), 0, Math.max(0, orderLen));
      const title = String(ch.title || "").trim() || defaultChapterTitle(unit, idx);
      return { id, title, startIndex, collapsed: Boolean(ch.collapsed) };
    })
    .sort((a, b) => a.startIndex - b.startIndex);
}
function buildDraftChapterSegments(draft, notesList = active?.notes || []) {
  const order = Array.isArray(draft?.order) ? draft.order : [];
  const chapters = normalizeDraftChapters(draft?.chapters, order.length, draft?.chapterUnit || "章");
  const noteMap = new Map();
  for (const n of notesList) noteMap.set(n.id, n);
  const countNoteChars = n => {
    if (!n) return 0;
    const raw = (typeof paperText === "function" ? paperText(n) : (n.body || "")) || (n.paperTitle || "");
    return [...String(raw).replace(/\s/g, "")].length;
  };
  if (!chapters.length) {
    const noteIds = order.slice();
    const chars = noteIds.reduce((sum, id) => sum + countNoteChars(noteMap.get(id)), 0);
    return [{ id: "__all__", title: "", isImplicit: true, chapterIdx: -1, startIndex: 0, endIndex: order.length, collapsed: false, noteIds, chars }];
  }
  const segments = [];
  if (chapters[0].startIndex > 0) {
    const noteIds = order.slice(0, chapters[0].startIndex);
    const chars = noteIds.reduce((sum, id) => sum + countNoteChars(noteMap.get(id)), 0);
    segments.push({ id: "__preface__", title: "序 / 前言", isImplicit: true, chapterIdx: -1, startIndex: 0, endIndex: chapters[0].startIndex, collapsed: false, noteIds, chars });
  }
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const nextStart = i + 1 < chapters.length ? chapters[i + 1].startIndex : order.length;
    const noteIds = order.slice(ch.startIndex, nextStart);
    const chars = noteIds.reduce((sum, id) => sum + countNoteChars(noteMap.get(id)), 0);
    segments.push({
      id: ch.id,
      title: ch.title,
      isImplicit: false,
      chapterIdx: i,
      startIndex: ch.startIndex,
      endIndex: nextStart,
      collapsed: !!ch.collapsed,
      noteIds,
      chars,
    });
  }
  return segments;
}
function ensureBoardDrafts(board, pullOrder = false) {
  if (!board) return null;
  if (!Array.isArray(board.drafts) || !board.drafts.length) {
    const initOrder = Array.isArray(board.order) ? board.order.slice() : [];
    board.drafts = [{ id: "draft-1", name: "文稿一", order: initOrder, chapterUnit: "章", chapters: [] }];
    board.activeDraftId = board.drafts[0].id;
    board.order = board.drafts[0].order.slice();
    return board.drafts[0];
  }
  const used = new Set();
  board.drafts = board.drafts.map((item, idx) => {
    const obj = item && typeof item === "object" ? item : {};
    let id = String(obj.id || `draft-${idx + 1}`);
    if (used.has(id)) id = createId();
    used.add(id);
    obj.id = id;
    obj.name = String(obj.name || `文稿${idx + 1}`).trim() || `文稿${idx + 1}`;
    obj.order = Array.isArray(obj.order) ? obj.order.slice() : [];
    obj.chapterUnit = ["章", "集", "幕", "节"].includes(obj.chapterUnit) ? obj.chapterUnit : "章";
    obj.chapters = normalizeDraftChapters(obj.chapters, obj.order.length, obj.chapterUnit);
    return obj;
  });
  const matched = board.drafts.find(item => item.id === board.activeDraftId);
  const activeDraft = matched || board.drafts[0];
  board.activeDraftId = activeDraft.id;
  if (pullOrder || !matched) board.order = activeDraft.order.slice();
  else if (Array.isArray(board.order)) {
    activeDraft.order = board.order.slice();
    activeDraft.chapters = normalizeDraftChapters(activeDraft.chapters, activeDraft.order.length, activeDraft.chapterUnit);
  }
  return activeDraft;
}
function currentDraft(board = active) {
  return ensureBoardDrafts(board);
}
function syncActiveDraftOrder(board = active) {
  if (!board) return;
  const draft = ensureBoardDrafts(board);
  draft.order = Array.isArray(board.order) ? board.order.slice() : [];
  draft.chapters = normalizeDraftChapters(draft.chapters, draft.order.length, draft.chapterUnit);
}
function removeNoteFromAllDrafts(board, ids) {
  if (!board) return;
  const remove = new Set(Array.isArray(ids) ? ids : [ids]);
  if (Array.isArray(board.drafts)) {
    for (const draft of board.drafts) {
      const oldOrder = Array.isArray(draft.order) ? draft.order : [];
      const chapters = Array.isArray(draft.chapters) ? draft.chapters : [];
      for (let i = oldOrder.length - 1; i >= 0; i--) {
        if (!remove.has(oldOrder[i])) continue;
        for (const ch of chapters) {
          if (ch.startIndex > i) ch.startIndex = Math.max(0, ch.startIndex - 1);
        }
      }
      draft.order = oldOrder.filter(id => !remove.has(id));
      draft.chapters = normalizeDraftChapters(chapters, draft.order.length, draft.chapterUnit);
    }
  }
  board.order = (board.order || []).filter(id => !remove.has(id));
}
function switchDraft(draftId) {
  if (!active) return;
  ensureBoardDrafts(active);
  const target = active.drafts.find(item => item.id === draftId);
  if (!target || target.id === active.activeDraftId) return;
  syncActiveDraftOrder(active);
  active.activeDraftId = target.id;
  active.order = target.order.slice();
  save();
  renderDraft();
  window.AgentPanel?.render();
}
function createDraftDialog() {
  if (!active) return;
  ensureBoardDrafts(active);
  const form = make("form", "dialog-form");
  const nameWrap = make("label", "", "新版本名称");
  const nameInput = make("input");
  nameInput.name = "name";
  nameInput.required = true;
  nameInput.maxLength = 40;
  nameInput.value = `版本 ${active.drafts.length + 1}`;
  nameWrap.append(nameInput);
  const copyWrap = make("label", "dialog-checkbox");
  const copyCheck = make("input");
  copyCheck.type = "checkbox";
  copyCheck.name = "copyCurrent";
  copyCheck.checked = active.order.length > 0;
  copyWrap.append(copyCheck, document.createTextNode("复制当前版本的段落顺序"));
  const submit = button("创建版本", null, "primary");
  submit.type = "submit";
  form.append(nameWrap, copyWrap, submit);
  form.addEventListener("submit", event => {
    event.preventDefault();
    const name = nameInput.value.trim();
    if (!name) { nameInput.focus(); return; }
    syncActiveDraftOrder(active);
    const cur = currentDraft(active);
    checkpoint();
    const created = {
      id: createId(),
      name,
      order: copyCheck.checked ? active.order.slice() : [],
      chapterUnit: cur?.chapterUnit || "章",
      chapters: copyCheck.checked ? structuredClone(cur?.chapters || []) : [],
    };
    active.drafts.push(created);
    active.activeDraftId = created.id;
    active.order = created.order.slice();
    $("dialog").close();
    updateEditor();
    showToast(`已创建文稿版本「${name}」`);
  });
  showDialog("新建文稿版本", form);
  nameInput.focus();
  nameInput.select();
}
function renameCurrentDraftDialog() {
  if (!active) return;
  const draft = currentDraft(active);
  formDialog("重命名文稿版本", [{ key: "title", label: "版本名称", value: draft.name }], "保存", ({ title }) => {
    checkpoint();
    draft.name = title;
    updateEditor();
  });
}
function deleteCurrentDraftDialog() {
  if (!active) return;
  ensureBoardDrafts(active);
  if (active.drafts.length <= 1) return;
  const draft = currentDraft(active);
  const wrap = make("div", "dialog-confirm");
  wrap.append(make("p", "", `确定要删除文稿版本「${draft.name}」吗？画布上的纸片不会被删除。`));
  const actions = make("div", "dialog-confirm-actions");
  const cancelBtn = button("取消", () => $("dialog").close());
  const confirmBtn = button("确认删除", () => {
    checkpoint();
    const idx = active.drafts.findIndex(item => item.id === draft.id);
    active.drafts = active.drafts.filter(item => item.id !== draft.id);
    const fallback = active.drafts[Math.max(0, idx - 1)] || active.drafts[0];
    active.activeDraftId = fallback.id;
    active.order = fallback.order.slice();
    $("dialog").close();
    updateEditor();
    showToast(`已删除版本「${draft.name}」`);
  }, "danger-primary");
  confirmBtn.dataset.confirmDeleteDraft = draft.id;
  actions.append(cancelBtn, confirmBtn);
  wrap.append(actions);
  showDialog("删除文稿版本", wrap);
  cancelBtn.focus();
}
function normalizeWorkspaceState(target) {
  target.boards = Array.isArray(target.boards) ? target.boards : [];
  target.lastPaper = Number.isInteger(target.lastPaper) ? clamp(target.lastPaper, 0, papers.length - 1) : 2;
  target.lastAppearance = PaperSurface.normalizeAppearance(target.lastPaper, target.lastAppearance);
  const seenIds = new Set();
  for (const board of target.boards) {
    let id = String(board.id || createId());
    if (seenIds.has(id)) id = createId();
    seenIds.add(id);
    board.id = id;
    board.title = String(board.title || "未命名画布");
    board.paper = Number.isInteger(board.paper) ? clamp(board.paper, 0, papers.length - 1) : 2;
    board.favorite = !!board.favorite;
    board.syncEnabled = board.syncEnabled !== false;
    board.lastView = board.lastView === "export" ? "export" : "canvas";
    board.notes = Array.isArray(board.notes)
      ? board.notes.filter(n => n && typeof n === "object").map(n => {
          if (typeof n.id !== "string" || !n.id.trim()) n.id = createId();
          n.x = Number.isFinite(Number(n.x)) ? clamp(Number(n.x), -200000, 200000) : 120;
          n.y = Number.isFinite(Number(n.y)) ? clamp(Number(n.y), -200000, 200000) : 120;
          if (n.width !== undefined) n.width = Number.isFinite(Number(n.width)) ? clamp(Number(n.width), 60, 4000) : 300;
          if (typeof n.image === "string" && n.image) {
            const safeImg = window.MediaStore?.isRef?.(n.image) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(n.image);
            if (!safeImg) n.image = "";
          }
          return n;
        })
      : [];
    board.order = Array.isArray(board.order) ? board.order : [];
    ensureBoardDrafts(board, true);
    board.items = Array.isArray(board.items) ? board.items.filter(it => it && typeof it === "object") : [];
    if (Array.isArray(board.images) && board.images.length) {
      for (const img of board.images) {
        const safeLegacySrc = typeof img?.src === "string" && (window.MediaStore?.isRef?.(img.src) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(img.src));
        if (!safeLegacySrc) continue;
        board.notes.push({
          id: String(img.id || createId()),
          title: String(img.caption || img.linkTerms || "图片纸片"),
          paperTitle: String(img.caption || "").trim(),
          linkTerms: String(img.linkTerms || "").trim(),
          body: "",
          image: img.src,
          x: Number.isFinite(img.x) ? img.x : 120,
          y: Number.isFinite(img.y) ? img.y : 120,
          width: clamp(Number(img.width) || 260, 200, 360),
          tilt: 0,
        });
      }
      delete board.images;
    }
    board.connections ||= [];
    if (!target.linkWidthDefaultVersion && board.linkStyle?.width === 1.35) board.linkStyle.width = 4;
    board.paperHistory ||= [board.paper];
    board.camera ||= { x: 0, y: 0, scale: 1 };
    const cleanBookmarks = {};
    if (board.bookmarks && typeof board.bookmarks === "object") {
      for (const slot of ["1", "2", "3", "4", "5", "6", "7", "8", "9"]) {
        const bm = board.bookmarks[slot];
        if (!bm || typeof bm !== "object") continue;
        const bx = Number(bm.x), by = Number(bm.y), bs = Number(bm.scale);
        if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bs)) continue;
        cleanBookmarks[slot] = {
          x: bx,
          y: by,
          scale: clamp(bs, 0.04, 4),
          label: String(bm.label || `书签 ${slot}`).trim().slice(0, 24) || `书签 ${slot}`,
        };
      }
    }
    board.bookmarks = cleanBookmarks;
    board.appearance = PaperSurface.normalizeAppearance(board.paper, board.appearance);
    board.appearanceHistory ||= board.paperHistory.map(index => PaperSurface.defaultAppearance(index));
    board.appearanceHistory = board.appearanceHistory.map(value => PaperSurface.normalizeAppearance(board.paper, value));
    if (!board.worldVersion) {
      for (const note of board.notes) { note.x = 80 + note.x * 920; }
      board.worldVersion = 1;
    }
  }
  target.recent = Array.isArray(target.recent)
    ? [...new Set(target.recent.map(id => String(id)).filter(id => seenIds.has(id)))]
    : [];
  const trashIds = new Set();
  target.trash = Array.isArray(target.trash)
    ? target.trash.filter(b => b && typeof b === "object" && !seenIds.has(String(b.id || ""))).map(b => {
        let id = String(b.id || createId());
        if (trashIds.has(id)) id = createId();
        trashIds.add(id);
        b.id = id;
        b.title = String(b.title || "未命名画布");
        b.paper = Number.isInteger(b.paper) ? clamp(b.paper, 0, papers.length - 1) : 2;
        b.appearance = PaperSurface.normalizeAppearance(b.paper, b.appearance);
        b.notes = Array.isArray(b.notes)
          ? b.notes.filter(n => n && typeof n === "object").map(n => {
              if (typeof n.image === "string" && n.image) {
                const safeImg = window.MediaStore?.isRef?.(n.image) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(n.image);
                if (!safeImg) n.image = "";
              }
              return n;
            })
          : [];
        b.items = Array.isArray(b.items) ? b.items : [];
        b.deletedAt = Number(b.deletedAt) || Date.now();
        return b;
      }).slice(0, 30)
    : [];
  const validKinds = new Set(["character", "scene", "prop"]);
  const seedProjectMap = new Map(seedAssets.map(a => [a.id, a.project || ""]));
  if (!Array.isArray(target.assets)) target.assets = structuredClone(seedAssets);
  else {
    const assetIds = new Set();
    target.assets = target.assets
      .filter(item => item && typeof item === "object" && String(item.name || "").trim())
      .map(item => {
        let id = String(item.id || createId());
        if (assetIds.has(id)) id = createId();
        assetIds.add(id);
        const name = String(item.name).trim().slice(0, 40);
        const rawProject = item.project !== undefined ? String(item.project || "").trim() : (seedProjectMap.get(id) || "");
        return {
          id,
          kind: validKinds.has(item.kind) ? item.kind : "character",
          name,
          linkTerms: name,
          project: rawProject.slice(0, 60),
          summary: String(item.summary || "").trim().slice(0, 120),
          body: String(item.body || "").trim().slice(0, 6000),
          image: typeof item.image === "string" && (window.MediaStore?.isRef?.(item.image) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(item.image)) ? item.image : "",
        };
      });
  }
  target.linkWidthDefaultVersion = 1;
  target.sampleVersion = currentSampleVersion;
  return target;
}
normalizeWorkspaceState(state);
if (migratedSamples) {
  try { localStorage.setItem(storageKey, JSON.stringify(state)); } catch {}
}

let toastNode = null, toastTimer = 0;
function showToast(message, tone = "info") {
  if (!toastNode) {
    toastNode = make("div", "workspace-toast");
    toastNode.id = "workspace-toast";
    toastNode.setAttribute("role", "status");
    toastNode.setAttribute("aria-live", "polite");
    document.body.append(toastNode);
  }
  clearTimeout(toastTimer);
  toastNode.textContent = message;
  toastNode.dataset.tone = tone;
  toastNode.hidden = false;
  toastTimer = setTimeout(() => { if (toastNode) toastNode.hidden = true; }, tone === "error" ? 7000 : 3800);
}
let saveTimer = 0;
let pendingSave = false;
let saveStateFadeTimer = 0;
const boardDirtyFormal = new Set();
const boardLastFormalSave = new Map();
const boardLastContentSig = new Map();

function computeBoardContentSig(board) {
  if (!board) return "";
  try {
    return JSON.stringify({
      t: board.title || "",
      p: board.paper,
      a: board.appearance || null,
      ad: board.activeDraftId || "",
      o: board.order || [],
      d: (board.drafts || []).map(dr => ({
        id: dr.id,
        name: dr.name,
        order: dr.order || [],
        chapterUnit: dr.chapterUnit || "章",
        chapters: dr.chapters || [],
        exportOverrides: dr.exportOverrides || null,
      })),
      n: (board.notes || []).map(n => ({
        id: n.id,
        x: n.x,
        y: n.y,
        width: n.width,
        imageWidth: n.imageWidth || 0,
        tilt: n.tilt || 0,
        locked: Boolean(n.locked),
        paperTitle: n.paperTitle || "",
        body: typeof paperText === "function" ? paperText(n) : (n.body || n.text || ""),
        paperColor: n.paperColor || "",
        textStyle: n.textStyle || null,
        entityKind: n.entityKind || "",
        linkTerms: n.linkTerms || "",
        imageLen: typeof n.image === "string" ? n.image.length : 0,
        imageHead: typeof n.image === "string" ? n.image.slice(0, 32) : "",
        contentsLen: Array.isArray(n.contents) ? n.contents.length : 0,
        inkCount: Array.isArray(n.contents) ? n.contents.filter(c => c?.kind === "ink").length : 0,
      })),
      i: (board.items || []).map(it => {
        if (!it) return null;
        const copy = { ...it };
        delete copy._renderedWidth;
        delete copy._renderedHeight;
        return copy;
      }),
      c: board.connections || [],
      ls: board.linkStyle || null,
      b: board.braces || [],
      bs: board.braceStyle || null,
      g: board.groups || [],
      bm: board.bookmarks || null,
    });
  } catch {
    return String(board.updated || Date.now());
  }
}

function countBoardStats(board) {
  if (!board) return { noteCount: 0, charCount: 0, groupCount: 0 };
  const notes = Array.isArray(board.notes) ? board.notes : [];
  if (typeof computeBoardWordStats === "function") {
    const ws = computeBoardWordStats(board);
    return {
      noteCount: notes.length,
      charCount: ws?.totalChars || 0,
      groupCount: Array.isArray(board.groups) ? board.groups.length : 0,
    };
  }
  const items = Array.isArray(board.items) ? board.items : [];
  let chars = 0;
  const countText = s => String(s || "").replace(/\s+/g, "").length;
  for (const n of notes) {
    const bodyStr = typeof paperText === "function" ? paperText(n) : (n.body || n.text || "");
    chars += countText(n.paperTitle) + countText(bodyStr);
  }
  for (const it of items) {
    if (it?.kind === "text" || it?.type === "text") chars += countText(it.text);
  }
  return {
    noteCount: notes.length,
    charCount: chars,
    groupCount: Array.isArray(board.groups) ? board.groups.length : 0,
  };
}

function updateSaveStatusUI(customLabel = "") {
  const isDirty = Boolean(active && boardDirtyFormal.has(active.id));
  const saveKeyHint = typeof isMacPlatform === "function" && isMacPlatform() ? "⌘S" : "Ctrl+S";
  const label = !canSave
    ? "保存异常"
    : customLabel
      ? customLabel
      : isDirty
        ? `未正式保存 · ${saveKeyHint}`
        : (pendingSave ? "保存中…" : "已保存");
  const el = $("save-state");
  if (el) {
    el.textContent = label;
    el.classList.toggle("is-error", !canSave);
    el.classList.toggle("is-dirty", canSave && isDirty && !customLabel);
    el.classList.add("is-visible");
    clearTimeout(saveStateFadeTimer);
    if (canSave && !pendingSave && (!isDirty || Boolean(customLabel))) {
      saveStateFadeTimer = setTimeout(() => {
        if (active && boardDirtyFormal.has(active.id)) {
          updateSaveStatusUI();
        } else {
          el.classList.remove("is-visible");
        }
      }, customLabel ? 2400 : 1800);
    }
  }
  if (active) {
    const tip = `${active.title} · ${label}（单击重命名 · 右键更多操作）`;
    const titleEl = $("board-title");
    if (titleEl) {
      titleEl.title = tip;
      if (titleEl.parentElement) titleEl.parentElement.title = tip;
    }
  }
}
function serializeWorkspaceState() {
  return JSON.stringify(state, window.MediaStore ? window.MediaStore.dehydrateReplacer : undefined);
}
let saveIdleHandle = 0;
function cancelPendingIdleSave() {
  if (saveIdleHandle) {
    if (typeof cancelIdleCallback === "function") cancelIdleCallback(saveIdleHandle);
    else clearTimeout(saveIdleHandle);
    saveIdleHandle = 0;
  }
}
function commitSaveNow(options = {}) {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; }
  cancelPendingIdleSave();
  pendingSave = false;
  let serialized = "";
  try {
    serialized = serializeWorkspaceState();
    localStorage.setItem(storageKey, serialized);
    canSave = true;
    saveWarned = false;
  } catch {
    if (serialized && window.MediaStore?.isAvailable?.()) {
      window.MediaStore.saveWorkspaceBackup(storageKey, serialized).then(ok => {
        if (ok) {
          canSave = true;
          saveWarned = false;
          updateSaveStatusUI();
        }
      });
    }
    canSave = false;
    if (!saveWarned) {
      saveWarned = true;
      showToast("本机存储空间不足或被浏览器限制，请及时导出 JSON 备份。", "error");
    }
  }
  if (!options?.nonContent && active && !$("editor")?.hidden) {
    const nextSig = computeBoardContentSig(active);
    const prevSig = boardLastContentSig.get(active.id);
    if (prevSig !== undefined && nextSig !== prevSig) {
      boardDirtyFormal.add(active.id);
      window.BoardAutoBackup?.schedule?.(active);
    } else if (prevSig === undefined) {
      boardLastContentSig.set(active.id, nextSig);
    }
  }
  if (!options?.nonContent && !window.ShiyeDesktop?.isDesktop) {
    window.GitHubSync?.scheduleAutoPush?.(5000, active?.id);
  } else if (!options?.nonContent && window.GitHubSync?.isEnabled?.()) {
    window.GitHubSync?.markLocalActivity?.(active?.id);
  }
  updateSaveStatusUI();
}
function save(options = {}) {
  if (options && options.deferred) {
    pendingSave = true;
    const nonContent = Boolean(options.nonContent);
    if (saveTimer) clearTimeout(saveTimer);
    cancelPendingIdleSave();
    saveTimer = setTimeout(() => {
      saveTimer = 0;
      if (!pendingSave) return;
      if (boardIrisCleanup) {
        save({ deferred: true, delay: 420, nonContent });
        return;
      }
      if (typeof requestIdleCallback === "function") {
        saveIdleHandle = requestIdleCallback(() => {
          saveIdleHandle = 0;
          if (pendingSave) commitSaveNow({ nonContent });
        }, { timeout: 900 });
      } else {
        commitSaveNow({ nonContent });
      }
    }, Number(options.delay) || 360);
    return;
  }
  commitSaveNow(options);
}
function flushPendingSave() {
  try {
    if (typeof inlineEdit !== "undefined" && inlineEdit?.flush) inlineEdit.flush();
    else if (typeof finishInlinePaper === "function") finishInlinePaper(true, false);
  } catch {}
  try { if (typeof finishTextEditing === "function") finishTextEditing(); } catch {}
  try {
    const activeExportEd = $("export-sheet-body")?.querySelector?.('[contenteditable="true"]');
    if (activeExportEd) {
      if (activeExportEd.matches("p[data-export-item][data-export-para]")) syncExportParagraphFromDom(activeExportEd);
      else if (activeExportEd.matches("h3[data-export-title]")) syncExportTitleFromDom(activeExportEd);
    }
    if (!$("export-page")?.hidden && exportState?.dirtyText && exportState?.savedLocalOnly) {
      persistExportLocalOverridesToDraft();
    }
  } catch {}
  if (typeof assetInlineSaveTimer !== "undefined" && assetInlineSaveTimer) {
    clearTimeout(assetInlineSaveTimer);
    assetInlineSaveTimer = 0;
    pendingSave = true;
  }
  if (pendingSave || saveTimer || saveIdleHandle) commitSaveNow({ nonContent: true });
  window.MediaStore?.flushWrites?.();
}
window.addEventListener("pagehide", flushPendingSave);
window.addEventListener("beforeunload", event => {
  flushPendingSave();
  if (!window.ShiyeDesktop?.isDesktop && !$("export-page")?.hidden && ((exportState?.dirtyText && !exportState?.savedLocalOnly) || exportAiReview)) {
    event.preventDefault();
    event.returnValue = "";
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushPendingSave();
});

function make(tag, cls, value) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (value != null) node.textContent = value;
  return node;
}
function icon(name) {
  const template = document.createElement("template");
  template.innerHTML = paperIcons[name];
  const svg = template.content.firstElementChild;
  svg.classList.add("icon");
  svg.setAttribute("aria-hidden", "true");
  return svg;
}
function button(text, action, cls, glyph) {
  const node = make("button", cls, text);
  node.type = "button";
  if (glyph) node.prepend(icon(glyph));
  if (action) node.addEventListener("click", action);
  return node;
}
function applyPaper(node, index, appearance) {
  node.dataset.paper = index;
  PaperSurface.apply(node, index, appearance);
}
function cover(board) {
  const image = make("div", "cover");
  applyPaper(image, board.paper, board.appearance);
  const paper = make("div", "cover-paper");
  paper.append(make("span", "", board.notes[0]?.title || board.title));
  image.append(paper);
  return image;
}
function renderHome() {
  closeBoardMenu();
  state.trash = Array.isArray(state.trash) ? state.trash : [];
  const emptyTrashBtn = $("empty-trash-btn");
  if (emptyTrashBtn) emptyTrashBtn.hidden = !(filter === "trash" && state.trash.length > 0);

  const recent = state.recent.map(id => state.boards.find(board => board.id === id)).filter(Boolean);
  const needle = $("search").value.trim().toLowerCase();
  const isTrash = filter === "trash";
  const sourceList = isTrash ? state.trash : (filter === "recent" ? recent : state.boards);
  const filtered = sourceList.filter(board =>
    (isTrash || filter !== "starred" || board.favorite) &&
    (!needle || [board.title, ...(board.items || []).map(item => item.text || ""), ...(board.notes || []).flatMap(note => [note.title || "", note.body || ""])].some(value => value.toLowerCase().includes(needle)))
  );
  filtered.sort($("sort").value === "title"
    ? (a, b) => a.title.localeCompare(b.title, "zh-CN")
    : isTrash
      ? (a, b) => (b.deletedAt || 0) - (a.deletedAt || 0)
      : (a, b) => (b.updated || 0) - (a.updated || 0));
  $("home-title").textContent = { all: "我的画布", recent: "最近打开", starred: "个人收藏", trash: "回收站" }[filter] || "我的画布";
  $("board-count").textContent = isTrash
    ? `${filtered.length} 个已删除画布`
    : (needle ? `${filtered.length} 个搜索结果` : `${filtered.length} 个画布`);
  $("resume").replaceChildren();
  const tiles = $("boards");
  window.PaperSurface?.unobserveCovers?.(tiles);
  tiles.classList.toggle("list", layout === "list");
  tiles.replaceChildren();
  for (const board of filtered) {
    const tile = make("article", `library-card${isTrash ? " is-trashed" : ""}`);
    if (isTrash) {
      const preview = make("div", "card-open trash-card-preview");
      const info = make("div", "card-info");
      info.append(make("h3", "", board.title));
      const d = new Date(board.deletedAt || Date.now());
      const stamp = `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      info.append(make("p", "trash-card-meta", `删除于 ${stamp} · ${(board.notes || []).length} 张纸片`));
      const acts = make("div", "trash-card-actions");
      const restoreBtn = button("还原画布", () => restoreBoardFromTrash(board.id), "primary");
      restoreBtn.dataset.restoreTrashBoard = board.id;
      const purgeBtn = button("彻底删除", () => confirmPermanentDeleteBoard(board), "danger");
      purgeBtn.dataset.purgeTrashBoard = board.id;
      acts.append(restoreBtn, purgeBtn);
      preview.append(cover(board), info, acts);
      tile.append(preview);
      tiles.append(tile);
      continue;
    }
    const open = button("", event => {
      const rect = event.currentTarget.getBoundingClientRect();
      const hasPoint = !!(event.clientX || event.clientY);
      openBoard(board, {
        x: hasPoint ? event.clientX : rect.left + rect.width / 2,
        y: hasPoint ? event.clientY : rect.top + rect.height / 2,
      });
    }, "card-open");
    open.setAttribute("aria-label", `打开${board.title}`);
    const info = make("div", "card-info");
    const h3 = make("h3", "", board.title);
    const ghSyncOn = Boolean(window.GitHubSync?.isEnabled?.());
    const localSyncOn = Boolean(window.CloudSync?.isEnabled?.());
    if ((ghSyncOn || localSyncOn) && board.syncEnabled !== false) {
      const bStatus = ghSyncOn
        ? window.GitHubSync.getBoardStatus(board.id)
        : window.CloudSync.getBoardStatus(board.id);
      if (bStatus && bStatus !== "local-only") {
        const dot = make("span", "card-sync-dot");
        dot.dataset.syncStatus = bStatus;
        const cloudLabel = ghSyncOn ? "GitHub 云端" : "云盘";
        dot.title = {
          synced: `已与${cloudLabel}同步`,
          "local-newer": ghSyncOn ? "有本地改动待同步（按 Ctrl+S 上传至 GitHub）" : "有本地改动待同步",
          "remote-newer": `${cloudLabel}有更新版本可拉取`,
          conflict: `与${cloudLabel}存在冲突，点击左下角云同步图标处理`,
        }[bStatus] || "已开启云同步";
        h3.append(dot);
      }
    }
    info.append(h3);
    open.append(cover(board), info);
    const more = button("", event => boardMenu(board, event.currentTarget), "card-more icon-button", "more-horizontal");
    more.setAttribute("aria-label", `${board.title}的更多操作`);
    more.dataset.board = board.id;
    more.setAttribute("aria-haspopup", "menu");
    more.setAttribute("aria-controls", "board-menu");
    more.setAttribute("aria-expanded", "false");
    tile.append(open, more);
    tiles.append(tile);
  }
  if (!filtered.length) {
    const emptyWrap = make("div", "empty-library-card");
    if (needle) {
      emptyWrap.append(
        make("p", "empty-library-title", "没有找到匹配的画布"),
        make("p", "empty-library-sub", "换个关键词试试，或清空搜索查看全部画布。"),
        button("清空搜索", () => { $("search").value = ""; renderHome(); })
      );
    } else if (filter === "trash") {
      emptyWrap.append(
        make("p", "empty-library-title", "回收站是空的"),
        make("p", "empty-library-sub", "删除的画布会先暂存在这里，随时可以一键还原。")
      );
    } else if (filter === "starred") {
      emptyWrap.append(
        make("p", "empty-library-title", "还没有收藏的画布"),
        make("p", "empty-library-sub", "点击画布卡片右上角 ··· 菜单即可加入收藏。")
      );
    } else {
      const emptyBtns = make("div", "empty-library-actions");
      emptyBtns.append(
        button("新建画布", newBoard, "primary", "plus"),
        button("导入画布", () => triggerHomeImportBoard(), "", "upload")
      );
      emptyWrap.append(
        make("p", "empty-library-title", "这里还是空白纸桌"),
        make("p", "empty-library-sub", "新建第一张画布，或直接导入已有的画布 JSON 文件。"),
        emptyBtns
      );
    }
    tiles.append(emptyWrap);
  }
  if (typeof updateHomeScrollbar === "function") requestAnimationFrame(() => updateHomeScrollbar(false));
}

function showDialog(title, contents, reading = false) {
  $("dialog-title").textContent = title;
  $("dialog-body").replaceChildren(contents);
  $("dialog").classList.toggle("read-dialog", reading);
  $("dialog").classList.remove("prefs-dialog");
  if (!$("dialog").open) $("dialog").showModal();
}
function formDialog(title, fields, confirm, onSubmit) {
  const form = make("form", "dialog-form");
  for (const { key, label, value = "", multiline = false } of fields) {
    const wrapper = make("label", "", label);
    const field = make(multiline ? "textarea" : "input");
    field.name = key;
    field.value = value;
    field.required = !multiline;
    field.maxLength = multiline ? 4000 : 80;
    wrapper.append(field);
    form.append(wrapper);
  }
  const submit = button(confirm, null, "primary");
  submit.type = "submit";
  form.append(submit);
  form.addEventListener("submit", event => {
    event.preventDefault();
    const data = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]));
    if (!data.title) {
      form.elements.title.focus();
      return;
    }
    $("dialog").close();
    onSubmit(data);
  });
  showDialog(title, form);
  form.querySelector("input").focus();
  form.querySelector("input").select();
}
function newBoard() {
  formDialog("新建画布", [{ key: "title", label: "画布名称", value: "未命名画布" }], "创建画布", ({ title }) => {
    const prefPaper = Number(window.WorkspacePrefs?.get?.("defaultPaper"));
    const usePreset = Number.isInteger(prefPaper) && prefPaper >= 0 && prefPaper < papers.length;
    const paperIdx = usePreset ? prefPaper : state.lastPaper;
    const initialAppearance = usePreset ? PaperSurface.defaultAppearance(paperIdx) : structuredClone(state.lastAppearance);
    const board = { id: createId(), title, paper: paperIdx, appearance: initialAppearance, appearanceHistory: [structuredClone(initialAppearance)], paperHistory: [paperIdx], favorite: false, syncEnabled: true, notes: [], items: [], connections: [], bookmarks: {}, order: [], drafts: [{ id: "draft-1", name: "文稿一", order: [] }], activeDraftId: "draft-1", camera: { x: 0, y: 0, scale: 1 }, worldVersion: 1 };
    state.boards.push(board);
    openBoard(board);
  });
}
function closeBoardMenu(restore = false) {
  if (!boardMenuState && $("board-menu")?.hidden) return;
  const anchor = boardMenuState?.anchor;
  boardMenuState = null;
  $("board-menu").hidden = true;
  anchor?.setAttribute("aria-expanded", "false");
  if (restore && anchor?.isConnected) anchor.focus({ preventScroll: true });
}
function boardMenu(board, anchor) {
  if (boardMenuState?.anchor === anchor) { closeBoardMenu(); return; }
  closeBoardMenu();
  const menu = $("board-menu"); menu.replaceChildren();
  const action = (name, label, glyph, run) => {
    const node = button("", () => { closeBoardMenu(); run(); }, "", glyph);
    node.dataset.boardAction = name; node.title = label; node.setAttribute("aria-label", label); node.setAttribute("role", "menuitem");
    menu.append(node); return node;
  };
  action("rename", "重命名", "pen-line", () => formDialog("重命名画布", [{ key: "title", label: "画布名称", value: board.title }], "保存", ({ title }) => {
      board.title = title;
      board.updated = Date.now();
      save();
      renderHome();
    }));
  const favorite = action("favorite", board.favorite ? "取消收藏" : "收藏画布", "star", () => {
      board.favorite = !board.favorite;
      save();
      renderHome();
    });
  favorite.setAttribute("role", "menuitemcheckbox"); favorite.setAttribute("aria-checked", String(board.favorite));
  if (board.favorite) favorite.querySelector("svg").style.fill = "currentColor";
  action("duplicate", "创建副本", "file-text", () => {
      const copy = structuredClone(board);
      copy.id = createId();
      copy.favorite = false;
      copy.title += " · 副本";
      copy.updated = Date.now();
      state.boards.push(copy);
      save();
      renderHome();
    });
  action("export-board", "导出此画布 (JSON)", "download", () => exportSingleBoard(board));
  action("import-board", "导入此画布 (JSON)", "upload", () => triggerSingleBoardImport(board));
  if (window.CloudSync?.isAvailable?.()) {
    const enabled = board.syncEnabled !== false;
    const syncNode = action("sync", enabled ? "云同步已开启（点击管理或关闭此画布同步）" : "开启此画布云同步", "cloud-check", () => {
      if (!window.CloudSync.isEnabled()) {
        window.CloudSync.openDialog();
        return;
      }
      board.syncEnabled = !enabled;
      save();
      renderHome();
      window.CloudSync.refreshStatus();
      showToast(board.syncEnabled ? `已开启「${board.title}」云同步` : `已暂停「${board.title}」云同步（仅存本机）`);
    });
    syncNode.setAttribute("role", "menuitemcheckbox");
    syncNode.setAttribute("aria-checked", String(enabled));
    if (enabled && window.CloudSync.isEnabled()) syncNode.style.color = "#3d7a3a";
  }
  const del = action("delete", "删除画布", "trash-2", () => confirmDeleteBoard(board));
  del.classList.add("danger");
  boardMenuState = { anchor };
  anchor.setAttribute("aria-expanded", "true");
  menu.hidden = false;
  const rect = anchor.getBoundingClientRect(), box = menu.getBoundingClientRect();
  menu.style.left = `${clamp(rect.left - 5, 8, innerWidth - box.width - 8)}px`;
  menu.style.top = `${clamp(rect.bottom + 5 + box.height <= innerHeight - 8 ? rect.bottom + 5 : rect.top - box.height - 5, 8, innerHeight - box.height - 8)}px`;
  menu.querySelector("button").focus({ preventScroll: true });
}
document.addEventListener("pointerdown", event => {
  if (boardMenuState && !$("board-menu").contains(event.target) && !boardMenuState.anchor.contains(event.target)) closeBoardMenu();
}, true);
document.addEventListener("focusin", event => {
  if (boardMenuState && !$("board-menu").contains(event.target) && !boardMenuState.anchor.contains(event.target)) closeBoardMenu();
});
$("board-menu").addEventListener("keydown", event => {
  if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeBoardMenu(true); return; }
  if (event.key === "Tab") { closeBoardMenu(true); return; }
  const nodes = [...$("board-menu").querySelectorAll("button")];
  let index = nodes.indexOf(document.activeElement);
  if (event.key === "ArrowRight" || event.key === "ArrowDown") index = (index + 1) % nodes.length;
  else if (event.key === "ArrowLeft" || event.key === "ArrowUp") index = (index + nodes.length - 1) % nodes.length;
  else if (event.key === "Home") index = 0;
  else if (event.key === "End") index = nodes.length - 1;
  else return;
  event.preventDefault(); nodes[index].focus();
});
window.addEventListener("resize", () => closeBoardMenu());
document.addEventListener("scroll", () => closeBoardMenu(), true);
let boardIrisCleanup = null;
let savedHomeScrollY = 0;
function cancelBoardIrisTransition() {
  if (!boardIrisCleanup) return;
  const finish = boardIrisCleanup;
  boardIrisCleanup = null;
  finish(true);
}
function enterPage(node) {
  if (!node) return;
  node.classList.remove("page-entering");
  void node.offsetWidth;
  node.classList.add("page-entering");
  node.addEventListener("animationend", event => {
    if (event.target === node) node.classList.remove("page-entering");
  }, { once: true });
}
function hideAllPages() {
  cancelBoardIrisTransition();
  if (typeof hideHomeScrollbarImmediate === "function") hideHomeScrollbarImmediate();
  $("home").hidden = true;
  $("home-library").hidden = true;
  $("assets-page").hidden = true;
  $("editor").hidden = true;
  $("export-page").hidden = true;
}
function syncHomeSidebar() {
  document.querySelectorAll("#home [data-filter]").forEach(node => {
    node.setAttribute("aria-pressed", String(node.dataset.filter === filter));
  });
}
function openBoard(board, transitionOrigin = null) {
  dismissSplash(true);
  finishInlinePaper();
  closeBoardMenu();
  const home = $("home");
  const homeLib = $("home-library");
  const wasIrisRunning = Boolean(boardIrisCleanup);
  const fromHome = !wasIrisRunning && !home.hidden && $("assets-page").hidden;
  const currentScrollY = fromHome
    ? Math.max(0, Math.round(window.scrollY || document.documentElement.scrollTop || 0))
    : savedHomeScrollY;
  if (fromHome) savedHomeScrollY = currentScrollY;
  const homeWidthBefore = fromHome ? Math.round(home.getBoundingClientRect().width) : 0;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const irisPref = window.WorkspacePrefs?.get?.("irisSpeed") || "standard";
  const IRIS_DURATION = irisPref === "fast" ? 450 : 780;
  const useIris = fromHome && transitionOrigin && !reduced && irisPref !== "off";
  cancelBoardIrisTransition();
  if (typeof hideHomeScrollbarImmediate === "function") hideHomeScrollbarImmediate();
  active = board;
  state.recent = [board.id, ...state.recent.filter(id => id !== board.id)];
  board.updated = Date.now();
  const directToExport = board.lastView === "export";
  let startIrisShrink = null;
  if (useIris) {
    window.__boardIrisActive = true;
    $("assets-page").hidden = true;
    $("export-page").hidden = !directToExport;
    $("editor").hidden = directToExport;
    if (directToExport) {
      $("export-page").classList.remove("page-entering");
    } else {
      $("editor").classList.remove("page-entering");
      $("editor").classList.add("iris-locked");
    }
    const x = clamp(Math.round(transitionOrigin.x), 0, innerWidth);
    const y = clamp(Math.round(transitionOrigin.y), 0, innerHeight);
    const maxR = Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)));
    home.classList.remove("page-entering");
    home.classList.add("board-iris-exit");
    if (homeWidthBefore > 0) home.style.width = `${homeWidthBefore}px`;
    if (homeLib && currentScrollY > 0) {
      homeLib.style.marginTop = `${-currentScrollY}px`;
    }
    home.style.clipPath = `circle(${maxR}px at ${x}px ${y}px)`;
    let raf1 = 0;
    let raf2 = 0;
    let timerId = 0;
    let safetyTimerId = 0;
    let irisAnim = null;
    const done = (cancelled = false) => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      clearTimeout(timerId);
      clearTimeout(safetyTimerId);
      window.__boardIrisActive = false;
      $("editor").classList.remove("iris-locked");
      if (irisAnim) {
        try { irisAnim.cancel(); } catch {}
        irisAnim = null;
      }
      home.classList.remove("board-iris-exit");
      home.style.transition = "";
      home.style.clipPath = "";
      home.style.width = "";
      if (homeLib) {
        homeLib.style.marginTop = "";
        homeLib.style.transform = "";
      }
      if (boardIrisCleanup === done) boardIrisCleanup = null;
      if (!cancelled && active) {
        if (directToExport && !$("export-page").hidden) {
          home.hidden = true;
          if (homeLib) homeLib.hidden = true;
          $("export-home")?.focus({ preventScroll: true });
        } else if (!$("editor").hidden) {
          home.hidden = true;
          if (homeLib) homeLib.hidden = true;
          queuePaperPaint({ cameraOnly: true, scaleChanged: false });
          window.CanvasMap?.render();
          renderDraft();
          window.AgentPanel?.render();
          if (typeof renderAssetDock === "function") renderAssetDock();
          $("back").focus({ preventScroll: true });
        }
      }
    };
    boardIrisCleanup = done;
    startIrisShrink = () => {
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          if (boardIrisCleanup !== done) return;
          if (typeof home.animate === "function") {
            irisAnim = home.animate(
              [
                { clipPath: `circle(${maxR}px at ${x}px ${y}px)` },
                { clipPath: `circle(0px at ${x}px ${y}px)` },
              ],
              { duration: IRIS_DURATION, easing: "cubic-bezier(.22, .52, .32, 1)", fill: "forwards" }
            );
            irisAnim.ready?.then(() => {
              if (boardIrisCleanup !== done || !irisAnim) return;
              if (Number(irisAnim.currentTime) > 32) irisAnim.currentTime = 0;
              clearTimeout(timerId);
              timerId = setTimeout(() => { if (boardIrisCleanup === done) done(false); }, IRIS_DURATION + 200);
            }).catch(() => {});
            irisAnim.onfinish = () => { if (boardIrisCleanup === done) done(false); };
            safetyTimerId = setTimeout(() => { if (boardIrisCleanup === done) done(false); }, IRIS_DURATION + 950);
          } else {
            home.style.transition = `clip-path ${IRIS_DURATION}ms cubic-bezier(.22, .52, .32, 1)`;
            home.style.clipPath = `circle(0px at ${x}px ${y}px)`;
            timerId = setTimeout(() => { if (boardIrisCleanup === done) done(false); }, IRIS_DURATION + 160);
          }
        });
      });
    };
  } else {
    hideAllPages();
    if (directToExport) {
      $("export-page").hidden = false;
      enterPage($("export-page"));
    } else {
      $("editor").hidden = false;
      enterPage($("editor"));
    }
  }
  $("board-title").textContent = board.title;
  $("paper").value = board.paper;
  highlightUnplacedNotes = false;
  resetCanvasSession();
  $("drop-zone").scrollTop = 0;
  setDrawer(false);
  if (!boardDirtyFormal.has(board.id)) {
    boardLastContentSig.set(board.id, computeBoardContentSig(board));
  }
  save(useIris ? { deferred: true, delay: IRIS_DURATION + 320, nonContent: true } : { nonContent: true });
  if (directToExport) {
    for (const note of board.notes || []) {
      if (typeof normalizePaperNote === "function") normalizePaperNote(note);
    }
    prepareExportPageDom();
    if (!useIris) $("export-home")?.focus({ preventScroll: true });
  } else {
    board.lastView = "canvas";
    renderEditor({ deferSecondary: useIris });
    updateSaveStatusUI();
    if (!useIris) {
      if (typeof renderAssetDock === "function") renderAssetDock();
      $("back").focus({ preventScroll: true });
    }
  }
  startIrisShrink?.();
}
function updateEditor() {
  finishInlinePaper(true, false);
  active.updated = Date.now();
  save();
  renderEditor();
}
function setDrawer(open) {
  if (open) window.AgentPanel?.manuscriptOpening();
  drawerOpen = open;
  $("drawer").classList.toggle("open", open);
  $("drawer").style.transform = "";
  $("drawer-content").inert = !open;
  for (const id of ["drawer-toggle", "drawer-handle"]) $(id).setAttribute("aria-expanded", String(open));
  $("workspace").classList.toggle("manuscript-open", open);
  $("editor").classList.toggle("manuscript-open", open);
  $("workspace").style.setProperty("--manuscript-inset", open ? `${$("drawer").offsetWidth}px` : "0px");
  window.CanvasMap?.render();
  handle.replaceChildren(icon(open ? "chevron-left" : "panel-right"));
  handle.firstElementChild.style.transform = open ? "" : "scaleX(-1)";
  handle.title = open ? "收起文稿（点击或向左拖动）" : "展开文稿（点击或向右拖动）";
  handle.setAttribute("aria-label",handle.title);
  window.AgentPanel?.layout();
}
function confirmDeleteBoard(board) {
  const wrap = make("div", "dialog-confirm");
  const ghEnabled = Boolean(window.GitHubSync?.isEnabled?.()) && board.syncEnabled !== false;
  wrap.append(make("p", "", ghEnabled
    ? `将「${board.title}」移至回收站吗？已开启 GitHub 云同步，可选择仅删除本机，或同时从云端删除。`
    : `将「${board.title}」移至回收站吗？移入后可在左侧「回收站」随时一键还原。`));
  const actions = make("div", "dialog-confirm-actions");
  const cancelBtn = button("取消", () => $("dialog").close());
  const doLocalTrash = () => {
    state.boards = state.boards.filter(item => item.id !== board.id);
    state.recent = state.recent.filter(id => id !== board.id);
    state.trash = [{ ...structuredClone(board), deletedAt: Date.now() }, ...(state.trash || []).filter(item => item.id !== board.id)].slice(0, 30);
    $("dialog").close();
    save();
    renderHome();
    $("announce").textContent = `已将画布「${board.title}」移至回收站。`;
  };
  if (ghEnabled) {
    const localOnlyBtn = button("仅移至本机回收站", () => {
      doLocalTrash();
      showToast(`已将「${board.title}」移至本机回收站（云端副本保留）`);
    });
    localOnlyBtn.dataset.confirmDeleteBoard = board.id;
    const bothBtn = button("同时删除云端", async () => {
      bothBtn.disabled = true;
      bothBtn.textContent = "删除中…";
      const res = await window.GitHubSync.deleteBoardFromCloud(board.id, { interactive: false });
      doLocalTrash();
      if (res?.ok) showToast(`已将「${board.title}」移至回收站并同步删除云端副本`);
      else showToast(`已移至本机回收站，但云端删除失败：${res?.error || "请稍后重试"}`, "error");
    }, "danger-primary");
    bothBtn.dataset.confirmDeleteCloudBoard = board.id;
    actions.append(cancelBtn, localOnlyBtn, bothBtn);
  } else {
    const confirmBtn = button("移至回收站", () => {
      doLocalTrash();
      showToast(`已将「${board.title}」移至回收站，可随时还原`);
    }, "danger-primary");
    confirmBtn.dataset.confirmDeleteBoard = board.id;
    actions.append(cancelBtn, confirmBtn);
  }
  wrap.append(actions);
  showDialog("移至回收站", wrap);
  cancelBtn.focus();
}
function restoreBoardFromTrash(boardId) {
  const idx = (state.trash || []).findIndex(item => item.id === boardId);
  if (idx < 0) return false;
  const [board] = state.trash.splice(idx, 1);
  delete board.deletedAt;
  board.updated = Date.now();
  if (state.boards.some(b => b.id === board.id)) board.id = createId();
  state.boards.unshift(board);
  save();
  renderHome();
  window.MediaStore?.hydrateState?.({ boards: [board], assets: [] }, () => {
    refreshHydratedMediaUI();
    if (!$("home").hidden) renderHome();
  });
  showToast(`已还原画布「${board.title}」`);
  return true;
}
function confirmPermanentDeleteBoard(board) {
  const wrap = make("div", "dialog-confirm");
  const hasCloud = Boolean(window.GitHubSync?.hasBoardInCloud?.(board.id));
  wrap.append(make("p", "", hasCloud
    ? `确定要彻底删除「${board.title}」吗？检测到 GitHub 云端仍有该画布副本，可选择是否一并删除。`
    : `确定要彻底删除「${board.title}」吗？彻底删除后无法找回。`));
  const actions = make("div", "dialog-confirm-actions");
  const cancelBtn = button("取消", () => $("dialog").close());
  if (hasCloud) {
    const localBtn = button("仅彻底删除本机", () => {
      state.trash = (state.trash || []).filter(item => item.id !== board.id);
      $("dialog").close();
      save();
      renderHome();
      showToast(`已彻底删除本机「${board.title}」（云端副本保留）`);
    });
    const cloudBtn = button("同时删除云端", async () => {
      cloudBtn.disabled = true;
      cloudBtn.textContent = "删除中…";
      const res = await window.GitHubSync.deleteBoardFromCloud(board.id, { interactive: false });
      state.trash = (state.trash || []).filter(item => item.id !== board.id);
      $("dialog").close();
      save();
      renderHome();
      if (res?.ok) showToast(`已彻底删除「${board.title}」及云端副本`);
      else showToast(`已删除本机副本，云端删除失败：${res?.error || "请稍后重试"}`, "error");
    }, "danger-primary");
    actions.append(cancelBtn, localBtn, cloudBtn);
  } else {
    const confirmBtn = button("彻底删除", () => {
      state.trash = (state.trash || []).filter(item => item.id !== board.id);
      $("dialog").close();
      save();
      renderHome();
      showToast(`已彻底删除「${board.title}」`);
    }, "danger-primary");
    actions.append(cancelBtn, confirmBtn);
  }
  wrap.append(actions);
  showDialog("彻底删除画布", wrap);
  cancelBtn.focus();
}
function confirmEmptyTrash() {
  if (!state.trash?.length) return;
  const wrap = make("div", "dialog-confirm");
  wrap.append(make("p", "", `确定要清空回收站中的全部 ${state.trash.length} 个画布吗？此操作无法撤销。`));
  const actions = make("div", "dialog-confirm-actions");
  const cancelBtn = button("取消", () => $("dialog").close());
  const confirmBtn = button("清空回收站", () => {
    state.trash = [];
    $("dialog").close();
    save();
    renderHome();
    showToast("已清空回收站");
  }, "danger-primary");
  actions.append(cancelBtn, confirmBtn);
  wrap.append(actions);
  showDialog("清空回收站", wrap);
  cancelBtn.focus();
}
$("empty-trash-btn")?.addEventListener("click", confirmEmptyTrash);
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}
function downloadFile(content, filename, mime) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = make("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function parseWorkspaceBackup(raw) {
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (parsed && typeof parsed === "object" && parsed.kind === "single-board" && parsed.board) {
    throw new Error("该文件是单个画布的导出文件，请在主页对应画布卡片的「···」菜单中导入。");
  }
  const payload = parsed && typeof parsed === "object" && parsed.data && typeof parsed.data === "object" ? parsed.data : parsed;
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.boards)) {
    throw new Error("备份文件缺少有效的画布列表。");
  }
  for (const board of payload.boards) {
    if (!board || typeof board !== "object" || typeof board.title !== "string" || !Array.isArray(board.notes)) {
      throw new Error("备份文件中的画布数据结构不完整。");
    }
  }
  return normalizeWorkspaceState(structuredClone(payload));
}
async function exportWorkspaceBackup() {
  if (window.MediaStore?.hydrateState) {
    try { await window.MediaStore.hydrateState(state); } catch {}
  }
  const stamp = new Date().toISOString().slice(0, 10);
  const payload = { app: "paper-workspace", version: 1, exportedAt: new Date().toISOString(), data: state };
  downloadFile(JSON.stringify(payload, null, 2), `拾页笔记工程备份_${stamp}.json`, "application/json;charset=utf-8");
  showToast(`已导出整个工程（${state.boards.length} 个画布、${(state.assets || []).length} 项资产）`);
}
let pendingSingleBoardImportTarget = null;
function parseSingleBoardBackup(raw, targetBoard = null) {
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("文件内容不是有效的 JSON 对象。");
  }
  let candidate = null;
  if (parsed.board && typeof parsed.board === "object" && Array.isArray(parsed.board.notes)) {
    candidate = parsed.board;
  } else if (typeof parsed.title === "string" && Array.isArray(parsed.notes)) {
    candidate = parsed;
  } else {
    const list = Array.isArray(parsed.data?.boards) ? parsed.data.boards : (Array.isArray(parsed.boards) ? parsed.boards : null);
    if (list) {
      if (list.length === 1) {
        candidate = list[0];
      } else if (list.length > 1) {
        const matched = targetBoard
          ? list.find(b => b?.id === targetBoard.id) || list.find(b => b?.title === targetBoard.title)
          : null;
        if (matched) {
          candidate = matched;
        } else {
          throw new Error(`该文件包含 ${list.length} 个画布，属于整个工程备份；请前往「偏好设置 → 数据与备份」导入整个工程。`);
        }
      }
    }
  }
  if (!candidate || typeof candidate !== "object" || typeof candidate.title !== "string" || !Array.isArray(candidate.notes)) {
    throw new Error("未识别到有效的单个画布数据。");
  }
  const normalized = normalizeWorkspaceState({ boards: [structuredClone(candidate)], assets: [] });
  return normalized.boards[0];
}
async function exportSingleBoard(board) {
  if (!board) return;
  const copy = structuredClone(board);
  if (window.MediaStore?.hydrateState) {
    try { await window.MediaStore.hydrateState({ boards: [copy], assets: [] }); } catch {}
  }
  const stamp = new Date().toISOString().slice(0, 10);
  const safeTitle = String(copy.title || "未命名画布").replace(/[\\/:*?"<>|]/g, "_").trim() || "未命名画布";
  const payload = {
    app: "paper-workspace",
    kind: "single-board",
    version: 1,
    exportedAt: new Date().toISOString(),
    board: copy,
  };
  downloadFile(JSON.stringify(payload, null, 2), `${safeTitle}_${stamp}.json`, "application/json;charset=utf-8");
  showToast(`已导出画布「${copy.title}」`);
}
function triggerSingleBoardImport(targetBoard) {
  if (!targetBoard) return;
  const input = $("board-import-file");
  if (!input) return;
  pendingSingleBoardImportTarget = targetBoard;
  input.value = "";
  input.click();
}
function triggerHomeImportBoard() {
  const input = $("board-import-file");
  if (!input) return;
  pendingSingleBoardImportTarget = "__new__";
  input.value = "";
  input.click();
}
function importBoardsAsNewFromHome(raw) {
  let parsed;
  try {
    parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    showToast("导入画布失败：文件不是有效的 JSON 格式", "error");
    return false;
  }
  if (!parsed || typeof parsed !== "object") {
    showToast("导入画布失败：文件内容无效", "error");
    return false;
  }
  let rawList = [];
  if (parsed.board && typeof parsed.board === "object" && Array.isArray(parsed.board.notes)) {
    rawList = [parsed.board];
  } else if (typeof parsed.title === "string" && Array.isArray(parsed.notes)) {
    rawList = [parsed];
  } else {
    const list = Array.isArray(parsed.data?.boards) ? parsed.data.boards : (Array.isArray(parsed.boards) ? parsed.boards : []);
    rawList = list.filter(b => b && typeof b === "object" && typeof b.title === "string" && Array.isArray(b.notes));
  }
  if (!rawList.length) {
    showToast("导入画布失败：未识别到有效的画布数据", "error");
    return false;
  }
  const normalized = normalizeWorkspaceState({ boards: structuredClone(rawList), assets: [] });
  const created = [];
  for (const b of normalized.boards) {
    const copy = {
      ...b,
      id: createId(),
      favorite: false,
      syncEnabled: true,
      updated: Date.now(),
    };
    state.boards.unshift(copy);
    created.push(copy);
  }
  if (filter === "trash") {
    filter = "all";
    document.querySelectorAll("#home [data-filter]").forEach(node => {
      node.setAttribute("aria-pressed", String(node.dataset.filter === filter));
    });
  }
  save();
  renderHome();
  window.MediaStore?.hydrateState?.({ boards: created, assets: [] }, () => {
    refreshHydratedMediaUI();
    if (!$("home").hidden) renderHome();
  });
  window.CloudSync?.refreshStatus?.();
  const msg = created.length === 1
    ? `已导入新画布「${created[0].title}」`
    : `已导入 ${created.length} 个新画布`;
  $("announce").textContent = `${msg}。`;
  showToast(msg);
  return true;
}
$("import-board-home")?.addEventListener("click", () => triggerHomeImportBoard());
window.importBoardsAsNewFromHome = importBoardsAsNewFromHome;
function importSingleBoard(targetBoard, raw, skipConfirm = false) {
  if (!targetBoard) return false;
  let incoming;
  try {
    incoming = parseSingleBoardBackup(raw, targetBoard);
  } catch (error) {
    showToast(`导入画布失败：${error.message || "JSON 格式无效"}`, "error");
    return false;
  }
  const applyOverwrite = () => {
    const idx = state.boards.findIndex(b => b.id === targetBoard.id);
    if (idx < 0) return;
    const prev = state.boards[idx];
    const nextBoard = {
      ...incoming,
      id: prev.id,
      favorite: prev.favorite,
      syncEnabled: prev.syncEnabled,
      updated: Date.now(),
    };
    state.boards[idx] = nextBoard;
    if (active?.id === prev.id) {
      active = nextBoard;
      if (typeof resetCanvasSession === "function") resetCanvasSession();
      if (!$("editor").hidden) {
        $("board-title").textContent = active.title;
        $("paper").value = active.paper;
        renderEditor();
      } else if (!$("export-page").hidden) {
        prepareExportPageDom();
      }
    }
    $("dialog").close();
    save();
    renderHome();
    window.MediaStore?.hydrateState?.({ boards: [nextBoard], assets: [] }, () => {
      refreshHydratedMediaUI();
      if (!$("home").hidden) renderHome();
    });
    window.CloudSync?.refreshStatus?.();
    $("announce").textContent = `已导入并覆盖画布「${nextBoard.title}」。`;
    showToast(`已导入并覆盖画布「${nextBoard.title}」`);
  };
  const applyAsNew = () => {
    const newBoardCopy = {
      ...incoming,
      id: createId(),
      favorite: false,
      syncEnabled: true,
      updated: Date.now(),
    };
    state.boards.unshift(newBoardCopy);
    $("dialog").close();
    save();
    renderHome();
    window.MediaStore?.hydrateState?.({ boards: [newBoardCopy], assets: [] }, () => {
      refreshHydratedMediaUI();
      if (!$("home").hidden) renderHome();
    });
    window.CloudSync?.refreshStatus?.();
    $("announce").textContent = `已另存为新画布「${newBoardCopy.title}」。`;
    showToast(`已将导入画布另存为「${newBoardCopy.title}」`);
  };
  if (skipConfirm) { applyOverwrite(); return true; }
  const wrap = make("div", "dialog-confirm");
  wrap.append(make("p", "", `已读取画布「${incoming.title}」（含 ${incoming.notes.length} 张纸片）。仅操作单个画布，其他画布与资产库不会受影响：`));
  const actions = make("div", "dialog-confirm-actions");
  const cancelBtn = button("取消", () => $("dialog").close());
  const asNewBtn = button("另存为新画布", applyAsNew);
  asNewBtn.dataset.confirmImportBoardNew = "true";
  const overwriteBtn = button(`覆盖「${targetBoard.title}」`, applyOverwrite, "primary");
  overwriteBtn.dataset.confirmImportBoardOverwrite = "true";
  actions.append(cancelBtn, asNewBtn, overwriteBtn);
  wrap.append(actions);
  showDialog("导入单个画布", wrap);
  overwriteBtn.focus();
  return true;
}
function importWorkspaceBackup(raw, skipConfirm = false) {
  let next;
  try {
    next = parseWorkspaceBackup(raw);
  } catch (error) {
    showToast(`导入失败：${error.message || "JSON 格式无效"}`, "error");
    return false;
  }
  const applyImport = () => {
    try { finishInlinePaper?.(false, false); } catch {}
    try { finishTextEditing?.(); } catch {}
    if (typeof resetCanvasSession === "function") resetCanvasSession();
    active = null;
    boardDirtyFormal.clear();
    boardLastContentSig.clear();
    exportState.dirtyText = false;
    exportState.savedLocalOnly = false;
    exportAiReview = null;
    state = next;
    if (typeof penStyle === "function") state.penStyle = penStyle(state.penStyle);
    $("dialog").close();
    if (!$("editor").hidden || !$("export-page").hidden) {
      hideAllPages();
      $("home").hidden = false;
      $("home-library").hidden = false;
    }
    save();
    renderHome();
    if (typeof renderAssetsPage === "function" && !$("assets-page").hidden) renderAssetsPage();
    if (typeof renderAssetDock === "function") renderAssetDock();
    window.MediaStore?.hydrateState?.(state, () => {
      refreshHydratedMediaUI();
      if (!$("home").hidden) renderHome();
      if (!$("assets-page").hidden && typeof renderAssetsPage === "function") renderAssetsPage();
    });
    window.CloudSync?.refreshStatus?.();
    $("announce").textContent = `已恢复 ${state.boards.length} 个画布。`;
    showToast(`已从备份恢复 ${state.boards.length} 个画布`);
  };
  if (skipConfirm) { applyImport(); return true; }
  const wrap = make("div", "dialog-confirm");
  wrap.append(make("p", "", `备份中包含 ${next.boards.length} 个画布。确认导入将覆盖当前浏览器里的画布数据，是否继续？`));
  const actions = make("div", "dialog-confirm-actions");
  const cancelBtn = button("取消", () => $("dialog").close());
  const confirmBtn = button("确认恢复", applyImport, "primary");
  confirmBtn.dataset.confirmImportBackup = "true";
  actions.append(cancelBtn, confirmBtn);
  wrap.append(actions);
  showDialog("恢复数据备份", wrap);
  confirmBtn.focus();
  return true;
}
function copyPlainText(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).catch(() => fallbackCopyText(text));
  }
  return Promise.resolve(fallbackCopyText(text));
}
function fallbackCopyText(text) {
  const area = make("textarea", "agent-copy-field");
  area.value = text;
  document.body.append(area);
  area.select();
  try { document.execCommand("copy"); } finally { area.remove(); }
}
function positionNotes() {
  if (!active) return;
  const noteMap = new Map();
  for (const item of active.notes) noteMap.set(item.id, item);
  for (const node of $("notes").children) {
    const note = noteMap.get(node.dataset.note);
    if (!note) continue;
    node.style.left = `${note.x}px`;
    node.style.top = `${note.y}px`;
  }
}
function renderEditor(options = {}) {
  const deferSecondary = Boolean(options?.deferSecondary);
  applyPaper($("workspace"), active.paper, active.appearance);
  $("canvas-empty").hidden = active.notes.length + active.items.length + (active.braces?.length || 0) + (active.groups?.length || 0) > 0;
  const list = $("notes");
  const frag = document.createDocumentFragment();
  for (const note of active.notes) {
    if (deferSecondary) note._fastOpen = true;
    frag.append(makePaperArticle(note));
    delete note._fastOpen;
  }
  list.replaceChildren(frag);
  positionNotes();
  renderCanvas();
  if (!deferSecondary) renderDraft();
  window.PaperLinks?.render();
  window.PaperControls?.render();
  window.PaperGroups?.render();
  window.CanvasBookmarks?.syncButton?.();
  if (!deferSecondary) window.AgentPanel?.render();
}
let imageLoadRefreshFrame = 0;
function scheduleImageLoadRefresh() {
  if (imageLoadRefreshFrame) return;
  imageLoadRefreshFrame = requestAnimationFrame(() => {
    imageLoadRefreshFrame = 0;
    if (!active || $("editor").hidden) return;
    queuePaperPaint();
    window.PaperLinks?.render();
  });
}
function makePaperArticle(note) {
  normalizePaperNote(note);
  const paper = make("article", "paper-note");
  const hasNoteContent = (note.contents || []).some(item => item.kind === "ink" || (item.kind === "text" && item.text.trim()));
  paper.classList.toggle("paper-title-only", typeof isTitleOnlyPaper === "function" && isTitleOnlyPaper(note));
  paper.classList.toggle("paper-image-only", !!note.image && !hasNoteContent);
  paper.classList.toggle("paper-image-sized", !!note.image && !!note.imageSized);
  paper.classList.toggle("paper-locked", !!note.locked);
  paper.classList.toggle("paper-unplaced-highlight", Boolean(typeof highlightUnplacedNotes !== "undefined" && highlightUnplacedNotes && active && !active.order.includes(note.id)));
  paper.dataset.note = note.id;
  if (note.paperColor && /^#[\da-f]{6}$/i.test(note.paperColor)) paper.dataset.noteColor = note.paperColor.toLowerCase();
  paper.style.setProperty("--tilt", `${note.tilt || 0}deg`);
  paper.style.width = `${note.width}px`;
  paper.style.left = `${note.x}px`; paper.style.top = `${note.y}px`;
  paper.tabIndex = 0;
  let editTitle = false;
  paper.setAttribute("aria-label", `${note.paperTitle || note.title}${note.locked ? "（已锁定位置）" : ""}，双击或按回车编辑`);
  if (note.locked) {
    const lockBadge = make("span", "paper-lock-badge");
    lockBadge.title = "已锁定位置（右键可解锁）";
    lockBadge.setAttribute("aria-hidden", "true");
    lockBadge.append(icon("lock"));
    paper.append(lockBadge);
  }
  const entityKind = typeof normalizeEntityKind === "function" ? normalizeEntityKind(note.entityKind) : "";
  if (entityKind) {
    paper.dataset.entityKind = entityKind;
    const badge = make("span", "paper-entity-badge", entityKinds[entityKind].label);
    badge.dataset.entityKind = entityKind;
    paper.append(badge);
  }
  if (note.paperTitle) { const title = make("h3", "paper-title", note.paperTitle); applyPaperTitleStyle(title, note); paper.append(title); }
  if (note.image) {
    const imgWrap = make("div", "paper-note-image-wrap");
    const im = make("img", "paper-note-image");
    im.decoding = "async";
    im.draggable = false;
    if (window.MediaStore?.isRef?.(note.image)) im.dataset.mediaRef = note.image;
    im.src = window.MediaStore ? window.MediaStore.renderableSrc(note.image) : note.image;
    im.alt = note.paperTitle || note.title || "纸片配图";
    im.addEventListener("load", () => {
      if (!paper.isConnected || !active) return;
      note._renderedHeight = paper.offsetHeight;
      paper._paperDirty = true;
      scheduleImageLoadRefresh();
    });
    imgWrap.append(im);
    paper.append(imgWrap);
    if (!note.paperTitle && note.linkTerms) {
      paper.append(make("span", "paper-note-ref-pill", `引用：${note.linkTerms}`));
    }
  }
  paper.append(renderPaperContents(note));
  window.PaperControls?.attachResize?.(paper, note);
  let suppressFocusSelect = false;
  paper.addEventListener("focus", () => {
    if (inlineEdit || suppressFocusSelect) return;
    const cur = window.PaperControls?.getSelectedIds?.() || [];
    const braceCount = window.PaperBraces?.getSelectedIds?.().length || 0;
    if (cur.includes(note.id) && (cur.length > 1 || braceCount > 0)) return;
    window.PaperControls?.select(note.id);
  });
  paper.addEventListener("click", event => {
    if (skipPaperClick || inlineEdit || event.target.closest("button,input,textarea,.paper-resize-edge,.paper-resize-corner")) return;
    if (event.shiftKey) window.PaperControls?.toggle(note.id);
    else {
      window.PaperBraces?.clear();
      window.PaperControls?.select(note.id);
    }
  });
  paper.addEventListener("dblclick", event => {
    if (lastTouchTap?.handled && Date.now() - lastTouchTap.time < 400) return;
    if (event.target.closest(".paper-resize-edge,.paper-resize-corner")) return;
    if (!paper.classList.contains("editing-paper")) { event.stopPropagation(); editPaperContents(note, editTitle || !!event.target.closest(".paper-title")); }
  });
  paper.addEventListener("keydown", event => {
    if (event.target.closest("input,textarea")) return;
    if (event.key === "Enter") { event.preventDefault(); editNote(note); }
    if (event.key === "ContextMenu" || event.shiftKey && event.key === "F10") { event.preventDefault(); const box = paper.getBoundingClientRect(); showPaperMenu(note.id, box.left + 15, box.top + 15); }
  });
  paper.addEventListener("contextmenu", event => { event.preventDefault(); event.stopPropagation(); showPaperMenu(note.id,event.clientX,event.clientY,false,event.target.closest(".inline-title,.paper-title") ? "title" : "body",event.target.closest("input,textarea")); });
  paper.addEventListener("pointerdown", event => {
    editTitle = !!event.target.closest(".paper-title");
    if (event.target.closest("button,input,textarea,.paper-resize-edge,.paper-resize-corner,.inline-edit-hint,.paper-ink-editor,.paper-edit-tools") || spaceHeld || canvasTool === "eraser" || canvasTool === "brace") return;
    if (event.shiftKey) {
      suppressFocusSelect = true;
      setTimeout(() => { suppressFocusSelect = false; }, 120);
      return;
    }
    if (event.pointerType === "touch" && event.isPrimary) {
      cancelTouchHold();
      const hold = {
        kind: "paper", id: event.pointerId, x: event.clientX, y: event.clientY, node: paper, note, editTitle,
        timer: setTimeout(() => {
          if (touchHold !== hold || !paper.isConnected) return;
          touchHold = null;
          if (noteDrag) finishNoteDrag({ pointerId: noteDrag.id }, true);
          suppressedTouchPointer = hold.id;
          skipPaperClick = true;
          window.PaperControls?.select(note.id);
          showPaperMenu(note.id, hold.x, hold.y, false, hold.editTitle ? "title" : "body");
        }, 480)
      };
      touchHold = hold;
    }
    beginNoteDrag(event, note, paper, paper, "canvas");
  });
  return paper;
}
function editNote(note) {
  editPaperContents(note);
}
function placeDraftNote(id, index, targetChapterIdx = null) {
  if (!active) return;
  checkpoint();
  const draft = ensureBoardDrafts(active);
  const ids = (Array.isArray(id) ? id : [id]).filter(Boolean);
  const idSet = new Set(ids);
  const chapters = draft.chapters || [];
  let adjustedIndex = Number.isFinite(index) ? index : active.order.length;
  // Remove existing occurrences from right to left so indices & chapter startIndex stay exact
  for (let i = active.order.length - 1; i >= 0; i--) {
    if (!idSet.has(active.order[i])) continue;
    if (i < adjustedIndex) adjustedIndex--;
    for (const ch of chapters) {
      if (ch.startIndex > i) ch.startIndex = Math.max(0, ch.startIndex - 1);
    }
  }
  const next = active.order.filter(value => !idSet.has(value));
  const insertAt = clamp(adjustedIndex, 0, next.length);
  next.splice(insertAt, 0, ...ids);
  for (let c = 0; c < chapters.length; c++) {
    const shouldShift = targetChapterIdx !== null
      ? c > targetChapterIdx
      : chapters[c].startIndex > insertAt;
    if (shouldShift) chapters[c].startIndex += ids.length;
  }
  active.order = next;
  draft.order = next.slice();
  draft.chapters = normalizeDraftChapters(chapters, next.length, draft.chapterUnit);
  $("announce").textContent = `已放入 ${ids.length} 段内容。`;
  updateEditor();
}

function addDraftChapter(insertOrderIndex = null, customTitle = "") {
  if (!active) return null;
  checkpoint();
  const draft = ensureBoardDrafts(active);
  const unit = draft.chapterUnit || "章";
  const chapters = draft.chapters || [];
  const startIdx = insertOrderIndex === null
    ? active.order.length
    : clamp(Math.floor(insertOrderIndex), 0, active.order.length);
  const ch = {
    id: createId(),
    title: String(customTitle || "").trim() || defaultChapterTitle(unit, chapters.length),
    startIndex: startIdx,
    collapsed: false,
  };
  chapters.push(ch);
  draft.chapters = normalizeDraftChapters(chapters, active.order.length, unit);
  active.updated = Date.now();
  save();
  renderDraft();
  showToast(`已添加「${ch.title}」`);
  return ch;
}

let editingDraftChapterId = null;
let commitActiveChapterRename = null;
document.addEventListener("pointerdown", ev => {
  if (!editingDraftChapterId || !commitActiveChapterRename) return;
  if (ev.target?.closest?.(".draft-ch-title-input, .draft-ch-rename-btn")) return;
  commitActiveChapterRename(true);
}, true);
function startInlineDraftChapterRename(chapterId) {
  if (commitActiveChapterRename) commitActiveChapterRename(true);
  if (!active) return;
  const curDraft = ensureBoardDrafts(active);
  const existing = (curDraft.chapters || []).find(c => c.id === chapterId);
  if (!existing) return;
  editingDraftChapterId = chapterId;
  renderDraft();
  const inp = $("draft-list")?.querySelector(`.draft-chapter-row[data-chapter-id="${CSS.escape(chapterId)}"] .draft-ch-title-input`);
  if (inp) {
    inp.focus({ preventScroll: true });
    inp.select();
  }
}
function renameDraftChapterDialog(chapterId) {
  startInlineDraftChapterRename(chapterId);
}

function moveDraftChapter(chapterId, delta) {
  if (!active || !delta) return;
  const preDraft = ensureBoardDrafts(active);
  const preIdx = (preDraft.chapters || []).findIndex(c => c.id === chapterId);
  const targetIdx = preIdx + delta;
  if (preIdx < 0 || targetIdx < 0 || targetIdx >= (preDraft.chapters || []).length) return;
  checkpoint();
  const draft = ensureBoardDrafts(active);
  const chapters = draft.chapters || [];
  const idx = chapters.findIndex(c => c.id === chapterId);
  if (idx < 0 || idx + delta < 0 || idx + delta >= chapters.length) return;
  // Slice out preamble + each chapter block cleanly, swap adjacent blocks, rebuild order + startIndex
  const preamble = active.order.slice(0, chapters[0].startIndex);
  const blocks = chapters.map((ch, i) => {
    const end = i + 1 < chapters.length ? chapters[i + 1].startIndex : active.order.length;
    return { ch, notes: active.order.slice(ch.startIndex, end) };
  });
  const tmp = blocks[idx];
  blocks[idx] = blocks[idx + delta];
  blocks[idx + delta] = tmp;
  const rebuiltOrder = preamble.slice();
  const rebuiltChapters = [];
  for (const b of blocks) {
    rebuiltChapters.push({ ...b.ch, startIndex: rebuiltOrder.length });
    rebuiltOrder.push(...b.notes);
  }
  active.order = rebuiltOrder;
  draft.order = rebuiltOrder.slice();
  draft.chapters = rebuiltChapters;
  active.updated = Date.now();
  save();
  renderDraft();
  showToast(`已调整「${tmp.ch.title}」顺序`);
}

function dissolveDraftChapter(chapterId) {
  if (!active) return;
  const preDraft = ensureBoardDrafts(active);
  const existing = (preDraft.chapters || []).find(c => c.id === chapterId);
  if (!existing) return;
  checkpoint();
  const draft = ensureBoardDrafts(active);
  draft.chapters = (draft.chapters || []).filter(c => c.id !== chapterId);
  active.updated = Date.now();
  save();
  renderDraft();
  showToast(`已解散「${existing.title}」标题（段落已保留）`);
}

function switchDraftChapterUnit(nextUnit) {
  if (!active || !["章", "集", "幕", "节"].includes(nextUnit)) return;
  const preDraft = ensureBoardDrafts(active);
  if (preDraft.chapterUnit === nextUnit) return;
  checkpoint();
  const draft = ensureBoardDrafts(active);
  draft.chapterUnit = nextUnit;
  for (const ch of draft.chapters || []) {
    ch.title = String(ch.title || "").replace(/^第([一二三四五六七八九十百零\d]+)[章集幕节]/, `第$1${nextUnit}`);
  }
  active.updated = Date.now();
  save();
  renderDraft();
  showToast(`已切换为按「${nextUnit}」分节`);
}

function renderDraftChapterBar() {
  const bar = $("draft-chapter-bar");
  if (!bar || !active) return;
  const draft = ensureBoardDrafts(active);
  const unit = draft.chapterUnit || "章";
  bar.replaceChildren();
  const unitSelect = make("select", "draft-unit-select");
  unitSelect.id = "draft-chapter-unit";
  unitSelect.setAttribute("aria-label", "分章或分集单位");
  unitSelect.title = "切换章节单位（自动顺延编号）";
  for (const [val, label] of CHAPTER_UNIT_OPTIONS) {
    const opt = make("option", "", label);
    opt.value = val;
    opt.selected = val === unit;
    unitSelect.append(opt);
  }
  unitSelect.addEventListener("change", () => switchDraftChapterUnit(unitSelect.value));
  const addChBtn = button(`+ 新${unit}`, () => addDraftChapter(), "draft-add-chapter-btn");
  addChBtn.id = "draft-add-chapter-btn";
  addChBtn.title = `在文稿末尾添加一个新${unit}（支持折叠与跨${unit}拖放段落）`;

  const curSize = clamp(Math.round(Number(workspacePrefs?.draftFontSize) || 16), 12, 24);
  const fontPill = make("div", "draft-font-pill");
  fontPill.title = "文稿栏独立字号（不受画布纸片字号影响，双击数字恢复默认 16px）";
  const decBtn = make("button", "draft-font-btn");
  decBtn.type = "button"; decBtn.id = "draft-font-dec"; decBtn.textContent = "A-";
  decBtn.setAttribute("aria-label", "减小文稿字号");
  decBtn.disabled = curSize <= 12;
  decBtn.addEventListener("click", () => setDraftFontSize((Number(workspacePrefs?.draftFontSize) || 16) - 1));
  const valSpan = make("span", "draft-font-val", `${curSize}`);
  valSpan.id = "draft-font-val";
  valSpan.addEventListener("dblclick", () => { setDraftFontSize(16); showToast("已恢复文稿默认字号（16px）"); });
  const incBtn = make("button", "draft-font-btn");
  incBtn.type = "button"; incBtn.id = "draft-font-inc"; incBtn.textContent = "A+";
  incBtn.setAttribute("aria-label", "增大文稿字号");
  incBtn.disabled = curSize >= 24;
  incBtn.addEventListener("click", () => setDraftFontSize((Number(workspacePrefs?.draftFontSize) || 16) + 1));
  fontPill.append(decBtn, valSpan, incBtn);

  bar.append(unitSelect, addChBtn, fontPill);
}
function setDraftFontSize(nextSize) {
  const clamped = clamp(Math.round(Number(nextSize) || 16), 12, 24);
  if (typeof workspacePrefs === "object" && workspacePrefs) {
    workspacePrefs.draftFontSize = clamped;
    saveWorkspacePrefs();
  } else {
    document.documentElement.style.setProperty("--draft-font-size", `${clamped}px`);
  }
  if ($("draft-font-val")) $("draft-font-val").textContent = `${clamped}`;
  if ($("draft-font-dec")) $("draft-font-dec").disabled = clamped <= 12;
  if ($("draft-font-inc")) $("draft-font-inc").disabled = clamped >= 24;
}
function renderDraftVersions() {
  const bar = $("draft-versions");
  if (!bar || !active) return;
  const activeDraft = ensureBoardDrafts(active);
  bar.replaceChildren();
  const tabs = make("div", "draft-version-tabs");
  tabs.setAttribute("role", "tablist");
  for (const draft of active.drafts) {
    const tab = button(draft.name, () => switchDraft(draft.id), "draft-version-tab");
    tab.dataset.draftId = draft.id;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(draft.id === activeDraft.id));
    tabs.append(tab);
  }
  const tools = make("div", "draft-version-tools");
  const addBtn = button("", createDraftDialog, "draft-version-btn", "plus");
  addBtn.dataset.draftAction = "new"; addBtn.title = "新建或复制文稿版本"; addBtn.setAttribute("aria-label", addBtn.title);
  const renameBtn = button("", renameCurrentDraftDialog, "draft-version-btn", "pen-line");
  renameBtn.dataset.draftAction = "rename"; renameBtn.title = "重命名当前版本"; renameBtn.setAttribute("aria-label", renameBtn.title);
  const delBtn = button("", deleteCurrentDraftDialog, "draft-version-btn danger", "trash-2");
  delBtn.dataset.draftAction = "delete"; delBtn.title = "删除当前版本"; delBtn.setAttribute("aria-label", delBtn.title);
  delBtn.disabled = active.drafts.length <= 1;
  tools.append(addBtn, renameBtn, delBtn);
  bar.append(tabs, tools);
}
let highlightUnplacedNotes = false;
function computeBoardWordStats(board) {
  if (!board) return { totalChars: 0, draftChars: 0, unplacedCount: 0 };
  const countChars = str => [...String(str || "").replace(/\s/g, "")].length;
  const orderSet = new Set(board.order || []);
  let totalChars = 0;
  let draftChars = 0;
  let unplacedCount = 0;
  for (const note of board.notes || []) {
    const c = countChars(note.paperTitle) + countChars(typeof paperText === "function" ? paperText(note) : note.body);
    totalChars += c;
    if (orderSet.has(note.id)) draftChars += c;
    else unplacedCount += 1;
  }
  for (const item of board.items || []) {
    if (item.kind === "text") totalChars += countChars(item.text);
  }
  return { totalChars, draftChars, unplacedCount };
}
function syncUnplacedHighlights() {
  if (!active) return;
  const orderSet = new Set(active.order || []);
  const btn = $("toggle-unplaced-btn");
  const stats = computeBoardWordStats(active);
  if (btn) {
    btn.textContent = `未入稿 ${stats.unplacedCount}`;
    btn.setAttribute("aria-pressed", String(highlightUnplacedNotes));
    btn.classList.toggle("is-active", highlightUnplacedNotes);
  }
  const wc = $("canvas-word-count");
  if (wc) {
    wc.textContent = stats.draftChars > 0
      ? `画布 ${stats.totalChars} 字 · 文稿 ${stats.draftChars} 字`
      : `画布 ${stats.totalChars} 字`;
  }
  for (const el of $("notes")?.children || []) {
    if (!el.dataset?.note) continue;
    el.classList.toggle("paper-unplaced-highlight", Boolean(highlightUnplacedNotes && !orderSet.has(el.dataset.note)));
  }
}
$("toggle-unplaced-btn")?.addEventListener("click", () => {
  if (!active) return;
  highlightUnplacedNotes = !highlightUnplacedNotes;
  syncUnplacedHighlights();
  const { unplacedCount } = computeBoardWordStats(active);
  if (highlightUnplacedNotes) {
    showToast(unplacedCount > 0 ? `已高亮 ${unplacedCount} 张尚未编入文稿的纸片` : "当前画布所有纸片均已编入文稿");
  } else {
    showToast("已关闭未入稿纸片高亮");
  }
});

function renderDraft() {
  const draft = ensureBoardDrafts(active);
  renderDraftVersions();
  renderDraftChapterBar();
  const list = $("draft-list");
  list.replaceChildren();
  const stats = computeBoardWordStats(active);
  const chCount = (draft.chapters || []).length;
  const unit = draft.chapterUnit || "章";
  $("draft-summary").textContent = `${chCount ? `${chCount} ${unit} · ` : ""}${active.order.length} 段 · ${stats.draftChars} 字 / 画布共 ${stats.totalChars} 字`;
  syncUnplacedHighlights();
  $("drop-hint").hidden = Boolean(active.order.length || chCount);
  $("preview").disabled = !active.order.length;

  const segments = buildDraftChapterSegments(draft, active.notes);
  let globalParaIndex = 0;

  for (const seg of segments) {
    if (!seg.isImplicit) {
      const chRow = make("li", `draft-chapter-row${seg.collapsed ? " is-collapsed" : ""}`);
      chRow.dataset.chapterId = seg.id;
      chRow.dataset.chapterIdx = String(seg.chapterIdx);
      chRow.dataset.orderIndex = String(seg.collapsed ? seg.endIndex : seg.startIndex);
      chRow.dataset.dropSlot = "chapter-header";

      const isRenaming = editingDraftChapterId === seg.id;
      const mainBtn = make(isRenaming ? "div" : "button", `draft-ch-main-btn${isRenaming ? " is-renaming" : ""}`);
      if (!isRenaming) {
        mainBtn.type = "button";
        mainBtn.setAttribute("aria-expanded", String(!seg.collapsed));
        mainBtn.title = seg.collapsed ? "点击展开本章段落" : "点击折叠本章段落";
      }
      const caret = make("span", "draft-ch-caret", seg.collapsed ? "▸" : "▾");
      caret.setAttribute("aria-hidden", "true");
      const info = make("span", "draft-ch-info");
      if (isRenaming) {
        const titleInput = make("input", "draft-ch-title-input");
        titleInput.type = "text";
        titleInput.value = seg.title;
        titleInput.maxLength = 80;
        titleInput.spellcheck = false;
        titleInput.setAttribute("aria-label", "编辑章节名称");
        let finished = false;
        const finishRename = commit => {
          if (finished) return;
          finished = true;
          if (commitActiveChapterRename === finishRename) commitActiveChapterRename = null;
          editingDraftChapterId = null;
          if (commit && active) {
            const nextTitle = titleInput.value.trim();
            if (nextTitle && nextTitle !== seg.title) {
              checkpoint();
              const latestDraft = ensureBoardDrafts(active);
              const targetCh = (latestDraft.chapters || []).find(c => c.id === seg.id);
              if (targetCh) {
                targetCh.title = nextTitle;
                active.updated = Date.now();
                save();
              }
            }
          }
          renderDraft();
        };
        commitActiveChapterRename = finishRename;
        titleInput.addEventListener("pointerdown", ev => ev.stopPropagation());
        titleInput.addEventListener("click", ev => ev.stopPropagation());
        titleInput.addEventListener("keydown", ev => {
          if (ev.isComposing || ev.keyCode === 229) return;
          if (ev.key === "Enter") {
            ev.preventDefault();
            ev.stopPropagation();
            finishRename(true);
          } else if (ev.key === "Escape") {
            ev.preventDefault();
            ev.stopPropagation();
            finishRename(false);
          }
        });
        titleInput.addEventListener("blur", () => finishRename(true));
        info.append(
          titleInput,
          make("span", "draft-ch-meta", `${seg.noteIds.length} 段 · ${seg.chars} 字`)
        );
      } else {
        info.append(
          make("span", "draft-ch-title", seg.title),
          make("span", "draft-ch-meta", `${seg.noteIds.length} 段 · ${seg.chars} 字`)
        );
        mainBtn.addEventListener("click", () => {
          const targetCh = (draft.chapters || []).find(c => c.id === seg.id);
          if (!targetCh) return;
          targetCh.collapsed = !targetCh.collapsed;
          save({ deferred: true, nonContent: true });
          renderDraft();
        });
      }
      mainBtn.append(caret, info);

      const acts = make("div", "draft-ch-actions");
      const renameBtn = button("", event => {
        event.preventDefault();
        event.stopPropagation();
        startInlineDraftChapterRename(seg.id);
      }, "draft-ch-act-btn draft-ch-rename-btn", "pen-line");
      renameBtn.type = "button";
      renameBtn.title = "重命名章节";
      renameBtn.setAttribute("aria-label", `重命名「${seg.title}」`);
      const upBtn = make("button", "draft-ch-act-btn");
      upBtn.type = "button"; upBtn.textContent = "↑"; upBtn.title = "整章上移";
      upBtn.disabled = seg.chapterIdx <= 0;
      upBtn.addEventListener("click", () => moveDraftChapter(seg.id, -1));
      const downBtn = make("button", "draft-ch-act-btn");
      downBtn.type = "button"; downBtn.textContent = "↓"; downBtn.title = "整章下移";
      downBtn.disabled = seg.chapterIdx >= (draft.chapters || []).length - 1;
      downBtn.addEventListener("click", () => moveDraftChapter(seg.id, 1));
      const delBtn = make("button", "draft-ch-act-btn danger");
      delBtn.type = "button"; delBtn.textContent = "×"; delBtn.title = "解散此章节标题（保留段落内容）";
      delBtn.addEventListener("click", () => dissolveDraftChapter(seg.id));
      acts.append(renameBtn, upBtn, downBtn, delBtn);

      chRow.append(mainBtn, acts);
      list.append(chRow);
    }

    if (seg.collapsed) {
      globalParaIndex += seg.noteIds.length;
      continue;
    }

    if (!seg.isImplicit && !seg.noteIds.length) {
      const emptySlot = make("li", "draft-chapter-empty");
      emptySlot.dataset.chapterIdx = String(seg.chapterIdx);
      emptySlot.dataset.orderIndex = String(seg.startIndex);
      emptySlot.dataset.dropSlot = "chapter-empty";
      emptySlot.textContent = `拖入纸片到「${seg.title}」`;
      list.append(emptySlot);
      continue;
    }

    for (let localIdx = 0; localIdx < seg.noteIds.length; localIdx++) {
      const id = seg.noteIds[localIdx];
      const orderIdx = seg.startIndex + localIdx;
      const index = globalParaIndex++;
      const note = active.notes.find(n => n.id === id);
      if (!note) continue;
      const row = make("li", "draft-row");
      row.dataset.note = id;
      row.dataset.orderIndex = String(orderIdx);
      row.dataset.chapterIdx = String(seg.chapterIdx);
      const number = make("span", "paragraph-index", String(index + 1).padStart(2, "0"));
      row.tabIndex = 0;
      row.setAttribute("aria-label", `第 ${index + 1} 段，可拖动排序`);
      row.addEventListener("pointerdown", event => {
        if (event.target.closest("button,input,textarea,a")) return;
        if (event.pointerType === "touch") {
          cancelTouchHold();
          const hold = {
            kind: "draft", id: event.pointerId, x: event.clientX, y: event.clientY, node: row, note, event,
            timer: setTimeout(() => {
              if (touchHold !== hold || !row.isConnected) return;
              touchHold = null;
              row.classList.add("touch-drag-ready");
              beginNoteDrag({ pointerId: hold.id, button: 0, clientX: hold.x, clientY: hold.y, preventDefault() {} }, note, row, row, "draft", true);
            }, 260)
          };
          touchHold = hold;
          return;
        }
        beginNoteDrag(event, note, row, row, "draft");
      });
      const content = make("div");
      appendManuscriptContents(content, note);
      row.addEventListener("contextmenu", event => { event.preventDefault(); showPaperMenu(id, event.clientX, event.clientY, true); });
      const more = button("", event => {
        event.stopPropagation();
        const box = event.currentTarget.getBoundingClientRect();
        showPaperMenu(id, box.left, box.bottom + 4, true);
      }, "draft-more", "more-horizontal");
      more.dataset.draftMenu = id;
      more.setAttribute("aria-label", `第 ${index + 1} 段更多操作`);
      more.title = "定位、编辑、插章或移出文稿";
      const remove = button("", () => removeDraftParagraph(id), "draft-remove", "x");
      remove.dataset.removeDraft = id;
      remove.setAttribute("aria-label", `从文稿删除第 ${index + 1} 段`);
      remove.title = "从文稿移除，保留画布纸片";
      row.addEventListener("keydown", event => {
        if (event.target !== row) return;
        if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); event.stopPropagation(); removeDraftParagraph(id); }
        if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
          event.preventDefault(); event.stopPropagation(); placeDraftNote(id, orderIdx + (event.key === "ArrowUp" ? -1 : 1), seg.chapterIdx);
          $("draft-list").querySelector(`[data-note="${id}"]`)?.focus({ preventScroll: true });
        }
      });
      row.append(number, content, more, remove);
      list.append(row);
    }
  }
}
function removeDraftParagraph(id) {
  finishInlinePaper();
  checkpoint();
  const draft = ensureBoardDrafts(active);
  const oldIdx = active.order.indexOf(id);
  if (oldIdx >= 0) {
    for (const ch of draft.chapters || []) {
      if (ch.startIndex > oldIdx) ch.startIndex = Math.max(0, ch.startIndex - 1);
    }
  }
  active.order = active.order.filter(value => value !== id);
  syncActiveDraftOrder(active);
  updateEditor();
}

let noteClipboard = null;
let lastNudgeAt = 0;
const lastCanvasPointer = { clientX: 0, clientY: 0, valid: false };
function trackCanvasPointer(event) {
  if (!event || !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
  lastCanvasPointer.clientX = event.clientX;
  lastCanvasPointer.clientY = event.clientY;
  lastCanvasPointer.valid = true;
}
function isLastPointerInViewport() {
  if (!lastCanvasPointer.valid) return false;
  const vp = $("viewport");
  if (!vp || $("editor")?.hidden) return false;
  const r = vp.getBoundingClientRect();
  const { clientX: x, clientY: y } = lastCanvasPointer;
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return false;
  if (drawerOpen && $("drawer-content") && containsPoint($("drawer-content"), lastCanvasPointer)) return false;
  return true;
}
document.addEventListener("pointermove", trackCanvasPointer, { passive: true });
document.addEventListener("pointerdown", trackCanvasPointer, { passive: true, capture: true });

function cloneNoteRecord(source, dx = 0, dy = 0) {
  const copy = structuredClone(source);
  copy.id = createId();
  copy.x = Math.round((Number(copy.x) || 0) + dx);
  copy.y = Math.round((Number(copy.y) || 0) + dy);
  delete copy._renderedWidth;
  delete copy._renderedHeight;
  delete copy.braceId;
  if (Array.isArray(copy.contents)) {
    copy.contents = copy.contents.map(item => ({ ...item, id: createId() }));
  }
  normalizePaperNote(copy);
  return copy;
}

function computeCopyGroupBounds(notes = [], braces = []) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const n of notes) {
    const x = Number(n.x) || 0;
    const y = Number(n.y) || 0;
    const w = n._renderedWidth || n.width || 240;
    const h = n._renderedHeight || (n.contentHeight || 120) + 36;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x + w);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y + h);
  }
  for (const b of braces) {
    const x = Number(b.x) || 0;
    const y = Number(b.y) || 0;
    const half = (Number(b.span) || 180) / 2;
    if (b.side === "left" || b.side === "right") {
      minX = Math.min(minX, x - 26); maxX = Math.max(maxX, x + 26);
      minY = Math.min(minY, y - half); maxY = Math.max(maxY, y + half);
    } else {
      minX = Math.min(minX, x - half); maxX = Math.max(maxX, x + half);
      minY = Math.min(minY, y - 26); maxY = Math.max(maxY, y + 26);
    }
  }
  if (!Number.isFinite(minX)) return { minX: 0, maxX: 240, minY: 0, maxY: 120, cx: 120, cy: 60 };
  return { minX, maxX, minY, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

function collectSelectionForCopy() {
  if (!active) return null;
  const noteIds = window.PaperControls?.getSelectedIds?.() || [];
  const braceIds = window.PaperBraces?.getSelectedIds?.() || [];
  if (!noteIds.length && !braceIds.length) return null;
  const braceIdSet = new Set(braceIds);
  const srcBraces = (active.braces || []).filter(b => braceIdSet.has(b.id));
  const noteIdSet = new Set(noteIds);
  for (const b of srcBraces) {
    if (b.targetNoteId && active.notes.some(n => n.id === b.targetNoteId)) noteIdSet.add(b.targetNoteId);
  }
  const srcNotes = active.notes.filter(n => noteIdSet.has(n.id));
  if (!srcNotes.length && !srcBraces.length) return null;
  const relatedConns = (active.connections || []).filter(c => noteIdSet.has(c.from) || noteIdSet.has(c.to));
  return { notes: srcNotes, connections: relatedConns, braces: srcBraces };
}

function clonePaperGroupToActive(sourceNotes, sourceConnections = [], dx = 28, dy = 28, sourceBraces = []) {
  if (!active || (!sourceNotes.length && !sourceBraces.length)) return [];
  checkpoint();
  const idMap = new Map();
  const created = [];
  for (const src of sourceNotes) {
    const copy = cloneNoteRecord(src, dx, dy);
    idMap.set(src.id, copy.id);
    active.notes.push(copy);
    created.push(copy);
  }
  if (Array.isArray(sourceConnections) && sourceConnections.length) {
    active.connections ||= [];
    const activeNoteIds = new Set(active.notes.map(n => n.id));
    for (const conn of sourceConnections) {
      const fromMapped = idMap.get(conn.from);
      const toMapped = idMap.get(conn.to);
      if (!fromMapped && !toMapped) continue;
      const from = fromMapped || conn.from;
      const to = toMapped || conn.to;
      if (!from || !to || from === to || !activeNoteIds.has(from) || !activeNoteIds.has(to)) continue;
      const clonedConn = structuredClone(conn);
      clonedConn.id = createId();
      clonedConn.from = from;
      clonedConn.to = to;
      active.connections.push(clonedConn);
    }
  }
  const createdBraces = [];
  if (Array.isArray(sourceBraces) && sourceBraces.length) {
    active.braces ||= [];
    for (const srcB of sourceBraces) {
      const clonedB = structuredClone(srcB);
      clonedB.id = createId();
      clonedB.x = Math.round((Number(clonedB.x) || 0) + dx);
      clonedB.y = Math.round((Number(clonedB.y) || 0) + dy);
      const mappedNoteId = clonedB.targetNoteId ? idMap.get(clonedB.targetNoteId) : null;
      clonedB.targetNoteId = mappedNoteId || null;
      if (mappedNoteId) {
        const mappedNote = created.find(n => n.id === mappedNoteId);
        if (mappedNote) mappedNote.braceId = clonedB.id;
      }
      active.braces.push(clonedB);
      createdBraces.push(clonedB);
    }
  }
  active.updated = Date.now();
  updateEditor();
  const newIds = created.map(n => n.id);
  const newBraceIds = createdBraces.map(b => b.id);
  if (newIds.length) window.PaperControls?.selectMany(newIds);
  else window.PaperControls?.clear();
  if (newBraceIds.length) window.PaperBraces?.selectMany(newBraceIds, { keepNotes: true });
  else window.PaperBraces?.clear();
  $("announce").textContent = `已复制 ${created.length} 张纸片${createdBraces.length ? `、${createdBraces.length} 个大括号` : ""}。`;
  return newIds;
}

function duplicateSelectedPapers() {
  const bundle = collectSelectionForCopy();
  if (!bundle) return false;
  let dx = 28;
  let dy = 28;
  if (isLastPointerInViewport() && typeof worldPoint === "function") {
    const box = computeCopyGroupBounds(bundle.notes, bundle.braces);
    const pt = worldPoint(lastCanvasPointer.clientX, lastCanvasPointer.clientY);
    const outsideOrig = pt.x < box.minX - 24 || pt.x > box.maxX + 24 || pt.y < box.minY - 24 || pt.y > box.maxY + 24;
    if (outsideOrig) {
      dx = Math.round(pt.x - box.cx);
      dy = Math.round(pt.y - box.cy);
    }
  }
  clonePaperGroupToActive(bundle.notes, bundle.connections, dx, dy, bundle.braces);
  return true;
}

function hasVisibleTextSelection() {
  const sel = window.getSelection?.();
  if (!sel || sel.isCollapsed || !sel.toString().trim()) return false;
  const anchor = sel.anchorNode;
  const el = anchor?.nodeType === 1 ? anchor : anchor?.parentElement;
  if (!el || !el.isConnected) return false;
  if (el.closest("[hidden], [inert], .paper-note:not(.editing-paper), #drawer:not(.open), #agent-drawer:not(.open)")) return false;
  const rect = el.getBoundingClientRect?.();
  if (rect && ((rect.width === 0 && rect.height === 0) || rect.right <= 0 || rect.left >= window.innerWidth || rect.bottom <= 0 || rect.top >= window.innerHeight)) return false;
  return true;
}

function extractClipboardPlainText(notes) {
  const parts = [];
  for (const n of notes || []) {
    const lines = [];
    if (n.paperTitle && String(n.paperTitle).trim()) lines.push(String(n.paperTitle).trim());
    const text = typeof paperText === "function" ? paperText(n).trim() : String(n.body || "").trim();
    if (text) lines.push(text);
    else if (n.image) lines.push(`[图片纸片${n.title ? `：${n.title}` : ""}]`);
    if (lines.length) parts.push(lines.join("\n"));
  }
  return parts.join("\n\n") || "[拾页笔记纸片]";
}

function copySelectedPapers(copyEvent = null) {
  const bundle = collectSelectionForCopy();
  if (!bundle) return false;
  const token = `shiyebiji-paper:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const systemText = extractClipboardPlainText(bundle.notes);
  noteClipboard = {
    boardId: active.id,
    token,
    systemText,
    copiedAt: Date.now(),
    notes: structuredClone(bundle.notes),
    connections: structuredClone(bundle.connections),
    braces: structuredClone(bundle.braces),
    pasteCount: 0,
    lastTarget: null,
  };
  if (copyEvent?.clipboardData) {
    try {
      copyEvent.clipboardData.setData("application/x-shiyebiji-paper", token);
      copyEvent.clipboardData.setData("text/plain", systemText);
      copyEvent.preventDefault();
    } catch {}
  } else if (window.ShiyeDesktop?.writeClipboardText) {
    // Synchronously overwrite OS clipboard (clears any previous image/screenshot on Mac & Windows!)
    try { window.ShiyeDesktop.writeClipboardText(systemText); } catch {}
  } else if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(systemText).catch(() => {});
  }
  const connText = bundle.connections.length ? `（含 ${bundle.connections.length} 条连线）` : "";
  const pasteKey = /mac/i.test(navigator.platform || navigator.userAgent || "") ? "⌘V" : "Ctrl+V";
  $("announce").textContent = `已复制 ${bundle.notes.length} 张纸片${connText}，移动鼠标按 ${pasteKey} 粘贴。`;
  return true;
}

function pasteCopiedPapers() {
  if (!active || (!noteClipboard?.notes?.length && !noteClipboard?.braces?.length)) return false;
  noteClipboard.pasteCount += 1;
  const box = computeCopyGroupBounds(noteClipboard.notes || [], noteClipboard.braces || []);
  let dx = 28 * noteClipboard.pasteCount;
  let dy = 28 * noteClipboard.pasteCount;
  if (isLastPointerInViewport() && typeof worldPoint === "function") {
    const pt = worldPoint(lastCanvasPointer.clientX, lastCanvasPointer.clientY);
    const prev = noteClipboard.lastTarget;
    let sameSpotCount = 0;
    if (prev && prev.boardId === active.id && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 4) {
      sameSpotCount = prev.count + 1;
    }
    noteClipboard.lastTarget = { boardId: active.id, x: pt.x, y: pt.y, count: sameSpotCount };
    const bump = sameSpotCount * 24;
    dx = Math.round(pt.x - box.cx + bump);
    dy = Math.round(pt.y - box.cy + bump);
  } else if (noteClipboard.boardId !== active.id) {
    const vp = $("viewport");
    const cam = active.camera || { x: 0, y: 0, scale: 1 };
    const centerX = ((vp?.clientWidth || 1200) / 2 - cam.x) / (cam.scale || 1);
    const centerY = ((vp?.clientHeight || 800) / 2 - cam.y) / (cam.scale || 1);
    const bump = (noteClipboard.pasteCount - 1) * 28;
    dx = Math.round(centerX - box.cx + bump);
    dy = Math.round(centerY - box.cy + bump);
  }
  clonePaperGroupToActive(noteClipboard.notes || [], noteClipboard.connections || [], dx, dy, noteClipboard.braces || []);
  return true;
}

function nudgeSelectedPapers(dx, dy) {
  if (!active) return false;
  const ids = window.PaperControls?.getSelectedIds?.() || [];
  const braceIds = window.PaperBraces?.getSelectedIds?.() || [];
  const groupId = window.PaperGroups?.getSelectedId?.() || null;
  if (!ids.length && !braceIds.length && !groupId) return false;
  const now = Date.now();
  if (now - lastNudgeAt > 600) checkpoint();
  lastNudgeAt = now;
  if (groupId && !ids.length && !braceIds.length) {
    if (window.PaperGroups?.nudgeSelected?.(dx, dy)) {
      active.updated = now;
      save({ deferred: true });
      queuePaperPaint({ cameraOnly: true });
      window.PaperLinks?.render();
      if (window.CanvasMap?.scheduleRender) window.CanvasMap.scheduleRender();
      else window.CanvasMap?.render();
      updateUndoButtons();
      return true;
    }
  }
  const braceSummaryIds = new Set();
  if (braceIds.length) {
    const braceSet = new Set(braceIds);
    for (const b of active.braces || []) {
      if (braceSet.has(b.id) && b.targetNoteId) braceSummaryIds.add(b.targetNoteId);
    }
    window.PaperBraces?.moveSelectedBy?.(dx, dy);
  }
  const idSet = new Set(ids);
  let movedAny = false;
  let skippedLocked = 0;
  for (const note of active.notes) {
    if (!idSet.has(note.id) || braceSummaryIds.has(note.id)) continue;
    if (note.locked) { skippedLocked++; continue; }
    note.x = Math.round((note.x || 0) + dx);
    note.y = Math.round((note.y || 0) + dy);
    movedAny = true;
    const node = $("notes").querySelector(`[data-note="${note.id}"]`);
    if (node) {
      node.style.left = `${note.x}px`;
      node.style.top = `${note.y}px`;
    }
  }
  if (!movedAny && !braceIds.length && skippedLocked > 0) {
    showToast("已锁定位置的纸片无法微调，右键可解锁");
    return true;
  }
  active.updated = now;
  save({ deferred: true });
  queuePaperPaint({ cameraOnly: true });
  window.PaperLinks?.render();
  if (window.PaperControls?.syncPosition) window.PaperControls.syncPosition();
  else window.PaperControls?.render();
  if (window.CanvasMap?.scheduleRender) window.CanvasMap.scheduleRender();
  else window.CanvasMap?.render();
  updateUndoButtons();
  return true;
}

function alignSelectedPapers(mode) {
  if (!active) return false;
  const ids = window.PaperControls?.getSelectedIds?.() || [];
  const isDistribute = mode === "distribute-x" || mode === "distribute-y";
  const minRequired = isDistribute ? 3 : 2;
  if (ids.length < minRequired) {
    if (ids.length > 0 && typeof showToast === "function") {
      showToast(isDistribute ? "请先选中至少 3 张纸片再等距分布" : "请先选中至少 2 张纸片再对齐");
    }
    return false;
  }
  const idSet = new Set(ids);
  const nodeMap = new Map();
  for (const el of $("notes")?.children || []) {
    if (el.dataset?.note) nodeMap.set(el.dataset.note, el);
  }
  const items = active.notes
    .filter(n => idSet.has(n.id) && !n.locked)
    .map(note => {
      const el = nodeMap.get(note.id) || null;
      const w = el?.offsetWidth || note._renderedWidth || note.width || 240;
      const h = el?.offsetHeight || note._renderedHeight || (note.contentHeight || 120) + 36;
      if (w) note._renderedWidth = w;
      if (h) note._renderedHeight = h;
      return { note, el, x: note.x || 0, y: note.y || 0, w, h, nextX: note.x || 0, nextY: note.y || 0 };
    });
  if (items.length < minRequired) {
    if (typeof showToast === "function") showToast("已跳过锁定位置的纸片，剩余可对齐纸片不足");
    return false;
  }

  const minX = Math.min(...items.map(it => it.x));
  const maxX = Math.max(...items.map(it => it.x + it.w));
  const minY = Math.min(...items.map(it => it.y));
  const maxY = Math.max(...items.map(it => it.y + it.h));
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  if (mode === "left") {
    for (const it of items) it.nextX = Math.round(minX);
  } else if (mode === "right") {
    for (const it of items) it.nextX = Math.round(maxX - it.w);
  } else if (mode === "center-x") {
    for (const it of items) it.nextX = Math.round(midX - it.w / 2);
  } else if (mode === "top") {
    for (const it of items) it.nextY = Math.round(minY);
  } else if (mode === "bottom") {
    for (const it of items) it.nextY = Math.round(maxY - it.h);
  } else if (mode === "center-y") {
    for (const it of items) it.nextY = Math.round(midY - it.h / 2);
  } else if (mode === "distribute-x") {
    const sorted = items.slice().sort((a, b) => (a.x + a.w / 2) - (b.x + b.w / 2));
    const span = (sorted[sorted.length - 1].x + sorted[sorted.length - 1].w) - sorted[0].x;
    const totalW = sorted.reduce((acc, it) => acc + it.w, 0);
    const gap = (span - totalW) / (sorted.length - 1);
    let cursor = sorted[0].x;
    for (let i = 0; i < sorted.length; i++) {
      if (i > 0 && i < sorted.length - 1) sorted[i].nextX = Math.round(cursor);
      cursor += sorted[i].w + gap;
    }
  } else if (mode === "distribute-y") {
    const sorted = items.slice().sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2));
    const span = (sorted[sorted.length - 1].y + sorted[sorted.length - 1].h) - sorted[0].y;
    const totalH = sorted.reduce((acc, it) => acc + it.h, 0);
    const gap = (span - totalH) / (sorted.length - 1);
    let cursor = sorted[0].y;
    for (let i = 0; i < sorted.length; i++) {
      if (i > 0 && i < sorted.length - 1) sorted[i].nextY = Math.round(cursor);
      cursor += sorted[i].h + gap;
    }
  } else {
    return false;
  }

  const moved = items.some(it => it.nextX !== it.x || it.nextY !== it.y);
  const labelMap = {
    left: "左对齐",
    right: "右对齐",
    "center-x": "水平居中对齐",
    top: "顶对齐",
    bottom: "底对齐",
    "center-y": "垂直居中对齐",
    "distribute-x": "水平等距分布",
    "distribute-y": "垂直等距分布",
  };
  if (moved) {
    checkpoint();
    for (const it of items) {
      it.note.x = it.nextX;
      it.note.y = it.nextY;
      if (it.el) {
        it.el.style.left = `${it.nextX}px`;
        it.el.style.top = `${it.nextY}px`;
      }
    }
    active.updated = Date.now();
    save({ deferred: true });
    queuePaperPaint({ cameraOnly: true });
    window.PaperLinks?.render();
    if (window.PaperControls?.syncPosition) window.PaperControls.syncPosition();
    else window.PaperControls?.render();
    if (window.CanvasMap?.scheduleRender) window.CanvasMap.scheduleRender();
    else window.CanvasMap?.render();
    updateUndoButtons();
  }
  if (typeof showToast === "function") {
    showToast(`已${labelMap[mode]}（${items.length} 张纸片）`);
  }
  return true;
}

function setNotesPaperColor(ids, colorHex = "") {
  if (!active) return false;
  const targets = (Array.isArray(ids) ? ids : [ids])
    .map(id => active.notes.find(n => n.id === id))
    .filter(Boolean);
  if (!targets.length) return false;
  const normalized = /^#[\da-f]{6}$/i.test(colorHex || "") ? colorHex.toLowerCase() : "";
  checkpoint();
  for (const n of targets) {
    if (normalized) n.paperColor = normalized;
    else delete n.paperColor;
    const node = $("notes")?.querySelector(`[data-note="${n.id}"]`);
    if (node) {
      if (normalized) node.dataset.noteColor = normalized;
      else delete node.dataset.noteColor;
      node._paperDirty = true;
    }
  }
  active.updated = Date.now();
  save();
  queuePaperPaint();
  window.CanvasMap?.render();
  window.PaperControls?.render();
  showToast(normalized ? `已为 ${targets.length} 张纸片设置独立纸色` : `已恢复 ${targets.length} 张纸片跟随画布颜色`);
  return true;
}

function setNotesLocked(ids, locked) {
  if (!active) return false;
  const targets = (Array.isArray(ids) ? ids : [ids])
    .map(id => active.notes.find(n => n.id === id))
    .filter(Boolean);
  if (!targets.length) return false;
  checkpoint();
  for (const n of targets) {
    if (locked) n.locked = true;
    else delete n.locked;
    const node = $("notes")?.querySelector(`[data-note="${n.id}"]`);
    if (node) {
      node.classList.toggle("paper-locked", !!locked);
      const existing = node.querySelector(":scope > .paper-lock-badge");
      if (locked && !existing) {
        const badge = make("span", "paper-lock-badge");
        badge.title = "已锁定位置（右键可解锁）";
        badge.setAttribute("aria-hidden", "true");
        badge.append(icon("lock"));
        node.append(badge);
      } else if (!locked && existing) {
        existing.remove();
      }
    }
  }
  active.updated = Date.now();
  save();
  window.PaperControls?.render();
  showToast(locked ? `已锁定 ${targets.length} 张纸片位置（右键可解锁）` : `已解锁 ${targets.length} 张纸片位置`);
  return true;
}

function applyBatchTextStyle(ids, patch) {
  if (!active || !patch) return false;
  const targets = (Array.isArray(ids) ? ids : [ids])
    .map(id => active.notes.find(n => n.id === id))
    .filter(Boolean);
  if (!targets.length) return false;
  checkpoint();
  for (const note of targets) {
    const cur = typeof paperBodyStyle === "function" ? paperBodyStyle(note) : textStyle(note.textStyle);
    const nextSize = patch.fontSizeDelta != null
      ? clamp((cur.fontSize || 19) + patch.fontSizeDelta, 8, 96)
      : (patch.fontSize != null ? clamp(Number(patch.fontSize) || 19, 8, 96) : cur.fontSize);
    const nextFamily = patch.fontFamily && textFonts[patch.fontFamily] ? patch.fontFamily : cur.fontFamily;
    const styleVal = textStyle({ fontSize: nextSize, fontFamily: nextFamily });
    note.textStyle = styleVal;
    for (const item of (note.contents || [])) {
      if (item.kind !== "text") continue;
      Object.assign(item, styleVal);
      if (typeof textHeight === "function") item.h = textHeight(item.text, item.w, item, true);
    }
    if (typeof normalizePaperNote === "function") normalizePaperNote(note);
  }
  active.updated = Date.now();
  save();
  renderEditor();
  window.PaperControls?.selectMany?.(targets.map(n => n.id));
  return true;
}

function beginNoteDrag(event, note, source, capture, origin, immediate = false) {
  if (event.button !== 0 || noteDrag || drawerDrag) return;
  if (origin === "canvas" && inlineEdit?.id === note.id) {
    finishInlinePaper();
    source = $("notes").querySelector(`[data-note="${note.id}"]`);
    capture = source;
    note = active.notes.find(item => item.id === note.id);
  }
  if (!source?.isConnected) return;
  const selected = window.PaperControls?.getSelectedIds() || [];
  let notes = origin === "canvas" && selected.includes(note.id) ? active.notes.filter(item => selected.includes(item.id)) : [note];
  if (origin === "canvas") {
    const unlocked = notes.filter(item => !item.locked);
    if (!unlocked.length) {
      if (typeof showToast === "function") showToast("该纸片已锁定位置，右键可解锁");
      return;
    }
    notes = unlocked;
    if (!notes.includes(note)) note = notes[0];
  }
  noteDrag = { id: event.pointerId, note, source, capture, origin, altCopy: origin === "canvas" && Boolean(event.altKey), startX: event.clientX, startY: event.clientY, ghost: null };
  noteDrag.entries = notes.map(item => {
    const node = item === note ? source : $("notes").querySelector(`[data-note="${item.id}"]`);
    const box = node.getBoundingClientRect();
    const style = getComputedStyle(node), width = parseFloat(style.width), height = parseFloat(style.height);
    const angle = (item.tilt || 0) * Math.PI / 180, scale = origin === "canvas" ? active.camera.scale : 1;
    const dx = Math.cos(angle) * width * scale, dy = Math.sin(angle) * width * scale;
    const hx = -Math.sin(angle) * height * scale, hy = Math.cos(angle) * height * scale;
    return { note:item, source:node, x:item.x, y:item.y, left:box.left-Math.min(0,dx,hx,dx+hx), top:box.top-Math.min(0,dy,hy,dy+hy), ghost:null };
  });
  try { capture.setPointerCapture(event.pointerId); } catch {}
  if (origin === "draft") { event.preventDefault(); source.focus({ preventScroll: true }); }
  if (immediate) createNoteDragGhosts(noteDrag, event);
}
function createNoteDragGhosts(drag, event) {
  if (drag.origin === "canvas" && event?.altKey) drag.altCopy = true;
  for (const entry of drag.entries) {
    const {source,note} = entry;
    if (drag.origin === "canvas" && !source.querySelector(".note-paper-canvas")) PaperSurface.renderNote(source, { paper: active.paper, appearance: active.appearance, id: note.id, x: note.x, y: note.y, scale: active.camera.scale });
    entry.ghost = source.cloneNode(true);
    entry.ghost.querySelectorAll("canvas").forEach((canvas, index) => { const original = source.querySelectorAll("canvas")[index]; if (original) canvas.getContext("2d").drawImage(original, 0, 0); });
    entry.ghost.classList.add("drag-ghost");
    entry.ghost.style.width = getComputedStyle(source).width;
    entry.ghost.style.transformOrigin = "top left";
    entry.ghost.style.transform = `scale(${drag.origin === "canvas" ? active.camera.scale : 1}) rotate(${note.tilt || 0}deg)`;
    entry.ghost.style.left = `${entry.left + event.clientX - drag.startX}px`;
    entry.ghost.style.top = `${entry.top + event.clientY - drag.startY}px`;
    entry.ghost.inert = true;
    document.body.append(entry.ghost);
    if (!drag.altCopy) source.classList.add("drag-source");
  }
  drag.ghost = drag.entries.find(entry => entry.note === drag.note).ghost;
  document.body.classList.add("dragging");
  window.PaperControls?.render();
}
let noteDragLinkFrame = 0;
let pendingDragMoving = null;
function moveNoteDrag(event) {
  if (touchHold && event.pointerId === touchHold.id && Math.hypot(event.clientX - touchHold.x, event.clientY - touchHold.y) >= 8) cancelTouchHold();
  const drag = noteDrag;
  if (event.pointerId !== drag?.id) return;
  if (!drag.ghost) {
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
    createNoteDragGhosts(drag, event);
  }
  const dx = event.clientX - drag.startX, dy = event.clientY - drag.startY;
  for (const entry of drag.entries) {
    entry.ghost.style.left = `${entry.left + dx}px`;
    entry.ghost.style.top = `${entry.top + dy}px`;
  }
  const zone = $("drop-zone");
  const target = dropTarget(event);
  zone.classList.toggle("dropping", !!target);
  $("insertion-mark").hidden = !target;
  if (target) {
    const r = target.row?.getBoundingClientRect();
    const top = r ? (target.placeAfterRow ? r.bottom : r.top) : $("drop-hint").getBoundingClientRect().top;
    $("insertion-mark").style.top = `${top - zone.getBoundingClientRect().top + zone.scrollTop - 3}px`;
  }
  const canHoverInsert = drag.origin === "canvas" && drag.entries.length === 1 && !target && active?.connections?.length && containsPoint($("viewport"), event) && !(drawerOpen && containsPoint($("drawer-content"), event));
  if (!canHoverInsert) {
    drag.insertConnId = null;
    window.PaperLinks?.setInsertTarget?.(null);
  }
  if (drag.origin === "canvas" && active?.connections?.length && (!drag.altCopy || canHoverInsert)) {
    const scale = active.camera.scale || 1;
    pendingDragMoving = !drag.altCopy ? drag.entries.map(entry => ({ id: entry.note.id, x: entry.x + dx / scale, y: entry.y + dy / scale })) : null;
    drag.pendingDropCheck = canHoverInsert ? { entry: drag.entries[0], dx: dx / scale, dy: dy / scale, altCopy: drag.altCopy } : null;
    if (!noteDragLinkFrame) {
      noteDragLinkFrame = requestAnimationFrame(() => {
        noteDragLinkFrame = 0;
        if (!noteDrag) return;
        if (pendingDragMoving) window.PaperLinks?.render({ moving: pendingDragMoving });
        if (noteDrag.pendingDropCheck) {
          const { entry, dx: wdx, dy: wdy, altCopy } = noteDrag.pendingDropCheck;
          const w = entry.note._renderedWidth || entry.source?.offsetWidth || entry.note.width || 240;
          const h = entry.note._renderedHeight || entry.source?.offsetHeight || (entry.note.contentHeight || 120) + 36;
          const dropRect = { x: entry.x + wdx, y: entry.y + wdy, w, h };
          const hitConnId = window.PaperLinks?.findDropConnection?.(dropRect, altCopy ? null : entry.note.id) || null;
          noteDrag.insertConnId = hitConnId;
          window.PaperLinks?.setInsertTarget?.(hitConnId);
        }
      });
    }
  }
}
function containsPoint(element, event) {
  const r = element.getBoundingClientRect();
  return event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
}
function dropTarget(event) {
  if (!drawerOpen || !containsPoint($("drop-zone"), event)) return null;
  const dragNoteIds = new Set((noteDrag?.entries || []).map(entry => entry.note.id));
  const rows = [...$("draft-list").children].filter(row => !row.dataset.note || !dragNoteIds.has(row.dataset.note));
  const draft = currentDraft(active);
  const lastChIdx = (draft?.chapters?.length || 0) - 1;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const bounds = row.getBoundingClientRect();
    const isChapterHeader = row.dataset.dropSlot === "chapter-header";
    const isChapterEmpty = row.dataset.dropSlot === "chapter-empty";
    const chIdx = row.dataset.chapterIdx !== undefined ? Number(row.dataset.chapterIdx) : null;
    const ordIdx = row.dataset.orderIndex !== undefined ? Number(row.dataset.orderIndex) : active.order.length;
    if (isChapterHeader && event.clientY >= bounds.top && event.clientY <= bounds.bottom) {
      // Dropping directly onto a chapter header inserts at the start (expanded) or end (collapsed) of that chapter
      return { index: ordIdx, chapterIdx: chIdx, row, placeAfterRow: true };
    }
    if (isChapterEmpty && event.clientY < bounds.bottom + 8) {
      return { index: ordIdx, chapterIdx: chIdx, row };
    }
    if (!isChapterHeader && event.clientY < bounds.top + bounds.height / 2) {
      return { index: ordIdx, chapterIdx: chIdx, row };
    }
  }
  return { index: active.order.length, chapterIdx: lastChIdx >= 0 ? lastChIdx : null };
}
function finishNoteDrag(event, cancel = false) {
  if (suppressedTouchPointer !== null && event.pointerId === suppressedTouchPointer) {
    suppressedTouchPointer = null;
    skipPaperClick = true;
    setTimeout(() => { skipPaperClick = false; }, 400);
  }
  const pendingHold = touchHold && event.pointerId === touchHold.id ? touchHold : null;
  if (pendingHold) cancelTouchHold();
  const drag = noteDrag;
  if (event.pointerId !== drag?.id) return;
  const target = !cancel && drag.ghost ? dropTarget(event) : null;
  noteDrag = null;
  if (drag.ghost) { skipPaperClick = true; setTimeout(() => { skipPaperClick = false; }, 0); }
  for (const entry of drag.entries) { entry.ghost?.remove(); entry.source.classList.remove("drag-source", "touch-drag-ready"); }
  document.body.classList.remove("dragging");
  $("drop-zone").classList.remove("dropping");
  $("insertion-mark").hidden = true;
  if (!cancel && !drag.ghost && event.pointerType === "touch" && drag.origin === "canvas" && pendingHold?.kind === "paper" && !inlineEdit) {
    const now = Date.now();
    if (lastTouchTap && lastTouchTap.noteId === drag.note.id && now - lastTouchTap.time < 320 && Math.hypot(event.clientX - lastTouchTap.x, event.clientY - lastTouchTap.y) < 28) {
      lastTouchTap = { noteId: drag.note.id, time: now, x: event.clientX, y: event.clientY, handled: true };
      editPaperContents(drag.note, pendingHold.editTitle);
      return;
    }
    lastTouchTap = { noteId: drag.note.id, time: now, x: event.clientX, y: event.clientY, handled: false };
  }
  if (noteDragLinkFrame) { cancelAnimationFrame(noteDragLinkFrame); noteDragLinkFrame = 0; }
  pendingDragMoving = null;
  window.PaperLinks?.setInsertTarget?.(null);
  if (target) placeDraftNote(drag.entries.map(entry => entry.note.id), target.index, target.chapterIdx ?? null);
  else if (!cancel && drag.ghost && drag.origin === "canvas" && !containsPoint($("drawer-content"), event) && containsPoint($("viewport"), event)) {
    const scale = active.camera.scale || 1;
    const dx = (event.clientX - drag.startX) / scale, dy = (event.clientY - drag.startY) / scale;
    let dropInsertConnId = null;
    if (drag.entries.length === 1 && active?.connections?.length) {
      const entry = drag.entries[0];
      const w = entry.note._renderedWidth || entry.source?.offsetWidth || entry.note.width || 240;
      const h = entry.note._renderedHeight || entry.source?.offsetHeight || (entry.note.contentHeight || 120) + 36;
      const dropRect = { x: entry.x + dx, y: entry.y + dy, w, h };
      dropInsertConnId = window.PaperLinks?.findDropConnection?.(dropRect, drag.altCopy ? null : entry.note.id) || null;
    }
    if (drag.altCopy) {
      const srcNotes = drag.entries.map(entry => entry.note);
      const braceIds = window.PaperBraces?.getSelectedIds?.() || [];
      const srcBraces = (active.braces || []).filter(b => braceIds.includes(b.id));
      const idSet = new Set(srcNotes.map(n => n.id));
      for (const b of srcBraces) {
        if (b.targetNoteId && !idSet.has(b.targetNoteId)) {
          const sn = active.notes.find(n => n.id === b.targetNoteId);
          if (sn) { srcNotes.push(sn); idSet.add(sn.id); }
        }
      }
      const relatedConns = (active.connections || []).filter(c => (idSet.has(c.from) || idSet.has(c.to)) && c.id !== dropInsertConnId);
      const newIds = clonePaperGroupToActive(srcNotes, relatedConns, dx, dy, srcBraces);
      if (dropInsertConnId && newIds.length === 1 && window.PaperLinks?.insertNoteIntoConnection?.(newIds[0], dropInsertConnId, false)) {
        save();
        if (typeof showToast === "function") showToast("已将纸片插入连线中间");
      }
    } else {
      checkpoint();
      const braceIds = window.PaperBraces?.getSelectedIds?.() || [];
      const movedByBrace = new Set();
      if (braceIds.length && drag.entries.some(e => (window.PaperControls?.getSelectedIds?.() || []).includes(e.note.id))) {
        const bSet = new Set(braceIds);
        for (const b of active.braces || []) {
          if (bSet.has(b.id) && b.targetNoteId) movedByBrace.add(b.targetNoteId);
        }
        window.PaperBraces?.moveSelectedBy?.(dx, dy);
      }
      for (const entry of drag.entries) {
        if (movedByBrace.has(entry.note.id)) continue;
        entry.note.x = entry.x + dx;
        entry.note.y = entry.y + dy;
        if (entry.source?.isConnected) {
          entry.source.style.left = `${entry.note.x}px`;
          entry.source.style.top = `${entry.note.y}px`;
        }
      }
      if (dropInsertConnId && drag.entries.length === 1 && window.PaperLinks?.insertNoteIntoConnection?.(drag.entries[0].note.id, dropInsertConnId, false)) {
        if (typeof showToast === "function") showToast("已将纸片插入连线中间");
      }
      active.updated = Date.now();
      save();
      queuePaperPaint({ cameraOnly: true });
      window.CanvasMap?.render();
      updateUndoButtons();
    }
  }
  window.PaperLinks?.render();
  window.PaperControls?.render();
  window.PaperGroups?.render();
}

const handle = $("drawer-handle");
handle.addEventListener("pointerdown", event => {
  if (event.button !== 0 || drawerDrag || noteDrag) return;
  drawerDrag = { id: event.pointerId, x: event.clientX };
  handle.setPointerCapture(event.pointerId);
  $("drawer").classList.add("tracking");
});
document.addEventListener("pointermove", event => {
  if (event.pointerId !== drawerDrag?.id) return;
  const width = $("drawer").offsetWidth;
  const offset = clamp((drawerOpen ? 0 : -width) + event.clientX - drawerDrag.x, -width, 0);
  $("drawer").style.transform = `translateX(${offset}px)`;
});
function finishDrawer(event, cancel = false) {
  if (event.pointerId !== drawerDrag?.id) return;
  const delta = event.clientX - drawerDrag.x;
  drawerDrag = null;
  if (cancel || Math.abs(delta) >= 5) {
    skipDrawerClick = true;
    setTimeout(() => { skipDrawerClick = false; }, 0);
  }
  $("drawer").classList.remove("tracking");
  if (!cancel && Math.abs(delta) < 5) { $("drawer").style.transform = ""; return; }
  setDrawer(!cancel && delta > 48 ? true : !cancel && delta < -48 ? false : drawerOpen);
}
document.addEventListener("pointerup", event => finishDrawer(event));
document.addEventListener("pointercancel", event => finishDrawer(event, true));
handle.addEventListener("click", () => { if (!skipDrawerClick) setDrawer(!drawerOpen); });
document.addEventListener("pointermove", moveNoteDrag);
document.addEventListener("touchmove", event => {
  if (noteDrag?.origin === "draft") event.preventDefault();
}, { passive: false });
document.addEventListener("pointerup", event => finishNoteDrag(event));
document.addEventListener("pointercancel", event => finishNoteDrag(event, true));

/* ===== Page 1: Splash transition controller ===== */
let splashLeaveTimer = 0;
let splashHideTimer = 0;
function dismissSplash(immediate = false) {
  const splash = $("splash");
  if (!splash) return;
  clearTimeout(splashLeaveTimer);
  clearTimeout(splashHideTimer);
  if (immediate || splash.hidden) {
    splash.classList.remove("leaving");
    splash.hidden = true;
    if (typeof updateHomeScrollbar === "function") updateHomeScrollbar(false);
    return;
  }
  splash.classList.add("leaving");
  splashHideTimer = setTimeout(() => {
    splash.classList.remove("leaving");
    splash.hidden = true;
    if (typeof updateHomeScrollbar === "function") updateHomeScrollbar(false);
  }, 440);
}
function playSplash() {
  const splash = $("splash");
  if (!splash) return;
  clearTimeout(splashLeaveTimer);
  clearTimeout(splashHideTimer);
  if (typeof __webGateRequiresLockNow !== "undefined" && __webGateRequiresLockNow) {
    dismissSplash(true);
    return;
  }
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const totalMs = reduced ? 900 : 2580;
  const elapsed = typeof performance?.now === "function" ? performance.now() : 0;
  // On slower mobile first loads, the static CSS splash animation has already played while scripts downloaded;
  // dismiss smoothly instead of restarting the animation or stalling on the empty dot-grid background.
  if (elapsed >= totalMs - 320) {
    dismissSplash(false);
    return;
  }
  splash.classList.remove("leaving");
  splash.hidden = false;
  if (elapsed < 350) {
    splash.querySelectorAll(".splash-char").forEach(node => {
      node.style.animation = "none";
      void node.offsetWidth;
      node.style.animation = "";
    });
  }
  splashLeaveTimer = setTimeout(() => dismissSplash(false), Math.max(380, Math.round(totalMs - elapsed)));
}

/* ===== Page 3: Standalone 3-Column Global Assets Archive Workbench ===== */
const assetKindLabels = { character: "角色", scene: "场景", prop: "道具" };
let assetFilter = "all";
let assetProjectFilter = "all";
let assetsReturnToEditor = false;
let selectedAssetId = null;
let assetInlineSaveTimer = 0;

function openAssetsPage(fromEditor = false) {
  dismissSplash(true);
  closeBoardMenu();
  if (!fromEditor && !$("home").hidden) {
    savedHomeScrollY = Math.max(0, Math.round(window.scrollY || document.documentElement.scrollTop || 0));
  }
  if (fromEditor) {
    window.PaperAppearance?.close();
    if (typeof setAssetDockOpen === "function") setAssetDockOpen(false);
    finishInlinePaper();
    finishTextEditing();
    save();
  }
  assetsReturnToEditor = !!fromEditor && !!active;
  const backLabel = $("assets-back-label");
  if (backLabel) backLabel.textContent = assetsReturnToEditor && active ? `返回「${active.title}」` : "返回画布库";
  if ($("assets-return-editor")) $("assets-return-editor").hidden = !assetsReturnToEditor;
  hideAllPages();
  const page = $("assets-page");
  page.classList.remove("mobile-detail-open");
  page.hidden = false;
  enterPage(page);
  renderAssetsPage();
}
function closeAssetsToHome(keepFilter = false) {
  if (assetInlineSaveTimer) { clearTimeout(assetInlineSaveTimer); assetInlineSaveTimer = 0; save(); }
  assetsReturnToEditor = false;
  active = null;
  if (!keepFilter) {
    filter = "all";
    savedHomeScrollY = 0;
  }
  hideAllPages();
  $("home").hidden = false;
  $("home-library").hidden = false;
  syncHomeSidebar();
  enterPage($("home"));
  renderHome();
  window.scrollTo(0, keepFilter ? savedHomeScrollY : 0);
  if (typeof updateHomeScrollbar === "function") updateHomeScrollbar(false);
}
function closeAssetsToEditor() {
  if (assetInlineSaveTimer) { clearTimeout(assetInlineSaveTimer); assetInlineSaveTimer = 0; save(); }
  if (!active) { closeAssetsToHome(); return; }
  assetsReturnToEditor = false;
  hideAllPages();
  $("editor").hidden = false;
  enterPage($("editor"));
  renderEditor();
  if (typeof renderAssetDock === "function") renderAssetDock();
}
function closeAssetsPage() {
  if (assetsReturnToEditor && active) closeAssetsToEditor();
  else closeAssetsToHome(true);
}
const assetProfileMeta = {
  character: {
    docTitle: "人物小传",
    shortCue: "小传 ›",
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>',
    placeholder: "在这里记录角色的身世背景、性格习惯、人物关系与核心执念…",
  },
  scene: {
    docTitle: "场景设定",
    shortCue: "设定 ›",
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 19l6-8 4 5 3-4 5 7z"/><circle cx="8" cy="7" r="2"/></svg>',
    placeholder: "在这里记录场景的时代氛围、空间陈设、光影声响与叙事用途…",
  },
  prop: {
    docTitle: "道具档案",
    shortCue: "档案 ›",
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v9"/></svg>',
    placeholder: "在这里记录道具的外观细节、来历线索与在故事中的象征意义…",
  },
};
function allAssetProjects() {
  const seen = new Set();
  const list = [];
  const push = val => {
    const clean = String(val || "").trim();
    if (clean && !seen.has(clean)) { seen.add(clean); list.push(clean); }
  };
  for (const asset of state.assets || []) push(asset.project);
  for (const board of state.boards || []) push(board.title);
  return list;
}
function assetOneLineSummary(asset) {
  const manual = String(asset?.summary || "").trim();
  if (manual) return { text: manual, empty: false };
  const body = String(asset?.body || "").trim();
  if (body) {
    const m = body.match(/^[^\n。！？!?]+[。！？!?]?/);
    const first = (m ? m[0] : body).trim();
    return { text: first, empty: false };
  }
  const kind = Object.hasOwn(assetProfileMeta, asset?.kind) ? asset.kind : "character";
  return { text: `待撰写${assetProfileMeta[kind].docTitle}，点击打开补充`, empty: true };
}
function openAssetProfile(asset) {
  if (!asset) return;
  selectedAssetId = asset.id;
  if ($("assets-page")?.hidden) {
    openAssetsPage(!!active && !$("editor")?.hidden);
    return;
  }
  renderAssetsPage();
  if (innerWidth <= 900) $("assets-page")?.classList.add("mobile-detail-open");
  $("asset-detail")?.querySelector(".assets-wb-dossier")?.focus({ preventScroll: true });
}
function openAssetDialog(existing = null, reopenProfile = false) {
  const form = make("form", "dialog-form");
  const kindWrap = make("label", "", "资产类型");
  const select = make("select");
  select.name = "kind";
  for (const [val, label] of [["character", "角色"], ["scene", "场景"], ["prop", "道具"]]) {
    const opt = make("option", "", label);
    opt.value = val;
    select.append(opt);
  }
  select.value = existing?.kind || (assetFilter !== "all" ? assetFilter : "character");
  kindWrap.append(select);

  const nameWrap = make("label", "", "资产名称");
  const nameInput = make("input");
  nameInput.name = "name";
  nameInput.required = true;
  nameInput.maxLength = 40;
  nameInput.placeholder = "例如：林晚、旧书店、七号磁带";
  nameInput.value = existing?.name || "";
  nameWrap.append(nameInput);

  // Editable project combobox (dropdown of existing projects + free text input)
  const projectWrap = make("div", "dialog-field-wrap");
  projectWrap.style.cssText = "display:grid;gap:6px;font-size:14px;color:var(--muted)";
  const projectLabel = make("span", "", "所属项目（可下拉选择，也可直接输入新项目名）");
  const combo = make("div", "asset-combo");
  const projectInput = make("input");
  projectInput.name = "project";
  projectInput.type = "text";
  projectInput.maxLength = 60;
  projectInput.autocomplete = "off";
  projectInput.placeholder = "选择已有项目或输入新项目名（可选）";
  projectInput.value = existing?.project || (assetProjectFilter !== "all" && assetProjectFilter !== "__none__" ? assetProjectFilter : "");
  const comboToggle = button("", null, "asset-combo-toggle");
  comboToggle.setAttribute("aria-label", "展开已有项目列表");
  comboToggle.setAttribute("aria-expanded", "false");
  comboToggle.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6.2 8 10l4-3.8"/></svg>';
  const comboMenu = make("div", "asset-combo-menu");
  comboMenu.id = "asset-project-combo-menu";
  comboMenu.setAttribute("role", "listbox");
  comboMenu.hidden = true;
  const projects = allAssetProjects();
  const renderComboOptions = (filterText = "") => {
    comboMenu.replaceChildren();
    const needle = filterText.trim().toLowerCase();
    const matched = projects.filter(p => !needle || p.toLowerCase().includes(needle));
    if (projectInput.value.trim()) {
      const clearOpt = button("不归属任何项目（清空）", () => {
        projectInput.value = "";
        comboMenu.hidden = true;
        comboToggle.setAttribute("aria-expanded", "false");
        projectInput.focus();
      }, "asset-combo-option is-clear");
      clearOpt.setAttribute("role", "option");
      comboMenu.append(clearOpt);
    }
    for (const proj of matched) {
      const opt = button(proj, () => {
        projectInput.value = proj;
        comboMenu.hidden = true;
        comboToggle.setAttribute("aria-expanded", "false");
        projectInput.focus();
      }, "asset-combo-option");
      opt.dataset.projectOption = proj;
      opt.setAttribute("role", "option");
      comboMenu.append(opt);
    }
    if (!matched.length && needle) {
      const createOpt = button(`使用新项目「${filterText.trim()}」`, () => {
        projectInput.value = filterText.trim();
        comboMenu.hidden = true;
        comboToggle.setAttribute("aria-expanded", "false");
      }, "asset-combo-option");
      comboMenu.append(createOpt);
    }
    return comboMenu.children.length > 0;
  };
  const setComboOpen = (open, filterText = "") => {
    const canOpen = open && renderComboOptions(filterText);
    comboMenu.hidden = !canOpen;
    comboToggle.setAttribute("aria-expanded", String(canOpen));
  };
  comboToggle.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    setComboOpen(comboMenu.hidden, "");
  });
  projectInput.addEventListener("focus", () => setComboOpen(true, ""));
  projectInput.addEventListener("input", () => setComboOpen(true, projectInput.value));
  form.addEventListener("pointerdown", event => {
    if (!combo.contains(event.target)) setComboOpen(false);
  });
  combo.append(projectInput, comboToggle, comboMenu);
  projectWrap.append(projectLabel, combo);

  const summaryWrap = make("label", "", "一句话简介（可选，留空则自动截取小传首句）");
  const summaryInput = make("input");
  summaryInput.name = "summary";
  summaryInput.maxLength = 120;
  summaryInput.placeholder = "例如：34岁电台声音修复师，执意追查旧案";
  summaryInput.value = existing?.summary || "";
  summaryWrap.append(summaryInput);

  const imgUploader = window.ImageRefs?.buildImageUploadControl(existing?.image || "", () => {}, "资产配图（支持透明 PNG）");
  const hint = make("p", "asset-field-hint", "名称将直接作为正文关联高亮词与图片引用名词；点击列表条目可打开完整小传或档案。");
  const submit = button(existing ? "保存设置" : "创建资产", null, "primary");
  submit.type = "submit";
  form.append(kindWrap, nameWrap, projectWrap, summaryWrap);
  if (imgUploader) form.append(imgUploader.element);
  form.append(hint, submit);
  form.addEventListener("submit", event => {
    event.preventDefault();
    const name = nameInput.value.trim();
    if (!name) return;
    const payload = {
      kind: select.value,
      name,
      linkTerms: name,
      project: projectInput.value.trim(),
      summary: summaryInput.value.trim(),
      image: imgUploader?.getValue() || "",
    };
    state.assets ||= [];
    let targetAsset = existing;
    if (existing) {
      Object.assign(existing, payload);
      selectedAssetId = existing.id;
      showToast(`已更新「${name}」`);
    } else {
      targetAsset = { id: createId(), ...payload, body: "" };
      state.assets.unshift(targetAsset);
      selectedAssetId = targetAsset.id;
      showToast(`已添加资产「${name}」`);
    }
    $("dialog").close();
    save();
    renderAssetsPage();
    if (typeof renderAssetDock === "function") renderAssetDock();
    if (reopenProfile && targetAsset) openAssetProfile(targetAsset);
  });
  showDialog(existing ? "编辑资产" : "新建资产", form);
  nameInput.focus();
  nameInput.select();
}
function confirmDeleteAsset(asset) {
  const wrap = make("div", "dialog-confirm");
  wrap.append(make("p", "", `确定要从资产库删除「${asset.name}」吗？（不会影响已放入画布的纸片）`));
  const actions = make("div", "dialog-confirm-actions");
  const cancelBtn = button("取消", () => $("dialog").close());
  const okBtn = button("确认删除", () => {
    state.assets = (state.assets || []).filter(item => item.id !== asset.id);
    $("dialog").close();
    save();
    renderAssetsPage();
    if (typeof renderAssetDock === "function") renderAssetDock();
    showToast(`已删除资产「${asset.name}」`);
  }, "danger-primary");
  actions.append(cancelBtn, okBtn);
  wrap.append(actions);
  showDialog("删除资产", wrap);
  cancelBtn.focus();
}
function assetMenu(asset, anchor) {
  if (boardMenuState?.anchor === anchor) { closeBoardMenu(); return; }
  closeBoardMenu();
  const menu = $("board-menu"); menu.replaceChildren();
  const action = (name, label, glyph, run) => {
    const node = button("", () => { closeBoardMenu(); run(); }, "", glyph);
    node.dataset.assetAction = name; node.title = label; node.setAttribute("aria-label", label); node.setAttribute("role", "menuitem");
    menu.append(node); return node;
  };
  if (assetsReturnToEditor && active) {
    action("insert", "加入当前画布", "plus", () => {
      closeAssetsToEditor();
      if (typeof spawnAssetToCanvas === "function") spawnAssetToCanvas(asset);
    });
  }
  action("edit", "编辑资产信息", "pen-line", () => openAssetDialog(asset));
  const del = action("delete", "删除资产", "trash-2", () => confirmDeleteAsset(asset));
  del.classList.add("danger");
  boardMenuState = { anchor };
  anchor.setAttribute("aria-expanded", "true");
  menu.hidden = false;
  const rect = anchor.getBoundingClientRect(), box = menu.getBoundingClientRect();
  menu.style.left = `${clamp(rect.right - box.width, 8, innerWidth - box.width - 8)}px`;
  menu.style.top = `${clamp(rect.bottom + 6 + box.height <= innerHeight - 8 ? rect.bottom + 6 : rect.top - box.height - 6, 8, innerHeight - box.height - 8)}px`;
  menu.querySelector("button").focus({ preventScroll: true });
}
function syncAssetProjectFilterSelect() {
  const sel = $("asset-project-filter");
  const listEl = $("asset-project-list");
  const all = state.assets || [];
  const projects = allAssetProjects();
  const hasUnassigned = all.some(a => !String(a.project || "").trim());
  const validValues = new Set(["all", ...projects, ...(hasUnassigned ? ["__none__"] : [])]);
  if (!validValues.has(assetProjectFilter)) assetProjectFilter = "all";

  if (sel) {
    sel.replaceChildren();
    const addOpt = (val, label) => {
      const opt = make("option", "", label);
      opt.value = val;
      sel.append(opt);
    };
    addOpt("all", "全部项目");
    for (const p of projects) addOpt(p, p);
    if (hasUnassigned) addOpt("__none__", "未归属项目");
    sel.value = assetProjectFilter;
    sel.closest(".asset-project-filter-wrap")?.classList.toggle("is-filtered", assetProjectFilter !== "all");
  }

  if (listEl) {
    listEl.replaceChildren();
    const entries = [
      { val: "all", label: "全部项目", count: all.length },
      ...projects.map(p => ({ val: p, label: p, count: all.filter(a => String(a.project || "").trim() === p).length })),
      ...(hasUnassigned ? [{ val: "__none__", label: "未归属项目", count: all.filter(a => !String(a.project || "").trim()).length }] : []),
    ];
    for (const entry of entries) {
      const btn = make("button", "assets-proj-btn");
      btn.type = "button";
      btn.dataset.assetProject = entry.val;
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(assetProjectFilter === entry.val));
      const ico = make("span", "assets-proj-ico");
      ico.setAttribute("aria-hidden", "true");
      ico.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7Z"/></svg>';
      const nameEl = make("span", "assets-proj-name", entry.label);
      const cntEl = make("span", "assets-proj-cnt", String(entry.count));
      btn.append(ico, nameEl, cntEl);
      btn.addEventListener("click", () => {
        assetProjectFilter = entry.val;
        renderAssetsPage();
      });
      listEl.append(btn);
    }
  }
}

function renderAssetDetail(asset) {
  const host = $("asset-detail");
  if (!host) return;
  host.replaceChildren();
  if (!asset) {
    const empty = make("div", "assets-wb-empty-detail");
    empty.append(
      make("p", "", "选择左侧任意资产，即可在此原位查阅或编写人物小传、场景设定与道具档案。"),
      button("新建资产", () => openAssetDialog(null), "primary assets-wb-new", "plus")
    );
    host.append(empty);
    return;
  }

  const kind = Object.hasOwn(assetProfileMeta, asset.kind) ? asset.kind : "character";
  const meta = assetProfileMeta[kind];
  const sheet = make("article", "assets-wb-sheet");
  sheet.dataset.kind = kind;
  sheet.dataset.assetId = asset.id;

  const mobileBack = button("返回目录", () => {
    $("assets-page")?.classList.remove("mobile-detail-open");
  }, "assets-wb-mobile-back", "arrow-left");

  const leftPage = make("section", "assets-wb-spread-left");
  leftPage.append(mobileBack);

  const badges = make("div", "assets-wb-badges");
  badges.append(make("span", "assets-wb-kind-badge", `${assetKindLabels[kind] || "角色"} · 视觉与档案卡`));
  if (asset.project) badges.append(make("span", "assets-wb-proj-badge", `项目：${asset.project}`));

  const portrait = make("div", "assets-wb-portrait");
  portrait.tabIndex = 0;
  portrait.setAttribute("role", "button");
  portrait.setAttribute("aria-label", asset.image ? "更换透明配图" : "上传透明 PNG 配图");
  const fileInput = make("input");
  fileInput.type = "file";
  fileInput.accept = "image/png,image/webp,image/jpeg,image/gif,image/*";
  fileInput.hidden = true;
  const paintPortrait = () => {
    portrait.replaceChildren();
    if (asset.image) {
      const im = make("img");
      im.decoding = "async";
      if (window.MediaStore?.isRef?.(asset.image)) im.dataset.mediaRef = asset.image;
      im.src = window.MediaStore ? window.MediaStore.renderableSrc(asset.image) : asset.image;
      im.alt = asset.name;
      portrait.append(im, make("span", "assets-wb-portrait-hint", "透明 PNG 大图展示 · 点击更换"));
    } else {
      const emp = make("div", "assets-wb-portrait-empty");
      emp.append(icon("image"), make("span", "", "点击上传透明 PNG 参考图"));
      portrait.append(emp);
    }
  };
  paintPortrait();
  portrait.addEventListener("click", () => fileInput.click());
  portrait.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); } });
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file || !window.ImageRefs?.processImageFile) return;
    try {
      const res = await window.ImageRefs.processImageFile(file, 960);
      asset.image = res.src;
      save();
      renderAssetsPage();
      if (typeof renderAssetDock === "function") renderAssetDock();
      showToast(`已更新「${asset.name}」的配图`);
    } catch (err) {
      showToast(err.message || "配图上传失败", "error");
    }
  });

  const heading = make("h2", "assets-wb-name", asset.name);

  const termsRow = make("div", "assets-wb-terms");
  termsRow.append(make("span", "", "正文关联词："));
  const rawTerms = String(asset.linkTerms || asset.name || "").split(/[、,，;；/|\s]+/).map(s => s.trim()).filter(Boolean);
  for (const t of (rawTerms.length ? rawTerms : [asset.name])) {
    termsRow.append(make("span", "assets-wb-term-chip", t));
  }
  termsRow.append(make("span", "assets-wb-terms-note", asset.image ? "（拖入画布即变超链接弹图）" : "（拖入画布用于关联高亮）"));

  const summaryField = make("div", "assets-wb-field");
  const summaryHead = make("div", "assets-wb-field-head");
  summaryHead.append(make("span", "", "一句话简介"), make("span", "assets-wb-field-hint", "留空自动截取首句"));
  const summaryInput = make("input", "assets-wb-summary-input");
  summaryInput.type = "text";
  summaryInput.maxLength = 120;
  summaryInput.value = asset.summary || "";
  summaryInput.placeholder = `例如：${assetOneLineSummary({ ...asset, summary: "" }).text}`;
  summaryInput.setAttribute("aria-label", "一句话简介");
  summaryField.append(summaryHead, summaryInput);

  const actions = make("div", "assets-wb-actions");
  actions.append(
    button("编辑名称与分类", () => openAssetDialog(asset, false), "assets-wb-btn primary"),
    button(asset.image ? "更换透明配图" : "上传透明配图", () => fileInput.click(), "assets-wb-btn")
  );
  if (asset.image) {
    actions.append(button("移除配图", () => {
      asset.image = "";
      save();
      renderAssetsPage();
      if (typeof renderAssetDock === "function") renderAssetDock();
      showToast(`已移除「${asset.name}」的配图`);
    }, "assets-wb-btn"));
  }
  if (assetsReturnToEditor && active) {
    actions.append(button("放入当前画布", () => {
      closeAssetsToEditor();
      if (typeof spawnAssetToCanvas === "function") spawnAssetToCanvas(asset);
    }, "assets-wb-btn primary"));
  }
  actions.append(button("删除资产", () => confirmDeleteAsset(asset), "assets-wb-btn danger"));
  leftPage.append(badges, portrait, heading, termsRow, summaryField, actions, fileInput);

  const rightPage = make("section", "assets-wb-spread-right");
  const dossierField = make("div", "assets-wb-field grow");
  const dossierHead = make("div", "assets-wb-field-head");
  const countChars = str => String(str || "").replace(/\s+/g, "").length;
  const syncEl = make("span", "assets-wb-sync-state", `✓ 已同步到本机 · ${countChars(asset.body)} 字`);
  dossierHead.append(make("span", "", `${meta.docTitle}（全页手账书写 · 自动保存）`), syncEl);
  const dossierArea = make("textarea", "assets-wb-dossier");
  dossierArea.maxLength = 6000;
  dossierArea.value = asset.body || "";
  dossierArea.placeholder = meta.placeholder;
  dossierArea.setAttribute("aria-label", meta.docTitle);
  dossierField.append(dossierHead, dossierArea);
  rightPage.append(dossierField);

  const syncInlineChange = () => {
    asset.summary = summaryInput.value.trim();
    asset.body = dossierArea.value.trim();
    const n = countChars(dossierArea.value);
    syncEl.textContent = `保存中… · ${n} 字`;
    const row = $("asset-grid")?.querySelector(`[data-asset-id="${asset.id}"] .asset-card-summary`);
    if (row) {
      const one = assetOneLineSummary(asset);
      row.textContent = one.text;
      row.classList.toggle("is-empty", one.empty);
    }
    clearTimeout(assetInlineSaveTimer);
    assetInlineSaveTimer = setTimeout(() => {
      assetInlineSaveTimer = 0;
      save();
      if (typeof renderAssetDock === "function") renderAssetDock();
      if (syncEl.isConnected) syncEl.textContent = `✓ 已同步到本机 · ${countChars(asset.body)} 字`;
    }, 240);
  };
  summaryInput.addEventListener("input", syncInlineChange);
  dossierArea.addEventListener("input", syncInlineChange);

  sheet.append(leftPage, rightPage);
  host.append(sheet);
}

function renderAssetsPage() {
  const grid = $("asset-grid");
  if (!grid) return;
  closeBoardMenu();
  syncAssetProjectFilterSelect();
  const all = state.assets || [];
  if ($("asset-count")) $("asset-count").textContent = `共 ${all.length} 项 · 独立档案空间`;

  const projectScoped = all.filter(item => {
    if (assetProjectFilter === "all") return true;
    if (assetProjectFilter === "__none__") return !String(item.project || "").trim();
    return String(item.project || "").trim() === assetProjectFilter;
  });
  const counts = { all: projectScoped.length, character: 0, scene: 0, prop: 0 };
  for (const item of projectScoped) if (Object.hasOwn(counts, item.kind)) counts[item.kind]++;
  document.querySelectorAll("[data-asset-count]").forEach(node => {
    node.textContent = String(counts[node.dataset.assetCount] ?? 0);
  });
  document.querySelectorAll("[data-asset-filter]").forEach(btn => {
    btn.setAttribute("aria-pressed", String(btn.dataset.assetFilter === assetFilter));
  });

  const query = ($("asset-search")?.value || "").trim().toLowerCase();
  const list = projectScoped.filter(item => {
    if (assetFilter !== "all" && item.kind !== assetFilter) return false;
    if (!query) return true;
    return `${item.name} ${item.linkTerms || ""} ${item.project || ""} ${item.summary || ""} ${item.body || ""}`.toLowerCase().includes(query);
  });

  const caption = $("assets-list-caption");
  if (caption) {
    const kindText = assetFilter === "all" ? "全部目录" : `${assetKindLabels[assetFilter] || ""}目录`;
    caption.textContent = `${kindText}（${list.length}）`;
  }

  if (!list.some(item => item.id === selectedAssetId)) {
    selectedAssetId = list[0]?.id || null;
  }

  grid.replaceChildren();
  if (!list.length) {
    const empty = make("div", "asset-empty", query || assetProjectFilter !== "all" ? "当前筛选条件下没有匹配的资产。" : "还没有预设资产，点击右上角「新建资产」创建。");
    grid.append(empty);
    renderAssetDetail(null);
    return;
  }

  for (const asset of list) {
    const kind = Object.hasOwn(assetProfileMeta, asset.kind) ? asset.kind : "character";
    const meta = assetProfileMeta[kind];
    const card = make("article", "asset-card");
    card.dataset.assetId = asset.id;
    card.dataset.kind = kind;
    card.classList.toggle("is-selected", asset.id === selectedAssetId);
    card.tabIndex = 0;
    card.setAttribute("aria-selected", String(asset.id === selectedAssetId));
    card.setAttribute("aria-label", `${assetKindLabels[kind] || "资产"}：${asset.name}，点击在右侧展开${meta.docTitle}`);

    const stamp = make("div", "asset-stamp");
    stamp.innerHTML = `${meta.icon}<span>${assetKindLabels[kind] || "角色"}</span>`;
    let thumbEl = null;
    if (asset.image) {
      thumbEl = make("div", "asset-card-thumb");
      const im = make("img");
      im.decoding = "async";
      if (window.MediaStore?.isRef?.(asset.image)) im.dataset.mediaRef = asset.image;
      im.src = window.MediaStore ? window.MediaStore.renderableSrc(asset.image) : asset.image;
      im.alt = asset.name;
      thumbEl.append(im);
    }

    const info = make("div", "asset-info");
    const titleRow = make("div", "asset-card-title-row");
    titleRow.append(make("h3", "", asset.name));
    if (asset.project) titleRow.append(make("span", "asset-project-pill", asset.project));
    const one = assetOneLineSummary(asset);
    const summaryEl = make("p", one.empty ? "asset-card-summary is-empty" : "asset-card-summary", one.text);
    info.append(titleRow, summaryEl);

    const right = make("div", "asset-card-right");
    const cue = make("span", "asset-card-open-cue", meta.shortCue);
    const more = button("", event => { event.stopPropagation(); assetMenu(asset, event.currentTarget); }, "asset-card-more", "more-horizontal");
    more.setAttribute("aria-label", `${asset.name}的更多操作`);
    more.setAttribute("aria-haspopup", "menu");
    more.setAttribute("aria-controls", "board-menu");
    more.setAttribute("aria-expanded", "false");
    right.append(cue, more);

    const selectAsset = () => {
      selectedAssetId = asset.id;
      grid.querySelectorAll(".asset-card").forEach(node => {
        const activeRow = node.dataset.assetId === asset.id;
        node.classList.toggle("is-selected", activeRow);
        node.setAttribute("aria-selected", String(activeRow));
      });
      renderAssetDetail(asset);
      if (innerWidth <= 900) $("assets-page")?.classList.add("mobile-detail-open");
    };
    card.addEventListener("click", event => {
      if (event.target.closest(".asset-card-more")) return;
      selectAsset();
    });
    card.addEventListener("keydown", event => {
      if (event.key === "Enter" && event.target === card) { event.preventDefault(); selectAsset(); }
    });
    if (thumbEl) card.append(stamp, thumbEl, info, right);
    else card.append(stamp, info, right);
    grid.append(card);
  }

  const currentAsset = list.find(item => item.id === selectedAssetId) || list[0];
  renderAssetDetail(currentAsset);
}

/* ===== Page 5: Full-page WPS-style Document Preview & Export Page ===== */
const exportFontStacks = {
  serif: '"Songti SC", "STSong", "Noto Serif SC", "SimSun", Georgia, serif',
  sans: '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif',
  kai: '"Kaiti SC", "STKaiti", "KaiTi", "FangSong", serif',
};
const exportWordFonts = {
  serif: "SimSun",
  sans: "Microsoft YaHei",
  kai: "KaiTi",
};
const exportSizeSteps = [15, 16, 18, 20, 22];
const EXPORT_WIDTH_STORAGE_KEY = "shiyebiji.exportPageWidth.v1";
const savedExportWidth = (() => {
  try {
    const v = Number(localStorage.getItem(EXPORT_WIDTH_STORAGE_KEY));
    return Number.isFinite(v) && v >= 560 && v <= 3000 ? Math.round(v / 20) * 20 : 820;
  } catch { return 820; }
})();
const EXPORT_ZOOM_STORAGE_KEY = "shiyebiji.exportViewZoom.v1";
const EXPORT_ZOOM_STEPS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300];
const savedExportViewZoom = (() => {
  try {
    const v = Number(localStorage.getItem(EXPORT_ZOOM_STORAGE_KEY));
    return EXPORT_ZOOM_STEPS.includes(v) ? v : 100;
  } catch { return 100; }
})();
let exportZoomHudTimer = 0;
let exportZoomHudHovering = false;
const exportDefaults = {
  font: "serif",
  size: 18,
  leading: 1.95,
  pageWidth: 820,
  align: "left",
  indent: true,
  showTitles: false,
  chapterPageBreak: true,
  bold: false,
  italic: false,
  color: "#2f372b",
};
let exportState = {
  draftId: "",
  ...exportDefaults,
  pageWidth: savedExportWidth,
  viewZoom: savedExportViewZoom,
  chapterScope: "all",
  tocOpen: innerWidth > 720,
  chapterUnit: "章",
  chapters: [],
  findOpen: false,
  query: "",
  matchIndex: 0,
  totalMatches: 0,
  dirtyText: false,
  savedLocalOnly: false,
  items: [], // Export-only snapshot (can be edited directly and optionally synced back to canvas on save)
};
let savedExportSelection = null;
let exportAiReview = null;
const exportAiPopoverState = {
  open: false,
  selection: null,
  scope: "chapter",
  controller: null,
  running: false,
};
function buildExportParagraphs(rawText) {
  const lines = String(rawText || "").split("\n");
  return lines.map((line, i) => {
    const hasTwoIndent = line.startsWith("\u3000\u3000");
    const cleanText = hasTwoIndent ? line.slice(2) : line;
    const isHeader = typeof isNonBodyParagraphLine === "function" && isNonBodyParagraphLine(cleanText, lines[i + 1]);
    return {
      text: cleanText,
      noIndent: isHeader || !hasTwoIndent,
      html: null,
      style: {},
    };
  });
}
function ensureItemParagraphs(item) {
  if (!item.paragraphs) item.paragraphs = buildExportParagraphs(item.text);
  return item.paragraphs;
}
function syncExportRunStyle(span) {
  const d = span.dataset;
  span.style.fontFamily = d.font && exportFontStacks[d.font] ? exportFontStacks[d.font] : "";
  span.style.fontSize = d.size ? `${d.size}px` : "";
  span.style.fontWeight = d.bold === "1" ? "600" : d.bold === "0" ? "400" : "";
  span.style.fontStyle = d.italic === "1" ? "italic" : d.italic === "0" ? "normal" : "";
  span.style.color = d.color || "";
}
function exportRunKey(span) {
  const d = span.dataset;
  return `${d.font || ""}|${d.size || ""}|${d.bold || ""}|${d.italic || ""}|${d.color || ""}`;
}
function normalizeExportRuns(container) {
  for (const span of [...container.querySelectorAll("span.export-run")]) {
    if (!span.textContent) { span.remove(); continue; }
    syncExportRunStyle(span);
    if (!exportRunKey(span).replace(/\|/g, "")) {
      span.replaceWith(document.createTextNode(span.textContent));
    }
  }
  let node = container.firstChild;
  while (node) {
    const next = node.nextSibling;
    if (node.nodeType === 1 && node.matches("span.export-run") && next?.nodeType === 1 && next.matches("span.export-run") && exportRunKey(node) === exportRunKey(next)) {
      node.textContent += next.textContent;
      next.remove();
      continue;
    }
    node = next;
  }
  container.normalize();
}
function exportSelectionRanges(selInfo = savedExportSelection) {
  if (!selInfo) return [];
  const out = [];
  for (let i = selInfo.startItem; i <= selInfo.endItem; i++) {
    const item = exportState.items[i];
    if (!item || item.hasInk) continue;
    const paras = ensureItemParagraphs(item);
    const pStart = i === selInfo.startItem ? selInfo.startPara : 0;
    const pEnd = i === selInfo.endItem ? selInfo.endPara : paras.length - 1;
    for (let p = pStart; p <= pEnd; p++) {
      const para = paras[p];
      if (!para) continue;
      const from = (i === selInfo.startItem && p === selInfo.startPara) ? selInfo.startOffset : 0;
      const to = (i === selInfo.endItem && p === selInfo.endPara) ? selInfo.endOffset : para.text.length;
      if (to > from) out.push({ itemIdx: i, paraIdx: p, para, from, to });
    }
  }
  return out;
}
function getExportSelectionSampleStyle() {
  const slices = exportSelectionRanges();
  if (!slices.length) return null;
  const first = slices[0];
  const p = make("p");
  if (first.para.html) p.innerHTML = first.para.html;
  else p.textContent = first.para.text;
  let pos = 0;
  let sampleRun = null;
  const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
  let tn;
  while ((tn = walker.nextNode())) {
    const len = tn.nodeValue.length;
    if (pos + len > first.from) {
      sampleRun = tn.parentElement?.closest?.("span.export-run") || null;
      break;
    }
    pos += len;
  }
  const d = sampleRun?.dataset || {};
  return {
    font: d.font || exportState.font,
    size: d.size ? Number(d.size) : exportState.size,
    bold: d.bold !== undefined ? d.bold === "1" : exportState.bold,
    italic: d.italic !== undefined ? d.italic === "1" : exportState.italic,
    color: d.color || exportState.color,
    align: first.para.style?.align || exportState.align,
    indent: first.para.style?.indent !== undefined ? first.para.style.indent : exportState.indent,
    leading: first.para.style?.leading || exportState.leading,
  };
}
function captureExportSelection() {
  if ($("export-page").hidden) return null;
  const body = $("export-sheet-body");
  const sel = window.getSelection();
  if (!body || !sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (!body.contains(range.commonAncestorContainer) && range.commonAncestorContainer !== body) {
    if (!range.intersectsNode(body)) return null;
  }
  const paras = [...body.querySelectorAll("p[data-export-item][data-export-para]")];
  const hit = paras.filter(p => range.intersectsNode(p));
  if (!hit.length) return null;
  const offsetIn = (pEl, container, offset) => {
    const r = document.createRange();
    r.selectNodeContents(pEl);
    try { r.setEnd(container, offset); } catch { return pEl.textContent.length; }
    return r.toString().length;
  };
  const firstEl = hit[0];
  const lastEl = hit[hit.length - 1];
  const startItem = Number(firstEl.dataset.exportItem);
  const startPara = Number(firstEl.dataset.exportPara);
  const endItem = Number(lastEl.dataset.exportItem);
  const endPara = Number(lastEl.dataset.exportPara);
  const startOffset = firstEl.contains(range.startContainer) ? offsetIn(firstEl, range.startContainer, range.startOffset) : 0;
  const endOffset = lastEl.contains(range.endContainer) ? offsetIn(lastEl, range.endContainer, range.endOffset) : lastEl.textContent.length;
  const charCount = range.toString().replace(/\s+/g, "").length;
  if (startItem === endItem && startPara === endPara && endOffset <= startOffset) return null;
  return { startItem, startPara, startOffset, endItem, endPara, endOffset, charCount: Math.max(1, charCount) };
}
function restoreExportSelection(selInfo = savedExportSelection) {
  if (!selInfo || $("export-page").hidden) return;
  const body = $("export-sheet-body");
  const startEl = body?.querySelector(`p[data-export-item="${selInfo.startItem}"][data-export-para="${selInfo.startPara}"]`);
  const endEl = body?.querySelector(`p[data-export-item="${selInfo.endItem}"][data-export-para="${selInfo.endPara}"]`);
  if (!startEl || !endEl) return;
  const locate = (el, target) => {
    let pos = 0;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let last = null, tn;
    while ((tn = walker.nextNode())) {
      last = tn;
      const len = tn.nodeValue.length;
      if (pos + len >= target) return { node: tn, offset: Math.max(0, target - pos) };
      pos += len;
    }
    return last ? { node: last, offset: last.nodeValue.length } : { node: el, offset: 0 };
  };
  const a = locate(startEl, selInfo.startOffset);
  const b = locate(endEl, selInfo.endOffset);
  const range = document.createRange();
  range.setStart(a.node, a.offset);
  range.setEnd(b.node, b.offset);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}
function applyLocalInlineMutation(mutator) {
  const slices = exportSelectionRanges();
  if (!slices.length) return false;
  for (const { para, from, to } of slices) {
    const tmp = make("p");
    if (para.html) tmp.innerHTML = para.html;
    else tmp.textContent = para.text;
    const segments = [];
    let pos = 0;
    const walker = document.createTreeWalker(tmp, NodeFilter.SHOW_TEXT);
    let tn;
    while ((tn = walker.nextNode())) {
      const len = tn.nodeValue.length;
      segments.push({ node: tn, start: pos, end: pos + len });
      pos += len;
    }
    for (let s = segments.length - 1; s >= 0; s--) {
      const seg = segments[s];
      const ovStart = Math.max(from, seg.start);
      const ovEnd = Math.min(to, seg.end);
      if (ovEnd <= ovStart) continue;
      let target = seg.node;
      const localStart = ovStart - seg.start;
      const localEnd = ovEnd - seg.start;
      const parentRun = target.parentElement?.closest?.("span.export-run") || null;
      const existingData = parentRun ? { ...parentRun.dataset } : {};
      const beforeText = target.nodeValue.slice(0, localStart);
      const midText = target.nodeValue.slice(localStart, localEnd);
      const afterText = target.nodeValue.slice(localEnd);
      const frag = document.createDocumentFragment();
      const makeRun = (txt, dataObj) => {
        const sp = make("span", "export-run", txt);
        for (const [k, v] of Object.entries(dataObj)) {
          if (v !== undefined && v !== null && v !== "") sp.dataset[k] = String(v);
        }
        syncExportRunStyle(sp);
        return sp;
      };
      if (beforeText) frag.append(parentRun ? makeRun(beforeText, existingData) : document.createTextNode(beforeText));
      const nextData = { ...existingData };
      mutator(nextData);
      frag.append(makeRun(midText, nextData));
      if (afterText) frag.append(parentRun ? makeRun(afterText, existingData) : document.createTextNode(afterText));
      if (parentRun) parentRun.replaceWith(frag);
      else target.replaceWith(frag);
    }
    normalizeExportRuns(tmp);
    para.html = tmp.querySelector("span.export-run") ? tmp.innerHTML : null;
  }
  return true;
}
function applyLocalParagraphMutation(mutator) {
  const slices = exportSelectionRanges();
  if (!slices.length) return false;
  for (const { para } of slices) {
    para.style ||= {};
    mutator(para.style, para);
  }
  return true;
}
function applyParagraphStyleAttrs(p, para) {
  const st = para.style || {};
  if (st.align) p.style.textAlign = st.align;
  if (st.leading) p.style.lineHeight = String(st.leading);
  const effAlign = st.align || exportState.align;
  if (st.indent === false || effAlign === "center" || effAlign === "right") {
    p.style.textIndent = "0";
  } else if (st.indent === true) {
    p.style.textIndent = para.noIndent ? "0" : "2em";
  }
}
function highlightTextNodesInElement(root, regex, counterRef) {
  const nodes = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let tn;
  while ((tn = walker.nextNode())) nodes.push(tn);
  for (const textNode of nodes) {
    const val = textNode.nodeValue;
    if (!val) continue;
    regex.lastIndex = 0;
    if (!regex.test(val)) continue;
    regex.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0, m;
    while ((m = regex.exec(val)) !== null) {
      if (m.index > last) frag.append(document.createTextNode(val.slice(last, m.index)));
      const mark = make("mark", "export-find-hit", m[0]);
      mark.dataset.hitIndex = String(counterRef.count++);
      frag.append(mark);
      last = m.index + m[0].length;
    }
    if (last < val.length) frag.append(document.createTextNode(val.slice(last)));
    textNode.replaceWith(frag);
  }
}
function closeExportZoomHud() {
  clearTimeout(exportZoomHudTimer);
  exportZoomHudTimer = 0;
  if ($("export-zoom-hud")) $("export-zoom-hud").hidden = true;
  if ($("export-zoom-trigger")) $("export-zoom-trigger").setAttribute("aria-expanded", "false");
}
function scheduleExportZoomHudHide(delay = 2200) {
  clearTimeout(exportZoomHudTimer);
  exportZoomHudTimer = setTimeout(() => {
    exportZoomHudTimer = 0;
    if (exportZoomHudHovering) return;
    closeExportZoomHud();
  }, delay);
}
function syncExportZoomUi() {
  const z = EXPORT_ZOOM_STEPS.includes(Number(exportState.viewZoom)) ? Number(exportState.viewZoom) : 100;
  exportState.viewZoom = z;
  const sheet = $("export-sheet");
  if (sheet) sheet.style.zoom = z === 100 ? "" : String(z / 100);
  if ($("export-zoom-val")) $("export-zoom-val").textContent = `${z}%`;
  const idx = EXPORT_ZOOM_STEPS.indexOf(z);
  if ($("export-zoom-out")) $("export-zoom-out").disabled = idx <= 0;
  if ($("export-zoom-in")) $("export-zoom-in").disabled = idx >= EXPORT_ZOOM_STEPS.length - 1;
  const badge = $("export-zoom-badge");
  const trig = $("export-zoom-trigger");
  if (badge) {
    badge.textContent = `${z}%`;
    badge.hidden = z === 100;
  }
  if (trig) {
    trig.classList.toggle("is-zoomed", z !== 100);
  }
}
function setExportViewZoom(nextZoom, { showHud = true, autoHide = true } = {}) {
  const z = EXPORT_ZOOM_STEPS.includes(Number(nextZoom)) ? Number(nextZoom) : 100;
  exportState.viewZoom = z;
  try { localStorage.setItem(EXPORT_ZOOM_STORAGE_KEY, String(z)); } catch {}
  syncExportZoomUi();
  if (!$("export-ai-float-btn")?.hidden) updateExportAiFloatBtn();
  if (exportAiPopoverState.open) positionExportAiPopoverNonOverlapping();
  if (showHud && $("export-zoom-hud")) {
    $("export-zoom-hud").hidden = false;
    $("export-zoom-trigger")?.setAttribute("aria-expanded", "true");
    if (autoHide) scheduleExportZoomHudHide(2200);
    else {
      clearTimeout(exportZoomHudTimer);
      exportZoomHudTimer = 0;
    }
  }
  return z;
}
function stepExportViewZoom(delta, opts = {}) {
  const cur = EXPORT_ZOOM_STEPS.includes(Number(exportState.viewZoom)) ? Number(exportState.viewZoom) : 100;
  const idx = EXPORT_ZOOM_STEPS.indexOf(cur);
  const nextIdx = clamp(idx + (delta > 0 ? 1 : -1), 0, EXPORT_ZOOM_STEPS.length - 1);
  return setExportViewZoom(EXPORT_ZOOM_STEPS[nextIdx], opts);
}
window.ExportViewZoom = {
  set: setExportViewZoom,
  step: stepExportViewZoom,
  get: () => exportState.viewZoom,
  steps: EXPORT_ZOOM_STEPS,
};
function closeExportPopovers() {
  closeExportZoomHud();
  for (const [menuId, triggerId] of [["export-doc-menu", "export-doc-trigger"], ["export-color-menu", "export-color-trigger"]]) {
    const menu = $(menuId);
    const trigger = $(triggerId);
    if (menu) menu.hidden = true;
    if (trigger) trigger.setAttribute("aria-expanded", "false");
  }
}
function syncExportControls() {
  syncExportZoomUi();
  const sample = getExportSelectionSampleStyle();
  const activeStyle = sample || exportState;
  $("export-font").value = activeStyle.font;
  $("export-size").value = String(activeStyle.size);
  $("export-leading").value = String(activeStyle.leading);
  if ($("export-page-width")) $("export-page-width").value = String(exportState.pageWidth || 820);
  if ($("export-page-width-val")) $("export-page-width-val").textContent = `${exportState.pageWidth || 820}px`;
  const sizeIdx = exportSizeSteps.indexOf(activeStyle.size);
  if ($("export-size-inc")) $("export-size-inc").disabled = sizeIdx >= exportSizeSteps.length - 1;
  if ($("export-size-dec")) $("export-size-dec").disabled = sizeIdx <= 0;
  $("export-bold-toggle")?.setAttribute("aria-pressed", String(!!activeStyle.bold));
  $("export-italic-toggle")?.setAttribute("aria-pressed", String(!!activeStyle.italic));
  if ($("export-color-bar")) $("export-color-bar").style.background = activeStyle.color;
  document.querySelectorAll("[data-export-color]").forEach(btn => btn.setAttribute("aria-checked", String(btn.dataset.exportColor === activeStyle.color)));
  document.querySelectorAll("[data-export-align]").forEach(btn => btn.setAttribute("aria-pressed", String(btn.dataset.exportAlign === activeStyle.align)));
  $("export-indent-toggle")?.setAttribute("aria-pressed", String(!!activeStyle.indent));
  $("export-titles-toggle")?.setAttribute("aria-pressed", String(exportState.showTitles));
  const hasChapters = hasRealExportChapters();
  if ($("export-toc-toggle")) {
    $("export-toc-toggle").hidden = !hasChapters;
    $("export-toc-toggle").setAttribute("aria-pressed", String(exportState.tocOpen));
  }
  if ($("export-pagebreak-toggle")) {
    $("export-pagebreak-toggle").hidden = !hasChapters;
    $("export-pagebreak-toggle").setAttribute("aria-pressed", String(exportState.chapterPageBreak));
  }
  if ($("export-split-group")) $("export-split-group").hidden = !hasChapters;
  $("export-find-bar").hidden = !exportState.findOpen;
  $("export-find-toggle")?.setAttribute("aria-pressed", String(exportState.findOpen));
  const copyLabel = $("export-copy")?.querySelector("span:last-child");
  if (copyLabel && copyLabel.textContent !== "已复制") {
    copyLabel.textContent = exportState.chapterScope !== "all" ? "复制本章" : "复制全文";
  }
  const pill = $("export-scope-pill");
  if (pill) {
    const isLocal = !!savedExportSelection;
    pill.classList.toggle("local", isLocal);
    pill.textContent = isLocal ? `已选 ${savedExportSelection.charCount} 字 · 局部排版` : (exportState.chapterScope !== "all" ? "作用于本章" : "作用于全文");
  }
}
function hasRealExportChapters() {
  return (exportState.chapters || []).some(ch => !ch.isImplicit);
}
function getExportChapterGroups(scope = exportState.chapterScope) {
  const segs = exportState.chapters || [];
  const allGroups = segs.map(seg => {
    const entries = [];
    for (let idx = seg.startIndex; idx < seg.endIndex; idx++) {
      const item = exportState.items[idx];
      if (item) entries.push({ item, itemIdx: idx });
    }
    const chars = entries.reduce((sum, e) => sum + String(e.item.text || "").replace(/\s+/g, "").length, 0);
    return { ...seg, entries, chars };
  });
  if (!scope || scope === "all") return allGroups;
  const matched = allGroups.filter(g => g.id === scope);
  return matched.length ? matched : allGroups;
}
function syncExportChapterSelect() {
  const sel = $("export-chapter-select");
  if (!sel) return;
  const hasChapters = hasRealExportChapters();
  sel.hidden = !hasChapters;
  sel.replaceChildren();
  if (!hasChapters) {
    exportState.chapterScope = "all";
    return;
  }
  const allGroups = getExportChapterGroups("all");
  const realCount = allGroups.filter(g => !g.isImplicit).length;
  const optAll = make("option", "", `全部${exportState.chapterUnit || "章"}（整本 · ${realCount}${exportState.chapterUnit || "章"}）`);
  optAll.value = "all";
  sel.append(optAll);
  for (const g of allGroups) {
    const opt = make("option", "", `仅${g.title}（${g.chars} 字）`);
    opt.value = g.id;
    sel.append(opt);
  }
  if (exportState.chapterScope !== "all" && !allGroups.some(g => g.id === exportState.chapterScope)) {
    exportState.chapterScope = "all";
  }
  sel.value = exportState.chapterScope;
}
function renderExportToc() {
  const toc = $("export-toc");
  if (!toc) return;
  const hasChapters = hasRealExportChapters();
  toc.hidden = !(hasChapters && exportState.tocOpen);
  if (toc.hidden) return;
  const allGroups = getExportChapterGroups("all");
  const totalChars = allGroups.reduce((s, g) => s + g.chars, 0);
  toc.replaceChildren();
  const head = make("div", "export-toc-head");
  head.append(make("span", "export-toc-title", "章节目录"));
  const allBtn = button("看整本", () => {
    exportState.chapterScope = "all";
    syncExportChapterSelect();
    syncExportControls();
    renderExportSheet();
  }, `export-toc-all-btn${exportState.chapterScope === "all" ? " is-active" : ""}`);
  head.append(allBtn);

  const list = make("div", "export-toc-list");
  for (const g of allGroups) {
    const row = make("div", `export-toc-item${exportState.chapterScope === g.id ? " is-active" : ""}`);
    const jumpBtn = make("button", "export-toc-jump");
    jumpBtn.type = "button";
    jumpBtn.append(
      make("span", "export-toc-name", g.title || "未分章"),
      make("span", "export-toc-meta", `${g.entries.length} 段 · ${g.chars} 字`)
    );
    jumpBtn.addEventListener("click", () => {
      if (exportState.chapterScope === "all") {
        const heading = $("export-sheet-body")?.querySelector(`.export-chapter-heading[data-chapter-id="${CSS.escape(g.id)}"]`);
        if (heading) heading.scrollIntoView({ behavior: "smooth", block: "start" });
      } else {
        exportState.chapterScope = g.id;
        syncExportChapterSelect();
        syncExportControls();
        renderExportSheet();
      }
      if (innerWidth <= 640) {
        exportState.tocOpen = false;
        syncExportControls();
        renderExportToc();
      }
    });
    const onlyBtn = make("button", "export-toc-only-btn");
    onlyBtn.type = "button";
    onlyBtn.textContent = exportState.chapterScope === g.id ? "本章" : "只看";
    onlyBtn.title = `仅预览与导出「${g.title}」`;
    onlyBtn.addEventListener("click", () => {
      exportState.chapterScope = exportState.chapterScope === g.id ? "all" : g.id;
      if (innerWidth <= 640) exportState.tocOpen = false;
      syncExportChapterSelect();
      syncExportControls();
      renderExportToc();
      renderExportSheet();
    });
    row.append(jumpBtn, onlyBtn);
    list.append(row);
  }
  const foot = make("div", "export-toc-foot", `共 ${allGroups.filter(g => !g.isImplicit).length} ${exportState.chapterUnit || "章"} · ${totalChars} 字`);
  toc.append(head, list, foot);
}
function loadExportItemsForDraft(draftId) {
  if (!active) return;
  ensureBoardDrafts(active);
  const draft = active.drafts.find(item => item.id === draftId) || currentDraft(active);
  exportState.draftId = draft.id;
  exportState.chapterScope = "all";
  exportState.chapterUnit = draft.chapterUnit || "章";
  exportState.dirtyText = false;
  exportState.savedLocalOnly = false;
  exportState.matchIndex = 0;
  savedExportSelection = null;
  if (exportAiPopoverState.controller) {
    try { exportAiPopoverState.controller.abort(); } catch {}
    exportAiPopoverState.controller = null;
  }
  exportAiPopoverState.open = false;
  exportAiPopoverState.running = false;
  exportAiReview = null;
  if ($("export-ai-popover")) $("export-ai-popover").hidden = true;
  if ($("export-ai-float-btn")) $("export-ai-float-btn").hidden = true;
  if ($("export-ai-review-bar")) $("export-ai-review-bar").hidden = true;

  // Map valid notes while preserving exact chapter boundaries!
  const rawOrder = draft.order || [];
  const rawChapters = normalizeDraftChapters(draft.chapters, rawOrder.length, draft.chapterUnit);
  const savedOverrides = (draft.exportOverrides && typeof draft.exportOverrides === "object") ? draft.exportOverrides : null;
  let restoredAnyOverride = false;
  const items = [];
  const oldToNew = new Array(rawOrder.length + 1).fill(0);
  for (let i = 0; i < rawOrder.length; i++) {
    oldToNew[i] = items.length;
    const note = active.notes.find(n => n.id === rawOrder[i]);
    if (!note) continue;
    const hasInk = note.contents.some(c => c.kind === "ink");
    const titleOnly = !hasInk && typeof isTitleOnlyPaper === "function" && isTitleOnlyPaper(note);
    const rawText = paperText(note) || (titleOnly ? note.paperTitle.trim() : "");
    const cleanTitle = String(note.paperTitle || "").trim();
    const ov = !hasInk && savedOverrides ? savedOverrides[note.id] : null;
    const curText = ov && typeof ov.text === "string" ? ov.text : rawText;
    const curTitle = ov && typeof ov.title === "string" ? ov.title : cleanTitle;
    if (ov && (curText !== rawText || curTitle !== cleanTitle)) restoredAnyOverride = true;
    items.push({
      noteId: note.id,
      isTitleOnly: titleOnly,
      title: curTitle,
      originalTitle: cleanTitle,
      hasInk,
      noteSnapshot: hasInk ? structuredClone(note) : null,
      text: curText,
      originalText: rawText,
      paragraphs: hasInk ? null : (Array.isArray(ov?.paragraphs) && ov.paragraphs.length ? structuredClone(ov.paragraphs) : buildExportParagraphs(curText)),
    });
  }
  oldToNew[rawOrder.length] = items.length;
  exportState.items = items;
  exportState.dirtyText = restoredAnyOverride;
  exportState.savedLocalOnly = restoredAnyOverride;
  resetExportUndoHistory();

  if (!rawChapters.length) {
    exportState.chapters = [{ id: "__all__", title: "", isImplicit: true, startIndex: 0, endIndex: items.length }];
  } else {
    const mapped = rawChapters.map(ch => ({
      id: ch.id,
      title: ch.title,
      isImplicit: false,
      startIndex: oldToNew[clamp(ch.startIndex, 0, rawOrder.length)],
    }));
    const segs = [];
    if (mapped[0].startIndex > 0) {
      segs.push({ id: "__preface__", title: "序 / 前言", isImplicit: true, startIndex: 0, endIndex: mapped[0].startIndex });
    }
    for (let i = 0; i < mapped.length; i++) {
      const nextStart = i + 1 < mapped.length ? mapped[i + 1].startIndex : items.length;
      segs.push({ ...mapped[i], endIndex: nextStart });
    }
    exportState.chapters = segs;
  }
  syncExportChapterSelect();
}
function prepareExportPageDom() {
  if (!active) return;
  if (window.innerWidth <= 640) exportState.tocOpen = false;
  ensureBoardDrafts(active);
  loadExportItemsForDraft(active.activeDraftId);
  const sel = $("export-version-select");
  sel.replaceChildren();
  for (const d of active.drafts) {
    const opt = make("option", "", d.name);
    opt.value = d.id;
    sel.append(opt);
  }
  sel.value = exportState.draftId;
  sel.hidden = active.drafts.length <= 1;
  closeExportPopovers();
  syncExportControls();
  renderExportToc();
  renderExportSheet();
}
function openExportPage() {
  if (!active) return;
  window.PaperAppearance?.close();
  if (typeof setAssetDockOpen === "function") setAssetDockOpen(false);
  finishInlinePaper();
  finishTextEditing();
  active.lastView = "export";
  save({ deferred: true, nonContent: true });
  hideAllPages();
  $("export-page").hidden = false;
  enterPage($("export-page"));
  prepareExportPageDom();
}
let exportUndoStack = [];
let exportRedoStack = [];
let exportTypingUndoArmed = true;
function resetExportUndoHistory() {
  exportUndoStack = [];
  exportRedoStack = [];
  exportTypingUndoArmed = true;
}
function snapshotExportEditableItems() {
  return JSON.stringify((exportState.items || []).map(it => it?.hasInk ? null : {
    noteId: it.noteId,
    isTitleOnly: Boolean(it.isTitleOnly),
    title: it.title,
    text: it.text,
    paragraphs: it.paragraphs,
  }));
}
function pushExportUndoSnapshot() {
  if (!exportState?.items?.length) return;
  const snap = snapshotExportEditableItems();
  if (exportUndoStack.length && exportUndoStack[exportUndoStack.length - 1] === snap) return;
  exportUndoStack.push(snap);
  if (exportUndoStack.length > 60) exportUndoStack.shift();
  exportRedoStack = [];
}
function undoExportEdit(redo = false) {
  if (exportAiReview) return false;
  const activeEd = $("export-sheet-body")?.querySelector?.('[contenteditable="true"]');
  if (activeEd) {
    if (activeEd.matches("p[data-export-item][data-export-para]")) syncExportParagraphFromDom(activeEd);
    else if (activeEd.matches("h3[data-export-title]")) syncExportTitleFromDom(activeEd);
    activeEd.removeAttribute("contenteditable");
  }
  const from = redo ? exportRedoStack : exportUndoStack;
  if (!from.length) return false;
  const curSnap = snapshotExportEditableItems();
  (redo ? exportUndoStack : exportRedoStack).push(curSnap);
  const parsed = JSON.parse(from.pop());
  (exportState.items || []).forEach((it, idx) => {
    const saved = parsed[idx];
    if (!it || it.hasInk || !saved) return;
    it.title = saved.title;
    it.text = saved.text;
    it.paragraphs = saved.paragraphs;
  });
  exportTypingUndoArmed = true;
  exportState.savedLocalOnly = false;
  savedExportSelection = null;
  refreshExportDirtyIndicators();
  syncExportControls();
  renderExportSheet();
  return true;
}
function sanitizeExportParaHtml(rawHtml, fallbackText = "") {
  if (!rawHtml || typeof rawHtml !== "string") return null;
  try {
    const doc = new DOMParser().parseFromString(`<div>${rawHtml}</div>`, "text/html");
    const host = doc.body.firstElementChild;
    if (!host) return null;
    const allowedKeys = new Set(["font", "size", "bold", "italic", "color"]);
    const cleanTree = root => {
      for (const child of [...root.childNodes]) {
        if (child.nodeType === 8) { child.remove(); continue; }
        if (child.nodeType !== 1) continue;
        const tag = child.tagName.toLowerCase();
        if (tag === "script" || tag === "style" || tag === "iframe" || tag === "object" || tag === "embed") {
          child.remove();
          continue;
        }
        cleanTree(child);
        if (tag === "span" && child.classList.contains("export-run")) {
          const cleanSpan = document.createElement("span");
          cleanSpan.className = "export-run";
          for (const attr of [...child.attributes]) {
            if (attr.name.startsWith("data-") && allowedKeys.has(attr.name.slice(5))) {
              cleanSpan.setAttribute(attr.name, attr.value);
            }
          }
          syncExportRunStyle(cleanSpan);
          cleanSpan.append(...child.childNodes);
          child.replaceWith(cleanSpan);
        } else {
          child.replaceWith(...child.childNodes);
        }
      }
    };
    cleanTree(host);
    if (fallbackText && host.textContent !== fallbackText) return null;
    return host.querySelector("span.export-run") ? host.innerHTML : null;
  } catch {
    return null;
  }
}
function persistExportLocalOverridesToDraft() {
  if (!active) return;
  ensureBoardDrafts(active);
  const draft = active.drafts.find(d => d.id === exportState.draftId) || currentDraft(active);
  if (!draft) return;
  const changed = getModifiedExportItems();
  if (!changed.length) {
    delete draft.exportOverrides;
    return;
  }
  const map = {};
  for (const it of changed) {
    map[it.noteId] = {
      title: it.title,
      text: it.text,
      paragraphs: Array.isArray(it.paragraphs) ? structuredClone(it.paragraphs) : null,
    };
  }
  draft.exportOverrides = map;
}
function clearExportLocalOverridesOnDraft() {
  if (!active) return;
  ensureBoardDrafts(active);
  const draft = active.drafts.find(d => d.id === exportState.draftId) || currentDraft(active);
  if (draft && draft.exportOverrides) delete draft.exportOverrides;
}
function getModifiedExportItems() {
  return (exportState.items || []).filter(item => {
    if (!item || item.hasInk) return false;
    return item.text !== item.originalText || String(item.title || "") !== String(item.originalTitle || "");
  });
}
function refreshExportDirtyIndicators() {
  const hasChanges = getModifiedExportItems().length > 0;
  exportState.dirtyText = hasChanges;
  if ($("export-reset-text")) $("export-reset-text").hidden = !hasChanges;
  if ($("export-save-edits")) $("export-save-edits").hidden = !hasChanges;
  const groups = getExportChapterGroups(exportState.chapterScope);
  let charCount = 0;
  let visibleItemCount = 0;
  for (const g of groups) {
    for (const { item } of g.entries) {
      visibleItemCount++;
      charCount += String(item.text || "").replace(/\s+/g, "").length;
    }
  }
  const realChCount = groups.filter(g => !g.isImplicit).length;
  const chPrefix = realChCount > 0 ? `${realChCount} ${exportState.chapterUnit || "章"} · ` : "";
  if ($("export-stats")) $("export-stats").textContent = `${chPrefix}${visibleItemCount} 段 · ${charCount} 字`;
  renderExportToc();
}
function extractCleanExportPara(pEl) {
  const clone = pEl.cloneNode(true);
  for (const mark of [...clone.querySelectorAll("mark.export-find-hit")]) {
    mark.replaceWith(...mark.childNodes);
  }
  // Remove a lone trailing browser-generated <br> in empty/end-of-line contenteditable paragraphs.
  const brs = [...clone.querySelectorAll("br")];
  for (let i = 0; i < brs.length; i++) {
    const br = brs[i];
    const isLoneTrailing = i === brs.length - 1 && !br.nextSibling;
    if (isLoneTrailing) br.remove();
    else br.replaceWith(document.createTextNode("\n"));
  }
  const allowedKeys = new Set(["font", "size", "bold", "italic", "color"]);
  const sanitize = root => {
    for (const child of [...root.childNodes]) {
      if (child.nodeType !== 1) continue;
      sanitize(child);
      if (child.matches("span.export-run")) {
        for (const attr of [...child.attributes]) {
          if (attr.name === "class") continue;
          if (attr.name.startsWith("data-") && allowedKeys.has(attr.name.slice(5))) continue;
          child.removeAttribute(attr.name);
        }
        syncExportRunStyle(child);
      } else {
        child.replaceWith(...child.childNodes);
      }
    }
  };
  sanitize(clone);
  normalizeExportRuns(clone);
  let rawText = clone.textContent.replace(/\r\n?/g, "\n");
  if (rawText === "\u00a0") rawText = "";
  const html = rawText && clone.querySelector("span.export-run") ? clone.innerHTML : null;
  return { text: rawText, html };
}
function syncExportParagraphFromDom(pEl) {
  if (!pEl) return;
  const itemIdx = Number(pEl.dataset.exportItem);
  const paraIdx = Number(pEl.dataset.exportPara);
  const item = exportState.items[itemIdx];
  if (!item || item.hasInk) return;
  const paras = ensureItemParagraphs(item);
  const para = paras[paraIdx];
  if (!para) return;
  const { text, html } = extractCleanExportPara(pEl);
  para.text = text;
  para.html = html;
  item.text = paras.map(p => p.text).join("\n");
  exportState.savedLocalOnly = false;
  refreshExportDirtyIndicators();
}
function syncExportTitleFromDom(h3El) {
  if (!h3El) return;
  const itemIdx = Number(h3El.dataset.exportTitle);
  const item = exportState.items[itemIdx];
  if (!item || item.hasInk) return;
  item.title = h3El.textContent.replace(/\r?\n/g, " ").trim();
  exportState.savedLocalOnly = false;
  refreshExportDirtyIndicators();
}
function focusExportParagraphOffset(itemIdx, paraIdx, charOffset = 0) {
  const sheetBody = $("export-sheet-body");
  const pEl = sheetBody?.querySelector(`p[data-export-item="${itemIdx}"][data-export-para="${paraIdx}"]`);
  if (!pEl) return;
  for (const prev of sheetBody.querySelectorAll('[contenteditable="true"]')) {
    if (prev !== pEl) prev.removeAttribute("contenteditable");
  }
  if (!exportAiReview) pEl.contentEditable = "true";
  pEl.focus({ preventScroll: false });
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  let pos = 0;
  const walker = document.createTreeWalker(pEl, NodeFilter.SHOW_TEXT);
  let tn, placed = false;
  while ((tn = walker.nextNode())) {
    const len = tn.nodeValue.length;
    if (pos + len >= charOffset) {
      range.setStart(tn, Math.max(0, charOffset - pos));
      range.collapse(true);
      placed = true;
      break;
    }
    pos += len;
  }
  if (!placed) {
    range.selectNodeContents(pEl);
    range.collapse(charOffset <= 0);
  }
  sel.removeAllRanges();
  sel.addRange(range);
}
function syncExportEditsToCanvas() {
  if (!active) return 0;
  const changed = getModifiedExportItems();
  if (!changed.length) {
    exportState.dirtyText = false;
    exportState.savedLocalOnly = false;
    clearExportLocalOverridesOnDraft();
    syncExportControls();
    refreshExportDirtyIndicators();
    return 0;
  }
  if (typeof checkpoint === "function") checkpoint();
  let updatedCount = 0;
  for (const item of changed) {
    const note = active.notes.find(n => n.id === item.noteId);
    if (note && !note.contents.some(c => c.kind === "ink")) {
      const oldPaperTitle = String(note.paperTitle || "").trim();
      if (item.isTitleOnly && !String(item.text || "").includes("\n")) {
        const nextTitle = String(item.text || item.title || "").trim();
        note.paperTitle = nextTitle;
        note.contents = [];
        note.text = "";
        item.title = nextTitle;
      } else {
        const firstText = note.contents.find(c => c.kind === "text");
        const style = firstText && typeof textStyle === "function"
          ? textStyle(firstText)
          : (typeof paperBodyStyle === "function" ? paperBodyStyle(note) : { fontSize: 19, fontFamily: "serif" });
        const extra = firstText?.fontScale ? { fontScale: firstText.fontScale, fontWeight: firstText.fontWeight } : {};
        const keepW = Math.max(120, Number(firstText?.w) || ((note.width || 300) - 40));
        const newH = typeof textHeight === "function" ? textHeight(item.text, keepW, { ...style, ...extra }, true) : 40;
        note.contents = item.text.trim()
          ? [{ id: firstText?.id || createId(), kind: "text", ...style, ...extra, x: 0, y: 0, w: keepW, h: newH, text: item.text }]
          : [];
        note.text = item.text;
        item.isTitleOnly = false;
        if (String(item.title || "") !== String(item.originalTitle || "")) {
          note.paperTitle = String(item.title || "").trim();
        }
      }
      if (typeof normalizePaperNote === "function") normalizePaperNote(note);
      const newPaperTitle = String(note.paperTitle || "").trim();
      if (oldPaperTitle && newPaperTitle && oldPaperTitle !== newPaperTitle && typeof syncLinkedEntityRename === "function") {
        try { syncLinkedEntityRename(note, oldPaperTitle, newPaperTitle); } catch {}
      }
      updatedCount++;
    }
    item.originalText = item.text;
    item.originalTitle = item.title;
  }
  clearExportLocalOverridesOnDraft();
  exportState.dirtyText = false;
  exportState.savedLocalOnly = false;
  active.updated = Date.now();
  save();
  syncExportControls();
  renderExportSheet();
  showToast(`已将 ${updatedCount} 处文字修改同步到画布（返回画布支持 Ctrl+Z 撤销）`);
  return updatedCount;
}
function openExportSaveDialog(options = {}) {
  const { leaving = false, onDone = null } = options;
  const changed = getModifiedExportItems();
  if (!changed.length) {
    exportState.dirtyText = false;
    refreshExportDirtyIndicators();
    if (leaving) onDone?.();
    else showToast("当前没有需要保存的文字修改");
    return false;
  }
  const wrap = make("div", "export-sync-dialog");
  wrap.append(
    make("p", "", `你在预览导出页修改了 ${changed.length} 处纸片内容。是否将这些修改同步写回原画布？`),
    make("p", "export-sync-hint", "同步到画布后，原画布中对应纸片的文字会立即更新，返回画布后仍可按 Ctrl+Z 撤销。")
  );
  const actions = make("div", "export-sync-actions");
  const syncBtn = button("同步修改到画布", () => {
    $("dialog").close();
    syncExportEditsToCanvas();
    onDone?.();
  }, "primary");
  syncBtn.dataset.exportSaveChoice = "sync";
  const localBtn = button("仅保存在导出页", () => {
    $("dialog").close();
    exportState.savedLocalOnly = true;
    persistExportLocalOverridesToDraft();
    save({ nonContent: true });
    showToast("已保存在当前文稿导出页（下次打开导出页继续保留，原画布未改动）");
    onDone?.();
  });
  localBtn.dataset.exportSaveChoice = "local";
  actions.append(syncBtn, localBtn);
  if (leaving) {
    const discardBtn = button("放弃修改并返回", () => {
      $("dialog").close();
      clearExportLocalOverridesOnDraft();
      exportState.dirtyText = false;
      exportState.savedLocalOnly = false;
      save({ nonContent: true });
      onDone?.();
    }, "danger");
    discardBtn.dataset.exportSaveChoice = "discard";
    actions.append(discardBtn);
  } else {
    const cancelBtn = button("取消", () => $("dialog").close());
    cancelBtn.dataset.exportSaveChoice = "cancel";
    actions.append(cancelBtn);
  }
  wrap.append(actions);
  showDialog("保存文字修改", wrap);
  return true;
}
window.openExportSaveDialog = openExportSaveDialog;
window.syncExportEditsToCanvas = syncExportEditsToCanvas;
function guardPendingExportAiReview() {
  if (!exportAiReview) return false;
  showToast("请先在顶部审阅栏“确认修改”或“放弃”当前 AI 修改");
  $("export-ai-confirm")?.focus({ preventScroll: true });
  return true;
}
function hideExportAiFloatBtn() {
  const btn = $("export-ai-float-btn");
  if (btn) btn.hidden = true;
}
function updateExportAiFloatBtn() {
  const btn = $("export-ai-float-btn");
  if (!btn) return;
  if ($("export-page").hidden || exportAiReview || exportAiPopoverState.open || !savedExportSelection) {
    btn.hidden = true;
    return;
  }
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
    btn.hidden = true;
    return;
  }
  const range = sel.getRangeAt(0);
  const body = $("export-sheet-body");
  if (!body || (!body.contains(range.commonAncestorContainer) && range.commonAncestorContainer !== body)) {
    btn.hidden = true;
    return;
  }
  const rect = range.getBoundingClientRect();
  if (!rect || (!rect.width && !rect.height)) {
    btn.hidden = true;
    return;
  }
  btn.hidden = false;
  const btnW = btn.offsetWidth || 84;
  const btnH = btn.offsetHeight || 30;
  const headerBottom = $("export-page").querySelector(".export-header")?.getBoundingClientRect().bottom || 90;
  let top = rect.top - btnH - 8;
  if (top < headerBottom + 6) top = rect.bottom + 8;
  top = clamp(top, headerBottom + 6, innerHeight - btnH - 10);
  const left = clamp(rect.left + rect.width / 2 - btnW / 2, 12, Math.max(12, innerWidth - btnW - 12));
  btn.style.left = `${Math.round(left)}px`;
  btn.style.top = `${Math.round(top)}px`;
}
function closeExportAiPopover(abortRunning = true, rerender = true) {
  if (abortRunning && exportAiPopoverState.controller) {
    try { exportAiPopoverState.controller.abort(); } catch {}
    exportAiPopoverState.controller = null;
  }
  const wasOpen = exportAiPopoverState.open;
  exportAiPopoverState.open = false;
  exportAiPopoverState.running = false;
  exportAiPopoverState.selection = null;
  $("export-ai-model-slot")?._picker?.close?.();
  if ($("export-ai-popover")) $("export-ai-popover").hidden = true;
  if (wasOpen && rerender && !$("export-page")?.hidden) {
    const wrap = $("export-page")?.querySelector(".export-canvas-wrap");
    const prevScroll = wrap ? wrap.scrollTop : 0;
    renderExportSheet();
    if (wrap) wrap.scrollTop = prevScroll;
  }
}
function openSharedApiKeyDialog({ onSaved = null, reasonText = "" } = {}) {
  const cfg = window.AgentPanel?.getConfigStatus?.() || {};
  const wrap = make("div", "shared-api-key-dialog");
  if (reasonText) {
    wrap.append(make("p", "shared-key-err", reasonText));
  }
  wrap.append(
    make("p", "", "首次使用 AI 功能请粘贴你的 DeepSeek API Key。粘贴后会直接保存并与画布右侧「写作助手」实时同步，之后无需再次填写。")
  );
  const row = make("div", "shared-key-row");
  const keyInput = make("input");
  keyInput.id = "shared-api-key-input";
  keyInput.type = "password";
  keyInput.autocomplete = "off";
  keyInput.spellcheck = false;
  keyInput.placeholder = "粘贴 DeepSeek API Key（sk-...）";
  const eyeBtn = button("显示", () => {
    const show = keyInput.type === "password";
    keyInput.type = show ? "text" : "password";
    eyeBtn.textContent = show ? "隐藏" : "显示";
  }, "export-mini-btn");
  eyeBtn.type = "button";
  row.append(keyInput, eyeBtn);
  const errLine = make("p", "shared-key-err");
  errLine.hidden = true;
  const actions = make("div", "shared-key-actions");
  const cancelBtn = button("取消", () => $("dialog").close());
  const confirmBtn = button("保存并继续", () => {
    const val = keyInput.value.trim();
    if (!val) {
      errLine.textContent = "请先粘贴有效的 API Key";
      errLine.hidden = false;
      keyInput.focus();
      return;
    }
    const saved = window.AgentPanel?.saveApiConfig?.({ userKey: val });
    $("dialog").close();
    if (saved?.live) {
      showToast("API Key 已保存，已与写作助手同步");
      onSaved?.();
    }
  }, "primary");
  confirmBtn.id = "shared-api-key-confirm";
  keyInput.addEventListener("keydown", ev => {
    if (ev.isComposing || ev.keyCode === 229) return;
    if (ev.key === "Enter") { ev.preventDefault(); confirmBtn.click(); }
  });
  actions.append(cancelBtn, confirmBtn);
  wrap.append(row, errLine, actions);
  showDialog(cfg.hasUserKey ? "更新 AI 密钥" : "粘贴 AI 密钥", wrap);
  setTimeout(() => keyInput.focus(), 20);
}
window.openSharedApiKeyDialog = openSharedApiKeyDialog;
function getExportPendingSelectionRect() {
  const marks = [...($("export-sheet-body")?.querySelectorAll("mark.export-ai-pending-sel") || [])];
  const rects = [];
  for (const m of marks) {
    for (const r of m.getClientRects()) {
      if (r.width > 0 || r.height > 0) rects.push(r);
    }
  }
  if (!rects.length) {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
      for (const r of sel.getRangeAt(0).getClientRects()) {
        if (r.width > 0 || r.height > 0) rects.push(r);
      }
      if (!rects.length) {
        const b = sel.getRangeAt(0).getBoundingClientRect();
        if (b.width || b.height) rects.push(b);
      }
    }
  }
  if (!rects.length) return null;
  const left = Math.min(...rects.map(r => r.left));
  const top = Math.min(...rects.map(r => r.top));
  const right = Math.max(...rects.map(r => r.right));
  const bottom = Math.max(...rects.map(r => r.bottom));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}
function positionExportAiPopoverNonOverlapping() {
  const pop = $("export-ai-popover");
  if (!pop || pop.hidden) return;
  const popW = pop.offsetWidth || 396;
  const popH = pop.offsetHeight || 205;
  const headerBottom = $("export-page").querySelector(".export-header")?.getBoundingClientRect().bottom || 92;
  const sheetRect = $("export-sheet")?.getBoundingClientRect();
  const tocEl = $("export-toc");
  const tocRight = tocEl && !tocEl.hidden ? tocEl.getBoundingClientRect().right : 0;
  let selRect = getExportSelectionUnionRectSafe();
  function getExportSelectionUnionRectSafe() {
    return getExportPendingSelectionRect();
  }
  if (!selRect) {
    pop.style.left = `${Math.round((innerWidth - popW) / 2)}px`;
    pop.style.top = `${Math.round(headerBottom + 20)}px`;
    return;
  }
  // Option 1: Plenty of margin space to the right of the A4 sheet -> dock beside paragraph, 0% text covered!
  if (sheetRect && innerWidth - sheetRect.right >= popW + 24) {
    const left = Math.round(sheetRect.right + 14);
    const top = Math.round(clamp(selRect.top - 8, headerBottom + 10, Math.max(headerBottom + 10, innerHeight - popH - 12)));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
    return;
  }
  // Option 2: Plenty of margin space to the left of the A4 sheet -> dock on left margin, 0% text covered!
  if (sheetRect && sheetRect.left - tocRight >= popW + 24) {
    const left = Math.round(sheetRect.left - popW - 14);
    const top = Math.round(clamp(selRect.top - 8, headerBottom + 10, Math.max(headerBottom + 10, innerHeight - popH - 12)));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
    return;
  }
  // Option 3: Place strictly BELOW or ABOVE the selected text with >= 18px gap (auto-scrolling container if needed so it NEVER overlaps!)
  const GAP = 18;
  const minLeft = Math.max(12, tocRight + 12);
  const left = Math.round(clamp(selRect.left, minLeft, Math.max(minLeft, innerWidth - popW - 12)));
  let belowTop = selRect.bottom + GAP;
  let aboveTop = selRect.top - popH - GAP;
  let top;
  if (belowTop + popH <= innerHeight - 12) {
    top = belowTop;
  } else if (aboveTop >= headerBottom + 8) {
    top = aboveTop;
  } else {
    // Scroll .export-canvas-wrap so selected text sits comfortably below header, leaving clean space underneath!
    const wrap = $("export-page")?.querySelector(".export-canvas-wrap");
    if (wrap) {
      const desiredSelTop = headerBottom + 32;
      const deltaY = selRect.top - desiredSelTop;
      if (Math.abs(deltaY) > 2) {
        wrap.scrollTop += deltaY;
        selRect = getExportPendingSelectionRect() || selRect;
      }
    }
    belowTop = selRect.bottom + GAP;
    aboveTop = selRect.top - popH - GAP;
    top = (aboveTop >= headerBottom + 8 && belowTop + popH > innerHeight - 12) ? aboveTop : belowTop;
  }
  pop.style.left = `${left}px`;
  pop.style.top = `${Math.round(clamp(top, headerBottom + 8, Math.max(headerBottom + 8, innerHeight - popH - 8)))}px`;
}
function setExportAiScopeChoice(nextScope) {
  const hasCh = hasRealExportChapters();
  let resolved = ["selection", "chapter", "document"].includes(nextScope) ? nextScope : (hasCh ? "chapter" : "document");
  if (!hasCh && resolved === "chapter") resolved = "document";
  exportAiPopoverState.scope = resolved;
  const chBtn = $("export-ai-scope-chapter");
  if (chBtn) {
    chBtn.hidden = !hasCh;
    chBtn.textContent = `当前${exportState.chapterUnit || "章"}`;
  }
  document.querySelectorAll(".export-ai-scope-btn").forEach(b => {
    b.setAttribute("aria-checked", String(b.dataset.aiScope === resolved));
  });
}
function openExportAiPopover() {
  if ($("export-page").hidden) return false;
  if (guardPendingExportAiReview()) return false;
  const targetSel = captureExportSelection() || savedExportSelection;
  if (!targetSel) {
    showToast("请先在正文中选中一段需要修改的文字");
    return false;
  }
  const slices = exportSelectionRanges(targetSel);
  if (!slices.length) {
    showToast("请先选中可编辑的正文文字（手写墨迹段不支持 AI 改写）");
    return false;
  }
  closeExportPopovers();
  hideExportAiFloatBtn();

  // Requirement 3: Never display Key UI inside AI popover; if no Key configured yet, pop up dedicated synced Key modal!
  const cfgStatus = window.AgentPanel?.getConfigStatus?.() || { live: false };
  if (!cfgStatus.live) {
    const preservedSel = structuredClone(targetSel);
    openSharedApiKeyDialog({
      onSaved: () => {
        savedExportSelection = preservedSel;
        openExportAiPopover();
      },
    });
    return false;
  }

  exportAiPopoverState.open = true;
  exportAiPopoverState.selection = structuredClone(targetSel);

  const selectedPreview = slices.map(s => s.para.text.slice(s.from, s.to)).join(" / ").replace(/\s+/g, " ").trim();
  if ($("export-ai-quote")) $("export-ai-quote").textContent = `“${selectedPreview}”`;

  const hasCh = hasRealExportChapters();
  setExportAiScopeChoice(hasCh ? "chapter" : "document");

  if ($("export-ai-error")) { $("export-ai-error").hidden = true; $("export-ai-error").textContent = ""; }
  if ($("export-ai-status")) $("export-ai-status").textContent = "AI 完成后将标出修改与关联内容";
  if ($("export-ai-submit")) { $("export-ai-submit").disabled = false; $("export-ai-submit").textContent = "开始修改"; }
  const modelSlot = $("export-ai-model-slot");
  if (modelSlot && !modelSlot._picker && window.AgentPanel?.createModelPicker) {
    const picker = window.AgentPanel.createModelPicker({ scene: "export", buttonId: "export-ai-model-btn", showKeyAction: false });
    modelSlot.replaceChildren(picker.element);
    modelSlot._picker = picker;
  } else {
    modelSlot?._picker?.refresh?.();
  }

  const wrap = $("export-page")?.querySelector(".export-canvas-wrap");
  const prevScroll = wrap ? wrap.scrollTop : 0;
  renderExportSheet();
  if (wrap) wrap.scrollTop = prevScroll;

  const pop = $("export-ai-popover");
  if (!pop) return false;
  pop.hidden = false;
  positionExportAiPopoverNonOverlapping();
  setTimeout(() => $("export-ai-input")?.focus({ preventScroll: true }), 15);
  return true;
}
function findNonOverlappingSpan(paraText, needle, claimedRanges) {
  const cleanNeedle = String(needle || "");
  if (!cleanNeedle) return null;
  const overlaps = (a, b) => claimedRanges.some(r => Math.max(a, r.from) < Math.min(b, r.to));
  let searchFrom = 0;
  while (searchFrom <= paraText.length - cleanNeedle.length) {
    const idx = paraText.indexOf(cleanNeedle, searchFrom);
    if (idx < 0) break;
    const end = idx + cleanNeedle.length;
    if (!overlaps(idx, end)) return { from: idx, to: end };
    searchFrom = idx + 1;
  }
  const trimmed = cleanNeedle.trim();
  if (trimmed && trimmed !== cleanNeedle) {
    searchFrom = 0;
    while (searchFrom <= paraText.length - trimmed.length) {
      const idx = paraText.indexOf(trimmed, searchFrom);
      if (idx < 0) break;
      const end = idx + trimmed.length;
      if (!overlaps(idx, end)) return { from: idx, to: end };
      searchFrom = idx + 1;
    }
  }
  return null;
}
function syncExportAiReviewBar() {
  const bar = $("export-ai-review-bar");
  if (!bar) return;
  if (!exportAiReview || !exportAiReview.changes.length) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const total = exportAiReview.changes.length;
  const primaryCount = exportAiReview.changes.filter(c => c.kind === "primary").length;
  const relatedCount = total - primaryCount;
  const keptAiCount = exportAiReview.changes.filter(c => !c.flippedToOriginal).length;
  const flippedOrigCount = total - keptAiCount;

  if ($("export-ai-related-dot")) $("export-ai-related-dot").hidden = relatedCount === 0;
  if ($("export-ai-related-legend")) $("export-ai-related-legend").hidden = relatedCount === 0;

  const summaryParts = [`主改 ${primaryCount} 处`];
  if (relatedCount > 0) summaryParts.push(`关联 ${relatedCount} 处`);
  if (flippedOrigCount > 0) summaryParts.push(`已翻回原文 ${flippedOrigCount} 处`);
  if ($("export-ai-review-summary")) $("export-ai-review-summary").textContent = summaryParts.join(" · ");

  if ($("export-ai-nav-group")) $("export-ai-nav-group").hidden = total <= 1;
  const navIdx = ((exportAiReview.currentNavIdx % total) + total) % total;
  exportAiReview.currentNavIdx = navIdx;
  if ($("export-ai-nav-count")) $("export-ai-nav-count").textContent = `${navIdx + 1} / ${total}`;

  const viewBtn = $("export-ai-view-toggle");
  if (viewBtn) {
    viewBtn.setAttribute("aria-pressed", String(Boolean(exportAiReview.previewAllOriginal)));
    viewBtn.textContent = exportAiReview.previewAllOriginal ? "切回修改版" : "查看原版本";
  }
  const confirmBtn = $("export-ai-confirm");
  if (confirmBtn) {
    confirmBtn.textContent = flippedOrigCount > 0 ? `确认修改（应用 ${keptAiCount}/${total}）` : "确认修改";
  }
}
function jumpExportAiChange(delta = 0, scrollBehavior = "smooth") {
  if (!exportAiReview || !exportAiReview.changes.length) return;
  const total = exportAiReview.changes.length;
  exportAiReview.currentNavIdx = (((exportAiReview.currentNavIdx + delta) % total) + total) % total;
  syncExportAiReviewBar();
  const targetId = exportAiReview.changes[exportAiReview.currentNavIdx]?.id;
  const body = $("export-sheet-body");
  if (!body || !targetId) return;
  body.querySelectorAll(".export-ai-hunk.is-current-focus").forEach(el => el.classList.remove("is-current-focus"));
  const el = body.querySelector(`.export-ai-hunk[data-ai-change-id="${CSS.escape(targetId)}"]`);
  if (el) {
    el.classList.add("is-current-focus");
    el.scrollIntoView({ block: "center", behavior: scrollBehavior });
  }
}
function toggleSingleExportAiHunkFlip(changeId) {
  if (!exportAiReview) return false;
  const chg = exportAiReview.changes.find(c => c.id === changeId);
  if (!chg) return false;
  if (exportAiReview.previewAllOriginal) {
    exportAiReview.previewAllOriginal = false;
  }
  chg.flippedToOriginal = !chg.flippedToOriginal;
  const wrap = $("export-page")?.querySelector(".export-canvas-wrap");
  const prevScroll = wrap ? wrap.scrollTop : 0;
  syncExportAiReviewBar();
  renderExportSheet();
  if (wrap) wrap.scrollTop = prevScroll;
  return true;
}
function toggleExportAiOriginalPreview() {
  if (!exportAiReview) return false;
  exportAiReview.previewAllOriginal = !exportAiReview.previewAllOriginal;
  const wrap = $("export-page")?.querySelector(".export-canvas-wrap");
  const prevScroll = wrap ? wrap.scrollTop : 0;
  syncExportAiReviewBar();
  renderExportSheet();
  if (wrap) wrap.scrollTop = prevScroll;
  return exportAiReview.previewAllOriginal;
}
function confirmExportAiReview() {
  if (!exportAiReview) return 0;
  const changes = exportAiReview.changes || [];
  const byPara = new Map();
  let appliedCount = 0;
  for (const chg of changes) {
    const key = `${chg.itemIdx}:${chg.paraIdx}`;
    if (!byPara.has(key)) byPara.set(key, []);
    byPara.get(key).push(chg);
  }
  const touchedItems = new Set();
  const paraReplacements = [];
  for (const [key, list] of byPara.entries()) {
    const [itemIdxStr, paraIdxStr] = key.split(":");
    const itemIdx = Number(itemIdxStr);
    const paraIdx = Number(paraIdxStr);
    const item = exportState.items[itemIdx];
    if (!item || item.hasInk) continue;
    const paras = ensureItemParagraphs(item);
    const para = paras[paraIdx];
    if (!para) continue;
    let text = para.text;
    let paraChanged = false;
    const desc = list.slice().sort((a, b) => b.from - a.from);
    for (const chg of desc) {
      if (chg.flippedToOriginal) continue; // Keep original text for flipped hunks!
      if (chg.newText !== chg.oldText) {
        text = text.slice(0, chg.from) + chg.newText + text.slice(chg.to);
        paraChanged = true;
        appliedCount++;
      }
    }
    if (paraChanged) {
      paraReplacements.push({ itemIdx, paraIdx, newParaText: text, baseStyle: structuredClone(para.style || {}), noIndent: para.noIndent });
      touchedItems.add(itemIdx);
    }
  }
  // Apply paragraph updates in reverse paraIdx order so multiline splits never shift indices
  if (paraReplacements.length) pushExportUndoSnapshot();
  paraReplacements.sort((a, b) => (b.itemIdx - a.itemIdx) || (b.paraIdx - a.paraIdx));
  for (const rep of paraReplacements) {
    const item = exportState.items[rep.itemIdx];
    const paras = ensureItemParagraphs(item);
    const lines = rep.newParaText.split("\n");
    const nextParas = lines.map((ln, idx) => ({
      text: ln,
      noIndent: idx === 0 ? rep.noIndent : false,
      html: null,
      style: structuredClone(rep.baseStyle),
    }));
    paras.splice(rep.paraIdx, 1, ...nextParas);
  }
  for (const itemIdx of touchedItems) {
    const item = exportState.items[itemIdx];
    if (item && !item.hasInk) {
      item.text = ensureItemParagraphs(item).map(p => p.text).join("\n");
    }
  }
  const wrap = $("export-page")?.querySelector(".export-canvas-wrap");
  const prevScroll = wrap ? wrap.scrollTop : 0;
  exportAiReview = null;
  savedExportSelection = null;
  exportState.savedLocalOnly = false;
  syncExportAiReviewBar();
  refreshExportDirtyIndicators();
  syncExportControls();
  renderExportSheet();
  if (wrap) wrap.scrollTop = prevScroll;
  if (appliedCount > 0) {
    showToast(`已替换 ${appliedCount} 处修改内容（点击顶栏“保存修改”可选择同步回画布）`);
  } else {
    showToast("已保留原文，未替换任何内容");
  }
  return appliedCount;
}
function discardExportAiReview() {
  if (!exportAiReview) return;
  const wrap = $("export-page")?.querySelector(".export-canvas-wrap");
  const prevScroll = wrap ? wrap.scrollTop : 0;
  exportAiReview = null;
  syncExportAiReviewBar();
  renderExportSheet();
  if (wrap) wrap.scrollTop = prevScroll;
  showToast("已放弃本次 AI 修改");
}
async function runExportAiEdit() {
  if (exportAiPopoverState.running) return;
  const errEl = $("export-ai-error");
  const showErr = msg => {
    if (errEl) { errEl.textContent = msg; errEl.hidden = false; }
  };
  if (errEl) errEl.hidden = true;
  const instruction = String($("export-ai-input")?.value || "").trim();
  if (!instruction) {
    showErr("请先描述想要怎么修改");
    $("export-ai-input")?.focus();
    return;
  }
  if (!window.AgentPanel?.completeJson) {
    showErr("AI 模块尚未就绪，请刷新重试");
    return;
  }
  const cfgStatus = window.AgentPanel.getConfigStatus();
  if (!cfgStatus.live) {
    openSharedApiKeyDialog({ onSaved: () => runExportAiEdit() });
    return;
  }

  const sel = exportAiPopoverState.selection;
  const slices = exportSelectionRanges(sel);
  if (!slices.length) {
    showErr("选区已失效，请重新选中要修改的文字");
    return;
  }
  const scope = exportAiPopoverState.scope;
  const allGroups = getExportChapterGroups("all");
  let allowedItemSet = new Set();
  let scopeTitle = "仅当前选中";
  if (scope === "selection") {
    for (const s of slices) allowedItemSet.add(s.itemIdx);
  } else if (scope === "chapter") {
    const targetGroup = allGroups.find(g => g.entries.some(e => e.itemIdx === sel.startItem)) || allGroups[0];
    if (targetGroup) {
      for (const e of targetGroup.entries) allowedItemSet.add(e.itemIdx);
      scopeTitle = targetGroup.title || `当前${exportState.chapterUnit || "章"}`;
    } else {
      for (let i = 0; i < exportState.items.length; i++) allowedItemSet.add(i);
      scopeTitle = "当前文件";
    }
  } else {
    for (let i = 0; i < exportState.items.length; i++) allowedItemSet.add(i);
    scopeTitle = "当前文件";
  }

  const paraEntries = [];
  const paraKeyToPid = new Map();
  for (let itemIdx = 0; itemIdx < exportState.items.length; itemIdx++) {
    if (!allowedItemSet.has(itemIdx)) continue;
    const item = exportState.items[itemIdx];
    if (!item || item.hasInk) continue;
    const paras = ensureItemParagraphs(item);
    for (let paraIdx = 0; paraIdx < paras.length; paraIdx++) {
      if (scope === "selection" && !slices.some(s => s.itemIdx === itemIdx && s.paraIdx === paraIdx)) continue;
      const pId = `P${paraEntries.length}`;
      paraEntries.push({ pId, itemIdx, paraIdx, text: paras[paraIdx].text });
      paraKeyToPid.set(`${itemIdx}:${paraIdx}`, pId);
    }
  }

  const primaryTargets = slices.map((s, idx) => ({
    id: `T${idx}`,
    p: paraKeyToPid.get(`${s.itemIdx}:${s.paraIdx}`),
    itemIdx: s.itemIdx,
    paraIdx: s.paraIdx,
    from: s.from,
    to: s.to,
    oldText: s.para.text.slice(s.from, s.to),
  }));

  const systemPrompt = scope === "selection"
    ? [
        "你是专业文学与剧本编辑助手。用户选中了文稿中的片段并给出了修改要求。",
        "当前模式为【仅修改当前选中】：你只能改写 primaryTargets 中列出的选中片段，绝不能修改任何其他内容。",
        "请严格只输出如下 JSON 对象，不要附加任何解释：",
        '{"primaryResults":[{"id":"T0","newText":"改写后的文本"}],"relatedEdits":[]}',
      ].join("\n")
    : [
        "你是专业文学与剧本编辑助手。用户在文稿中选中了一处文字并提出了修改要求。",
        `当前联动范围为【${scopeTitle}】。你需要完成两件事：`,
        "1. 按用户要求改写 primaryTargets 中的主选区文本，填入 primaryResults。",
        "2. 通读下方给出的本范围内全部段落，找出所有因这次修改而受牵连、在设定/人物/道具/时间/动作/因果逻辑上必须同步联动改写的关联片段，填入 relatedEdits。",
        "严格约束：",
        "- 只挑选真正有上下文因果或设定关联的片段，顺着上下文语境自然改通顺；没有关联的段落绝不要动，不要凑数润色无关文字。",
        "- relatedEdits 中每一项的 p 必须是给定的段落编号（如 P2），oldText 必须与该段落中的原文子串逐字完全一致（精确定位到需要改动的短语或分句，不要整大段无差别复制），且不要与主选区重复。",
        "- 请严格只输出 JSON 对象，格式如下：",
        '{"primaryResults":[{"id":"T0","newText":"主选区改后文本"}],"relatedEdits":[{"p":"P2","oldText":"该段内精确原文片段","newText":"同步联动改写后的新片段"}]}',
      ].join("\n");

  const contextLines = paraEntries.map(pe => `[${pe.pId}] ${pe.text}`).join("\n");
  const targetLines = primaryTargets.map(t => `- ${t.id} (位于 ${t.p}): ${JSON.stringify(t.oldText)}`).join("\n");
  const userPrompt = [
    `【用户修改要求】\n${instruction}`,
    `【用户主选区 primaryTargets】\n${targetLines}`,
    `【当前范围段落原文（${scopeTitle}）】\n${contextLines}`,
  ].join("\n\n");

  const controller = new AbortController();
  exportAiPopoverState.controller = controller;
  exportAiPopoverState.running = true;
  if ($("export-ai-submit")) { $("export-ai-submit").disabled = true; $("export-ai-submit").textContent = "生成中…"; }
  if ($("export-ai-status")) $("export-ai-status").textContent = scope === "selection" ? "AI 正在改写所选文字…" : `AI 正在分析「${scopeTitle}」关联内容并改写…`;

  try {
    const result = await window.AgentPanel.completeJson({
      system: systemPrompt,
      user: userPrompt,
      signal: controller.signal,
      temperature: 0.25,
      scene: "export",
    });
    const claimedByPara = new Map();
    const claim = (itemIdx, paraIdx, from, to) => {
      const k = `${itemIdx}:${paraIdx}`;
      if (!claimedByPara.has(k)) claimedByPara.set(k, []);
      claimedByPara.get(k).push({ from, to });
    };
    const changes = [];
    const primaryResList = Array.isArray(result?.primaryResults) ? result.primaryResults : [];
    primaryTargets.forEach((t, idx) => {
      const matched = primaryResList.find(r => r && r.id === t.id) || primaryResList[idx];
      let newText = matched && typeof matched.newText === "string"
        ? matched.newText
        : (idx === 0 && typeof result?.primaryNewText === "string" ? result.primaryNewText : t.oldText);
      claim(t.itemIdx, t.paraIdx, t.from, t.to);
      changes.push({
        id: `ai_chg_${changes.length}`,
        kind: "primary",
        itemIdx: t.itemIdx,
        paraIdx: t.paraIdx,
        from: t.from,
        to: t.to,
        oldText: t.oldText,
        newText,
        flippedToOriginal: false,
      });
    });

    if (scope !== "selection" && Array.isArray(result?.relatedEdits)) {
      const pidMap = new Map(paraEntries.map(pe => [pe.pId, pe]));
      for (const rel of result.relatedEdits) {
        if (!rel || typeof rel.oldText !== "string" || typeof rel.newText !== "string") continue;
        if (!rel.oldText.trim() || rel.oldText === rel.newText) continue;
        const pe = pidMap.get(String(rel.p || "").trim());
        if (!pe) continue;
        const k = `${pe.itemIdx}:${pe.paraIdx}`;
        const span = findNonOverlappingSpan(pe.text, rel.oldText, claimedByPara.get(k) || []);
        if (!span) continue;
        claim(pe.itemIdx, pe.paraIdx, span.from, span.to);
        changes.push({
          id: `ai_chg_${changes.length}`,
          kind: "related",
          itemIdx: pe.itemIdx,
          paraIdx: pe.paraIdx,
          from: span.from,
          to: span.to,
          oldText: pe.text.slice(span.from, span.to),
          newText: rel.newText,
          flippedToOriginal: false,
        });
      }
    }

    const meaningful = changes.some(c => c.newText !== c.oldText);
    if (!meaningful) {
      showErr("AI 认为当前内容无需改动，你可以换一种描述再试");
      return;
    }

    changes.sort((a, b) => (a.itemIdx - b.itemIdx) || (a.paraIdx - b.paraIdx) || (a.from - b.from));
    changes.forEach((c, idx) => { c.id = `ai_chg_${idx}`; });

    // If user currently filters a single chapter, and 'document' scope matched other chapters, show whole book so all highlights are visible!
    if (exportState.chapterScope !== "all") {
      const curVisibleItems = new Set(getExportChapterGroups(exportState.chapterScope).flatMap(g => g.entries.map(e => e.itemIdx)));
      if (changes.some(c => !curVisibleItems.has(c.itemIdx))) {
        exportState.chapterScope = "all";
        syncExportChapterSelect();
      }
    }

    const firstPrimaryIdx = Math.max(0, changes.findIndex(c => c.kind === "primary"));
    exportAiReview = {
      scope,
      instruction,
      previewAllOriginal: false,
      currentNavIdx: firstPrimaryIdx,
      changes,
    };
    closeExportAiPopover(false, false);
    savedExportSelection = null;
    window.getSelection()?.removeAllRanges();
    syncExportControls();
    syncExportAiReviewBar();
    renderExportSheet();
    jumpExportAiChange(0, "smooth");
    const relTotal = changes.filter(c => c.kind === "related").length;
    showToast(relTotal > 0 ? `AI 已改写主选区，并在${scopeTitle}内联动修改 ${relTotal} 处关联内容` : "AI 已完成改写，请确认或对比原版本");
  } catch (err) {
    if (err?.name === "AbortError") return;
    if (err?.code === "NO_API_KEY" || err?.status === 401 || err?.status === 402) {
      openSharedApiKeyDialog({
        reasonText: err?.message || "API Key 无效或未填写，请重新粘贴",
        onSaved: () => runExportAiEdit(),
      });
      return;
    }
    showErr(err?.message || "AI 请求失败，请检查网络或 API Key");
  } finally {
    exportAiPopoverState.running = false;
    exportAiPopoverState.controller = null;
    if ($("export-ai-submit")) { $("export-ai-submit").disabled = false; $("export-ai-submit").textContent = "开始修改"; }
    if ($("export-ai-status")) $("export-ai-status").textContent = "AI 完成后将标出修改与关联内容";
  }
}
window.ExportAiEditor = {
  openPopover: openExportAiPopover,
  closePopover: closeExportAiPopover,
  run: runExportAiEdit,
  toggleFlip: toggleSingleExportAiHunkFlip,
  toggleOriginalPreview: toggleExportAiOriginalPreview,
  confirm: confirmExportAiReview,
  discard: discardExportAiReview,
  getReviewState: () => exportAiReview,
};
function closeExportPage(force = false) {
  closeExportPopovers();
  if (!force && guardPendingExportAiReview()) return;
  closeExportAiPopover(true, false);
  hideExportAiFloatBtn();
  if (!force && exportState.dirtyText && !exportState.savedLocalOnly && getModifiedExportItems().length > 0) {
    openExportSaveDialog({ leaving: true, onDone: () => closeExportPage(true) });
    return;
  }
  savedExportSelection = null;
  if (!active) { closeAssetsToHome(); return; }
  active.lastView = "canvas";
  save({ deferred: true, nonContent: true });
  exportState.findOpen = false;
  $("export-find-bar").hidden = true;
  hideAllPages();
  $("editor").hidden = false;
  enterPage($("editor"));
  renderEditor();
  if (typeof renderAssetDock === "function") renderAssetDock();
}
function returnHomeFromExportPage(force = false) {
  closeExportPopovers();
  if (!force && guardPendingExportAiReview()) return;
  closeExportAiPopover(true, false);
  hideExportAiFloatBtn();
  if (!force && exportState.dirtyText && !exportState.savedLocalOnly && getModifiedExportItems().length > 0) {
    openExportSaveDialog({ leaving: true, onDone: () => returnHomeFromExportPage(true) });
    return;
  }
  savedExportSelection = null;
  exportState.findOpen = false;
  if ($("export-find-bar")) $("export-find-bar").hidden = true;
  if (!active) { closeAssetsToHome(); return; }
  active.lastView = "export";
  confirmUnsavedBeforeLeave("back", () => {
    if (active) active.lastView = "export";
    performBackToHome();
  });
}
function exportDisplayTitle(scope = exportState.chapterScope) {
  if (!active) return "";
  const draft = active.drafts?.find(d => d.id === exportState.draftId) || currentDraft(active);
  const base = (active.drafts?.length || 0) > 1 ? `${active.title} · ${draft.name}` : active.title;
  if (scope && scope !== "all") {
    const ch = (exportState.chapters || []).find(c => c.id === scope);
    if (ch?.title) return `${base} · ${ch.title}`;
  }
  return base;
}
function exportPlainAndMarkdown(scope = exportState.chapterScope, customDocTitle = null) {
  const groups = getExportChapterGroups(scope);
  const isSingleChapter = Boolean(scope && scope !== "all" && groups.length === 1 && !groups[0].isImplicit);
  const title = customDocTitle || (isSingleChapter ? groups[0].title : exportDisplayTitle(scope));
  const blocks = [];
  const mdBlocks = [`# ${title}`];
  for (const g of groups) {
    if (!isSingleChapter && !g.isImplicit && g.title) {
      blocks.push(`【${g.title}】`);
      mdBlocks.push(`## ${g.title}`);
    }
    for (const { item } of g.entries) {
      if (exportState.showTitles && item.title) {
        blocks.push(item.title);
        mdBlocks.push(`${!isSingleChapter && !g.isImplicit ? "###" : "##"} ${item.title}`);
      }
      if (item.text) {
        blocks.push(item.text);
        mdBlocks.push(item.text);
      }
    }
  }
  return {
    plainText: [title, ...blocks].join("\n\n"),
    markdownText: mdBlocks.join("\n\n"),
  };
}
function buildExportHtmlDocument(scope = exportState.chapterScope, customDocTitle = null) {
  const groups = getExportChapterGroups(scope);
  const isSingleChapter = Boolean(scope && scope !== "all" && groups.length === 1 && !groups[0].isImplicit);
  const title = escapeHtml(customDocTitle || (isSingleChapter ? groups[0].title : exportDisplayTitle(scope)));
  const fontStack = exportFontStacks[exportState.font] || exportFontStacks.serif;
  const indentCss = exportState.indent && exportState.align !== "center" && exportState.align !== "right" ? "2em" : "0";
  const bodyNode = make("div");
  groups.forEach((g, gIdx) => {
    if (!isSingleChapter && !g.isImplicit && g.title) {
      const h2 = make("h2", `chapter-heading${gIdx > 0 && exportState.chapterPageBreak ? " chapter-break" : ""}`, g.title);
      bodyNode.append(h2);
    }
    for (const { item } of g.entries) {
      const art = make("article");
      if (exportState.showTitles && item.title) art.append(make("h3", "", item.title));
      if (item.hasInk && item.noteSnapshot) {
        appendManuscriptContents(art, item.noteSnapshot);
      } else {
        for (const para of ensureItemParagraphs(item)) {
          const p = make("p", para.noIndent ? "no-indent" : "");
          applyParagraphStyleAttrs(p, para);
          if (!para.text) p.textContent = "\u00a0";
          else if (para.html) p.innerHTML = para.html;
          else p.textContent = para.text;
          art.append(p);
        }
      }
      bodyNode.append(art);
    }
  });
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${title}</title><style>body{max-width:${exportState.pageWidth || 820}px;margin:50px auto;padding:0 24px;color:${exportState.color};font:${exportState.size}px/${exportState.leading} ${fontStack};text-align:${exportState.align}}h1{font-size:1.55em;font-weight:600;line-height:1.45;margin:0 0 1.4em;text-align:center}h2.chapter-heading{font-size:1.3em;font-weight:600;line-height:1.45;margin:1.9em 0 .9em;padding-bottom:.35em;border-bottom:1px solid #e2e6dc;text-align:center;text-indent:0}h3{font-size:1.14em;font-weight:600;margin:1.1em 0 .4em;text-indent:0}p{text-indent:${indentCss};white-space:pre-wrap;margin:0;font-weight:${exportState.bold ? 600 : 400};font-style:${exportState.italic ? "italic" : "normal"}}p.no-indent,.paper-text .paper-para.no-indent{text-indent:0}article{margin:0 0 1em}.manuscript-ink{display:block;width:100%;height:auto;max-width:100%}svg path{fill:none;stroke:#3c4b36;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}.paper-text{font:${exportState.size}px/${exportState.leading} ${fontStack};white-space:pre-wrap;overflow-wrap:anywhere}.paper-text .paper-para{margin:0;text-indent:${indentCss}}@media print{.chapter-break{break-before:page;page-break-before:always}}</style><h1>${title}</h1>${bodyNode.innerHTML}</html>`;
}
const docxCrcTable = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();
function crc32Bytes(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = docxCrcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function buildStoreZip(entries) {
  const enc = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const dataBytes = typeof entry.data === "string" ? enc.encode(entry.data) : entry.data;
    const crc = crc32Bytes(dataBytes);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    localParts.push(local, dataBytes);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);
    offset += local.length + dataBytes.length;
  }
  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of [...localParts, ...centralParts, eocd]) { out.set(part, pos); pos += part.length; }
  return out;
}
function xmlEscape(value) {
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[ch]));
}
function docxHexColor(cssColor) {
  const m = String(cssColor || "").trim().match(/^#?([0-9a-fA-F]{6})$/);
  return m ? m[1].toUpperCase() : "2F372B";
}
function docxRunXml(text, opts) {
  const fontName = exportWordFonts[opts.font] || exportWordFonts.serif;
  const halfPts = Math.max(16, Math.round((opts.size || 18) * 0.75 * 2));
  const colorHex = docxHexColor(opts.color);
  const rPr = [
    `<w:rFonts w:ascii="${fontName}" w:hAnsi="${fontName}" w:eastAsia="${fontName}"/>`,
    opts.bold ? "<w:b/>" : "",
    opts.italic ? "<w:i/>" : "",
    `<w:color w:val="${colorHex}"/>`,
    `<w:sz w:val="${halfPts}"/><w:szCs w:val="${halfPts}"/>`,
  ].join("");
  return `<w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`;
}
function buildExportDocxBytes(scope = exportState.chapterScope, customDocTitle = null) {
  const jcMap = { left: "left", center: "center", right: "right", justify: "both" };
  const groups = getExportChapterGroups(scope);
  const isSingleChapter = Boolean(scope && scope !== "all" && groups.length === 1 && !groups[0].isImplicit);
  const bodyParas = [];
  const docTitle = customDocTitle || (isSingleChapter ? groups[0].title : exportDisplayTitle(scope));
  const titleSize = Math.round(exportState.size * 1.45);
  bodyParas.push(
    `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="280" w:line="360" w:lineRule="auto"/></w:pPr>${docxRunXml(docTitle, { font: exportState.font, size: titleSize, bold: true, italic: false, color: exportState.color })}</w:p>`
  );
  groups.forEach((g, gIdx) => {
    if (!isSingleChapter && !g.isImplicit && g.title) {
      const chSize = Math.round(exportState.size * 1.28);
      const pbXml = gIdx > 0 && exportState.chapterPageBreak ? "<w:pageBreakBefore/>" : "";
      bodyParas.push(
        `<w:p><w:pPr><w:pStyle w:val="Heading1"/>${pbXml}<w:jc w:val="center"/><w:spacing w:before="360" w:after="200" w:line="360" w:lineRule="auto"/></w:pPr>${docxRunXml(g.title, { font: exportState.font, size: chSize, bold: true, italic: false, color: exportState.color })}</w:p>`
      );
    }
    for (const { item } of g.entries) {
      if (exportState.showTitles && item.title) {
        const hSize = Math.round(exportState.size * 1.14);
        bodyParas.push(
          `<w:p><w:pPr><w:jc w:val="left"/><w:spacing w:before="220" w:after="100" w:line="340" w:lineRule="auto"/></w:pPr>${docxRunXml(item.title, { font: exportState.font, size: hSize, bold: true, italic: false, color: exportState.color })}</w:p>`
        );
      }
      if (item.hasInk && !item.text) {
        bodyParas.push(
          `<w:p><w:pPr><w:spacing w:after="140"/></w:pPr>${docxRunXml("[含手写笔迹段落，建议使用 HTML 导出或打印/PDF 保留原笔迹]", { font: exportState.font, size: 15, bold: false, italic: true, color: "#6E7B67" })}</w:p>`
        );
        continue;
      }
      const paras = ensureItemParagraphs(item);
      for (const para of paras) {
        const st = para.style || {};
        const align = st.align || exportState.align;
        const leading = st.leading || exportState.leading;
        const indentFlag = st.indent !== undefined ? st.indent : exportState.indent;
        const useIndent = !para.noIndent && indentFlag && align !== "center" && align !== "right";
        const lineTwips = Math.round(leading * 240);
        const indXml = useIndent ? `<w:ind w:firstLineChars="200" w:firstLine="${Math.round(exportState.size * 0.75 * 2 * 20)}"/>` : "";
        const pPr = `<w:pPr><w:jc w:val="${jcMap[align] || "left"}"/><w:spacing w:after="140" w:line="${lineTwips}" w:lineRule="auto"/>${indXml}</w:pPr>`;
        const runs = [];
        if (para.html) {
          const tmp = make("p");
          tmp.innerHTML = para.html;
          const walker = document.createTreeWalker(tmp, NodeFilter.SHOW_TEXT);
          let tn;
          while ((tn = walker.nextNode())) {
            if (!tn.nodeValue) continue;
            const sp = tn.parentElement?.closest?.("span.export-run");
            const d = sp?.dataset || {};
            runs.push(docxRunXml(tn.nodeValue, {
              font: d.font || exportState.font,
              size: d.size ? Number(d.size) : exportState.size,
              bold: d.bold !== undefined ? d.bold === "1" : exportState.bold,
              italic: d.italic !== undefined ? d.italic === "1" : exportState.italic,
              color: d.color || exportState.color,
            }));
          }
        } else if (para.text) {
          runs.push(docxRunXml(para.text, {
            font: exportState.font,
            size: exportState.size,
            bold: exportState.bold,
            italic: exportState.italic,
            color: exportState.color,
          }));
        }
        bodyParas.push(`<w:p>${pPr}${runs.join("")}</w:p>`);
      }
    }
  });
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/></w:rPr></w:style></w:styles>`;
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyParas.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720"/></w:sectPr></w:body></w:document>`;
  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  return buildStoreZip([
    { name: "[Content_Types].xml", data: contentTypesXml },
    { name: "_rels/.rels", data: relsXml },
    { name: "word/_rels/document.xml.rels", data: docRelsXml },
    { name: "word/styles.xml", data: stylesXml },
    { name: "word/document.xml", data: documentXml },
  ]);
}
function exportChaptersAsSplitZip(fmt = "docx") {
  const allGroups = getExportChapterGroups("all");
  if (!allGroups.length) {
    showToast("当前没有可拆分的章节内容");
    return null;
  }
  const entries = [];
  const usedNames = new Set();
  allGroups.forEach((g, idx) => {
    const num = String(idx + 1).padStart(2, "0");
    const rawTitle = (g.title || `第${idx + 1}部分`).replace(/[<>:"/\\|?*]+/g, "_").trim() || `chapter_${num}`;
    let fileBase = `${num}_${rawTitle}`;
    let seq = 2;
    while (usedNames.has(fileBase)) fileBase = `${num}_${rawTitle}_${seq++}`;
    usedNames.add(fileBase);
    let data;
    if (fmt === "docx") data = buildExportDocxBytes(g.id, g.title || rawTitle);
    else if (fmt === "md") data = exportPlainAndMarkdown(g.id, g.title || rawTitle).markdownText;
    else if (fmt === "txt") data = exportPlainAndMarkdown(g.id, g.title || rawTitle).plainText;
    else data = buildExportHtmlDocument(g.id, g.title || rawTitle);
    entries.push({ name: `${fileBase}.${fmt}`, data });
  });
  const zipBytes = buildStoreZip(entries);
  const safeBook = exportDisplayTitle("all").replace(/[<>:"/\\|?*]+/g, "_").trim() || "拾页笔记";
  const zipName = `${safeBook}_分章${fmt.toUpperCase()}.zip`;
  downloadFile(zipBytes, zipName, "application/zip");
  showToast(`已将 ${entries.length} 个章节分别保存为独立 .${fmt} 并打包为「${zipName}」`);
  return { zipName, fileCount: entries.length, names: entries.map(e => e.name), size: zipBytes.length };
}
window.exportChaptersAsSplitZip = exportChaptersAsSplitZip;
function renderExportSheet(preserveSelection = false) {
  if (!active || $("export-page").hidden) return;
  const groups = getExportChapterGroups(exportState.chapterScope);
  const isSingleChapter = Boolean(exportState.chapterScope !== "all" && groups.length === 1 && !groups[0].isImplicit);
  const title = isSingleChapter ? groups[0].title : exportDisplayTitle(exportState.chapterScope);
  $("export-doc-title").textContent = exportDisplayTitle("all");
  $("export-sheet-title").textContent = title;
  $("export-reset-text").hidden = !exportState.dirtyText;
  if ($("export-save-edits")) $("export-save-edits").hidden = !exportState.dirtyText;
  const sheet = $("export-sheet");
  sheet.dataset.font = exportState.font;
  sheet.dataset.align = exportState.align;
  sheet.style.setProperty("--export-font", exportFontStacks[exportState.font] || exportFontStacks.serif);
  sheet.style.setProperty("--export-size", `${exportState.size}px`);
  sheet.style.setProperty("--export-leading", String(exportState.leading));
  sheet.style.setProperty("--export-sheet-width", `${exportState.pageWidth || 820}px`);
  sheet.style.zoom = (exportState.viewZoom || 100) === 100 ? "" : String((exportState.viewZoom || 100) / 100);
  sheet.style.setProperty("--export-align", exportState.align);
  sheet.style.setProperty("--export-indent", exportState.indent ? "2em" : "0");
  sheet.style.setProperty("--export-weight", exportState.bold ? "600" : "400");
  sheet.style.setProperty("--export-style", exportState.italic ? "italic" : "normal");
  sheet.style.setProperty("--export-color", exportState.color || "#2f372b");

  const body = $("export-sheet-body");
  body.replaceChildren();
  const query = exportState.findOpen ? exportState.query : "";
  const regex = query ? new RegExp(escapeRegExp(query), "g") : null;
  const counterRef = { count: 0 };
  let charCount = 0;
  let visibleItemCount = 0;

  if (!exportState.items.length) {
    body.append(make("p", "export-sheet-empty", "当前文稿版本还没有段落，请返回画布把纸片拖入左侧文稿栏。"));
  } else {
    groups.forEach((g, gIdx) => {
      if (!isSingleChapter && !g.isImplicit && g.title) {
        const h2 = make("h2", `export-chapter-heading${gIdx > 0 && exportState.chapterPageBreak ? " has-page-break" : ""}`, g.title);
        h2.dataset.chapterId = g.id;
        body.append(h2);
      }
      if (!g.entries.length && !g.isImplicit) {
        body.append(make("p", "export-chapter-empty-note", "（本章节暂无段落）"));
        return;
      }
      for (const { item, itemIdx } of g.entries) {
        visibleItemCount++;
        charCount += String(item.text || "").replace(/\s+/g, "").length;
        const art = make("article");
        art.dataset.exportItem = String(itemIdx);
        if (exportState.showTitles && item.title && !item.isTitleOnly) {
          const h3 = make("h3", item.hasInk ? "" : "export-editable-title", item.title);
          if (!item.hasInk) {
            h3.dataset.exportTitle = String(itemIdx);
            h3.spellcheck = false;
          }
          art.append(h3);
        }
        if (item.hasInk && item.noteSnapshot) {
          appendManuscriptContents(art, item.noteSnapshot);
        } else {
          const paras = ensureItemParagraphs(item);
          for (let paraIdx = 0; paraIdx < paras.length; paraIdx++) {
            const para = paras[paraIdx];
            const p = make("p", `export-editable-para${para.noIndent ? " no-indent" : ""}`);
            p.dataset.exportItem = String(itemIdx);
            p.dataset.exportPara = String(paraIdx);
            p.spellcheck = false;
            applyParagraphStyleAttrs(p, para);
            const hunks = exportAiReview
              ? exportAiReview.changes.filter(c => c.itemIdx === itemIdx && c.paraIdx === paraIdx)
              : [];
            if (hunks.length) {
              let cursor = 0;
              const ordered = hunks.slice().sort((a, b) => a.from - b.from);
              for (const chg of ordered) {
                if (chg.from > cursor) {
                  p.append(document.createTextNode(para.text.slice(cursor, chg.from)));
                }
                const showingOriginal = Boolean(exportAiReview.previewAllOriginal || chg.flippedToOriginal);
                const hunkEl = make("span", "export-ai-hunk");
                if (exportAiReview.changes[exportAiReview.currentNavIdx]?.id === chg.id) {
                  hunkEl.classList.add("is-current-focus");
                }
                hunkEl.dataset.aiChangeId = chg.id;
                hunkEl.dataset.aiKind = chg.kind;
                hunkEl.dataset.aiShowing = showingOriginal ? "original" : "modified";
                const shownStr = showingOriginal ? chg.oldText : chg.newText;
                hunkEl.append(make("span", "export-ai-hunk-text", shownStr || "（已删）"));

                const flipAnchor = make("span", "export-ai-flip-anchor");
                flipAnchor.contentEditable = "false";
                const flipBtn = make("button", "export-ai-flip-btn");
                flipBtn.type = "button";
                flipBtn.dataset.aiFlip = chg.id;
                flipBtn.dataset.flipped = String(Boolean(chg.flippedToOriginal));
                const flipTip = chg.flippedToOriginal ? "当前保留原文（点击翻回 AI 修改）" : "点击翻回原文";
                flipBtn.title = flipTip;
                flipBtn.setAttribute("aria-label", flipTip);
                flipBtn.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 5.5h10l-2.6-2.6M13.5 10.5h-10l2.6 2.6"/></svg>';
                flipBtn.addEventListener("click", ev => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  toggleSingleExportAiHunkFlip(chg.id);
                });
                flipAnchor.append(flipBtn);
                hunkEl.append(flipAnchor);
                p.append(hunkEl);
                cursor = chg.to;
              }
              if (cursor < para.text.length) {
                p.append(document.createTextNode(para.text.slice(cursor)));
              }
            } else if (!para.text) {
              p.append(document.createElement("br"));
            } else {
              const pendingSlices = (!exportAiReview && exportAiPopoverState.open && exportAiPopoverState.selection)
                ? exportSelectionRanges(exportAiPopoverState.selection).filter(s => s.itemIdx === itemIdx && s.paraIdx === paraIdx)
                : [];
              if (pendingSlices.length) {
                const s = pendingSlices[0];
                if (s.from > 0) p.append(document.createTextNode(para.text.slice(0, s.from)));
                p.append(make("mark", "export-ai-pending-sel", para.text.slice(s.from, s.to)));
                if (s.to < para.text.length) p.append(document.createTextNode(para.text.slice(s.to)));
              } else {
                const cleanHtml = para.html ? sanitizeExportParaHtml(para.html, para.text) : null;
                if (cleanHtml) {
                  para.html = cleanHtml;
                  p.innerHTML = cleanHtml;
                } else {
                  if (para.html) para.html = null;
                  p.textContent = para.text;
                }
                if (regex) highlightTextNodesInElement(p, regex, counterRef);
              }
            }
            art.append(p);
          }
        }
        body.append(art);
      }
    });
  }
  const realChCount = groups.filter(g => !g.isImplicit).length;
  const chPrefix = realChCount > 0 ? `${realChCount} ${exportState.chapterUnit || "章"} · ` : "";
  $("export-stats").textContent = `${chPrefix}${visibleItemCount} 段 · ${charCount} 字`;
  renderExportToc();
  const matchCounter = counterRef.count;
  exportState.totalMatches = matchCounter;
  if (matchCounter > 0) {
    exportState.matchIndex = ((exportState.matchIndex % matchCounter) + matchCounter) % matchCounter;
    const currentHit = body.querySelector(`mark.export-find-hit[data-hit-index="${exportState.matchIndex}"]`);
    if (currentHit) {
      currentHit.classList.add("current");
      currentHit.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
    $("export-find-count").textContent = `${exportState.matchIndex + 1} / ${matchCounter}`;
  } else {
    exportState.matchIndex = 0;
    $("export-find-count").textContent = "0 / 0";
  }
  if (preserveSelection && savedExportSelection) restoreExportSelection(savedExportSelection);
}
function replaceInExportParagraph(para, query, replacement, replaceAll, stateRef) {
  if (!para.text || !para.text.includes(query)) return 0;
  let count = 0;
  if (replaceAll) {
    const parts = para.text.split(query);
    count = parts.length - 1;
    para.text = parts.join(replacement);
    if (para.html) {
      const tmp = make("p");
      tmp.innerHTML = sanitizeExportParaHtml(para.html) || "";
      const walker = document.createTreeWalker(tmp, NodeFilter.SHOW_TEXT);
      let tn;
      while ((tn = walker.nextNode())) {
        if (tn.nodeValue.includes(query)) tn.nodeValue = tn.nodeValue.split(query).join(replacement);
      }
      para.html = tmp.textContent === para.text ? tmp.innerHTML : null;
    }
  } else {
    let pos = 0;
    while (true) {
      const idx = para.text.indexOf(query, pos);
      if (idx < 0) break;
      if (stateRef.seen === exportState.matchIndex) {
        const oldHtml = para.html;
        para.text = para.text.slice(0, idx) + replacement + para.text.slice(idx + query.length);
        if (oldHtml) {
          const tmp = make("div");
          tmp.innerHTML = sanitizeExportParaHtml(oldHtml) || "";
          const walker = document.createTreeWalker(tmp, NodeFilter.SHOW_TEXT);
          let tn, seenChars = 0, patched = false;
          while ((tn = walker.nextNode())) {
            const len = tn.nodeValue.length;
            if (!patched && idx >= seenChars && idx + query.length <= seenChars + len && tn.nodeValue.slice(idx - seenChars, idx - seenChars + query.length) === query) {
              const rel = idx - seenChars;
              tn.nodeValue = tn.nodeValue.slice(0, rel) + replacement + tn.nodeValue.slice(rel + query.length);
              patched = true;
              break;
            }
            seenChars += len;
          }
          para.html = patched && tmp.textContent === para.text ? tmp.innerHTML : null;
        } else {
          para.html = null;
        }
        count = 1;
        break;
      }
      stateRef.seen++;
      pos = idx + query.length;
    }
  }
  return count;
}
function exportReplace(all = false) {
  const query = exportState.query;
  if (!query) { showToast("请先输入要查找的内容"); return; }
  const replacement = $("export-replace-input").value;
  let replaced = 0;
  let pushedUndo = false;
  const stateRef = { seen: 0 };
  const visibleEntries = getExportChapterGroups(exportState.chapterScope).flatMap(g => g.entries);
  for (const { item } of visibleEntries) {
    if (!item || item.hasInk || !item.text || !item.text.includes(query)) continue;
    if (!pushedUndo) { pushExportUndoSnapshot(); pushedUndo = true; }
    const paras = ensureItemParagraphs(item);
    let itemChanged = false;
    for (const para of paras) {
      const n = replaceInExportParagraph(para, query, replacement, all, stateRef);
      if (n) {
        replaced += n;
        itemChanged = true;
        if (!all) break;
      }
    }
    if (itemChanged) item.text = paras.map(p => p.text).join("\n");
    if (!all && replaced) break;
  }
  if (!replaced) { showToast("当前导出文档中没有匹配项"); return; }
  exportState.dirtyText = true;
  exportState.savedLocalOnly = false;
  savedExportSelection = null;
  syncExportControls();
  renderExportSheet();
  showToast(`已在成稿页替换 ${replaced} 处（点击“保存修改”可选择同步到画布）`);
}
function previewDraft() {
  openExportPage();
}
document.querySelectorAll("[data-icon]").forEach(node => node.append(icon(node.dataset.icon)));
document.querySelectorAll("[data-filter]").forEach(node => node.addEventListener("click", () => {
  filter = node.dataset.filter;
  closeAssetsToHome(true);
}));
$("home-all").addEventListener("click", () => {
  filter = "all";
  closeAssetsToHome(true);
});
document.querySelectorAll("[data-layout]").forEach(node => node.addEventListener("click", () => {
  layout = node.dataset.layout;
  document.querySelectorAll("[data-layout]").forEach(item => item.setAttribute("aria-pressed", String(item === node)));
  renderHome();
}));
papers.forEach((name, index) => {
  const option = make("option", "", name);
  option.value = index;
  $("paper").append(option);
});
$("search").addEventListener("input", renderHome);
$("sort").addEventListener("change", renderHome);
$("paper").addEventListener("change", () => choosePaper(Number($("paper").value)));
$("new-board").addEventListener("click", newBoard);
$("backup-file")?.addEventListener("change", event => {
  const file = event.target.files?.[0];
  if (!file) return;
  if (file.size > 50 * 1024 * 1024) {
    showToast("备份文件超过 50MB 上限，无法直接导入。", "error");
    return;
  }
  const reader = new FileReader();
  reader.onload = () => importWorkspaceBackup(String(reader.result || ""));
  reader.onerror = () => showToast("无法读取备份文件，请重试。", "error");
  reader.readAsText(file, "utf-8");
});
$("board-import-file")?.addEventListener("change", event => {
  const file = event.target.files?.[0];
  const target = pendingSingleBoardImportTarget;
  pendingSingleBoardImportTarget = null;
  if (!file || !target) return;
  if (file.size > 50 * 1024 * 1024) {
    showToast("画布文件超过 50MB 上限，无法直接导入。", "error");
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const text = String(reader.result || "");
    if (target === "__new__") importBoardsAsNewFromHome(text);
    else importSingleBoard(target, text);
  };
  reader.onerror = () => showToast("无法读取画布文件，请重试。", "error");
  reader.readAsText(file, "utf-8");
});
$("drawer-toggle").addEventListener("click", () => setDrawer(!drawerOpen));
$("drawer-close").addEventListener("click", () => { setDrawer(false); handle.focus(); });
$("preview").addEventListener("click", previewDraft);
$("dialog-close").addEventListener("click", () => $("dialog").close());
$("dialog").addEventListener("click", event => {
  if (event.target === $("dialog")) {
    const winCtrls = document.querySelector(".desktop-window-controls");
    if (winCtrls && winCtrls.offsetParent !== null) {
      for (const btn of winCtrls.querySelectorAll("button")) {
        const br = btn.getBoundingClientRect();
        if (event.clientX >= br.left && event.clientX <= br.right && event.clientY >= br.top && event.clientY <= br.bottom) {
          btn.click();
          return;
        }
      }
    }
    const r = $("dialog").getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) $("dialog").close();
  }
});
function performBackToHome() {
  closeBoardTitleMenu?.();
  cancelLassoPreview();
  if (typeof closePaperMenu === "function") closePaperMenu(false);
  window.ImageRefs?.hidePopover?.();
  window.VoiceTool?.cancel();
  window.PaperAppearance?.close();
  finishInlinePaper(); finishTextEditing();
  window.PaperLinks?.reset();
  window.PaperControls?.reset();
  window.PaperGroups?.reset();
  window.AgentPanel?.reset();
  if (typeof closeCanvasSearch === "function") closeCanvasSearch(false);
  save({ nonContent: true });
  active = null;
  if (typeof renderPenStyleBar === "function") renderPenStyleBar();
  if (typeof renderSelectStyleBar === "function") renderSelectStyleBar();
  if (typeof setAssetDockOpen === "function") setAssetDockOpen(false);
  hideAllPages();
  $("home").hidden = false;
  $("home-library").hidden = false;
  syncHomeSidebar();
  enterPage($("home"));
  renderHome();
  window.CloudSync?.refreshStatus?.({ rerenderHome: true });
  if (savedHomeScrollY > 0) window.scrollTo(0, savedHomeScrollY);
  if (typeof updateHomeScrollbar === "function") updateHomeScrollbar(false);
  $("new-board").focus({ preventScroll: true });
}
$("back").addEventListener("click", () => {
  closeBoardTitleMenu?.();
  finishInlinePaper(true, false);
  finishTextEditing();
  if (active) active.lastView = "canvas";
  confirmUnsavedBeforeLeave("back", performBackToHome);
});

/* Bind Splash, Assets Page, and Export Page interactions */
$("splash")?.addEventListener("click", () => dismissSplash(false));
$("splash-skip")?.addEventListener("click", event => { event.stopPropagation(); dismissSplash(false); });

$("open-assets")?.addEventListener("click", () => openAssetsPage(false));
$("assets-back")?.addEventListener("click", closeAssetsPage);
$("assets-return-editor")?.addEventListener("click", closeAssetsToEditor);
document.addEventListener("keydown", event => {
  if ($("assets-page")?.hidden || $("dialog")?.open) return;
  if (event.key === "Escape" && !event.target?.closest?.("input,textarea,select")) {
    event.preventDefault();
    if ($("assets-page").classList.contains("mobile-detail-open")) {
      $("assets-page").classList.remove("mobile-detail-open");
    } else {
      closeAssetsPage();
    }
  }
});
$("new-asset")?.addEventListener("click", () => openAssetDialog(null));
$("asset-search")?.addEventListener("input", renderAssetsPage);
$("asset-project-filter")?.addEventListener("change", () => {
  assetProjectFilter = $("asset-project-filter").value || "all";
  renderAssetsPage();
});
document.querySelectorAll("[data-asset-filter]").forEach(btn => btn.addEventListener("click", () => {
  assetFilter = btn.dataset.assetFilter;
  document.querySelectorAll("[data-asset-filter]").forEach(item => item.setAttribute("aria-pressed", String(item === btn)));
  renderAssetsPage();
}));

/* Preserve text selection when clicking toolbar buttons; track selection changes inside A4 sheet */
document.querySelector(".export-format-bar")?.addEventListener("mousedown", event => {
  if (event.target.closest("button")) event.preventDefault();
});
document.addEventListener("selectionchange", () => {
  if ($("export-page").hidden) return;
  const captured = captureExportSelection();
  if (captured) {
    savedExportSelection = captured;
    syncExportControls();
    updateExportAiFloatBtn();
  } else if (!document.activeElement?.closest(".export-header, #export-ai-popover, #export-ai-float-btn, .ds-picker-popover")) {
    if (savedExportSelection) {
      savedExportSelection = null;
      syncExportControls();
    }
    hideExportAiFloatBtn();
  } else {
    hideExportAiFloatBtn();
  }
});
$("export-page")?.querySelector(".export-canvas-wrap")?.addEventListener("scroll", () => {
  if (!$("export-ai-float-btn")?.hidden) updateExportAiFloatBtn();
}, { passive: true });
$("export-ai-float-btn")?.addEventListener("mousedown", event => event.preventDefault());
$("export-ai-float-btn")?.addEventListener("click", () => openExportAiPopover());
$("export-ai-trigger")?.addEventListener("mousedown", event => event.preventDefault());
$("export-ai-trigger")?.addEventListener("click", () => openExportAiPopover());
$("export-ai-pop-close")?.addEventListener("click", () => closeExportAiPopover(true));
(() => {
  const head = $("export-ai-popover")?.querySelector(".export-ai-pop-head");
  let dragState = null;
  head?.addEventListener("pointerdown", ev => {
    if (ev.button !== 0 || ev.target.closest("button")) return;
    const pop = $("export-ai-popover");
    if (!pop || pop.hidden) return;
    const box = pop.getBoundingClientRect();
    dragState = { id: ev.pointerId, startX: ev.clientX, startY: ev.clientY, left: box.left, top: box.top, w: box.width, h: box.height };
    head.setPointerCapture(ev.pointerId);
    ev.preventDefault();
  });
  head?.addEventListener("pointermove", ev => {
    if (!dragState || ev.pointerId !== dragState.id) return;
    const pop = $("export-ai-popover");
    if (!pop) return;
    const nx = clamp(dragState.left + ev.clientX - dragState.startX, 8, Math.max(8, innerWidth - dragState.w - 8));
    const ny = clamp(dragState.top + ev.clientY - dragState.startY, 8, Math.max(8, innerHeight - dragState.h - 8));
    pop.style.left = `${Math.round(nx)}px`;
    pop.style.top = `${Math.round(ny)}px`;
  });
  const endDrag = ev => { if (dragState && (!ev || ev.pointerId === dragState.id)) dragState = null; };
  head?.addEventListener("pointerup", endDrag);
  head?.addEventListener("pointercancel", endDrag);
})();
$("export-ai-cancel")?.addEventListener("click", () => {
  if (exportAiPopoverState.running && exportAiPopoverState.controller) {
    try { exportAiPopoverState.controller.abort(); } catch {}
    exportAiPopoverState.controller = null;
    exportAiPopoverState.running = false;
    showToast("已取消 AI 请求");
    return;
  }
  closeExportAiPopover(true);
});
document.querySelectorAll(".export-ai-scope-btn").forEach(btn => {
  btn.addEventListener("click", () => setExportAiScopeChoice(btn.dataset.aiScope));
});
$("export-ai-submit")?.addEventListener("click", () => runExportAiEdit());
$("export-ai-input")?.addEventListener("keydown", event => {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    runExportAiEdit();
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeExportAiPopover(true);
  }
});
$("export-ai-prev")?.addEventListener("click", () => jumpExportAiChange(-1));
$("export-ai-next")?.addEventListener("click", () => jumpExportAiChange(1));
$("export-ai-view-toggle")?.addEventListener("click", () => toggleExportAiOriginalPreview());
$("export-ai-confirm")?.addEventListener("click", () => confirmExportAiReview());
$("export-ai-discard")?.addEventListener("click", () => discardExportAiReview());
$("export-page")?.querySelector(".export-canvas-wrap")?.addEventListener("pointerdown", event => {
  if (!event.target.closest("#export-sheet-body") && savedExportSelection) {
    savedExportSelection = null;
    window.getSelection()?.removeAllRanges();
    syncExportControls();
  }
});
$("export-home")?.addEventListener("click", () => returnHomeFromExportPage());
$("export-back")?.addEventListener("click", () => closeExportPage());
$("export-save-edits")?.addEventListener("click", () => openExportSaveDialog());
(() => {
  const sheetBody = $("export-sheet-body");
  if (!sheetBody) return;
  let composing = false;
  let downPoint = null;
  const editableSelector = "p[data-export-item][data-export-para], h3[data-export-title]";
  const deactivateEditable = el => {
    if (!el || el.getAttribute("contenteditable") !== "true") return;
    if (el.matches("p[data-export-item][data-export-para]")) syncExportParagraphFromDom(el);
    else if (el.matches("h3[data-export-title]")) syncExportTitleFromDom(el);
    el.removeAttribute("contenteditable");
  };
  const deactivateAllEditables = exceptEl => {
    for (const prev of sheetBody.querySelectorAll('[contenteditable="true"]')) {
      if (prev !== exceptEl) deactivateEditable(prev);
    }
  };
  const placeCaretAtPoint = (el, x, y) => {
    const sel = window.getSelection();
    if (!sel) return;
    let range = null;
    if (document.caretRangeFromPoint) {
      try { range = document.caretRangeFromPoint(x, y); } catch {}
    } else if (document.caretPositionFromPoint) {
      try {
        const pos = document.caretPositionFromPoint(x, y);
        if (pos?.offsetNode) {
          range = document.createRange();
          range.setStart(pos.offsetNode, pos.offset);
          range.collapse(true);
        }
      } catch {}
    }
    if (range && el.contains(range.startContainer)) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
  };
  sheetBody.addEventListener("pointerdown", event => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    const target = event.target?.closest?.(editableSelector) || null;
    downPoint = { x: event.clientX, y: event.clientY, target };
    // Deactivate any OTHER editable host immediately so cross-paragraph drag selection is never blocked.
    deactivateAllEditables(target);
  });
  sheetBody.addEventListener("pointermove", event => {
    if (!downPoint || (event.pointerType === "mouse" && !(event.buttons & 1))) return;
    const activeEd = sheetBody.querySelector('[contenteditable="true"]');
    if (!activeEd) return;
    const rect = activeEd.getBoundingClientRect();
    if (event.clientY < rect.top - 2 || event.clientY > rect.bottom + 2) {
      // User is dragging across lines out of the currently editing paragraph: exit editing host so selection extends smoothly.
      const sel = window.getSelection();
      const anchorNode = sel?.anchorNode;
      const anchorOffset = sel?.anchorOffset ?? 0;
      deactivateEditable(activeEd);
      if (sel && anchorNode && sheetBody.contains(anchorNode)) {
        try { sel.collapse(anchorNode, anchorOffset); } catch {}
      }
    }
  });
  sheetBody.addEventListener("click", event => {
    const dp = downPoint;
    downPoint = null;
    if (exportAiReview) return;
    const target = event.target?.closest?.(editableSelector);
    if (!target) { deactivateAllEditables(null); return; }
    const moved = dp ? Math.hypot(event.clientX - dp.x, event.clientY - dp.y) : 0;
    const sel = window.getSelection();
    if (moved > 5 || event.detail >= 2) return;
    if (sel && !sel.isCollapsed && moved > 2) return;
    deactivateAllEditables(target);
    if (target.getAttribute("contenteditable") !== "true") {
      pushExportUndoSnapshot();
      exportTypingUndoArmed = false;
      target.contentEditable = "true";
      target.focus({ preventScroll: true });
      placeCaretAtPoint(target, event.clientX, event.clientY);
    }
  });
  sheetBody.addEventListener("focusout", event => {
    const target = event.target?.closest?.(editableSelector);
    if (target && target.getAttribute("contenteditable") === "true") {
      deactivateEditable(target);
      exportTypingUndoArmed = true;
    }
  });
  const caretOffsetIn = pEl => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return pEl.textContent.length;
    const range = sel.getRangeAt(0);
    const r = document.createRange();
    r.selectNodeContents(pEl);
    try { r.setEnd(range.startContainer, range.startOffset); } catch { return pEl.textContent.length; }
    return r.toString().length;
  };
  sheetBody.addEventListener("compositionstart", () => { composing = true; });
  sheetBody.addEventListener("compositionend", event => {
    composing = false;
    const pEl = event.target?.closest?.("p[data-export-item][data-export-para]");
    if (pEl) syncExportParagraphFromDom(pEl);
    else {
      const h3El = event.target?.closest?.("h3[data-export-title]");
      if (h3El) syncExportTitleFromDom(h3El);
    }
  });
  sheetBody.addEventListener("input", event => {
    hideExportAiFloatBtn();
    if (composing) return;
    const pEl = event.target?.closest?.("p[data-export-item][data-export-para]");
    if (pEl) { syncExportParagraphFromDom(pEl); return; }
    const h3El = event.target?.closest?.("h3[data-export-title]");
    if (h3El) syncExportTitleFromDom(h3El);
  });
  sheetBody.addEventListener("paste", event => {
    const target = event.target?.closest?.("p[data-export-item][data-export-para], h3[data-export-title]");
    if (!target) return;
    event.preventDefault();
    const raw = (event.clipboardData?.getData("text/plain") || "").replace(/\r\n?/g, "\n");
    if (target.matches("h3[data-export-title]")) {
      document.execCommand("insertText", false, raw.replace(/\n+/g, " "));
      syncExportTitleFromDom(target);
      return;
    }
    if (!raw.includes("\n")) {
      document.execCommand("insertText", false, raw);
      syncExportParagraphFromDom(target);
      return;
    }
    const itemIdx = Number(target.dataset.exportItem);
    const paraIdx = Number(target.dataset.exportPara);
    const item = exportState.items[itemIdx];
    if (!item || item.hasInk) return;
    syncExportParagraphFromDom(target);
    pushExportUndoSnapshot();
    const paras = ensureItemParagraphs(item);
    const para = paras[paraIdx];
    const offset = caretOffsetIn(target);
    const parts = raw.split("\n");
    const before = para.text.slice(0, offset);
    const after = para.text.slice(offset);
    para.text = before + parts[0];
    para.html = null;
    const inserted = [];
    for (let i = 1; i < parts.length; i++) {
      const isLast = i === parts.length - 1;
      inserted.push({ text: isLast ? parts[i] + after : parts[i], noIndent: false, html: null, style: structuredClone(para.style || {}) });
    }
    paras.splice(paraIdx + 1, 0, ...inserted);
    item.text = paras.map(p => p.text).join("\n");
    exportState.dirtyText = true;
    exportState.savedLocalOnly = false;
    renderExportSheet();
    refreshExportDirtyIndicators();
    focusExportParagraphOffset(itemIdx, paraIdx + inserted.length, parts[parts.length - 1].length);
  });
  sheetBody.addEventListener("keydown", event => {
    if (composing || event.isComposing || event.keyCode === 229) return;
    const h3El = event.target?.closest?.("h3[data-export-title]");
    if (h3El && event.key === "Enter") {
      event.preventDefault();
      syncExportTitleFromDom(h3El);
      h3El.blur();
      return;
    }
    const pEl = event.target?.closest?.("p[data-export-item][data-export-para]");
    if (!pEl) return;
    const itemIdx = Number(pEl.dataset.exportItem);
    const paraIdx = Number(pEl.dataset.exportPara);
    const item = exportState.items[itemIdx];
    if (!item || item.hasInk) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      syncExportParagraphFromDom(pEl);
      pushExportUndoSnapshot();
      const paras = ensureItemParagraphs(item);
      const para = paras[paraIdx];
      const offset = caretOffsetIn(pEl);
      const before = para.text.slice(0, offset);
      const after = para.text.slice(offset);
      para.text = before;
      if (!after && para.html) {
        para.html = sanitizeExportParaHtml(para.html, before);
      } else {
        para.html = null;
      }
      paras.splice(paraIdx + 1, 0, { text: after, noIndent: false, html: null, style: structuredClone(para.style || {}) });
      item.text = paras.map(p => p.text).join("\n");
      exportState.dirtyText = true;
      exportState.savedLocalOnly = false;
      renderExportSheet();
      refreshExportDirtyIndicators();
      focusExportParagraphOffset(itemIdx, paraIdx + 1, 0);
      return;
    }
    if (event.key === "Backspace") {
      const sel = window.getSelection();
      if (sel && sel.isCollapsed && paraIdx > 0 && caretOffsetIn(pEl) === 0) {
        event.preventDefault();
        syncExportParagraphFromDom(pEl);
        pushExportUndoSnapshot();
        const paras = ensureItemParagraphs(item);
        const prev = paras[paraIdx - 1];
        const cur = paras[paraIdx];
        const mergeOffset = prev.text.length;
        prev.text = prev.text + cur.text;
        prev.html = null;
        paras.splice(paraIdx, 1);
        item.text = paras.map(p => p.text).join("\n");
        exportState.dirtyText = true;
        exportState.savedLocalOnly = false;
        renderExportSheet();
        refreshExportDirtyIndicators();
        focusExportParagraphOffset(itemIdx, paraIdx - 1, mergeOffset);
      }
    }
  });
})();
$("export-version-select")?.addEventListener("change", () => {
  const nextDraftId = $("export-version-select").value;
  const doSwitch = () => {
    loadExportItemsForDraft(nextDraftId);
    syncExportControls();
    renderExportSheet();
  };
  if (exportState.dirtyText && !exportState.savedLocalOnly && getModifiedExportItems().length > 0) {
    $("export-version-select").value = exportState.draftId;
    openExportSaveDialog({ leaving: true, onDone: () => { $("export-version-select").value = nextDraftId; doSwitch(); } });
    return;
  }
  doSwitch();
});
$("export-chapter-select")?.addEventListener("change", () => {
  exportState.chapterScope = $("export-chapter-select").value || "all";
  savedExportSelection = null;
  syncExportControls();
  renderExportSheet();
});
$("export-toc-toggle")?.addEventListener("click", () => {
  exportState.tocOpen = !exportState.tocOpen;
  syncExportControls();
  renderExportToc();
});
$("export-canvas-wrap")?.addEventListener("pointerdown", () => {
  if (window.innerWidth <= 640 && exportState.tocOpen) {
    exportState.tocOpen = false;
    syncExportControls();
    renderExportToc();
  }
});
$("export-pagebreak-toggle")?.addEventListener("click", () => {
  exportState.chapterPageBreak = !exportState.chapterPageBreak;
  syncExportControls();
  renderExportSheet(true);
});
$("export-font")?.addEventListener("change", () => {
  const val = $("export-font").value;
  if (savedExportSelection && applyLocalInlineMutation(d => { d.font = val; })) {
    renderExportSheet(true);
    syncExportControls();
    return;
  }
  exportState.font = val;
  renderExportSheet();
});
$("export-size")?.addEventListener("change", () => {
  const val = Number($("export-size").value) || 18;
  if (savedExportSelection && applyLocalInlineMutation(d => { d.size = String(val); })) {
    renderExportSheet(true);
    syncExportControls();
    return;
  }
  exportState.size = val;
  syncExportControls();
  renderExportSheet();
});
$("export-size-inc")?.addEventListener("click", () => {
  const sample = getExportSelectionSampleStyle();
  const curSize = sample ? sample.size : exportState.size;
  const idx = exportSizeSteps.indexOf(curSize);
  if (idx < 0 || idx >= exportSizeSteps.length - 1) return;
  const nextSize = exportSizeSteps[idx + 1];
  if (savedExportSelection && applyLocalInlineMutation(d => { d.size = String(nextSize); })) {
    renderExportSheet(true);
    syncExportControls();
    return;
  }
  exportState.size = nextSize;
  syncExportControls();
  renderExportSheet();
});
$("export-size-dec")?.addEventListener("click", () => {
  const sample = getExportSelectionSampleStyle();
  const curSize = sample ? sample.size : exportState.size;
  const idx = exportSizeSteps.indexOf(curSize);
  if (idx <= 0) return;
  const nextSize = exportSizeSteps[idx - 1];
  if (savedExportSelection && applyLocalInlineMutation(d => { d.size = String(nextSize); })) {
    renderExportSheet(true);
    syncExportControls();
    return;
  }
  exportState.size = nextSize;
  syncExportControls();
  renderExportSheet();
});
$("export-bold-toggle")?.addEventListener("click", () => {
  const sample = getExportSelectionSampleStyle();
  if (savedExportSelection && sample) {
    const next = sample.bold ? "0" : "1";
    if (applyLocalInlineMutation(d => { d.bold = next; })) {
      renderExportSheet(true);
      syncExportControls();
      return;
    }
  }
  exportState.bold = !exportState.bold;
  syncExportControls();
  renderExportSheet();
});
$("export-italic-toggle")?.addEventListener("click", () => {
  const sample = getExportSelectionSampleStyle();
  if (savedExportSelection && sample) {
    const next = sample.italic ? "0" : "1";
    if (applyLocalInlineMutation(d => { d.italic = next; })) {
      renderExportSheet(true);
      syncExportControls();
      return;
    }
  }
  exportState.italic = !exportState.italic;
  syncExportControls();
  renderExportSheet();
});
$("export-color-trigger")?.addEventListener("click", event => {
  event.stopPropagation();
  const menu = $("export-color-menu");
  const open = menu.hidden;
  closeExportPopovers();
  menu.hidden = !open;
  $("export-color-trigger").setAttribute("aria-expanded", String(open));
});
document.querySelectorAll("[data-export-color]").forEach(btn => btn.addEventListener("click", () => {
  const val = btn.dataset.exportColor || "#2f372b";
  closeExportPopovers();
  if (savedExportSelection && applyLocalInlineMutation(d => { d.color = val; })) {
    renderExportSheet(true);
    syncExportControls();
    return;
  }
  exportState.color = val;
  syncExportControls();
  renderExportSheet();
}));
$("export-reset-format")?.addEventListener("click", () => {
  closeExportPopovers();
  if (savedExportSelection) {
    applyLocalInlineMutation(d => { delete d.font; delete d.size; delete d.bold; delete d.italic; delete d.color; });
    applyLocalParagraphMutation(st => { delete st.align; delete st.indent; delete st.leading; });
    renderExportSheet(true);
    syncExportControls();
    showToast("已清除所选区域的局部格式");
    return;
  }
  Object.assign(exportState, exportDefaults);
  for (const item of exportState.items) {
    if (item.hasInk) continue;
    for (const para of ensureItemParagraphs(item)) {
      para.html = null;
      para.style = {};
    }
  }
  syncExportControls();
  renderExportSheet();
  showToast("已恢复全文默认排版格式");
});
$("export-leading")?.addEventListener("change", () => {
  const val = Number($("export-leading").value) || 1.95;
  if (savedExportSelection && applyLocalParagraphMutation(st => { st.leading = val; })) {
    renderExportSheet(true);
    syncExportControls();
    return;
  }
  exportState.leading = val;
  for (const item of exportState.items) if (!item.hasInk) for (const para of ensureItemParagraphs(item)) delete para.style.leading;
  renderExportSheet();
});
$("export-page-width")?.addEventListener("input", () => {
  const val = clamp(Math.round((Number($("export-page-width").value) || 820) / 20) * 20, 560, 3000);
  exportState.pageWidth = val;
  try { localStorage.setItem(EXPORT_WIDTH_STORAGE_KEY, String(val)); } catch {}
  if ($("export-page-width-val")) $("export-page-width-val").textContent = `${val}px`;
  $("export-sheet")?.style.setProperty("--export-sheet-width", `${val}px`);
});
$("export-page-width-val")?.addEventListener("dblclick", () => {
  exportState.pageWidth = 820;
  try { localStorage.setItem(EXPORT_WIDTH_STORAGE_KEY, "820"); } catch {}
  if ($("export-page-width")) $("export-page-width").value = "820";
  if ($("export-page-width-val")) $("export-page-width-val").textContent = "820px";
  $("export-sheet")?.style.setProperty("--export-sheet-width", "820px");
  showToast("已恢复默认页面宽度（820px）");
});
document.querySelectorAll("[data-export-align]").forEach(btn => btn.addEventListener("click", () => {
  const val = btn.dataset.exportAlign;
  if (savedExportSelection && applyLocalParagraphMutation(st => { st.align = val; })) {
    renderExportSheet(true);
    syncExportControls();
    return;
  }
  exportState.align = val;
  for (const item of exportState.items) if (!item.hasInk) for (const para of ensureItemParagraphs(item)) delete para.style.align;
  syncExportControls();
  renderExportSheet();
}));
$("export-indent-toggle")?.addEventListener("click", () => {
  const sample = getExportSelectionSampleStyle();
  if (savedExportSelection && sample) {
    const next = !sample.indent;
    if (applyLocalParagraphMutation(st => { st.indent = next; })) {
      renderExportSheet(true);
      syncExportControls();
      return;
    }
  }
  exportState.indent = !exportState.indent;
  for (const item of exportState.items) if (!item.hasInk) for (const para of ensureItemParagraphs(item)) delete para.style.indent;
  syncExportControls();
  renderExportSheet();
});
$("export-titles-toggle")?.addEventListener("click", () => {
  exportState.showTitles = !exportState.showTitles;
  syncExportControls();
  renderExportSheet(true);
});
$("export-find-toggle")?.addEventListener("click", () => {
  exportState.findOpen = !exportState.findOpen;
  syncExportControls();
  renderExportSheet();
  if (exportState.findOpen) $("export-find-input").focus();
});
$("export-find-close")?.addEventListener("click", () => {
  exportState.findOpen = false;
  syncExportControls();
  renderExportSheet();
});
$("export-find-input")?.addEventListener("input", () => {
  exportState.query = $("export-find-input").value;
  exportState.matchIndex = 0;
  renderExportSheet();
});
$("export-find-prev")?.addEventListener("click", () => { if (!exportState.totalMatches) return; exportState.matchIndex--; renderExportSheet(); });
$("export-find-next")?.addEventListener("click", () => { if (!exportState.totalMatches) return; exportState.matchIndex++; renderExportSheet(); });
$("export-replace-one")?.addEventListener("click", () => exportReplace(false));
$("export-replace-all")?.addEventListener("click", () => exportReplace(true));
$("export-reset-text")?.addEventListener("click", () => {
  if (guardPendingExportAiReview()) return;
  pushExportUndoSnapshot();
  for (const item of exportState.items) {
    item.text = item.originalText;
    item.title = item.originalTitle ?? item.title;
    if (!item.hasInk) item.paragraphs = buildExportParagraphs(item.originalText);
  }
  clearExportLocalOverridesOnDraft();
  exportState.dirtyText = false;
  exportState.savedLocalOnly = false;
  savedExportSelection = null;
  save({ nonContent: true });
  syncExportControls();
  renderExportSheet();
  showToast("已还原为当前画布原文");
});
$("export-copy")?.addEventListener("click", () => {
  closeExportPopovers();
  if (guardPendingExportAiReview()) return;
  const isSingle = exportState.chapterScope !== "all";
  const { plainText } = exportPlainAndMarkdown();
  const label = $("export-copy").querySelector("span:last-child");
  copyPlainText(plainText).then(() => {
    if (label) label.textContent = "已复制";
    showToast(isSingle ? `已复制本${exportState.chapterUnit || "章"}到剪贴板` : "已复制全文到剪贴板");
    setTimeout(() => { if (label?.isConnected) syncExportControls(); }, 1800);
  });
});
$("export-doc-trigger")?.addEventListener("click", event => {
  event.stopPropagation();
  if (guardPendingExportAiReview()) return;
  const menu = $("export-doc-menu");
  const open = menu.hidden;
  closeExportPopovers();
  menu.hidden = !open;
  $("export-doc-trigger").setAttribute("aria-expanded", String(open));
});
$("export-print")?.addEventListener("click", () => {
  closeExportPopovers();
  if (guardPendingExportAiReview()) return;
  window.print();
});
$("export-zoom-trigger")?.addEventListener("click", event => {
  event.stopPropagation();
  const hud = $("export-zoom-hud");
  if (!hud) return;
  const open = hud.hidden;
  closeExportPopovers();
  hud.hidden = !open;
  $("export-zoom-trigger")?.setAttribute("aria-expanded", String(open));
  if (open) syncExportZoomUi();
});
$("export-zoom-out")?.addEventListener("click", () => stepExportViewZoom(-1, { showHud: true, autoHide: false }));
$("export-zoom-in")?.addEventListener("click", () => stepExportViewZoom(1, { showHud: true, autoHide: false }));
$("export-zoom-reset")?.addEventListener("click", () => {
  setExportViewZoom(100, { showHud: true, autoHide: true });
});
$("export-zoom-dropdown")?.addEventListener("pointerenter", () => {
  exportZoomHudHovering = true;
  clearTimeout(exportZoomHudTimer);
  exportZoomHudTimer = 0;
});
$("export-zoom-dropdown")?.addEventListener("pointerleave", () => {
  exportZoomHudHovering = false;
  if (!$("export-zoom-hud")?.hidden && (exportState.viewZoom || 100) === 100) {
    scheduleExportZoomHudHide(1200);
  }
});
$("export-page")?.addEventListener("wheel", event => {
  if ($("export-page").hidden) return;
  if (!(event.ctrlKey || event.metaKey)) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.deltaY === 0) return;
  stepExportViewZoom(event.deltaY < 0 ? 1 : -1, { showHud: true, autoHide: true });
}, { passive: false });
document.addEventListener("pointerdown", event => {
  if ($("export-page").hidden) return;
  if (!event.target.closest("#export-doc-dropdown,#export-color-dropdown,#export-zoom-dropdown")) closeExportPopovers();
  if (exportAiPopoverState.open && !exportAiPopoverState.running && !event.target.closest("#export-ai-popover,#export-ai-float-btn,#export-ai-trigger,.ds-picker-popover")) {
    closeExportAiPopover(true);
  }
}, true);
document.addEventListener("keydown", event => {
  if ($("export-page").hidden) return;
  if ($("dialog").open) return;
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    const lowKey = event.key.toLowerCase();
    if (lowKey === "z") {
      event.preventDefault();
      undoExportEdit(Boolean(event.shiftKey));
      return;
    }
    if (lowKey === "y") {
      event.preventDefault();
      undoExportEdit(true);
      return;
    }
    if (event.key === "=" || event.key === "+") {
      event.preventDefault();
      stepExportViewZoom(1, { showHud: true, autoHide: true });
      return;
    }
    if (event.key === "-") {
      event.preventDefault();
      stepExportViewZoom(-1, { showHud: true, autoHide: true });
      return;
    }
    if (event.key === "0") {
      event.preventDefault();
      setExportViewZoom(100, { showHud: true, autoHide: true });
      return;
    }
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    closeExportPopovers();
    if (guardPendingExportAiReview()) return;
    openExportSaveDialog();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
    event.preventDefault();
    closeExportPopovers();
    if (guardPendingExportAiReview()) return;
    exportState.findOpen = true;
    syncExportControls();
    renderExportSheet();
    $("export-find-input").focus();
    $("export-find-input").select();
  } else if (event.key === "Escape") {
    if (!$("export-doc-menu").hidden || !$("export-color-menu").hidden || !$("export-zoom-hud")?.hidden) {
      closeExportPopovers();
    } else if (exportAiPopoverState.open) {
      closeExportAiPopover(true);
    } else if (exportAiReview) {
      discardExportAiReview();
    } else if (exportState.findOpen) {
      exportState.findOpen = false;
      syncExportControls();
      renderExportSheet();
    } else {
      closeExportPage();
    }
  }
});
$("export-docx")?.addEventListener("click", () => {
  closeExportPopovers();
  const safeName = exportDisplayTitle().replace(/[<>:"/\\|?*]/g, "_");
  const bytes = buildExportDocxBytes();
  downloadFile(bytes, `${safeName}.docx`, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  showToast(`已导出 Word / WPS 文档「${safeName}.docx」`);
});
$("export-txt")?.addEventListener("click", () => {
  closeExportPopovers();
  const safeName = exportDisplayTitle().replace(/[<>:"/\\|?*]/g, "_");
  downloadFile(exportPlainAndMarkdown().plainText, `${safeName}.txt`, "text/plain;charset=utf-8");
});
$("export-md")?.addEventListener("click", () => {
  closeExportPopovers();
  const safeName = exportDisplayTitle().replace(/[<>:"/\\|?*]/g, "_");
  downloadFile(exportPlainAndMarkdown().markdownText, `${safeName}.md`, "text/markdown;charset=utf-8");
});
$("export-html")?.addEventListener("click", () => {
  closeExportPopovers();
  const safeName = exportDisplayTitle().replace(/[<>:"/\\|?*]/g, "_");
  downloadFile(buildExportHtmlDocument(), `${safeName}.html`, "text/html;charset=utf-8");
});
$("export-split-docx")?.addEventListener("click", () => { closeExportPopovers(); exportChaptersAsSplitZip("docx"); });
$("export-split-md")?.addEventListener("click", () => { closeExportPopovers(); exportChaptersAsSplitZip("md"); });
$("export-split-txt")?.addEventListener("click", () => { closeExportPopovers(); exportChaptersAsSplitZip("txt"); });
$("export-split-html")?.addEventListener("click", () => { closeExportPopovers(); exportChaptersAsSplitZip("html"); });

/* ===== Minimalist Floating Fade-in Home Scrollbar ===== */
let homeScrollbarEl = null;
let homeScrollbarTrackEl = null;
let homeScrollbarThumbEl = null;
let homeScrollbarFadeTimer = 0;
let homeScrollbarDrag = null;
let homeScrollbarEdgeHover = false;
let homeScrollbarMetrics = { maxScroll: 0, trackH: 0, thumbH: 36 };

function hideHomeScrollbarImmediate() {
  clearTimeout(homeScrollbarFadeTimer);
  homeScrollbarFadeTimer = 0;
  if (!homeScrollbarEl) return;
  homeScrollbarEl.classList.remove("is-visible", "is-dragging");
  homeScrollbarEl.hidden = true;
}

function scheduleHomeScrollbarFade(delay = 920) {
  clearTimeout(homeScrollbarFadeTimer);
  homeScrollbarFadeTimer = setTimeout(() => {
    homeScrollbarFadeTimer = 0;
    if (!homeScrollbarEl || homeScrollbarDrag || homeScrollbarEdgeHover || homeScrollbarEl.matches(":hover")) return;
    homeScrollbarEl.classList.remove("is-visible");
  }, delay);
}

function updateHomeScrollbar(reveal = false) {
  if (!homeScrollbarEl) return;
  const home = $("home");
  const lib = $("home-library");
  const splashOpen = Boolean($("splash") && !$("splash").hidden);
  const homeActive = Boolean(home && !home.hidden && lib && !lib.hidden && !home.classList.contains("board-iris-exit") && !splashOpen);
  if (!homeActive) {
    hideHomeScrollbarImmediate();
    return;
  }
  const docEl = document.documentElement;
  const viewH = window.innerHeight || docEl.clientHeight || 1;
  const scrollH = Math.max(docEl.scrollHeight, document.body?.scrollHeight || 0);
  const maxScroll = scrollH - viewH;
  if (maxScroll <= 2) {
    hideHomeScrollbarImmediate();
    homeScrollbarMetrics.maxScroll = 0;
    return;
  }
  if (homeScrollbarEl.hidden) homeScrollbarEl.hidden = false;
  const trackH = Math.max(48, homeScrollbarTrackEl.clientHeight || (viewH - 16));
  const thumbH = clamp(Math.round((viewH / scrollH) * trackH), 36, Math.max(36, trackH - 8));
  const curScroll = clamp(window.scrollY || docEl.scrollTop || 0, 0, maxScroll);
  const travel = Math.max(0, trackH - thumbH);
  const thumbTop = maxScroll > 0 ? Math.round((curScroll / maxScroll) * travel) : 0;

  homeScrollbarMetrics = { maxScroll, trackH, thumbH };
  homeScrollbarThumbEl.style.height = `${thumbH}px`;
  homeScrollbarThumbEl.style.transform = `translate3d(0, ${thumbTop}px, 0)`;

  if (reveal || homeScrollbarEdgeHover || homeScrollbarDrag) {
    homeScrollbarEl.classList.add("is-visible");
    if (!homeScrollbarDrag && !homeScrollbarEdgeHover) scheduleHomeScrollbarFade();
  }
}

function initHomeFloatingScrollbar() {
  if (homeScrollbarEl || !document.body) return;
  const bar = make("div", "home-scrollbar");
  bar.id = "home-scrollbar";
  bar.hidden = true;
  bar.setAttribute("aria-hidden", "true");
  const track = make("div", "home-scrollbar-track");
  const thumb = make("div", "home-scrollbar-thumb");
  track.append(thumb);
  bar.append(track);
  document.body.append(bar);
  homeScrollbarEl = bar;
  homeScrollbarTrackEl = track;
  homeScrollbarThumbEl = thumb;

  thumb.addEventListener("pointerdown", event => {
    if (event.button !== 0 || homeScrollbarMetrics.maxScroll <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    clearTimeout(homeScrollbarFadeTimer);
    homeScrollbarDrag = {
      id: event.pointerId,
      startY: event.clientY,
      startScroll: window.scrollY || document.documentElement.scrollTop || 0,
    };
    bar.classList.add("is-dragging", "is-visible");
    try { thumb.setPointerCapture(event.pointerId); } catch {}
  });

  document.addEventListener("pointermove", event => {
    if (homeScrollbarDrag && event.pointerId === homeScrollbarDrag.id) {
      const { maxScroll, trackH, thumbH } = homeScrollbarMetrics;
      const travel = Math.max(1, trackH - thumbH);
      const deltaY = event.clientY - homeScrollbarDrag.startY;
      const nextScroll = clamp(homeScrollbarDrag.startScroll + (deltaY / travel) * maxScroll, 0, maxScroll);
      window.scrollTo(0, nextScroll);
      updateHomeScrollbar(true);
      return;
    }
    if (event.pointerType === "touch") return;
    const nearRightEdge = !bar.hidden && event.clientX >= (window.innerWidth - 24) && event.clientY >= 0 && event.clientY <= window.innerHeight;
    if (nearRightEdge !== homeScrollbarEdgeHover) {
      homeScrollbarEdgeHover = nearRightEdge;
      if (nearRightEdge) {
        clearTimeout(homeScrollbarFadeTimer);
        updateHomeScrollbar(true);
      } else {
        scheduleHomeScrollbarFade(520);
      }
    }
  }, { passive: true });

  const endThumbDrag = event => {
    if (!homeScrollbarDrag || event.pointerId !== homeScrollbarDrag.id) return;
    homeScrollbarDrag = null;
    bar.classList.remove("is-dragging");
    scheduleHomeScrollbarFade(650);
  };
  document.addEventListener("pointerup", endThumbDrag);
  document.addEventListener("pointercancel", endThumbDrag);

  track.addEventListener("pointerdown", event => {
    if (event.button !== 0 || event.target === thumb || homeScrollbarMetrics.maxScroll <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = track.getBoundingClientRect();
    const { maxScroll, trackH, thumbH } = homeScrollbarMetrics;
    const clickY = event.clientY - rect.top;
    const ratio = clamp((clickY - thumbH / 2) / Math.max(1, trackH - thumbH), 0, 1);
    window.scrollTo({ top: ratio * maxScroll, behavior: "smooth" });
    updateHomeScrollbar(true);
  });

  bar.addEventListener("pointerenter", () => {
    clearTimeout(homeScrollbarFadeTimer);
    if (!bar.hidden) bar.classList.add("is-visible");
  });
  bar.addEventListener("pointerleave", () => {
    if (!homeScrollbarDrag) scheduleHomeScrollbarFade(520);
  });

  window.addEventListener("scroll", () => {
    if (!$("home")?.hidden && !$("home")?.classList.contains("board-iris-exit")) {
      updateHomeScrollbar(true);
    }
  }, { passive: true });

  window.addEventListener("resize", () => updateHomeScrollbar(false));
  if (typeof ResizeObserver === "function" && $("home-library")) {
    new ResizeObserver(() => updateHomeScrollbar(false)).observe($("home-library"));
  }
}

const __webGateRequiresLockNow = (() => {
  try {
    const forceTest = new URLSearchParams(location.search).get("locktest") === "1";
    if (window.ShiyeDesktop || (location.protocol !== "https:" && !forceTest)) return false;
    if (!forceTest && localStorage.getItem("shiyebiji.webAccessUnlocked.v1") === "3664abd62335ab35c05b4964e0dc7c51e693c2ea3b51bdae88d902953c542e33") return false;
    return true;
  } catch {
    return false;
  }
})();

initHomeFloatingScrollbar();
if (!__webGateRequiresLockNow) renderHome();
playSplash();

function refreshHydratedMediaUI() {
  if (!window.MediaStore) return;
  document.querySelectorAll("img[data-media-ref]").forEach(img => {
    const ref = img.dataset.mediaRef;
    const resolved = window.MediaStore.resolveSync(ref);
    if (resolved && !window.MediaStore.isRef(resolved)) {
      img.src = resolved;
      delete img.dataset.mediaRef;
    }
  });
  if (active && !$("editor").hidden) {
    for (const note of active.notes || []) {
      if (!note.image || window.MediaStore.isRef(note.image)) continue;
      const safeSrc = window.MediaStore.renderableSrc(note.image);
      const article = $("notes")?.querySelector(`[data-note="${note.id}"]`);
      const img = article?.querySelector(".paper-note-image");
      if (img && img.src !== safeSrc) img.src = safeSrc;
    }
    if (typeof renderAssetDock === "function") renderAssetDock();
  }
  if (!$("assets-page").hidden && typeof renderAssetsPage === "function") renderAssetsPage();
}

if (window.MediaStore?.setHooks) {
  window.MediaStore.setHooks({
    onReady: () => {
      // Once IndexedDB is confirmed ready, ensure any raw images saved before openDb completed are migrated & slimmed
      const hasRaw = (state.boards || []).some(b => (b.notes || []).some(n => window.MediaStore.isDataImage(n?.image)))
        || (state.trash || []).some(b => (b.notes || []).some(n => window.MediaStore.isDataImage(n?.image)))
        || (state.assets || []).some(a => window.MediaStore.isDataImage(a?.image));
      if (hasRaw) save({ deferred: true, delay: 250 });
    },
    onFailed: () => {
      const hasImages = (state.boards || []).some(b => (b.notes || []).some(n => !!n?.image))
        || (state.trash || []).some(b => (b.notes || []).some(n => !!n?.image))
        || (state.assets || []).some(a => !!a?.image);
      if (hasImages) showToast("当前浏览器限制了离线大容量图片库，建议改用 Chrome / Edge 打开，或随时导出 JSON 备份。", "error");
    }
  });
}
if (window.MediaStore?.hydrateState) {
  (async () => {
    // Recover newer workspace snapshot from IndexedDB if localStorage previously overflowed
    if (window.MediaStore.loadWorkspaceBackup) {
      try {
        const idbJson = await window.MediaStore.loadWorkspaceBackup(storageKey);
        if (idbJson && typeof idbJson === "string") {
          const idbParsed = JSON.parse(idbJson, window.MediaStore.rehydrateReviver);
          const idbMax = Math.max(0, ...(idbParsed?.boards || []).map(b => Number(b?.updated) || 0));
          const curMax = Math.max(0, ...(state?.boards || []).map(b => Number(b?.updated) || 0));
          if (idbParsed && Array.isArray(idbParsed.boards) && idbMax > curMax) {
            state = normalizeWorkspaceState(idbParsed);
            renderHome();
            if (active) {
              const refreshed = state.boards.find(b => b.id === active.id);
              if (refreshed) { active = refreshed; renderEditor(); }
            }
            if (typeof showToast === "function") showToast("已自动从本机大容量缓存恢复最新文稿");
          }
        }
      } catch {}
    }
    const info = await window.MediaStore.hydrateState(state, () => refreshHydratedMediaUI());
    if (info?.foundLegacyRaw && window.MediaStore.isAvailable()) {
      // Automatically shrink legacy localStorage payload now that images are safely persisted in IndexedDB
      save({ deferred: true, delay: 200 });
    }
  })();
}

// =========================================================================
// Desktop-only features (Auto Local Folder Backup + Seamless Hot-Update)
// Completely dormant in browser / portable HTML / iVX modes.
// =========================================================================
let desktopBackupTimer = 0;
let desktopBackupPending = false;
let desktopBackupWriting = false;
let desktopInfoCache = null;
let lastBackupErrorToastAt = 0;

async function buildPortableBackupJson(pretty = false) {
  if (window.MediaStore?.hydrateState) {
    try { await window.MediaStore.hydrateState(state); } catch {}
  }
  const payload = { app: "paper-workspace", version: 1, exportedAt: new Date().toISOString(), data: state };
  return pretty ? JSON.stringify(payload, null, 2) : JSON.stringify(payload);
}

async function runDesktopAutoBackup(forceSnapshot = false) {
  const api = window.ShiyeDesktop;
  if (!api?.isDesktop || !api.writeAutoBackup) return null;
  if (!desktopInfoCache?.backupDir) return null;
  if (desktopBackupWriting) { desktopBackupPending = true; return null; }
  desktopBackupWriting = true;
  desktopBackupPending = false;
  try {
    const json = await buildPortableBackupJson(false);
    const res = await api.writeAutoBackup({ json, forceSnapshot });
    if (res?.ok) {
      desktopInfoCache = { ...desktopInfoCache, lastBackupAt: res.lastBackupAt, lastBackupError: "" };
      refreshDesktopSidebarBadge();
    } else if (res?.error) {
      desktopInfoCache = { ...desktopInfoCache, lastBackupError: res.error };
      refreshDesktopSidebarBadge();
      if (Date.now() - lastBackupErrorToastAt > 30000) {
        lastBackupErrorToastAt = Date.now();
        showToast(`自动本地备份失败：${res.error}（请检查备份文件夹或移动硬盘是否连接）`, "error");
      }
    }
    return res;
  } catch (err) {
    const msg = String(err?.message || err);
    desktopInfoCache = { ...desktopInfoCache, lastBackupError: msg };
    refreshDesktopSidebarBadge();
    return { ok: false, error: msg };
  } finally {
    desktopBackupWriting = false;
    if (desktopBackupPending) {
      desktopBackupPending = false;
      scheduleDesktopAutoBackup(2500);
    }
  }
}

function scheduleDesktopAutoBackup(delay = 6000) {
  if (!window.ShiyeDesktop?.isDesktop || !desktopInfoCache?.backupDir) return;
  desktopBackupPending = true;
  if (desktopBackupTimer) clearTimeout(desktopBackupTimer);
  desktopBackupTimer = setTimeout(() => {
    desktopBackupTimer = 0;
    runDesktopAutoBackup(false);
  }, delay);
}

async function flushDesktopAutoBackup() {
  if (!window.ShiyeDesktop?.isDesktop || !desktopInfoCache?.backupDir) return;
  if (desktopBackupTimer) { clearTimeout(desktopBackupTimer); desktopBackupTimer = 0; }
  if (desktopBackupPending) {
    desktopBackupPending = false;
    await runDesktopAutoBackup(false);
  }
}

async function flushAllBeforeExit(includeCloudSync = false) {
  try { finishInlinePaper(true, false); } catch {}
  try { finishTextEditing(); } catch {}
  try { save({ nonContent: true }); } catch {}
  try { if (active && boardDirtyFormal.has(active.id)) await window.BoardAutoBackup?.saveNow?.(active, "退出前自动备份"); } catch {}
  try { await window.MediaStore?.flushWrites?.(); } catch {}
  if (includeCloudSync) {
    try { await runDesktopAutoBackup(false); } catch {}
    try { await window.CloudSync?.flushAutoPush?.(); } catch {}
  }
}

function formatDesktopTime(ts) {
  if (!ts) return "尚未备份";
  try {
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch { return "刚刚"; }
}

let shellUpdateStateCache = null;
let activePrefsDesktopRefresh = null;

function compareSemverClient(a, b) {
  const pa = String(a || "0.0.0").replace(/^v/i, "").split("-")[0].split(".").map(n => Number(n) || 0);
  const pb = String(b || "0.0.0").replace(/^v/i, "").split("-")[0].split(".").map(n => Number(n) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  }
  return 0;
}

function normalizeShellUpdateForPlatform(shellUp, currentShellVer) {
  if (!shellUp || !shellUp.version) return null;
  const plat = window.ShiyeDesktop?.platform || "";
  const curVer = currentShellVer || desktopInfoCache?.shellVersion || "1.0.0";
  let effectiveVer = String(shellUp.version).replace(/^v/i, "");
  if (plat === "darwin" && (effectiveVer === "1.13.1" || effectiveVer === "1.13.2")) {
    effectiveVer = "1.12.1";
  }
  if (compareSemverClient(curVer, effectiveVer) >= 0) return null;
  return effectiveVer === shellUp.version ? shellUp : { ...shellUp, version: effectiveVer };
}

function formatBytesMB(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return "0 MB";
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatShellProgressText(st) {
  if (!st) return "";
  if (st.status === "verifying") return "下载完成，正在校验安装包完整性…";
  if (st.totalBytes > 0) {
    return `已下载 ${st.percent || 0}%（${formatBytesMB(st.receivedBytes)} / ${formatBytesMB(st.totalBytes)}），期间可继续写作`;
  }
  return `已下载 ${formatBytesMB(st.receivedBytes)}，期间可继续写作`;
}

function openExternalReleasePage(url = "https://github.com/YMY59693676/shiyebiji-releases/releases/latest") {
  const api = window.ShiyeDesktop;
  if (api?.openReleasePage) {
    api.openReleasePage().catch(() => window.open(url, "_blank", "noopener,noreferrer"));
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

async function startShellUpdateDownload(fallbackUrl) {
  const api = window.ShiyeDesktop;
  if (!api?.downloadShellUpdate) {
    openExternalReleasePage(fallbackUrl);
    return;
  }
  const res = await api.downloadShellUpdate();
  if (res?.state) {
    shellUpdateStateCache = res.state;
    syncShellUpdateWidgets(false);
  }
  if (res?.ok && res?.state?.status === "ready") {
    showToast(`新版客户端 v${res.state.version} 已下载并校验完成，点击“立即安装并重启”即可自动覆盖更新`);
  } else if (res && !res.ok && !res.canceled) {
    showToast(res.error || "安装包下载失败，可重试或打开发布页手动下载", "error");
  }
}

async function triggerShellUpdateInstall(btnEl) {
  const api = window.ShiyeDesktop;
  if (!api?.installShellUpdate) return;
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = "保存数据并安装中…";
  }
  await flushAllBeforeExit();
  const res = await api.installShellUpdate();
  if (res?.state) {
    shellUpdateStateCache = res.state;
    syncShellUpdateWidgets(false);
  }
  if (!res?.ok) {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = "立即安装并重启";
    }
    showToast(res?.error || "启动覆盖安装失败，可重试或手动下载", "error");
  } else if (res?.dryRun) {
    showToast("已完成下载、校验与覆盖安装演练");
  }
}

function syncShellUpdateWidgets(progressOnly = false) {
  const st = shellUpdateStateCache;
  const shellUp = desktopInfoCache?.shellUpdate;
  const banner = $("desktop-update-banner");
  if (progressOnly && st && (st.status === "downloading" || st.status === "verifying")) {
    const barFill = banner?.querySelector(".desktop-update-progress .speech-progress-fill");
    const barMeta = banner?.querySelector(".desktop-update-progress-meta");
    if (barFill) barFill.style.width = `${Math.max(2, Math.min(100, st.percent || 0))}%`;
    if (barMeta) barMeta.textContent = formatShellProgressText(st);
    const cardFill = document.querySelector("#shell-update-card-progress .speech-progress-fill");
    const cardMeta = document.querySelector("#shell-update-card-progress .desktop-update-progress-meta");
    if (cardFill) cardFill.style.width = `${Math.max(2, Math.min(100, st.percent || 0))}%`;
    if (cardMeta) cardMeta.textContent = formatShellProgressText(st);
    return;
  }
  if (shellUp?.version) {
    const shouldShow = (banner && !banner.hidden) || (st && st.status !== "idle");
    if (shouldShow) {
      showDesktopUpdateBanner({ status: shellUp.mandatory ? "shell-outdated" : "shell-upgrade", ...shellUp });
    }
  }
  if (typeof activePrefsDesktopRefresh === "function" && $("prefs-dialog")?.open) {
    activePrefsDesktopRefresh();
  }
}

function refreshDesktopSidebarBadge() {
  const btn = $("open-prefs-home");
  if (!btn) return;
  const activeDir = Boolean(desktopInfoCache?.backupDir);
  const hasErr = Boolean(desktopInfoCache?.lastBackupError);
  const hasShellUpgrade = Boolean(desktopInfoCache?.shellUpdate?.version);
  btn.classList.toggle("desktop-backup-btn", true);
  btn.classList.toggle("is-active", activeDir && !hasErr && !hasShellUpgrade);
  btn.classList.toggle("is-error", (activeDir && hasErr) || hasShellUpgrade);
  const shortcutHint = typeof formatShortcutCombo === "function" && typeof workspacePrefs !== "undefined"
    ? ` (${formatShortcutCombo(workspacePrefs.shortcuts?.["action.prefs"])})`
    : "";
  if (hasErr && activeDir) {
    btn.title = `偏好设置${shortcutHint}\n自动本地备份异常：${desktopInfoCache.lastBackupError}`;
  } else if (hasShellUpgrade) {
    btn.title = `偏好设置${shortcutHint}\n有新版桌面客户端 v${desktopInfoCache.shellUpdate.version} 可下载更新`;
  } else if (activeDir) {
    btn.title = `偏好设置与自动备份${shortcutHint}\n上次备份：${formatDesktopTime(desktopInfoCache.lastBackupAt)}`;
  } else {
    btn.title = `偏好设置、备份与快捷键${shortcutHint}`;
  }
}

function showDesktopUpdateBanner(info) {
  if (!info || !info.version) return;
  const isShell = info.status === "shell-outdated" || info.status === "shell-upgrade";
  if (info.status !== "ready" && !isShell) return;
  let banner = $("desktop-update-banner");
  if (!banner) {
    banner = make("div", "desktop-update-banner");
    banner.id = "desktop-update-banner";
    banner.setAttribute("role", "status");
    document.body.append(banner);
  }
  banner.replaceChildren();
  const textWrap = make("div", "desktop-update-text");
  const actions = make("div", "desktop-update-actions");
  if (isShell) {
    const api = window.ShiyeDesktop;
    const st = shellUpdateStateCache && (!shellUpdateStateCache.version || shellUpdateStateCache.version === info.version)
      ? shellUpdateStateCache
      : null;
    const canAuto = Boolean(api?.downloadShellUpdate) && info.canAutoInstall !== false;
    const targetTag = st?.targetLabel || info.targetLabel || "";

    if (st?.status === "downloading" || st?.status === "verifying") {
      textWrap.append(
        make("strong", "", `正在后台下载客户端 v${info.version}${targetTag ? `（${targetTag}）` : ""}`),
        make("span", "", "可继续正常写作，下载并校验完成后会提示你一键安装重启。")
      );
      const progWrap = make("div", "desktop-update-progress");
      const track = make("div", "speech-progress-track");
      const fill = make("div", "speech-progress-fill");
      fill.style.width = `${Math.max(2, Math.min(100, st.percent || 0))}%`;
      track.append(fill);
      progWrap.append(track, make("div", "desktop-update-progress-meta", formatShellProgressText(st)));
      textWrap.append(progWrap);
      actions.append(
        button("取消下载", () => api.cancelShellDownload?.()),
        button("收起", () => { banner.hidden = true; })
      );
    } else if (st?.status === "ready") {
      textWrap.append(
        make("strong", "", `新版客户端 v${info.version} 已下载就绪`),
        make("span", "", "已完成完整性校验；点击后会自动保存画布、关闭并覆盖安装，随后自动重启。")
      );
      const installBtn = button("立即安装并重启", () => triggerShellUpdateInstall(installBtn), "primary");
      const laterBtn = button("稍后", () => { banner.hidden = true; });
      actions.append(installBtn, laterBtn);
    } else if (st?.status === "installing") {
      textWrap.append(
        make("strong", "", `正在覆盖安装客户端 v${info.version}…`),
        make("span", "", "画布数据已保存，软件即将自动关闭并重新启动。")
      );
    } else if (st?.status === "error") {
      textWrap.append(
        make("strong", "", `客户端 v${info.version} 下载失败`),
        make("span", "", st.error || "网络连接异常，可重试或打开发布页手动下载。")
      );
      actions.append(
        button("重试下载", () => startShellUpdateDownload(info.url), "primary"),
        button("手动下载", () => openExternalReleasePage(info.url)),
        button("稍后", () => { banner.hidden = true; })
      );
    } else {
      textWrap.append(
        make("strong", "", `拾页笔记桌面端 v${info.version} 有新版安装包`),
        make("span", "", info.message || (canAuto
          ? `将自动后台下载对应安装包${targetTag ? `（${targetTag}）` : ""}，画布数据会自动保留。`
          : "包含底层外壳更新，下载覆盖安装即可保留全部画布数据。"))
      );
      const dlBtn = button(canAuto ? "后台下载更新" : "前往下载覆盖安装", () => {
        if (canAuto) startShellUpdateDownload(info.url);
        else openExternalReleasePage(info.url);
      }, "primary");
      const laterBtn = button("稍后", () => { banner.hidden = true; });
      actions.append(dlBtn, laterBtn);
    }
  } else {
    textWrap.append(
      make("strong", "", `拾页笔记 v${info.version} 已在后台就绪`),
      make("span", "", info.notes || "点“立即生效”无需重装，0.2 秒无缝更新。")
    );
    const applyBtn = button("立即生效", async () => {
      applyBtn.disabled = true;
      applyBtn.textContent = "保存并更新中…";
      await flushAllBeforeExit();
      await window.ShiyeDesktop.applyHotUpdate();
    }, "primary");
    const laterBtn = button("稍后", () => { banner.hidden = true; });
    actions.append(applyBtn, laterBtn);
  }
  banner.append(textWrap, actions);
  banner.hidden = false;
}

async function renderDesktopSettingsCardsInto(container, onRefresh, group = "all") {
  const api = window.ShiyeDesktop;
  if (!api?.isDesktop || !container) return;
  activePrefsDesktopRefresh = onRefresh || null;
  try {
    desktopInfoCache = await api.getInfo();
    if (desktopInfoCache?.shellUpdaterState) {
      shellUpdateStateCache = desktopInfoCache.shellUpdaterState;
    }
  } catch {}
  refreshDesktopSidebarBadge();
  const info = desktopInfoCache || {};
  container.replaceChildren();
  const wantSync = group === "all" || group === "sync";
  const wantExtras = group === "all" || group === "extras";

  // Card 0: Per-Board Cloud Folder Sync (OneDrive / iCloud / Baidu Netdisk)
  if (wantSync && api.sync && window.CloudSync) {
    const sc = window.CloudSync.getLastInspection();
    const sCfg = sc?.config || {};
    const syncCard = make("section", "desktop-settings-card");
    const syncHead = make("div", "desktop-settings-head");
    const pillLabel = !sCfg.enabled ? "未开启"
      : sc?.overallStatus === "conflict" ? "存在冲突"
      : sc?.overallStatus === "pending" ? "有更新/待同步"
      : sc?.overallStatus === "error" ? "目录未连接"
      : "已同步";
    syncHead.append(
      make("h3", "", "云盘双向同步（按画布独立同步）"),
      make("span", `desktop-status-pill ${sCfg.enabled && sc?.overallStatus === "synced" ? "is-on" : ""}`, pillLabel)
    );
    const syncDesc = make("p", "desktop-settings-meta", sCfg.enabled
      ? `当前已连接「${sCfg.providerName || "云盘"}」(${sCfg.cloudDir}) · 按 Ctrl+S 正式保存时比对上传，云盘更新手动确认拉取。`
      : "一键绑定 OneDrive / iCloud 云盘 / 百度网盘同步空间，自动创建云盘目录与本机中间对比目录，支持单画布独立同步与防冲突。");
    const syncActs = make("div", "desktop-settings-actions");
    syncActs.append(button(sCfg.enabled ? "打开云同步中心" : "一键配置云同步", () => {
      window.CloudSync.openDialog();
    }, "primary"));
    if (sCfg.enabled) {
      syncActs.append(
        button("打开云盘目录", () => api.sync.openDir("cloud")),
        button("打开本机对比目录", () => api.sync.openDir("local"))
      );
    }
    syncCard.append(syncHead, syncDesc, syncActs);
    container.append(syncCard);
  }

  // Card 1: Auto local folder backup
  const backupCard = make("section", "desktop-settings-card");
  const backupHead = make("div", "desktop-settings-head");
  backupHead.append(
    make("h3", "", "自动本地文件夹备份"),
    make("span", `desktop-status-pill ${info.backupDir ? "is-on" : ""}`, info.backupDir ? "已开启" : "未开启")
  );
  const backupPath = make("p", "desktop-settings-path", info.backupDir ? info.backupDir : "尚未选择文件夹 · 推荐选桌面、文档或 iCloud / OneDrive 同步目录");
  const backupMeta = make("p", "desktop-settings-meta", info.backupDir
    ? `上次备份：${formatDesktopTime(info.lastBackupAt)}（自动更新 拾页笔记-自动备份.json，并在 历史快照/ 保留最近 5 份快照）`
    : "开启后，每次编辑保存会自动写入完整可读 JSON（含透明 PNG 图片），换电脑或误删随时一键恢复。");
  if (info.lastBackupError) {
    backupCard.append(make("p", "desktop-settings-err", `最近一次备份提示：${info.lastBackupError}`));
  }
  const backupActions = make("div", "desktop-settings-actions");
  backupActions.append(button(info.backupDir ? "更换文件夹" : "选择备份文件夹", async () => {
    const picked = await api.chooseBackupDir();
    if (picked?.backupDir) {
      desktopInfoCache = picked;
      const res = await runDesktopAutoBackup(true);
      if (res?.ok) showToast("已开启自动备份，并完成首次备份");
      else if (res?.error) showToast(`备份失败：${res.error}`, "error");
      onRefresh?.();
    }
  }, "primary"));
  if (info.backupDir) {
    backupActions.append(
      button("立即备份", async () => {
        const res = await runDesktopAutoBackup(true);
        if (res?.ok) { showToast("已更新最新备份并保存一份历史快照"); onRefresh?.(); }
        else showToast(`备份失败：${res?.error || "请检查目录权限"}`, "error");
      }),
      button("打开文件夹", async () => {
        const res = await api.openBackupDir();
        if (res && !res.ok) showToast(res.error || "无法打开备份文件夹，请检查路径是否存在", "error");
      }),
      button("关闭备份", async () => {
        desktopInfoCache = await api.disableBackup();
        refreshDesktopSidebarBadge();
        showToast("已关闭自动文件夹备份");
        onRefresh?.();
      }, "danger")
    );
  }
  backupCard.append(backupHead, backupPath, backupMeta, backupActions);

  // Card 2: Seamless hot-update + Shell upgrade notice
  const updateCard = make("section", "desktop-settings-card");
  const updateHead = make("div", "desktop-settings-head");
  const verLabel = `v${info.webVersion || info.shellVersion || "1.1.0"}`;
  updateHead.append(
    make("h3", "", "版本与无缝热更新"),
    make("span", "desktop-status-pill is-on", `${verLabel}${info.activeSource === "hot" ? " · 已热更新" : ""}`)
  );
  const shellUp = normalizeShellUpdateForPlatform(info.shellUpdate, info.shellVersion);
  const st = shellUpdateStateCache && shellUp?.version && (!shellUpdateStateCache.version || shellUpdateStateCache.version === shellUp.version)
    ? shellUpdateStateCache
    : null;
  const canAutoShell = Boolean(api.downloadShellUpdate) && shellUp?.canAutoInstall !== false;
  const updateDesc = make("p", "desktop-settings-meta", info.pendingUpdate?.version
    ? `检测到界面新版本 v${info.pendingUpdate.version} 已下载就绪，点击下方按钮 0.2 秒生效。`
    : shellUp?.version
      ? st?.status === "ready"
        ? `新版客户端 v${shellUp.version} 已下载并校验完成；点击“立即安装并重启”将自动保存画布、覆盖安装并重新启动。`
        : st?.status === "downloading" || st?.status === "verifying"
          ? `正在后台下载新版客户端 v${shellUp.version}${shellUp.targetLabel ? `（${shellUp.targetLabel}）` : ""}，期间可正常写作。`
          : st?.status === "error"
            ? `客户端 v${shellUp.version} 下载失败：${st.error || "网络异常，可重试或打开发布页手动下载"}`
            : `当前外壳 v${info.shellVersion || "1.1.0"} · 检测到新版桌面客户端 v${shellUp.version}${shellUp.targetLabel ? `（${shellUp.targetLabel}）` : ""}，支持软件内后台下载并覆盖安装，画布数据会自动保留。`
      : `外壳版本 v${info.shellVersion || "1.1.0"} · 平时界面更新自动后台热更新（约 350 KB），仅外壳变动时支持软件内后台下载覆盖安装。`);
  let shellProgressBlock = null;
  if (shellUp?.version && (st?.status === "downloading" || st?.status === "verifying")) {
    shellProgressBlock = make("div", "desktop-update-progress");
    shellProgressBlock.id = "shell-update-card-progress";
    const track = make("div", "speech-progress-track");
    const fill = make("div", "speech-progress-fill");
    fill.style.width = `${Math.max(2, Math.min(100, st.percent || 0))}%`;
    track.append(fill);
    shellProgressBlock.append(track, make("div", "desktop-update-progress-meta", formatShellProgressText(st)));
  }
  const updateActions = make("div", "desktop-settings-actions");
  if (info.pendingUpdate?.version) {
    updateActions.append(button(`立即热更新到 v${info.pendingUpdate.version}`, async () => {
      await flushAllBeforeExit();
      await api.applyHotUpdate();
    }, "primary"));
  }
  if (shellUp?.version) {
    if (st?.status === "ready") {
      const installBtn = button(`立即安装并重启 v${shellUp.version}`, () => triggerShellUpdateInstall(installBtn), "primary");
      updateActions.append(installBtn);
    } else if (st?.status === "downloading" || st?.status === "verifying") {
      updateActions.append(button("取消下载", () => api.cancelShellDownload?.()));
    } else if (st?.status === "installing") {
      const busyBtn = button("正在覆盖安装并重启…", () => {}, "primary");
      busyBtn.disabled = true;
      updateActions.append(busyBtn);
    } else if (st?.status === "error") {
      updateActions.append(
        button(`重试下载 v${shellUp.version}`, () => startShellUpdateDownload(shellUp.url), "primary"),
        button("手动下载", () => openExternalReleasePage(shellUp.url))
      );
    } else {
      updateActions.append(button(
        canAutoShell ? `后台下载客户端 v${shellUp.version}` : `下载新版客户端 v${shellUp.version}`,
        () => {
          if (canAutoShell) startShellUpdateDownload(shellUp.url);
          else openExternalReleasePage(shellUp.url);
        },
        info.pendingUpdate?.version ? "" : "primary"
      ));
    }
  }
  const checkBtn = button("检查更新", async () => {
    checkBtn.disabled = true;
    checkBtn.textContent = "检查中…";
    try {
      const res = await api.checkForUpdates();
      if (res?.shellUpdaterState) shellUpdateStateCache = res.shellUpdaterState;
      if (res?.status === "ready") {
        showDesktopUpdateBanner(res);
        showToast(`新版本 v${res.version} 已就绪，可立即生效`);
        onRefresh?.();
      } else if (res?.status === "shell-outdated" || res?.status === "shell-upgrade") {
        const normShell = normalizeShellUpdateForPlatform({
          version: res.version,
          url: res.url,
          notes: res.notes,
          mandatory: res.status === "shell-outdated",
          targetLabel: res.targetLabel,
          canAutoInstall: res.canAutoInstall,
        }, info.shellVersion);
        if (normShell) {
          desktopInfoCache = { ...(desktopInfoCache || {}), shellUpdate: normShell };
          showDesktopUpdateBanner({ ...res, version: normShell.version });
          showToast(`检测到新版桌面客户端 v${normShell.version}，点击即可后台下载并覆盖安装`);
          onRefresh?.();
        } else {
          desktopInfoCache = { ...(desktopInfoCache || {}), shellUpdate: null };
          refreshDesktopSidebarBadge();
          showToast(`当前已是最新版本（v${res.currentVersion || info.webVersion}）`);
        }
      } else if (res?.status === "up-to-date") {
        showToast(`当前已是最新版本（v${res.currentVersion || info.webVersion}）`);
      } else {
        showToast(res?.message || "暂未连接到更新源，离线使用不受影响", "error");
      }
    } finally {
      checkBtn.disabled = false;
      checkBtn.textContent = "检查更新";
    }
  });
  updateActions.append(checkBtn);
  updateCard.append(updateHead, updateDesc);
  if (shellProgressBlock) updateCard.append(shellProgressBlock);
  updateCard.append(updateActions);

  if (wantSync) container.append(backupCard);
  if (wantExtras) container.append(updateCard);

  // Card 3: Offline Speech Recognition (SenseVoice-Small)
  if (wantExtras && api.speech) {
    let sp = null;
    try { sp = await api.speech.getStatus(); } catch {}
    if (sp) {
      const speechCard = make("section", "desktop-settings-card");
      const speechHead = make("div", "desktop-settings-head");
      speechHead.append(
        make("h3", "", "离线语音识别（SenseVoice-Small）"),
        make("span", `desktop-status-pill ${sp.installed ? "is-on" : ""}`, sp.installed ? `已就绪 · ${sp.installedMB} MB` : "未下载")
      );
      const speechDesc = make("p", "desktop-settings-meta", sp.installed
        ? "已安装本机离线模型，在画布顶部点击麦克风按钮即可断网说话转文字（自动加标点、支持中英混说）。"
        : "首次使用需下载约 228 MB 中文离线识别模型，下载后永久断网可用、0 费用、隐私不出电脑。");
      const speechActions = make("div", "desktop-settings-actions");
      if (sp.installed) {
        speechActions.append(button("删除模型释放空间", async () => {
          await api.speech.deleteModel();
          showToast("已删除离线语音模型");
          onRefresh?.();
        }, "danger"));
      } else {
        speechActions.append(button("下载离线语音模型", () => {
          $("dialog").close();
          window.VoiceTool?.openSpeechModelDialog?.(false);
        }, "primary"));
      }
      speechCard.append(speechHead, speechDesc, speechActions);
      container.append(speechCard);
    }
  }
}

function openDesktopSettingsDialog() {
  openPreferencesDialog("data");
}

function initDesktopFeatures() {
  const api = window.ShiyeDesktop;
  if (!api?.isDesktop) return;
  const platform = String(api.platform || "win32");
  document.documentElement.dataset.platform = platform;

  // Only enable frameless drag bar & floating window controls when the desktop shell itself is frameless.
  // Older v1.2.x shells with native window borders that receive web hot-updates will NOT get double borders!
  if (api.frameless === true) {
    document.documentElement.classList.add("is-desktop-frameless");

    if (!$("desktop-drag-bar")) {
      const dragBar = make("div", "desktop-drag-bar");
      dragBar.id = "desktop-drag-bar";
      dragBar.setAttribute("aria-hidden", "true");
      document.body.append(dragBar);
    }

    if (platform !== "darwin" && !$("desktop-window-controls")) {
      const bar = make("div", "desktop-window-controls");
      bar.id = "desktop-window-controls";
      bar.setAttribute("role", "group");
      bar.setAttribute("aria-label", "窗口控制");

      const minBtn = make("button", "desktop-win-btn");
      minBtn.type = "button"; minBtn.title = "最小化"; minBtn.setAttribute("aria-label", "最小化");
      minBtn.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3.5 8.5h9"/></svg>';
      minBtn.addEventListener("click", event => { event.stopPropagation(); api.windowMinimize?.(); });

      const maxBtn = make("button", "desktop-win-btn");
      maxBtn.type = "button"; maxBtn.title = "最大化"; maxBtn.setAttribute("aria-label", "最大化");
      const syncMaxIcon = isMax => {
        maxBtn.title = isMax ? "还原窗口" : "最大化";
        maxBtn.setAttribute("aria-label", maxBtn.title);
        maxBtn.innerHTML = isMax
          ? '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"><rect x="3" y="5" width="7.5" height="7.5" rx="1.2"/><path d="M5.5 5V3.7c0-.66.54-1.2 1.2-1.2h5.6c.66 0 1.2.54 1.2 1.2v5.6c0 .66-.54 1.2-1.2 1.2H11"/></svg>'
          : '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><rect x="3.5" y="3.5" width="9" height="9" rx="1.4"/></svg>';
      };
      syncMaxIcon(false);
      maxBtn.addEventListener("click", async event => {
        event.stopPropagation();
        const st = await api.windowToggleMaximize?.();
        if (st) syncMaxIcon(Boolean(st.maximized));
      });

      const closeBtn = make("button", "desktop-win-btn is-close");
      closeBtn.type = "button"; closeBtn.title = "关闭"; closeBtn.setAttribute("aria-label", "关闭");
      closeBtn.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
      closeBtn.addEventListener("click", event => { event.stopPropagation(); api.windowClose?.(); });

      bar.append(minBtn, maxBtn, closeBtn);
      document.body.append(bar);

      api.windowGetState?.().then(st => { if (st) syncMaxIcon(Boolean(st.maximized)); }).catch(() => {});
      api.onWindowState?.(st => { if (st) syncMaxIcon(Boolean(st.maximized)); });
    } else if (platform === "darwin") {
      const syncMacFs = st => document.documentElement.classList.toggle("is-mac-fullscreen", Boolean(st?.fullScreen));
      api.windowGetState?.().then(syncMacFs).catch(() => {});
      api.onWindowState?.(syncMacFs);
    }
  }

  // Graceful flush or unsaved-save confirmation before closing window
  api.onBeforeClose?.(async () => {
    try { finishInlinePaper(true, false); } catch {}
    try { finishTextEditing(); } catch {}
    if (!$("export-page")?.hidden && exportAiReview) {
      api.notifyCloseCancel?.();
      guardPendingExportAiReview();
      return;
    }
    if (!$("export-page")?.hidden && exportState?.dirtyText && !exportState?.savedLocalOnly && getModifiedExportItems().length > 0) {
      api.notifyCloseCancel?.();
      openExportSaveDialog({
        leaving: true,
        onDone: async () => {
          if (typeof hasUnsavedFormalChanges === "function" && hasUnsavedFormalChanges()) {
            confirmUnsavedBeforeLeave("close", async () => {
              try { await flushAllBeforeExit(false); } finally { api.notifyCloseReady?.(); }
            });
          } else {
            try { await flushAllBeforeExit(false); } finally { api.notifyCloseReady?.(); }
          }
        },
      });
      return;
    }
    if (typeof hasUnsavedFormalChanges === "function" && hasUnsavedFormalChanges()) {
      api.notifyCloseCancel?.();
      confirmUnsavedBeforeLeave("close", async () => {
        try { await flushAllBeforeExit(false); } finally { api.notifyCloseReady?.(); }
      });
      return;
    }
    try { await flushAllBeforeExit(false); } finally { api.notifyCloseReady?.(); }
  });

  // macOS native menu shortcuts -> route cleanly to inputs OR canvas
  api.onMenuAction?.(action => {
    const inEditable = Boolean(document.activeElement?.closest?.("input, textarea, select, [contenteditable]"));
    if (action === "save") {
      if (active && !$("editor").hidden && typeof formalSaveBoard === "function") {
        formalSaveBoard(active);
      } else if (active && !$("export-page").hidden) {
        closeExportPopovers();
        if (!guardPendingExportAiReview()) openExportSaveDialog();
      }
      return;
    }
    if (action === "copy") {
      if (inEditable || hasVisibleTextSelection()) {
        if (api.nativeCopy) api.nativeCopy();
        else document.execCommand("copy");
      } else if (active && !$("editor").hidden && !$("dialog").open && typeof copySelectedPapers === "function" && copySelectedPapers()) {
        return;
      } else {
        if (api.nativeCopy) api.nativeCopy();
        else document.execCommand("copy");
      }
      return;
    }
    if (action === "paste-fallback") {
      if (inEditable || !active || $("editor").hidden || $("dialog").open) return;
      const firedAt = Date.now();
      setTimeout(() => {
        if (typeof lastNativePasteAt === "number" && lastNativePasteAt >= firedAt - 120) return;
        if (!active || $("editor").hidden || $("dialog").open) return;
        if (typeof pasteCopiedPapers === "function") pasteCopiedPapers();
      }, 45);
      return;
    }
    if (action === "undo") {
      if (inEditable) document.execCommand("undo");
      else if (active && !$("editor").hidden && typeof undoCanvas === "function") undoCanvas(false);
    } else if (action === "redo") {
      if (inEditable) document.execCommand("redo");
      else if (active && !$("editor").hidden && typeof undoCanvas === "function") undoCanvas(true);
    } else if (action === "selectAll") {
      if (inEditable) document.execCommand("selectAll");
      else if (active && !$("editor").hidden) { window.PaperControls?.selectAll?.(); window.PaperBraces?.selectAll?.(true); }
    } else if (action === "fitCanvas" && active && !$("editor").hidden && typeof centerCanvas === "function") {
      centerCanvas();
    } else if (action === "zoomIn" && active && !$("editor").hidden && typeof zoomCanvas === "function") {
      zoomCanvas(active.camera.scale * 1.25);
    } else if (action === "zoomOut" && active && !$("editor").hidden && typeof zoomCanvas === "function") {
      zoomCanvas(active.camera.scale / 1.25);
    }
  });

  // Attach subtle backup/update status dot directly onto the Preferences gear button (no separate folder button!)
  const prefsBtn = $("open-prefs-home");
  if (prefsBtn && !prefsBtn.querySelector(".desktop-backup-dot")) {
    prefsBtn.classList.add("desktop-backup-btn");
    const dot = make("span", "desktop-backup-dot");
    dot.setAttribute("aria-hidden", "true");
    prefsBtn.append(dot);
  }
  api.getInfo?.().then(info => {
    if (info?.shellUpdate) {
      info = { ...info, shellUpdate: normalizeShellUpdateForPlatform(info.shellUpdate, info.shellVersion) };
    }
    desktopInfoCache = info;
    if (info?.shellUpdaterState) shellUpdateStateCache = info.shellUpdaterState;
    refreshDesktopSidebarBadge();
    if (info?.pendingUpdate?.version) {
      showDesktopUpdateBanner({ status: "ready", ...info.pendingUpdate });
    } else if (info?.shellUpdate?.version) {
      showDesktopUpdateBanner({ status: info.shellUpdate.mandatory ? "shell-outdated" : "shell-upgrade", ...info.shellUpdate });
    }
  }).catch(() => {});
  api.onUpdateStatus?.(info => {
    if (info?.shellUpdaterState) shellUpdateStateCache = info.shellUpdaterState;
    if (info?.status === "ready") {
      desktopInfoCache = { ...(desktopInfoCache || {}), pendingUpdate: info };
      showDesktopUpdateBanner(info);
    } else if (info?.status === "shell-outdated" || info?.status === "shell-upgrade") {
      const normShell = normalizeShellUpdateForPlatform({
        version: info.version,
        url: info.url,
        notes: info.notes,
        mandatory: info.status === "shell-outdated",
        targetLabel: info.targetLabel,
        canAutoInstall: info.canAutoInstall,
      }, desktopInfoCache?.shellVersion);
      desktopInfoCache = { ...(desktopInfoCache || {}), shellUpdate: normShell };
      refreshDesktopSidebarBadge();
      if (normShell) showDesktopUpdateBanner({ ...info, version: normShell.version });
    }
  });
  api.onShellUpdateState?.(nextState => {
    const prevStatus = shellUpdateStateCache?.status;
    shellUpdateStateCache = nextState;
    const isProgressTick = (prevStatus === "downloading" || prevStatus === "verifying")
      && (nextState?.status === "downloading" || nextState?.status === "verifying")
      && prevStatus === nextState?.status;
    syncShellUpdateWidgets(isProgressTick);
  });
}
initDesktopFeatures();

// =========================================================================
// Mature-App UX Helpers: Inline Board Rename, Canvas Search (Ctrl/Cmd+F),
// Shortcuts Cheat Sheet (?), and Platform Modifier Labels (⌘ on macOS)
// =========================================================================
let canvasSearchMatches = [];
let canvasSearchIdx = -1;

function clearCanvasSearchHighlights() {
  document.querySelectorAll("#notes .paper-note.is-search-match, #notes .paper-note.is-search-active").forEach(el => {
    el.classList.remove("is-search-match", "is-search-active");
  });
}

function focusCanvasSearchMatch(index) {
  if (!canvasSearchMatches.length) return;
  canvasSearchIdx = ((index % canvasSearchMatches.length) + canvasSearchMatches.length) % canvasSearchMatches.length;
  $("canvas-search-count").textContent = `${canvasSearchIdx + 1}/${canvasSearchMatches.length}`;
  document.querySelectorAll("#notes .paper-note.is-search-active").forEach(el => el.classList.remove("is-search-active"));
  const hit = canvasSearchMatches[canvasSearchIdx];
  if (hit.kind === "note") {
    const note = active?.notes?.find(n => n.id === hit.id);
    if (note) {
      focusPaper(note);
      window.PaperControls?.select(note.id);
      const esc = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(note.id) : note.id;
      $("notes")?.querySelector(`[data-note="${esc}"]`)?.classList.add("is-search-active");
    }
  } else if (hit.kind === "group") {
    window.PaperGroups?.focusGroup?.(hit.id);
  }
}

function runCanvasSearch(jumpFirst = true) {
  clearCanvasSearchHighlights();
  canvasSearchMatches = [];
  canvasSearchIdx = -1;
  const input = $("canvas-search-input");
  const countEl = $("canvas-search-count");
  if (!active || !input || !countEl) return;
  const q = input.value.trim().toLowerCase();
  if (!q) { countEl.textContent = "0/0"; return; }
  const notesRoot = $("notes");
  for (const n of active.notes || []) {
    const hay = `${n.paperTitle || ""}\n${n.title || ""}\n${typeof paperText === "function" ? paperText(n) : (n.body || "")}`.toLowerCase();
    if (hay.includes(q)) {
      canvasSearchMatches.push({ kind: "note", id: n.id });
      const esc = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(n.id) : n.id;
      notesRoot?.querySelector(`[data-note="${esc}"]`)?.classList.add("is-search-match");
    }
  }
  for (const g of active.groups || []) {
    if (String(g.title || "").toLowerCase().includes(q)) {
      canvasSearchMatches.push({ kind: "group", id: g.id });
    }
  }
  if (!canvasSearchMatches.length) {
    countEl.textContent = "0/0";
    return;
  }
  if (jumpFirst) focusCanvasSearchMatch(0);
  else countEl.textContent = `1/${canvasSearchMatches.length}`;
}

function openCanvasSearch() {
  if (!active || $("editor").hidden) return;
  const bar = $("canvas-search-bar");
  const input = $("canvas-search-input");
  if (!bar || !input) return;
  bar.hidden = false;
  input.focus({ preventScroll: true });
  input.select();
  if (input.value.trim()) runCanvasSearch(false);
}

function closeCanvasSearch(restoreFocus = true) {
  const bar = $("canvas-search-bar");
  if (!bar || bar.hidden) return;
  bar.hidden = true;
  clearCanvasSearchHighlights();
  canvasSearchMatches = [];
  canvasSearchIdx = -1;
  if (restoreFocus && active && !$("editor").hidden) $("viewport")?.focus({ preventScroll: true });
}

function openShortcutsDialog() {
  const isMac = (window.ShiyeDesktop?.platform === "darwin") || /mac/i.test(navigator.platform || "");
  const M = isMac ? "⌘" : "Ctrl";
  const A = isMac ? "⌥" : "Alt";
  const fmt = id => window.WorkspacePrefs?.formatAction?.(id) || "未设置";
  const bmMod = (window.WorkspacePrefs?.get?.("bookmarkSaveMod") || "mod") === "alt" ? A : M;
  const groups = [
    ["画布与书签导航", [
      ["空格 + 拖动", "平移画布"],
      [`${M} + 滚轮`, "以鼠标为中心缩放"],
      [fmt("action.fit"), "居中适配全画布"],
      [fmt("action.search"), "画布内搜索定位纸片/分组"],
      [`${bmMod} + 1~9`, "保存当前视野到书签 1~9"],
      ["1~9", "平滑跳转至对应书签视野"],
      [fmt("action.prefs"), "打开偏好设置与快捷键"],
      [fmt("action.shortcuts"), "打开/查看快捷键速查"],
    ]],
    ["工具切换", [
      [fmt("tool.select"), "选择 / 套索工具"],
      [fmt("tool.text"), "文字输入工具"],
      [fmt("tool.pen"), "自由书写笔"],
      [fmt("tool.brace"), "画布大括号工具"],
      [fmt("tool.eraser"), "橡皮擦"],
    ]],
    ["纸片与连线", [
      ["双击纸片", "进入编辑（回车 / Esc 保存退出）"],
      ["Shift + 回车", "纸片内换行"],
      [fmt("action.group"), "将选中纸片一键打组"],
      [`${M} + C / V`, "复制并按鼠标位置粘贴（含连线）"],
      [`${M} + D / ${A} + 拖`, "创建副本（继承源连线）"],
      ["拖纸片到连线上", "插入纸片并将连线一分为二"],
      ["拉线至空白处", "弹窗一键新建并连接纸片"],
    ]],
    ["多选与排版对齐", [
      ["Shift + 点击 / 圈选", "加选或取消选纸片与大括号"],
      [`${M} + A`, "全选纸片与大括号"],
      ["方向键 / Shift+方向键", `微调 ${window.WorkspacePrefs?.get?.("nudgeStep") || 8}px / ${(window.WorkspacePrefs?.get?.("nudgeStep") || 8) * 4}px`],
      [`${fmt("align.left")} / ${fmt("align.right")}`, "左对齐 / 右对齐"],
      [`${fmt("align.centerX")} / ${fmt("align.centerY")}`, "水平居中 / 垂直居中"],
      [`${fmt("align.top")} / ${fmt("align.bottom")}`, "顶对齐 / 底对齐"],
      [`${fmt("align.distX")} / ${fmt("align.distY")}`, "水平 / 垂直等距分布（≥3 张）"],
      [`${M} + Z / Shift+Z`, "撤销 / 重做"],
    ]],
  ];
  const wrap = make("div", "prefs-shell");
  const grid = make("div", "shortcuts-grid");
  for (const [title, rows] of groups) {
    const sec = make("section", "shortcuts-group");
    sec.append(make("h3", "", title));
    const ul = make("ul", "shortcuts-list");
    for (const [key, desc] of rows) {
      const li = make("li");
      li.append(make("span", "", desc), make("kbd", "", key));
      ul.append(li);
    }
    sec.append(ul);
    grid.append(sec);
  }
  const footer = make("div", "shortcuts-dialog-footer");
  footer.append(button("自定义快捷键与偏好设置…", () => {
    window.WorkspacePrefs?.openDialog?.("shortcuts");
  }, "primary"));
  wrap.append(grid, footer);
  showDialog("快捷键与画布手势速查", wrap);
}

// =========================================================================
// Preferences System (General + Customizable Shortcuts + Data & Backup)
// =========================================================================
const PREFS_STORAGE_KEY = "shiyebiji.prefs.v1";
const DEFAULT_SHORTCUTS = {
  "tool.select": "KeyV",
  "tool.text": "KeyT",
  "tool.pen": "KeyP",
  "tool.brace": "KeyB",
  "tool.eraser": "KeyE",
  "action.save": "Mod+KeyS",
  "action.group": "KeyC",
  "action.search": "Mod+KeyF",
  "action.fit": "Mod+Digit0",
  "action.prefs": "Mod+Comma",
  "action.shortcuts": "Shift+Slash",
  "align.left": "Alt+KeyA",
  "align.right": "Alt+KeyD",
  "align.centerX": "Alt+KeyH",
  "align.top": "Alt+KeyW",
  "align.bottom": "Alt+KeyS",
  "align.centerY": "Alt+KeyV",
  "align.distX": "Alt+Shift+KeyH",
  "align.distY": "Alt+Shift+KeyV",
};
const SHORTCUT_CATALOG = [
  { group: "工具切换", items: [
    { id: "tool.select", label: "选择 / 套索工具" },
    { id: "tool.text", label: "文字工具" },
    { id: "tool.pen", label: "自由书写笔" },
    { id: "tool.brace", label: "大括号工具" },
    { id: "tool.eraser", label: "橡皮擦工具" },
  ]},
  { group: "画布常用操作", items: [
    { id: "action.save", label: "正式保存并同步云盘" },
    { id: "action.group", label: "选中纸片一键打组" },
    { id: "action.search", label: "画布内搜索" },
    { id: "action.fit", label: "居中适配全画布" },
    { id: "action.prefs", label: "打开偏好设置" },
    { id: "action.shortcuts", label: "打开快捷键速查" },
  ]},
  { group: "多选对齐与分布", items: [
    { id: "align.left", label: "左对齐" },
    { id: "align.right", label: "右对齐" },
    { id: "align.centerX", label: "水平居中对齐" },
    { id: "align.top", label: "顶对齐" },
    { id: "align.bottom", label: "底对齐" },
    { id: "align.centerY", label: "垂直居中对齐" },
    { id: "align.distX", label: "水平等距分布" },
    { id: "align.distY", label: "垂直等距分布" },
  ]},
];
const DEFAULT_PREFS = {
  uiScale: 1,
  draftFontSize: 16,
  irisSpeed: "standard",
  defaultPaper: -1,
  escBehavior: "save",
  nudgeStep: 8,
  lassoThreshold: 0.6,
  showMinimap: true,
  bookmarksEnabled: true,
  bookmarkSaveMod: "mod",
  shortcuts: { ...DEFAULT_SHORTCUTS },
};

function loadWorkspacePrefs() {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_PREFS);
    const parsed = JSON.parse(raw);
    const next = structuredClone(DEFAULT_PREFS);
    if ([0.9, 1, 1.12, 1.25].includes(Number(parsed?.uiScale))) next.uiScale = Number(parsed.uiScale);
    if (Number.isFinite(Number(parsed?.draftFontSize)) && Number(parsed.draftFontSize) >= 12 && Number(parsed.draftFontSize) <= 24) {
      next.draftFontSize = Math.round(Number(parsed.draftFontSize));
    }
    if (["standard", "fast", "off"].includes(parsed?.irisSpeed)) next.irisSpeed = parsed.irisSpeed;
    if (Number.isInteger(parsed?.defaultPaper) && parsed.defaultPaper >= -1 && parsed.defaultPaper < papers.length) next.defaultPaper = parsed.defaultPaper;
    if (["save", "cancel"].includes(parsed?.escBehavior)) next.escBehavior = parsed.escBehavior;
    if ([4, 8, 16].includes(Number(parsed?.nudgeStep))) next.nudgeStep = Number(parsed.nudgeStep);
    if ([0.4, 0.5, 0.6, 0.75].includes(Number(parsed?.lassoThreshold))) next.lassoThreshold = Number(parsed.lassoThreshold);
    if (typeof parsed?.showMinimap === "boolean") next.showMinimap = parsed.showMinimap;
    if (typeof parsed?.bookmarksEnabled === "boolean") next.bookmarksEnabled = parsed.bookmarksEnabled;
    if (["mod", "alt"].includes(parsed?.bookmarkSaveMod)) next.bookmarkSaveMod = parsed.bookmarkSaveMod;
    if (parsed?.shortcuts && typeof parsed.shortcuts === "object") {
      for (const id of Object.keys(DEFAULT_SHORTCUTS)) {
        if (typeof parsed.shortcuts[id] === "string") next.shortcuts[id] = parsed.shortcuts[id];
      }
    }
    return next;
  } catch {
    return structuredClone(DEFAULT_PREFS);
  }
}

let workspacePrefs = loadWorkspacePrefs();

function applyUiScale() {
  const scale = [0.9, 1, 1.12, 1.25].includes(Number(workspacePrefs.uiScale)) ? Number(workspacePrefs.uiScale) : 1;
  const draftSize = clamp(Math.round(Number(workspacePrefs.draftFontSize) || 16), 12, 24);
  document.documentElement.style.setProperty("--ui-scale", String(scale));
  document.documentElement.style.setProperty("--draft-font-size", `${draftSize}px`);
  document.documentElement.dataset.uiScale = String(scale);
  if (active && !$("editor")?.hidden) {
    if (drawerOpen && $("drawer")) $("workspace")?.style.setProperty("--manuscript-inset", `${$("drawer").offsetWidth}px`);
    window.AgentPanel?.layout?.();
  }
}
applyUiScale();

function saveWorkspacePrefs() {
  try { localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(workspacePrefs)); } catch {}
  applyUiScale();
  syncDynamicShortcutTooltips();
  window.CanvasMap?.render?.();
  window.CanvasBookmarks?.renderPopover?.();
}

function isMacPlatform() {
  return (window.ShiyeDesktop?.platform === "darwin") || /mac/i.test(navigator.platform || "");
}

function formatCodeName(code) {
  if (!code) return "";
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  const map = {
    Comma: ",", Period: ".", Slash: "/", Backslash: "\\", Semicolon: ";", Quote: "'",
    BracketLeft: "[", BracketRight: "]", Minus: "-", Equal: "=", Backquote: "`",
    Space: "Space", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→",
  };
  return map[code] || code;
}

function formatShortcutCombo(combo) {
  if (!combo) return "未设置";
  if (combo === "Shift+Slash") return "?";
  const mac = isMacPlatform();
  const parts = combo.split("+").filter(Boolean);
  const out = parts.map(part => {
    if (part === "Mod") return mac ? "⌘" : "Ctrl";
    if (part === "Alt") return mac ? "⌥" : "Alt";
    if (part === "Shift") return mac ? "⇧" : "Shift";
    return formatCodeName(part);
  });
  return out.join(" + ");
}

function eventToShortcutCombo(event) {
  if (!event || event.isComposing || event.keyCode === 229) return null;
  const code = String(event.code || "");
  if (!code) return null;
  if (/^(Control|Shift|Alt|Meta)(Left|Right)?$/.test(code) || code === "CapsLock" || code === "NumLock" || code === "OSLeft" || code === "OSRight") return null;
  if (code === "Escape") return null;
  const mod = event.ctrlKey || event.metaKey;
  if (!mod && !event.altKey && ["Tab", "Enter", "Backspace", "Delete", "Space"].includes(code)) return null;
  const parts = [];
  if (mod) parts.push("Mod");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  parts.push(code);
  return parts.join("+");
}

function matchesShortcutEvent(event, id) {
  const combo = workspacePrefs.shortcuts?.[id];
  if (!combo) return false;
  if (id === "action.shortcuts" && combo === "Shift+Slash") {
    const mod = event.ctrlKey || event.metaKey;
    if ((!mod && !event.altKey && event.key === "?") || (mod && !event.altKey && event.code === "Slash")) return true;
  }
  const actual = eventToShortcutCombo(event);
  return actual === combo;
}

function syncDynamicShortcutTooltips() {
  const isMac = isMacPlatform();
  const M = isMac ? "⌘" : "Ctrl";
  const A = isMac ? "⌥" : "Alt";
  const toolTips = [
    ['[data-tool="select"]', `选择 ${formatShortcutCombo(workspacePrefs.shortcuts["tool.select"])} · 圈住纸片多选，圈住文字成片`],
    ['[data-tool="text"]', `文字 ${formatShortcutCombo(workspacePrefs.shortcuts["tool.text"])}`],
    ['[data-tool="pen"]', `书写 ${formatShortcutCombo(workspacePrefs.shortcuts["tool.pen"])}`],
    ['[data-tool="brace"]', `大括号 ${formatShortcutCombo(workspacePrefs.shortcuts["tool.brace"])} · 自由拖拽画概括大括号`],
    ['[data-tool="eraser"]', `橡皮擦 ${formatShortcutCombo(workspacePrefs.shortcuts["tool.eraser"])} · 擦除笔迹`],
  ];
  for (const [sel, title] of toolTips) {
    const el = document.querySelector(`.canvas-tools ${sel}`);
    if (el) el.title = title;
  }
  const prefsBtn = $("open-prefs-home");
  if (prefsBtn) {
    if (window.ShiyeDesktop?.isDesktop) refreshDesktopSidebarBadge();
    else prefsBtn.title = `偏好设置与快捷键 (${formatShortcutCombo(workspacePrefs.shortcuts["action.prefs"])})`;
  }
  const fitBtn = $("fit-canvas");
  if (fitBtn) fitBtn.title = `将内容居中显示 (${formatShortcutCombo(workspacePrefs.shortcuts["action.fit"])})`;
  const helpBtn = $("shortcuts-help");
  if (helpBtn) helpBtn.title = `快捷键速查 (${formatShortcutCombo(workspacePrefs.shortcuts["action.shortcuts"])})`;
  const bmBtn = $("bookmarks-toggle");
  if (bmBtn) {
    const saveMod = workspacePrefs.bookmarkSaveMod === "alt" ? A : M;
    bmBtn.title = `画布书签 1~9（${saveMod}+数字保存，按数字键跳转）`;
  }
}

let activeShortcutRecorderCleanup = null;
function stopActiveShortcutRecorder() {
  if (activeShortcutRecorderCleanup) {
    const fn = activeShortcutRecorderCleanup;
    activeShortcutRecorderCleanup = null;
    fn();
  }
}

function openPreferencesDialog(initialTab = "appearance") {
  stopActiveShortcutRecorder();
  const tabAlias = { general: "appearance", data: "sync" };
  const resolvedInit = tabAlias[initialTab] || initialTab;
  const tabDefs = [
    ["appearance", "外观与界面", "palette"],
    ["canvas", "画布与交互", "sliders-horizontal"],
    ["ai", "AI 与模型", "agent-spark"],
    ["shortcuts", "快捷键", "type"],
    ["sync", "同步与备份", "cloud-check"],
    ["extras", "语音与更新", "mic"],
  ];
  let currentTab = tabDefs.some(([id]) => id === resolvedInit) ? resolvedInit : "appearance";

  const shell = make("div", "prefs-shell prefs-sidebar-layout");
  const tabsBar = make("nav", "prefs-sidebar-nav");
  tabsBar.setAttribute("role", "tablist");
  tabsBar.setAttribute("aria-label", "偏好设置分类");
  const rightCol = make("div", "prefs-right-col");
  const pane = make("div", "prefs-pane");
  const footer = make("div", "prefs-footer");
  rightCol.append(pane, footer);

  const renderTab = () => {
    stopActiveShortcutRecorder();
    tabsBar.replaceChildren();
    for (const [tabId, label, glyph] of tabDefs) {
      const btn = make("button", "prefs-nav-btn");
      btn.type = "button";
      btn.setAttribute("role", "tab");
      btn.dataset.prefsTab = tabId;
      btn.setAttribute("aria-selected", String(currentTab === tabId));
      btn.append(icon(glyph), make("span", "", label));
      btn.addEventListener("click", () => { currentTab = tabId; renderTab(); });
      tabsBar.append(btn);
    }
    pane.replaceChildren();
    footer.replaceChildren();

    if (currentTab === "appearance") {
      const secUi = make("section", "prefs-section");
      secUi.append(make("h3", "", "界面显示"));

      const uiScaleRow = make("div", "prefs-row");
      const uiScaleText = make("div", "prefs-row-text");
      uiScaleText.append(
        make("span", "prefs-row-label", "软件界面字体大小"),
        make("span", "prefs-row-desc", "仅缩放首页、侧边栏、面板与弹窗等界面文字，画布内纸片仍保持各自创建时的字号")
      );
      const uiScaleSelect = make("select", "prefs-select");
      uiScaleSelect.dataset.prefKey = "uiScale";
      for (const [val, txt] of [[0.9, "紧凑 · 90%"], [1, "标准 · 100%（默认）"], [1.12, "舒适 · 112%"], [1.25, "大号 · 125%"]]) {
        const opt = make("option", "", txt);
        opt.value = String(val);
        opt.selected = Number(workspacePrefs.uiScale || 1) === val;
        uiScaleSelect.append(opt);
      }
      uiScaleSelect.addEventListener("change", () => {
        workspacePrefs.uiScale = Number(uiScaleSelect.value);
        saveWorkspacePrefs();
        showToast("已调整界面字体大小（画布纸片字号不变）");
      });
      uiScaleRow.append(uiScaleText, uiScaleSelect);

      const irisRow = make("div", "prefs-row");
      const irisText = make("div", "prefs-row-text");
      irisText.append(
        make("span", "prefs-row-label", "进入画布圆形遮罩速度"),
        make("span", "prefs-row-desc", "控制从首页点开画布时圆形展开过渡的节奏")
      );
      const irisSelect = make("select", "prefs-select");
      irisSelect.dataset.prefKey = "irisSpeed";
      for (const [val, txt] of [["standard", "标准 · 780ms（推荐）"], ["fast", "轻快 · 450ms"], ["off", "关闭过渡动效"]]) {
        const opt = make("option", "", txt);
        opt.value = val;
        opt.selected = workspacePrefs.irisSpeed === val;
        irisSelect.append(opt);
      }
      irisSelect.addEventListener("change", () => {
        workspacePrefs.irisSpeed = irisSelect.value;
        saveWorkspacePrefs();
        showToast("已更新画布过渡速度");
      });
      irisRow.append(irisText, irisSelect);

      const mapRow = make("div", "prefs-row");
      const mapText = make("div", "prefs-row-text");
      mapText.append(
        make("span", "prefs-row-label", "显示右下角画布小地图"),
        make("span", "prefs-row-desc", "隐藏后可释放更多画布可视区域")
      );
      const mapLabel = make("label", "prefs-toggle");
      const mapCheck = make("input");
      mapCheck.type = "checkbox";
      mapCheck.dataset.prefKey = "showMinimap";
      mapCheck.checked = workspacePrefs.showMinimap !== false;
      mapCheck.addEventListener("change", () => {
        workspacePrefs.showMinimap = mapCheck.checked;
        mapLabel.lastChild.textContent = mapCheck.checked ? "已开启" : "已隐藏";
        saveWorkspacePrefs();
      });
      mapLabel.append(mapCheck, document.createTextNode(mapCheck.checked ? "已开启" : "已隐藏"));
      mapRow.append(mapText, mapLabel);

      const draftSizeRow = make("div", "prefs-row");
      const draftSizeText = make("div", "prefs-row-text");
      draftSizeText.append(
        make("span", "prefs-row-label", "文稿栏独立字号"),
        make("span", "prefs-row-desc", "控制左侧文稿抽屉内的段落字号，不再受画布纸片字号大小影响")
      );
      const draftSizeSelect = make("select", "prefs-select");
      draftSizeSelect.dataset.prefKey = "draftFontSize";
      for (const [val, txt] of [[13, "紧凑 · 13px"], [14, "小号 · 14px"], [16, "标准 · 16px（默认）"], [18, "舒适 · 18px"], [20, "大号 · 20px"], [22, "特大 · 22px"]]) {
        const opt = make("option", "", txt);
        opt.value = String(val);
        opt.selected = (Number(workspacePrefs.draftFontSize) || 16) === val;
        draftSizeSelect.append(opt);
      }
      draftSizeSelect.addEventListener("change", () => {
        setDraftFontSize(Number(draftSizeSelect.value));
        showToast(`已调整文稿栏字号为 ${workspacePrefs.draftFontSize}px`);
      });
      draftSizeRow.append(draftSizeText, draftSizeSelect);

      secUi.append(uiScaleRow, draftSizeRow, irisRow, mapRow);

      const secPaper = make("section", "prefs-section");
      secPaper.append(make("h3", "", "纸面与自定义色板"));

      const paperRow = make("div", "prefs-row");
      const paperText = make("div", "prefs-row-text");
      paperText.append(
        make("span", "prefs-row-label", "新建画布默认纸质"),
        make("span", "prefs-row-desc", "可指定 7 款浅色纸面之一，或沿用上次使用的纸质")
      );
      const paperSelect = make("select", "prefs-select");
      paperSelect.dataset.prefKey = "defaultPaper";
      const followOpt = make("option", "", "沿用上次纸质");
      followOpt.value = "-1";
      followOpt.selected = workspacePrefs.defaultPaper === -1;
      paperSelect.append(followOpt);
      papers.forEach((name, idx) => {
        const opt = make("option", "", name);
        opt.value = String(idx);
        opt.selected = workspacePrefs.defaultPaper === idx;
        paperSelect.append(opt);
      });
      paperSelect.addEventListener("change", () => {
        workspacePrefs.defaultPaper = Number(paperSelect.value);
        saveWorkspacePrefs();
        showToast("已更新新建画布默认纸质");
      });
      paperRow.append(paperText, paperSelect);

      const paletteRow = make("div", "prefs-row");
      const paletteText = make("div", "prefs-row-text");
      paletteText.append(
        make("span", "prefs-row-label", "全局纸色色板（7 色）"),
        make("span", "prefs-row-desc", "在画布右上角「外观」中可用色盘覆盖任意色块，此处可随时恢复默认 7 款浅色")
      );
      const paletteCtrl = make("div", "prefs-palette-ctrl");
      const swatchPreview = make("div", "prefs-palette-dots");
      const curPalette = window.PaperAppearance?.getPalette?.() || [];
      for (const [hex, label] of curPalette) {
        const dot = make("span", "prefs-palette-dot");
        dot.style.background = hex;
        dot.title = `${label} (${hex})`;
        swatchPreview.append(dot);
      }
      paletteCtrl.append(swatchPreview, button("恢复默认", () => {
        window.PaperAppearance?.resetPalette?.();
        renderTab();
        showToast("已恢复默认 7 款浅色纸色板");
      }));
      paletteRow.append(paletteText, paletteCtrl);

      secPaper.append(paperRow, paletteRow);
      pane.append(secUi, secPaper);
      footer.append(
        make("span", "prefs-footer-hint", "所有外观偏好即时生效并保存在本机"),
        button("完成", () => $("dialog").close(), "primary")
      );
    } else if (currentTab === "canvas") {
      const secEdit = make("section", "prefs-section");
      secEdit.append(make("h3", "", "编辑、微调与圈选"));

      const escRow = make("div", "prefs-row");
      const escText = make("div", "prefs-row-text");
      escText.append(
        make("span", "prefs-row-label", "编辑纸片时按 Esc"),
        make("span", "prefs-row-desc", "默认保存退出以防误丢文字，也可改为放弃本次改动")
      );
      const escSelect = make("select", "prefs-select");
      escSelect.dataset.prefKey = "escBehavior";
      for (const [val, txt] of [["save", "保存并退出（推荐）"], ["cancel", "放弃本次修改"]]) {
        const opt = make("option", "", txt);
        opt.value = val;
        opt.selected = workspacePrefs.escBehavior === val;
        escSelect.append(opt);
      }
      escSelect.addEventListener("change", () => {
        workspacePrefs.escBehavior = escSelect.value;
        saveWorkspacePrefs();
      });
      escRow.append(escText, escSelect);

      const nudgeRow = make("div", "prefs-row");
      const nudgeText = make("div", "prefs-row-text");
      nudgeText.append(
        make("span", "prefs-row-label", "方向键微调步长"),
        make("span", "prefs-row-desc", "按住 Shift + 方向键为普通步长的 4 倍")
      );
      const nudgeSelect = make("select", "prefs-select");
      nudgeSelect.dataset.prefKey = "nudgeStep";
      for (const step of [4, 8, 16]) {
        const opt = make("option", "", `${step} px（Shift: ${step * 4} px）`);
        opt.value = String(step);
        opt.selected = workspacePrefs.nudgeStep === step;
        nudgeSelect.append(opt);
      }
      nudgeSelect.addEventListener("change", () => {
        workspacePrefs.nudgeStep = Number(nudgeSelect.value);
        saveWorkspacePrefs();
      });
      nudgeRow.append(nudgeText, nudgeSelect);

      const lassoRow = make("div", "prefs-row");
      const lassoText = make("div", "prefs-row-text");
      lassoText.append(
        make("span", "prefs-row-label", "套索 / 框选命中面积阈值"),
        make("span", "prefs-row-desc", "纸片被选区覆盖超过该比例即可选中")
      );
      const lassoSelect = make("select", "prefs-select");
      lassoSelect.dataset.prefKey = "lassoThreshold";
      for (const [val, txt] of [[0.4, "40%（更宽松）"], [0.5, "50%（适中）"], [0.6, "60%（默认）"], [0.75, "75%（更精准）"]]) {
        const opt = make("option", "", txt);
        opt.value = String(val);
        opt.selected = workspacePrefs.lassoThreshold === val;
        lassoSelect.append(opt);
      }
      lassoSelect.addEventListener("change", () => {
        workspacePrefs.lassoThreshold = Number(lassoSelect.value);
        saveWorkspacePrefs();
      });
      lassoRow.append(lassoText, lassoSelect);

      secEdit.append(escRow, nudgeRow, lassoRow);

      const secBm = make("section", "prefs-section");
      secBm.append(make("h3", "", "画布书签（1~9）"));

      const bmEnableRow = make("div", "prefs-row");
      const bmEnableText = make("div", "prefs-row-text");
      bmEnableText.append(
        make("span", "prefs-row-label", "启用数字键 1~9 跳转书签"),
        make("span", "prefs-row-desc", "未处于文字输入状态时，按数字 1~9 平滑切至保存的视野")
      );
      const bmLabel = make("label", "prefs-toggle");
      const bmCheck = make("input");
      bmCheck.type = "checkbox";
      bmCheck.dataset.prefKey = "bookmarksEnabled";
      bmCheck.checked = workspacePrefs.bookmarksEnabled !== false;
      bmCheck.addEventListener("change", () => {
        workspacePrefs.bookmarksEnabled = bmCheck.checked;
        bmLabel.lastChild.textContent = bmCheck.checked ? "已开启" : "已关闭";
        saveWorkspacePrefs();
      });
      bmLabel.append(bmCheck, document.createTextNode(bmCheck.checked ? "已开启" : "已关闭"));
      bmEnableRow.append(bmEnableText, bmLabel);

      const bmModRow = make("div", "prefs-row");
      const bmModText = make("div", "prefs-row-text");
      bmModText.append(
        make("span", "prefs-row-label", "保存书签组合键"),
        make("span", "prefs-row-desc", "在画布中按该组合键 + 数字 1~9 记录当前视角")
      );
      const bmModSelect = make("select", "prefs-select");
      bmModSelect.dataset.prefKey = "bookmarkSaveMod";
      const M = isMacPlatform() ? "⌘" : "Ctrl";
      const A = isMacPlatform() ? "⌥" : "Alt";
      for (const [val, txt] of [["mod", `${M} + 1~9（默认）`], ["alt", `${A} + 1~9`]]) {
        const opt = make("option", "", txt);
        opt.value = val;
        opt.selected = workspacePrefs.bookmarkSaveMod === val;
        bmModSelect.append(opt);
      }
      bmModSelect.addEventListener("change", () => {
        workspacePrefs.bookmarkSaveMod = bmModSelect.value;
        saveWorkspacePrefs();
      });
      bmModRow.append(bmModText, bmModSelect);

      secBm.append(bmEnableRow, bmModRow);
      pane.append(secEdit, secBm);
      footer.append(
        make("span", "prefs-footer-hint", "交互参数修改后即时生效"),
        button("完成", () => $("dialog").close(), "primary")
      );
    } else if (currentTab === "shortcuts") {
      for (const cat of SHORTCUT_CATALOG) {
        const sec = make("section", "prefs-section");
        sec.append(make("h3", "", cat.group));
        for (const item of cat.items) {
          const row = make("div", "prefs-shortcut-row");
          row.append(make("span", "prefs-shortcut-name", item.label));
          const ctrl = make("div", "prefs-shortcut-ctrl");
          const curCombo = workspacePrefs.shortcuts[item.id] || "";
          const keyBtn = button(formatShortcutCombo(curCombo), null, "prefs-key-btn");
          keyBtn.dataset.shortcutId = item.id;
          keyBtn.title = "点击后按下新快捷键（按 Esc 取消）";
          const resetBtn = button("恢复", () => {
            workspacePrefs.shortcuts[item.id] = DEFAULT_SHORTCUTS[item.id];
            saveWorkspacePrefs();
            renderTab();
            showToast(`已恢复「${item.label}」默认快捷键`);
          }, "prefs-key-reset");
          resetBtn.disabled = curCombo === DEFAULT_SHORTCUTS[item.id];

          keyBtn.addEventListener("click", () => {
            const wasRecording = keyBtn.classList.contains("is-recording");
            stopActiveShortcutRecorder();
            if (wasRecording) return;
            keyBtn.classList.add("is-recording");
            keyBtn.textContent = "请按下按键…";
            const onCapture = event => {
              event.preventDefault();
              event.stopImmediatePropagation();
              if (event.key === "Escape") {
                stopActiveShortcutRecorder();
                return;
              }
              const nextCombo = eventToShortcutCombo(event);
              if (!nextCombo) return;
              let conflictLabel = "";
              for (const c of SHORTCUT_CATALOG) {
                for (const other of c.items) {
                  if (other.id !== item.id && workspacePrefs.shortcuts[other.id] === nextCombo) {
                    workspacePrefs.shortcuts[other.id] = "";
                    conflictLabel = other.label;
                  }
                }
              }
              workspacePrefs.shortcuts[item.id] = nextCombo;
              stopActiveShortcutRecorder();
              saveWorkspacePrefs();
              renderTab();
              if (conflictLabel) {
                showToast(`已将「${item.label}」设为 ${formatShortcutCombo(nextCombo)}（原「${conflictLabel}」已清空以防冲突）`);
              } else {
                showToast(`已将「${item.label}」设为 ${formatShortcutCombo(nextCombo)}`);
              }
            };
            document.addEventListener("keydown", onCapture, true);
            activeShortcutRecorderCleanup = () => {
              document.removeEventListener("keydown", onCapture, true);
              keyBtn.classList.remove("is-recording");
              keyBtn.textContent = formatShortcutCombo(workspacePrefs.shortcuts[item.id] || "");
            };
          });
          ctrl.append(keyBtn, resetBtn);
          row.append(ctrl);
          sec.append(row);
        }
        pane.append(sec);
      }
      footer.append(
        button("全部恢复默认快捷键", () => {
          workspacePrefs.shortcuts = { ...DEFAULT_SHORTCUTS };
          saveWorkspacePrefs();
          renderTab();
          showToast("已恢复全部默认快捷键");
        }),
        button("完成", () => $("dialog").close(), "primary")
      );
    } else if (currentTab === "sync") {
      if (window.GitHubSync?.renderSettingsCardInto) {
        const ghHost = make("div", "desktop-settings-wrap");
        ghHost.id = "prefs-github-sync-host";
        pane.append(ghHost);
        window.GitHubSync.renderSettingsCardInto(ghHost, () => {
          if ($("dialog").open && currentTab === "sync") renderTab();
        });
      }
      if (window.ShiyeDesktop?.isDesktop) {
        const deskHost = make("div", "desktop-settings-wrap");
        deskHost.id = "prefs-desktop-sync-host";
        deskHost.append(make("p", "prefs-row-desc", "正在读取本地网盘同步与备份状态…"));
        pane.append(deskHost);
        renderDesktopSettingsCardsInto(deskHost, () => {
          if ($("dialog").open && currentTab === "sync") renderTab();
        }, "sync");
      }

      const secBackup = make("section", "prefs-section");
      secBackup.append(make("h3", "", "手动导出与导入整个工程"));
      const rowExp = make("div", "prefs-row");
      const textExp = make("div", "prefs-row-text");
      textExp.append(
        make("span", "prefs-row-label", "整个工程 JSON 备份与恢复"),
        make("span", "prefs-row-desc", `当前共有 ${state.boards.length} 个画布、${(state.assets || []).length} 项创作资产；单个画布的导入导出请在主页画布卡片「···」菜单中操作`)
      );
      const actExp = make("div", "desktop-settings-actions");
      actExp.append(
        button("导出整个工程", () => exportWorkspaceBackup(), "primary"),
        button("导入整个工程", () => {
          $("dialog").close();
          const inp = $("backup-file");
          if (inp) { inp.value = ""; inp.click(); }
        })
      );
      rowExp.append(textExp, actExp);
      secBackup.append(rowExp);

      pane.append(secBackup);
      footer.append(
        make("span", "prefs-footer-hint", "画布自动保存最近 3 份本地保底备份，按 Ctrl+S 正式保存同步"),
        button("完成", () => $("dialog").close(), "primary")
      );
    } else if (currentTab === "extras") {
      if (window.ShiyeDesktop?.isDesktop) {
        const deskHost = make("div", "desktop-settings-wrap");
        deskHost.id = "prefs-desktop-extras-host";
        deskHost.append(make("p", "prefs-row-desc", "正在读取离线语音与版本状态…"));
        pane.append(deskHost);
        renderDesktopSettingsCardsInto(deskHost, () => {
          if ($("dialog").open && currentTab === "extras") renderTab();
        }, "extras");
      } else {
        const webNote = make("section", "prefs-section");
        webNote.append(
          make("h3", "", "关于网页版与桌面版"),
          make("p", "prefs-row-desc", "离线语音识别（SenseVoice-Small）与一键云盘同步、无缝热更新为桌面客户端专属能力；当前网页版所有画布数据均安全保存在本机浏览器中。")
        );
        pane.append(webNote);
      }

      const secReset = make("section", "prefs-section");
      secReset.append(make("h3", "", "维护与重置"));
      const rowReset = make("div", "prefs-row");
      const textReset = make("div", "prefs-row-text");
      textReset.append(
        make("span", "prefs-row-label", "恢复全部默认偏好与快捷键"),
        make("span", "prefs-row-desc", "仅重置本设置面板的选项与快捷键，不会影响任何画布、回收站与资产数据")
      );
      rowReset.append(textReset, button("恢复默认", () => {
        workspacePrefs = structuredClone(DEFAULT_PREFS);
        saveWorkspacePrefs();
        renderTab();
        showToast("已恢复全部默认偏好设置");
      }, "danger"));
      secReset.append(rowReset);

      pane.append(secReset);
      footer.append(
        make("span", "prefs-footer-hint", "拾页笔记 · 浅色纸面非线性写作工具"),
        button("完成", () => $("dialog").close(), "primary")
      );
    }

    if (currentTab === "ai") {
      const api = window.AgentPanel;
      const st = api?.getConfigStatus?.("agent") || {};
      const models = api?.getModelPresets?.() || [];
      const efforts = api?.getEffortPresets?.() || [];

      const secKey = make("section", "prefs-section");
      secKey.append(
        make("h3", "", "DeepSeek 接口与密钥"),
        make("p", "prefs-row-desc", st.live
          ? `已连接 DeepSeek · Key 仅保存在本机，绝不写入画布文件或同步备份包`
          : "尚未配置 Key · 粘贴 DeepSeek API Key 后，画布右侧「写作助手」与导出页「✦ AI 修改」同步开启")
      );

      const keyRow = make("div", "prefs-row");
      const keyWrap = make("div", "agent-key-row");
      keyWrap.style.width = "100%";
      const keyInp = make("input", "prefs-select");
      keyInp.id = "prefs-ai-key-input";
      keyInp.type = "password";
      keyInp.autocomplete = "off";
      keyInp.spellcheck = false;
      keyInp.style.flex = "1";
      keyInp.placeholder = st.hasUserKey
        ? `已保存密钥（${st.userKeyMasked || "sk-••••"} · 留空保持不变，粘贴新 Key 覆盖）`
        : "粘贴 DeepSeek API Key（sk-...）";
      keyInp.value = "";
      const eyeBtn = button("显示", () => {
        const show = keyInp.type === "password";
        keyInp.type = show ? "text" : "password";
        eyeBtn.textContent = show ? "隐藏" : "显示";
      });
      keyWrap.append(keyInp, eyeBtn);
      keyRow.append(keyWrap);

      const testMsg = make("div", "agent-settings-test");
      testMsg.hidden = true;

      const keyBtnsRow = make("div", "prefs-row");
      const keyBtns = make("div", "agent-settings-actions");
      const saveKeyBtn = button("保存密钥", () => {
        const k = keyInp.value.trim();
        if (!k && st.hasUserKey) {
          showToast("当前本机密钥保持不变");
          return;
        }
        api?.saveApiConfig?.({ userKey: k });
        if (k) api?.refreshRemoteModels?.({ apiKey: k }).catch(() => {});
        renderTab();
        showToast(k ? "DeepSeek API Key 已保存并全局同步" : "已清空本机 API Key");
      }, "primary");
      const testConnBtn = button("测试连接", async () => {
        testConnBtn.disabled = true;
        testMsg.hidden = false;
        testMsg.className = "agent-settings-test";
        testMsg.textContent = "正在连接 DeepSeek 测试…";
        try {
          const typed = keyInp.value.trim();
          const res = await api.testConnection({ apiKey: typed || undefined });
          testMsg.className = "agent-settings-test is-ok";
          testMsg.textContent = `连接成功（${res.ms}ms · ${res.usedModel} · 推理 ${res.effort.toUpperCase()}）：${res.reply}`;
        } catch (err) {
          testMsg.className = "agent-settings-test is-error";
          testMsg.textContent = err?.message || "连接失败，请检查网络或 Key";
        } finally {
          testConnBtn.disabled = false;
        }
      });
      const refreshModelsBtn = button("刷新官方模型列表", async () => {
        const k = keyInp.value.trim();
        if (!k && !st.hasUserKey) { showToast("请先粘贴并保存 DeepSeek Key"); return; }
        refreshModelsBtn.disabled = true;
        try {
          const ids = await api.refreshRemoteModels({ apiKey: k || undefined });
          renderTab();
          showToast(ids.length ? `已同步 ${ids.length} 个官方可用模型` : "当前已是最新模型列表");
        } catch {
          showToast("刷新失败，请检查 Key 或网络");
        } finally {
          refreshModelsBtn.disabled = false;
        }
      });
      keyBtns.append(saveKeyBtn, testConnBtn, refreshModelsBtn);
      if (st.hasUserKey) {
        keyBtns.append(button("清除本地 Key", () => {
          api?.saveApiConfig?.({ userKey: "" });
          renderTab();
          showToast("已清除本机保存的 API Key");
        }));
      }
      keyBtnsRow.append(keyBtns);
      secKey.append(keyRow, keyBtnsRow, testMsg);

      const makeModelOptions = (sel, currentVal) => {
        for (const m of models) {
          const opt = make("option", "", m.badge ? `${m.name} [${m.badge}]` : m.name);
          opt.value = m.id;
          opt.selected = m.id === currentVal;
          sel.append(opt);
        }
      };
      const makeEffortOptions = (sel, currentVal) => {
        for (const ef of efforts) {
          const opt = make("option", "", `${ef.label} · ${ef.cn}`);
          opt.value = ef.id;
          opt.selected = ef.id === currentVal;
          sel.append(opt);
        }
      };

      const secScenes = make("section", "prefs-section");
      secScenes.append(
        make("h3", "", "模型与推理等级（两处独立记忆）"),
        make("p", "prefs-row-desc", "写作助手与导出页改稿各自独立记住上次选择的模型与推理等级，也可在各自输入框旁直接点胶囊切换")
      );

      // Scene 1: Agent
      const agentRow = make("div", "prefs-row");
      const agentText = make("div", "prefs-row-text");
      agentText.append(
        make("span", "prefs-row-label", "画布右侧「写作助手」"),
        make("span", "prefs-row-desc", "推荐 DeepSeek-V4.1-Flash [1214] + High 深度推理")
      );
      const agentCtrls = make("div", "agent-key-row");
      const agentModelSel = make("select", "prefs-select");
      agentModelSel.id = "prefs-agent-model";
      makeModelOptions(agentModelSel, st.agentModel);
      const agentEffortSel = make("select", "prefs-select");
      agentEffortSel.id = "prefs-agent-effort";
      makeEffortOptions(agentEffortSel, st.agentEffort);
      agentEffortSel.disabled = !api?.modelSupportsEffort?.(st.agentModel);
      agentModelSel.addEventListener("change", () => {
        api?.saveApiConfig?.({ model: agentModelSel.value });
        agentEffortSel.disabled = !api?.modelSupportsEffort?.(agentModelSel.value);
      });
      agentEffortSel.addEventListener("change", () => {
        api?.saveApiConfig?.({ agentEffort: agentEffortSel.value });
      });
      agentCtrls.append(agentModelSel, agentEffortSel);
      agentRow.append(agentText, agentCtrls);

      // Scene 2: Export AI
      const expRow = make("div", "prefs-row");
      const expText = make("div", "prefs-row-text");
      expText.append(
        make("span", "prefs-row-label", "导出页「✦ AI 修改」"),
        make("span", "prefs-row-desc", "推荐 DeepSeek-V4.1-Flash [1214] + Low 轻量推理，更快生成联动修改高亮")
      );
      const expCtrls = make("div", "agent-key-row");
      const expModelSel = make("select", "prefs-select");
      expModelSel.id = "prefs-export-model";
      makeModelOptions(expModelSel, st.exportModel);
      const expEffortSel = make("select", "prefs-select");
      expEffortSel.id = "prefs-export-effort";
      makeEffortOptions(expEffortSel, st.exportEffort);
      expEffortSel.disabled = !api?.modelSupportsEffort?.(st.exportModel);
      expModelSel.addEventListener("change", () => {
        api?.saveApiConfig?.({ exportModel: expModelSel.value });
        expEffortSel.disabled = !api?.modelSupportsEffort?.(expModelSel.value);
      });
      expEffortSel.addEventListener("change", () => {
        api?.saveApiConfig?.({ exportEffort: expEffortSel.value });
      });
      expCtrls.append(expModelSel, expEffortSel);
      expRow.append(expText, expCtrls);

      secScenes.append(agentRow, expRow);
      pane.append(secKey, secScenes);
      footer.append(
        make("span", "prefs-footer-hint", "所有模型切换立即同步生效 · 密钥仅存于本机"),
        button("完成", () => $("dialog").close(), "primary")
      );
    }
  };

  renderTab();
  shell.append(tabsBar, rightCol);
  showDialog("偏好设置", shell);
  $("dialog").classList.add("prefs-dialog");
  $("dialog").addEventListener("close", stopActiveShortcutRecorder, { once: true });
}

window.WorkspacePrefs = {
  get: key => workspacePrefs[key],
  set: (key, value) => { workspacePrefs[key] = value; saveWorkspacePrefs(); },
  getAll: () => structuredClone(workspacePrefs),
  getShortcut: id => workspacePrefs.shortcuts?.[id] || "",
  setShortcut: (id, combo) => {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_SHORTCUTS, id)) return;
    workspacePrefs.shortcuts[id] = String(combo || "");
    saveWorkspacePrefs();
  },
  resetAll: () => { workspacePrefs = structuredClone(DEFAULT_PREFS); saveWorkspacePrefs(); },
  formatCombo: formatShortcutCombo,
  formatAction: id => formatShortcutCombo(workspacePrefs.shortcuts?.[id] || ""),
  eventToCombo: eventToShortcutCombo,
  matchesShortcut: matchesShortcutEvent,
  openDialog: openPreferencesDialog,
};

// =========================================================================
// Canvas Bookmarks 1~9 (Save / Smooth Jump / Rename / Popover UI)
// =========================================================================
function ensureBoardBookmarks(board = active) {
  if (!board) return {};
  if (!board.bookmarks || typeof board.bookmarks !== "object") board.bookmarks = {};
  return board.bookmarks;
}

function suggestBookmarkLabel(slot) {
  if (!active) return `书签 ${slot}`;
  const vp = $("viewport");
  if (!vp || typeof worldPoint !== "function") return `书签 ${slot}`;
  const rect = vp.getBoundingClientRect();
  const insets = typeof canvasInsets === "function" ? canvasInsets() : { left: 0, right: 0 };
  const center = worldPoint(rect.left + insets.left + (rect.width - insets.left - insets.right) / 2, rect.top + rect.height / 2);
  // Check containing group first
  for (const g of active.groups || []) {
    if (center.x >= g.x && center.x <= g.x + (g.w || 240) && center.y >= g.y && center.y <= g.y + (g.h || 160)) {
      const title = String(g.title || "").trim();
      if (title) return title.slice(0, 16);
    }
  }
  // Otherwise nearest visible note within reasonable range
  let best = null, bestDist = 520;
  for (const n of active.notes || []) {
    const cx = n.x + (n.width || 240) / 2;
    const cy = n.y + ((n._renderedHeight || n.contentHeight || 120) / 2);
    const d = Math.hypot(cx - center.x, cy - center.y);
    if (d < bestDist) {
      const label = String(n.paperTitle || n.title || "").trim();
      if (label && label !== "未命名纸片") { bestDist = d; best = label; }
    }
  }
  return best ? best.slice(0, 16) : `书签 ${slot}`;
}

function syncBookmarkButtonState() {
  const btn = $("bookmarks-toggle");
  if (!btn) return;
  const count = active ? Object.keys(ensureBoardBookmarks(active)).length : 0;
  btn.classList.toggle("has-bookmarks", count > 0);
}

function closeBookmarksPopover() {
  const pop = $("bookmarks-popover");
  if (pop) pop.hidden = true;
  $("bookmarks-toggle")?.setAttribute("aria-expanded", "false");
}

function saveCanvasBookmark(slot) {
  if (!active || $("editor").hidden) return false;
  const key = String(slot);
  if (!/^[1-9]$/.test(key)) return false;
  const map = ensureBoardBookmarks(active);
  const existing = map[key];
  const isCustomLabel = existing?.label && existing.label !== `书签 ${key}`;
  const label = isCustomLabel ? existing.label : suggestBookmarkLabel(key);
  map[key] = {
    x: Math.round(active.camera.x * 100) / 100,
    y: Math.round(active.camera.y * 100) / 100,
    scale: Math.round(active.camera.scale * 1000) / 1000,
    label,
  };
  save();
  syncBookmarkButtonState();
  renderBookmarksPopover();
  showToast(existing ? `已更新书签 ${key} · ${label}` : `已保存书签 ${key} · ${label}`);
  return true;
}

function jumpToCanvasBookmark(slot) {
  if (!active || $("editor").hidden) return false;
  const key = String(slot);
  if (!/^[1-9]$/.test(key)) return false;
  const map = ensureBoardBookmarks(active);
  const bm = map[key];
  if (!bm) {
    const M = isMacPlatform() ? "⌘" : "Ctrl";
    const A = isMacPlatform() ? "⌥" : "Alt";
    const modLabel = workspacePrefs.bookmarkSaveMod === "alt" ? A : M;
    showToast(`书签 ${key} 尚未设置（按 ${modLabel}+${key} 保存当前视野）`);
    return false;
  }
  if (window.CanvasCamera?.animateTo) window.CanvasCamera.animateTo(bm, 300);
  else {
    active.camera = { x: bm.x, y: bm.y, scale: bm.scale };
    applyCamera(true);
  }
  closeBookmarksPopover();
  showToast(`已跳转至书签 ${key} · ${bm.label}`);
  return true;
}

function deleteCanvasBookmark(slot) {
  if (!active) return;
  const key = String(slot);
  const map = ensureBoardBookmarks(active);
  if (!map[key]) return;
  const label = map[key].label;
  delete map[key];
  save();
  syncBookmarkButtonState();
  renderBookmarksPopover();
  showToast(`已清除书签 ${key} · ${label}`);
}

function renameCanvasBookmark(slot, nextLabel) {
  if (!active) return;
  const key = String(slot);
  const map = ensureBoardBookmarks(active);
  if (!map[key]) return;
  const clean = String(nextLabel || "").trim().slice(0, 24) || `书签 ${key}`;
  map[key].label = clean;
  save();
  renderBookmarksPopover();
}

function renderBookmarksPopover() {
  const pop = $("bookmarks-popover");
  if (!pop || !active) return;
  const map = ensureBoardBookmarks(active);
  const M = isMacPlatform() ? "⌘" : "Ctrl";
  const A = isMacPlatform() ? "⌥" : "Alt";
  const modLabel = workspacePrefs.bookmarkSaveMod === "alt" ? A : M;

  pop.replaceChildren();
  const head = make("div", "bookmarks-head");
  head.append(make("strong", "", "画布书签 1~9"), make("span", "", `${modLabel}+数字保存 · 数字跳转`));
  const ul = make("ul", "bookmarks-list");

  for (let i = 1; i <= 9; i++) {
    const key = String(i);
    const bm = map[key];
    const li = make("li", `bookmark-row ${bm ? "is-saved" : ""}`);
    li.dataset.bookmarkSlot = key;
    li.append(make("span", "bookmark-key", key));

    const mainBtn = make("button", "bookmark-main");
    mainBtn.type = "button";
    if (bm) {
      mainBtn.textContent = `${bm.label}（${Math.round(bm.scale * 100)}%）`;
      mainBtn.title = `点击跳转至书签 ${key}（或按键盘 ${key}）`;
      mainBtn.addEventListener("click", () => jumpToCanvasBookmark(key));
    } else {
      mainBtn.textContent = "未设置 · 点击保存当前视野";
      mainBtn.title = `保存当前视野到书签 ${key}（${modLabel}+${key}）`;
      mainBtn.addEventListener("click", () => saveCanvasBookmark(key));
    }
    li.append(mainBtn);

    if (bm) {
      const acts = make("div", "bookmark-actions");
      const updateBtn = button("↻", () => saveCanvasBookmark(key), "bookmark-act-btn");
      updateBtn.title = "更新为当前视野";
      updateBtn.setAttribute("aria-label", `更新书签 ${key} 为当前视野`);
      const renameBtn = button("✎", () => {
        const input = make("input");
        input.type = "text";
        input.value = bm.label;
        input.maxLength = 24;
        input.className = "prefs-select";
        input.style.cssText = "flex:1 1 auto;min-width:0;min-height:26px;height:26px;padding:2px 6px;font-size:12px;";
        mainBtn.replaceWith(input);
        input.focus();
        input.select();
        let done = false;
        const finish = commit => {
          if (done) return;
          done = true;
          if (commit) renameCanvasBookmark(key, input.value);
          else renderBookmarksPopover();
        };
        input.addEventListener("keydown", ev => {
          ev.stopPropagation();
          if (ev.key === "Enter") { ev.preventDefault(); finish(true); }
          else if (ev.key === "Escape") { ev.preventDefault(); finish(false); }
        });
        input.addEventListener("blur", () => finish(true));
      }, "bookmark-act-btn");
      renameBtn.title = "重命名书签";
      renameBtn.setAttribute("aria-label", `重命名书签 ${key}`);
      const delBtn = button("×", () => deleteCanvasBookmark(key), "bookmark-act-btn danger");
      delBtn.title = "清除书签";
      delBtn.setAttribute("aria-label", `清除书签 ${key}`);
      acts.append(updateBtn, renameBtn, delBtn);
      li.append(acts);
    }
    ul.append(li);
  }

  pop.append(head, ul);
  syncBookmarkButtonState();
}

function toggleBookmarksPopover() {
  if (!active || $("editor").hidden) return;
  const pop = $("bookmarks-popover");
  if (!pop) return;
  const nextOpen = pop.hidden;
  if (nextOpen) {
    renderBookmarksPopover();
    pop.hidden = false;
    $("bookmarks-toggle")?.setAttribute("aria-expanded", "true");
  } else {
    closeBookmarksPopover();
  }
}

window.CanvasBookmarks = {
  save: saveCanvasBookmark,
  jump: jumpToCanvasBookmark,
  remove: deleteCanvasBookmark,
  rename: renameCanvasBookmark,
  togglePopover: toggleBookmarksPopover,
  closePopover: closeBookmarksPopover,
  renderPopover: renderBookmarksPopover,
  syncButton: syncBookmarkButtonState,
};

// =========================================================================
// Per-Board Rolling Local Auto-Backup (max 3 per board, zero-stutter async),
// Formal Save + Cloud Sync (Ctrl+S), Right-Click Title Menu & Exit Prompt
// =========================================================================
const WEB_AUTOBACKUP_PREFIX = "shiyebiji.autobackup.v1.";
const MAX_LOCAL_AUTO_BACKUPS = 3;

const BoardAutoBackup = (() => {
  const timers = new Map();
  const lastSavedSig = new Map();
  const desktopApi = () => window.ShiyeDesktop?.autoBackup || null;

  function webStorageKey(boardId) {
    return `${WEB_AUTOBACKUP_PREFIX}${String(boardId || "")}`;
  }

  function loadWebSlots(boardId) {
    try {
      const raw = localStorage.getItem(webStorageKey(boardId));
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveWebSlots(boardId, slots) {
    try {
      localStorage.setItem(webStorageKey(boardId), JSON.stringify(slots.slice(0, MAX_LOCAL_AUTO_BACKUPS)));
      return true;
    } catch {
      try {
        localStorage.setItem(webStorageKey(boardId), JSON.stringify(slots.slice(0, 1)));
        return true;
      } catch {
        return false;
      }
    }
  }

  function buildBoardBackupJson(board) {
    const payload = {
      app: "paper-workspace",
      kind: "single-board",
      version: 1,
      savedAt: Date.now(),
      board,
    };
    return JSON.stringify(payload, window.MediaStore ? window.MediaStore.dehydrateReplacer : undefined);
  }

  async function saveNow(board, reason = "自动备份", force = false) {
    if (!board?.id) return { ok: false };
    const sig = computeBoardContentSig(board);
    if (!force && lastSavedSig.get(board.id) === sig) {
      return { ok: true, skipped: true };
    }
    const stats = countBoardStats(board);
    const dApi = desktopApi();
    if (dApi?.save) {
      let deskCopy = board;
      if (window.MediaStore?.hydrateState) {
        deskCopy = structuredClone(board);
        try { await window.MediaStore.hydrateState({ boards: [deskCopy], assets: [] }); } catch {}
      }
      const hydratedJson = JSON.stringify({
        app: "paper-workspace",
        kind: "single-board",
        version: 1,
        savedAt: Date.now(),
        board: deskCopy,
      });
      const res = await dApi.save({
        boardId: board.id,
        title: board.title || "未命名画布",
        noteCount: stats.noteCount,
        charCount: stats.charCount,
        reason,
        boardJson: hydratedJson,
      });
      if (res?.ok) lastSavedSig.set(board.id, sig);
      return res;
    }
    const boardJson = buildBoardBackupJson(board);
    const now = Date.now();
    const fileName = `auto-${now}.json`;
    const entry = {
      fileName,
      savedAt: now,
      title: board.title || "未命名画布",
      noteCount: stats.noteCount,
      charCount: stats.charCount,
      reason,
      boardJson,
    };
    const prev = loadWebSlots(board.id).filter(item => item?.fileName !== fileName);
    const ok = saveWebSlots(board.id, [entry, ...prev].slice(0, MAX_LOCAL_AUTO_BACKUPS));
    if (ok) lastSavedSig.set(board.id, sig);
    return { ok, savedAt: now, fileName };
  }

  function schedule(board, delay = 6000) {
    if (!board?.id) return;
    const id = board.id;
    const prev = timers.get(id);
    if (prev) clearTimeout(prev);
    const timer = setTimeout(() => {
      timers.delete(id);
      const current = state.boards.find(b => b.id === id);
      if (current) saveNow(current, "自动备份", false).catch(() => {});
    }, delay);
    timers.set(id, timer);
  }

  async function list(boardId) {
    if (!boardId) return { ok: true, items: [], hasDesktopDir: false };
    const dApi = desktopApi();
    if (dApi?.list) {
      const res = await dApi.list(boardId);
      return { ok: true, items: Array.isArray(res?.items) ? res.items : [], hasDesktopDir: true, dir: res?.dir || "" };
    }
    const items = loadWebSlots(boardId).map(({ boardJson, ...meta }) => meta);
    return { ok: true, items, hasDesktopDir: false, dir: "" };
  }

  async function read(boardId, fileName) {
    if (!boardId || !fileName) return { ok: false, error: "参数无效" };
    const dApi = desktopApi();
    if (dApi?.read) {
      return dApi.read(boardId, fileName);
    }
    const found = loadWebSlots(boardId).find(item => item?.fileName === fileName);
    if (!found?.boardJson) return { ok: false, error: "未找到该自动备份" };
    return { ok: true, json: found.boardJson };
  }

  async function openDir(boardId) {
    const dApi = desktopApi();
    if (dApi?.openDir) return dApi.openDir(boardId);
    return { ok: false };
  }

  return { schedule, saveNow, list, read, openDir };
})();
window.BoardAutoBackup = BoardAutoBackup;

function formatRelativeBackupTime(ts) {
  if (!ts) return "刚刚";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return `${Math.floor(diffSec / 86400)} 天前`;
}

function formatBackupClock(ts) {
  if (!ts) return "尚未正式保存";
  try {
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch {
    return "刚刚";
  }
}

let formalSaveInFlight = false;
async function formalSaveBoard(targetBoard = active, { triggerSync = true, silent = false } = {}) {
  const board = targetBoard || active;
  if (!board) return { ok: false };
  if (formalSaveInFlight) return { ok: true, busy: true };
  formalSaveInFlight = true;
  try {
    // Flush any live inline text/ink edits cleanly without disrupting focus if user is still typing
    if (typeof inlineEdit !== "undefined" && inlineEdit?.flush && active && board.id === active.id) {
      inlineEdit.flush();
    } else {
      const inlineStage = document.querySelector(".paper-unpacked-editor");
      if (inlineStage && active && board.id === active.id) {
        const noteId = inlineStage.dataset.note;
        const noteObj = active.notes?.find(n => n.id === noteId);
        if (noteObj) {
          const titleField = inlineStage.querySelector(".inline-title");
          const bodyField = inlineStage.querySelector(".inline-body, textarea");
          if (titleField) noteObj.paperTitle = titleField.value.trim();
          if (bodyField && (!noteObj.contents || !noteObj.contents.some(c => c.kind === "ink"))) {
            const firstText = noteObj.contents?.find(c => c.kind === "text");
            noteObj.text = bodyField.value;
            noteObj.body = bodyField.value;
            if (firstText) firstText.text = bodyField.value;
            if (typeof normalizePaperNote === "function") normalizePaperNote(noteObj);
          }
        }
      }
    }

    board.updated = Date.now();
    commitSaveNow({ nonContent: true });
    await BoardAutoBackup.saveNow(board, "正式保存", false).catch(() => {});

    // Update optional desktop auto backup folder on formal save
    if (window.ShiyeDesktop?.isDesktop && desktopInfoCache?.backupDir) {
      runDesktopAutoBackup(false).catch(() => {});
    }

    const canLocalCloudSync = Boolean(triggerSync && window.CloudSync?.isEnabled?.() && board.syncEnabled !== false);
    const canGhSync = Boolean(triggerSync && window.GitHubSync?.isEnabled?.() && board.syncEnabled !== false);
    if (canLocalCloudSync || canGhSync) {
      updateSaveStatusUI("正式保存并同步中…");
      let localSynced = false;
      let ghSynced = false;
      if (canLocalCloudSync) {
        const res = await window.CloudSync.pushSingleBoard(board, false, true);
        if (res?.status === "conflict") {
          window.CloudSync.openConflictDialog?.(res);
          updateSaveStatusUI("云盘有冲突待处理");
          return { ok: false, conflict: true, res };
        }
        if (!res?.ok) {
          updateSaveStatusUI("已本地保存（网盘同步失败）");
          if (!silent) showToast(`已正式保存至本机，但本地网盘同步失败：${res?.error || "请检查云盘目录"}`, "error");
          return { ok: false, syncError: res?.error || "云同步失败" };
        }
        localSynced = true;
      }
      if (canGhSync) {
        const ghRes = await window.GitHubSync.pushSingleBoard(board, { interactive: !silent });
        if (ghRes?.status === "conflict") {
          updateSaveStatusUI("GitHub 云端有冲突待处理");
          return { ok: false, conflict: true, res: ghRes };
        }
        if (!ghRes?.ok) {
          updateSaveStatusUI("已本地保存（GitHub 同步待重试）");
          if (!silent) showToast(`已正式保存至本机，GitHub 同步暂未完成：${ghRes?.error || "网络波动，稍后自动重试"}`, "error");
          boardDirtyFormal.delete(board.id);
          boardLastFormalSave.set(board.id, Date.now());
          boardLastContentSig.set(board.id, computeBoardContentSig(board));
          return { ok: true, synced: localSynced, ghError: ghRes?.error || "" };
        }
        ghSynced = true;
      }
      boardDirtyFormal.delete(board.id);
      boardLastFormalSave.set(board.id, Date.now());
      boardLastContentSig.set(board.id, computeBoardContentSig(board));
      updateSaveStatusUI("已正式保存并同步");
      const targetLabel = localSynced && ghSynced ? "云盘与 GitHub" : ghSynced ? "GitHub 私有仓" : "云盘";
      if (!silent) showToast(`已正式保存「${board.title}」并同步至${targetLabel}`);
      return { ok: true, synced: true };
    }

    boardDirtyFormal.delete(board.id);
    boardLastFormalSave.set(board.id, Date.now());
    boardLastContentSig.set(board.id, computeBoardContentSig(board));
    updateSaveStatusUI("已正式保存");
    if (!silent) showToast(`已正式保存「${board.title}」`);
    return { ok: true, synced: false };
  } finally {
    formalSaveInFlight = false;
  }
}

function hasUnsavedFormalChanges(boardOnly = null) {
  if (boardOnly) return boardDirtyFormal.has(boardOnly.id);
  return boardDirtyFormal.size > 0;
}

function confirmUnsavedBeforeLeave(mode, onProceed) {
  const dirtyBoards = mode === "back"
    ? (active && boardDirtyFormal.has(active.id) ? [active] : [])
    : [...boardDirtyFormal].map(id => state.boards.find(b => b.id === id)).filter(Boolean);

  if (!dirtyBoards.length) {
    onProceed?.();
    return;
  }

  const cloudOn = Boolean(window.CloudSync?.isEnabled?.() && dirtyBoards.some(b => b.syncEnabled !== false));
  const title = mode === "close" ? "关闭前是否正式保存？" : "离开画布前是否正式保存？";
  const actionNoun = mode === "close" ? "退出" : "返回";
  const names = dirtyBoards.map(b => `「${b.title}」`).slice(0, 2).join("、") + (dirtyBoards.length > 2 ? ` 等 ${dirtyBoards.length} 个画布` : "");

  const wrap = make("div", "dialog-confirm");
  wrap.append(make(
    "p",
    "",
    `${names} 有尚未按 ${isMacPlatform() ? "⌘S" : "Ctrl+S"} 正式保存的改动（本地自动备份已保留）。是否在${actionNoun}前正式保存${cloudOn ? "并同步到云盘" : ""}？`
  ));

  const actions = make("div", "dialog-confirm-actions");
  const cancelBtn = button("取消", () => {
    $("dialog").close();
  });
  const skipBtn = button(`不正式保存，直接${actionNoun}`, async () => {
    skipBtn.disabled = true;
    for (const b of dirtyBoards) {
      await BoardAutoBackup.saveNow(b, "离开前自动备份", false).catch(() => {});
      boardDirtyFormal.delete(b.id);
      boardLastContentSig.set(b.id, computeBoardContentSig(b));
    }
    $("dialog").close();
    await onProceed?.();
  });
  skipBtn.dataset.unsavedSkip = "true";

  const saveBtn = button(cloudOn ? `正式保存同步并${actionNoun}` : `正式保存并${actionNoun}`, async () => {
    saveBtn.disabled = true;
    saveBtn.textContent = cloudOn ? "正在保存并同步…" : "正在保存…";
    for (const b of dirtyBoards) {
      const res = await formalSaveBoard(b, { triggerSync: true, silent: true });
      if (res?.conflict) {
        // Conflict dialog took over; pause leaving so user can resolve it
        return;
      }
    }
    $("dialog").close();
    await onProceed?.();
  }, "primary");
  saveBtn.dataset.unsavedSave = "true";

  actions.append(cancelBtn, skipBtn, saveBtn);
  wrap.append(actions);
  showDialog(title, wrap);
  saveBtn.focus();
}

async function openBoardAutoBackupDialog(board) {
  if (!board) return;
  const res = await BoardAutoBackup.list(board.id);
  const items = res?.items || [];
  const wrap = make("div", "autobackup-dialog");
  wrap.append(make("p", "prefs-row-desc", `画布「${board.title}」的本地自动备份（每张画布滚动保留最近 ${MAX_LOCAL_AUTO_BACKUPS} 份，不卡顿且不改动云盘）。恢复前会自动为当前画面留一份保底备份。`));

  const list = make("div", "autobackup-list");
  if (!items.length) {
    list.append(make("div", "autobackup-empty", "当前画布还没有生成自动备份；开始编辑几秒后或按 Ctrl+S 正式保存时会自动生成。"));
  } else {
    for (const item of items) {
      const row = make("div", "autobackup-row");
      const info = make("div", "autobackup-info");
      const head = make("div", "autobackup-head");
      head.append(
        make("span", "autobackup-time", formatBackupClock(item.savedAt)),
        make("span", "autobackup-tag", item.reason || "自动备份"),
        make("span", "autobackup-meta", formatRelativeBackupTime(item.savedAt))
      );
      info.append(head, make("div", "autobackup-meta", `「${item.title || board.title}」 · ${item.noteCount || 0} 张纸片 · ${item.charCount || 0} 字`));

      const acts = make("div", "autobackup-actions");
      const restoreBtn = button("恢复到此版本", async () => {
        restoreBtn.disabled = true;
        const readRes = await BoardAutoBackup.read(board.id, item.fileName);
        if (!readRes?.ok || !readRes.json) {
          restoreBtn.disabled = false;
          showToast(readRes?.error || "读取自动备份失败", "error");
          return;
        }
        let incoming;
        try {
          incoming = parseSingleBoardBackup(readRes.json, board);
        } catch (err) {
          restoreBtn.disabled = false;
          showToast(`解析备份失败：${err.message || "格式无效"}`, "error");
          return;
        }
        // Save safety backup of current board before overwriting!
        await BoardAutoBackup.saveNow(board, "恢复前保底", true).catch(() => {});
        const idx = state.boards.findIndex(b => b.id === board.id);
        if (idx >= 0) {
          const prev = state.boards[idx];
          const restored = {
            ...incoming,
            id: prev.id,
            favorite: prev.favorite,
            syncEnabled: prev.syncEnabled,
            updated: Date.now(),
          };
          state.boards[idx] = restored;
          if (active?.id === prev.id) {
            active = restored;
            if (typeof resetCanvasSession === "function") resetCanvasSession();
            if (!$("editor").hidden) {
              $("board-title").textContent = active.title;
              $("paper").value = active.paper;
              renderEditor();
            } else if (!$("export-page").hidden) {
              prepareExportPageDom();
            }
          }
          boardDirtyFormal.add(restored.id);
          save({ nonContent: true });
          renderHome();
          window.MediaStore?.hydrateState?.({ boards: [restored], assets: [] }, () => {
            refreshHydratedMediaUI();
            if (!$("home").hidden) renderHome();
          });
          updateSaveStatusUI();
          $("dialog").close();
          showToast(`已恢复到 ${formatBackupClock(item.savedAt)} 的自动备份（原状态已存为恢复前保底）`);
        }
      }, "primary");
      restoreBtn.dataset.restoreAutoBackup = item.fileName;

      const asNewBtn = button("另存为新画布", async () => {
        asNewBtn.disabled = true;
        const readRes = await BoardAutoBackup.read(board.id, item.fileName);
        if (!readRes?.ok || !readRes.json) {
          asNewBtn.disabled = false;
          showToast(readRes?.error || "读取自动备份失败", "error");
          return;
        }
        let incoming;
        try {
          incoming = parseSingleBoardBackup(readRes.json, board);
        } catch (err) {
          asNewBtn.disabled = false;
          showToast(`解析备份失败：${err.message || "格式无效"}`, "error");
          return;
        }
        const clone = {
          ...incoming,
          id: createId(),
          title: `${incoming.title || board.title}（备份 ${formatBackupClock(item.savedAt).slice(0, 11)}）`,
          favorite: false,
          syncEnabled: true,
          updated: Date.now(),
        };
        state.boards.unshift(clone);
        save({ nonContent: true });
        renderHome();
        window.MediaStore?.hydrateState?.({ boards: [clone], assets: [] }, () => {
          refreshHydratedMediaUI();
          if (!$("home").hidden) renderHome();
        });
        $("dialog").close();
        showToast(`已将自动备份另存为新画布「${clone.title}」`);
      });

      acts.append(asNewBtn, restoreBtn);
      row.append(info, acts);
      list.append(row);
    }
  }
  wrap.append(list);

  const foot = make("div", "prefs-footer");
  const leftActs = make("div", "desktop-settings-actions");
  if (res?.hasDesktopDir) {
    leftActs.append(button("打开备份文件夹", () => BoardAutoBackup.openDir(board.id)));
  }
  foot.append(leftActs, button("关闭", () => $("dialog").close(), "primary"));
  wrap.append(foot);

  showDialog("找回自动备份（最近 3 份）", wrap);
  $("dialog").classList.add("prefs-dialog");
}

function computeCanvasExportBounds(board = active, scope = "all") {
  if (!board) return null;
  if (scope === "viewport" && board === active) {
    const vp = $("viewport");
    const cam = board.camera || { x: 0, y: 0, scale: 1 };
    const s = cam.scale || 1;
    const vw = vp?.clientWidth || 1200;
    const vh = vp?.clientHeight || 800;
    return {
      minX: -cam.x / s,
      minY: -cam.y / s,
      worldW: Math.max(200, vw / s),
      worldH: Math.max(160, vh / s),
    };
  }
  const notes = board.notes || [];
  const items = board.items || [];
  const groups = board.groups || [];
  const braces = board.braces || [];
  if (!notes.length && !items.length && !groups.length && !braces.length) return null;
  const nodeMap = new Map();
  for (const el of $("notes")?.children || []) {
    if (el.dataset?.note) nodeMap.set(el.dataset.note, el);
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const includeBox = (x, y, w, h) => {
    if (![x, y, w, h].every(Number.isFinite)) return;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + Math.max(1, w));
    maxY = Math.max(maxY, y + Math.max(1, h));
  };
  for (const n of notes) {
    const el = nodeMap.get(n.id);
    const w = el?.offsetWidth || n._renderedWidth || n.width || 240;
    const h = el?.offsetHeight || n._renderedHeight || (n.contentHeight || 100) + 48;
    includeBox(n.x || 0, n.y || 0, w, h);
  }
  for (const it of items) includeBox(it.x || 0, it.y || 0, it.w || 160, it.h || 40);
  for (const g of groups) includeBox(g.x || 0, g.y || 0, g.w || 280, g.h || 200);
  if (board === active && window.PaperBraces?.bounds) {
    for (const bb of window.PaperBraces.bounds() || []) {
      includeBox(bb.x, bb.y, bb.w, bb.h);
    }
  } else {
    for (const b of braces) {
      if (Number.isFinite(b.x) && Number.isFinite(b.y)) {
        const span = Math.max(40, Number(b.span) || 160);
        const depth = Math.max(18, Number(b.depth) || 28);
        const gPad = Math.max(40, Math.abs(Number(b.guideStart) || 0), Math.abs(Number(b.guideEnd) || 0));
        includeBox(b.x - depth - gPad - 40, b.y - span - gPad - 40, (depth + gPad + 40) * 2, (span + gPad + 40) * 2);
      } else if (Number.isFinite(b.x1) && Number.isFinite(b.y1) && Number.isFinite(b.x2) && Number.isFinite(b.y2)) {
        includeBox(Math.min(b.x1, b.x2) - 40, Math.min(b.y1, b.y2) - 40, Math.abs(b.x2 - b.x1) + 80, Math.abs(b.y2 - b.y1) + 80);
      }
    }
  }
  if (!Number.isFinite(minX)) return null;
  const pad = 96;
  minX = Math.floor(minX - pad);
  minY = Math.floor(minY - pad);
  return {
    minX,
    minY,
    worldW: Math.max(320, Math.ceil(maxX + pad - minX)),
    worldH: Math.max(240, Math.ceil(maxY + pad - minY)),
  };
}

function resolveCanvasPngDimensions(bounds, requestedScale = 2) {
  const maxDim = 12288;
  const maxPixels = 64000000;
  const maxSafeScale = Math.min(
    maxDim / bounds.worldW,
    maxDim / bounds.worldH,
    Math.sqrt(maxPixels / (bounds.worldW * bounds.worldH))
  );
  const clamped = Math.min(maxSafeScale, Math.max(0.5, Number(requestedScale) || 2));
  return {
    scale: clamped,
    capped: clamped + 0.02 < (Number(requestedScale) || 2),
    maxSafeScale: Math.max(0.5, Math.min(4, maxSafeScale)),
    width: Math.max(1, Math.round(bounds.worldW * clamped)),
    height: Math.max(1, Math.round(bounds.worldH * clamped)),
  };
}

function exportCanvasAsPng(board = active, options = {}) {
  if (!board) return Promise.resolve(null);
  finishInlinePaper?.();
  const scope = options.scope === "viewport" ? "viewport" : "all";
  const bounds = computeCanvasExportBounds(board, scope);
  if (!bounds) {
    showToast("当前画布为空，暂无法导出图片");
    return Promise.resolve(null);
  }
  const { minX, minY, worldW, worldH } = bounds;
  const dims = resolveCanvasPngDimensions(bounds, options.scale ?? 2);
  const scale = dims.scale;
  const notes = board.notes || [];
  const items = board.items || [];
  const groups = board.groups || [];
  const nodeMap = new Map();
  for (const el of $("notes")?.children || []) {
    if (el.dataset?.note) nodeMap.set(el.dataset.note, el);
  }

  const canvas = document.createElement("canvas");
  canvas.width = dims.width;
  canvas.height = dims.height;
  const ctx = canvas.getContext("2d");
  const normApp = PaperSurface.normalizeAppearance(board.paper, board.appearance);

  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-minX, -minY);

  // 1. Paper background
  if (typeof PaperSurface.paint === "function") {
    PaperSurface.paint(ctx, normApp, { x: minX, y: minY, w: worldW, h: worldH }, scale);
  } else {
    ctx.fillStyle = normApp.color;
    ctx.fillRect(minX, minY, worldW, worldH);
  }

  // 2. Comment groups
  for (const g of groups) {
    const gx = g.x || 0, gy = g.y || 0, gw = g.w || 260, gh = g.h || 180;
    const col = g.color && g.color !== "auto" ? g.color : "#7a9171";
    ctx.save();
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(gx, gy, gw, gh, 11);
    else ctx.rect(gx, gy, gw, gh);
    ctx.fillStyle = `${col}14`;
    ctx.fill();
    ctx.strokeStyle = `${col}55`;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = `${col}2e`;
    ctx.fillRect(gx + 1, gy + 1, gw - 2, 34);
    ctx.fillStyle = "#33422d";
    ctx.font = '600 13px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.textBaseline = "middle";
    ctx.fillText(String(g.title || "分组"), gx + 12, gy + 18, Math.max(40, gw - 24));
    ctx.restore();
  }

  // 3. Rendered SVG links & braces (exact world-space vector paths!)
  const drawSvgPaths = svgSelector => {
    const svg = document.querySelector(svgSelector);
    if (!svg) return;
    for (const p of svg.querySelectorAll("path")) {
      const d = p.getAttribute("d");
      if (!d || d.includes("NaN") || p.classList.contains("paper-link-hit") || p.classList.contains("paper-brace-hit")) continue;
      const st = getComputedStyle(p);
      if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) === 0) continue;
      const path2d = new Path2D(d);
      ctx.save();
      ctx.globalAlpha = Number(st.opacity) || 1;
      if (st.fill && st.fill !== "none" && st.fill !== "rgba(0, 0, 0, 0)") {
        ctx.fillStyle = st.fill;
        ctx.fill(path2d);
      }
      if (st.stroke && st.stroke !== "none" && parseFloat(st.strokeWidth) > 0) {
        ctx.strokeStyle = st.stroke;
        ctx.lineWidth = parseFloat(st.strokeWidth) || 2;
        ctx.lineCap = st.strokeLinecap || "round";
        ctx.lineJoin = st.strokeLinejoin || "round";
        const dash = st.strokeDasharray && st.strokeDasharray !== "none"
          ? st.strokeDasharray.split(/[\s,]+/).map(Number).filter(n => Number.isFinite(n) && n > 0)
          : [];
        if (dash.length) ctx.setLineDash(dash);
        ctx.stroke(path2d);
      }
      ctx.restore();
    }
  };
  const temporarilyUnculled = scope === "all" && board === active && Boolean(window.PaperLinks?.render);
  if (temporarilyUnculled) {
    try { window.PaperLinks.render({ disableCull: true }); } catch {}
  }
  drawSvgPaths("#paper-links-layer");
  drawSvgPaths("#paper-braces-layer");

  // Link labels
  const labelsHost = $("paper-link-labels");
  if (labelsHost) {
    for (const lbl of labelsHost.querySelectorAll(".paper-link-label")) {
      const txt = lbl.textContent?.trim();
      if (!txt) continue;
      const lx = parseFloat(lbl.style.left);
      const ly = parseFloat(lbl.style.top);
      if (!Number.isFinite(lx) || !Number.isFinite(ly)) continue;
      ctx.save();
      ctx.font = '500 13px "PingFang SC","Microsoft YaHei",sans-serif';
      const tw = ctx.measureText(txt).width;
      const bw = tw + 16, bh = 24;
      ctx.fillStyle = "rgba(255,255,250,.92)";
      ctx.strokeStyle = "#cfd7c8";
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(lx - bw / 2, ly - bh / 2, bw, bh, 999);
      else ctx.rect(lx - bw / 2, ly - bh / 2, bw, bh);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#36452f";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(txt, lx, ly);
      ctx.restore();
    }
  }
  if (temporarilyUnculled) {
    try { window.PaperLinks.render(); } catch {}
  }

  const resolveInkPathStr = inkObj => {
    if (typeof inkObj?.path === "string" && inkObj.path) return inkObj.path;
    if (Array.isArray(inkObj?.points) && inkObj.points.length) {
      if (typeof inkPathData === "function") return inkPathData(inkObj.points);
      return inkObj.points.map((pt, idx) => `${idx ? "L" : "M"}${pt.x},${pt.y}`).join(" ");
    }
    return "";
  };

  // Helper: draw wrapped text inside a world rect
  const drawWrappedText = (text, x, y, maxW, styleObj, lineHMult = 1.8) => {
    const fs = Number(styleObj?.fontSize) || 19;
    const fam = textFonts?.[styleObj?.fontFamily]?.family || '"Songti SC","SimSun",serif';
    const weight = styleObj?.fontWeight || 400;
    ctx.font = `${weight} ${fs}px ${fam}`;
    ctx.fillStyle = "#2b3026";
    ctx.textBaseline = "top";
    const lineH = fs * lineHMult;
    let cy = y;
    for (const para of String(text || "").split("\n")) {
      if (!para) { cy += lineH; continue; }
      let line = "";
      for (const ch of [...para]) {
        const next = line + ch;
        if (line && ctx.measureText(next).width > maxW + 1) {
          ctx.fillText(line, x, cy);
          line = ch;
          cy += lineH;
        } else {
          line = next;
        }
      }
      if (line) {
        ctx.fillText(line, x, cy);
        cy += lineH;
      }
    }
  };

  // 4. Loose canvas items (ink + text)
  for (const it of items) {
    const looseInkD = it.kind === "ink" ? resolveInkPathStr(it) : "";
    if (looseInkD) {
      ctx.save();
      ctx.translate(it.x || 0, it.y || 0);
      ctx.strokeStyle = it.color || "#2d3428";
      ctx.lineWidth = Number(it.width) || 2.4;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke(new Path2D(looseInkD));
      ctx.restore();
    } else if (it.kind === "text" && it.text) {
      drawWrappedText(it.text, it.x || 0, it.y || 0, it.w || 280, it);
    }
  }

  // 5. Torn-edge paper notes (surface + images + title + text + ink)
  for (const n of notes) {
    const el = nodeMap.get(n.id);
    const nw = el?.offsetWidth || n._renderedWidth || n.width || 240;
    const nh = el?.offsetHeight || n._renderedHeight || (n.contentHeight || 100) + 48;
    if (el) {
      PaperSurface.renderNote(el, {
        paper: board.paper,
        id: n.id,
        x: n.x || 0,
        y: n.y || 0,
        width: nw,
        height: nh,
        scale: Math.max(1, scale),
        tilt: n.tilt || 0,
        appearance: board.appearance,
        noteColor: n.paperColor || "",
      });
    }
    ctx.save();
    ctx.translate((n.x || 0) + nw / 2, (n.y || 0) + nh / 2);
    if (n.tilt) ctx.rotate((n.tilt * Math.PI) / 180);
    ctx.translate(-nw / 2, -nh / 2);

    const surfaceCanvas = el?.querySelector(":scope > canvas.note-paper-canvas");
    if (surfaceCanvas && surfaceCanvas.width > 1 && surfaceCanvas.height > 1) {
      const ox = parseFloat(surfaceCanvas.style.left) || -38;
      const oy = parseFloat(surfaceCanvas.style.top) || -38;
      const cw = parseFloat(surfaceCanvas.style.width) || nw + 76;
      const ch = parseFloat(surfaceCanvas.style.height) || nh + 76;
      ctx.drawImage(surfaceCanvas, ox, oy, cw, ch);
    } else {
      const noteApp = PaperSurface.resolveNoteAppearance(board.paper, board.appearance, n.paperColor || null);
      ctx.fillStyle = noteApp.color;
      ctx.fillRect(0, 0, nw, nh);
    }

    // Draw note title
    const titleEl = el?.querySelector(":scope > .paper-title");
    if (n.paperTitle) {
      const ts = typeof paperBodyStyle === "function" ? paperBodyStyle(n) : { fontSize: 19, fontFamily: "serif" };
      const tx = titleEl ? titleEl.offsetLeft : 20;
      const ty = titleEl ? titleEl.offsetTop : 18;
      const tw = titleEl ? titleEl.offsetWidth : Math.max(80, nw - 40);
      drawWrappedText(n.paperTitle, tx, ty, tw, { ...ts, fontSize: (ts.fontSize || 19) * 1.25, fontWeight: 600 }, 1.6);
    }

    // Draw embedded image cleanly at full resolution
    const imgEl = el?.querySelector(".paper-note-image");
    if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
      let ix = 0, iy = 0;
      for (let cur = imgEl; cur && cur !== el; cur = cur.offsetParent) {
        ix += cur.offsetLeft;
        iy += cur.offsetTop;
      }
      ctx.drawImage(imgEl, ix, iy, imgEl.offsetWidth || (n.imageWidth || 240), imgEl.offsetHeight || 160);
    }

    // Draw note text & ink contents
    const contentsEl = el?.querySelector(":scope > .paper-contents");
    const cOffX = contentsEl ? contentsEl.offsetLeft : 20;
    const cOffY = contentsEl ? contentsEl.offsetTop : 18;
    for (const item of n.contents || []) {
      if (item.kind === "text" && item.text) {
        drawWrappedText(item.text, cOffX + (item.x || 0), cOffY + (item.y || 0), item.w || Math.max(80, nw - 40), item);
      } else if (item.kind === "ink") {
        const noteInkD = resolveInkPathStr(item);
        if (!noteInkD) continue;
        ctx.save();
        ctx.translate(cOffX + (item.x || 0), cOffY + (item.y || 0));
        ctx.strokeStyle = item.color || "#2d3428";
        ctx.lineWidth = Number(item.width) || 2.4;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke(new Path2D(noteInkD));
        ctx.restore();
      }
    }
    ctx.restore();
  }
  ctx.restore();

  return new Promise(resolve => {
    canvas.toBlob(blob => {
      if (!blob) {
        showToast("导出画布图片失败，请重试", "error");
        resolve(null);
        return;
      }
      const safeTitle = String(board.title || "未命名画布").replace(/[\\/:*?"<>|]+/g, "_");
      const filename = `${safeTitle}-画布.png`;
      const url = URL.createObjectURL(blob);
      const a = make("a");
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      showToast(`已导出高清画布图片（${canvas.width}×${canvas.height} px）`);
      resolve({ filename, width: canvas.width, height: canvas.height, size: blob.size });
    }, "image/png");
  });
}
function openCanvasExportDialog(board = active) {
  if (!board) return;
  let selectedFormat = "png";
  let selectedScope = "all";
  let selectedScale = 2;

  const wrap = make("div", "canvas-export-dialog");
  const modeRow = make("div", "canvas-export-modes");
  modeRow.setAttribute("role", "tablist");
  const btnPngMode = button("导出高清图片 (PNG)", () => { selectedFormat = "png"; renderBody(); }, "canvas-export-mode-btn", "image");
  btnPngMode.dataset.exportFormat = "png";
  const btnJsonMode = button("导出画布数据 (JSON)", () => { selectedFormat = "json"; renderBody(); }, "canvas-export-mode-btn", "file-text");
  btnJsonMode.dataset.exportFormat = "json";
  modeRow.append(btnPngMode, btnJsonMode);

  const body = make("div", "canvas-export-body");
  const footer = make("div", "prefs-footer");
  wrap.append(modeRow, body, footer);

  const avgFontSize = (() => {
    const sizes = (board.notes || []).map(n => (typeof paperBodyStyle === "function" ? paperBodyStyle(n).fontSize : 19)).filter(Boolean);
    return sizes.length ? Math.round(sizes.reduce((a, b) => a + b, 0) / sizes.length) : 19;
  })();

  const renderBody = () => {
    btnPngMode.setAttribute("aria-selected", String(selectedFormat === "png"));
    btnJsonMode.setAttribute("aria-selected", String(selectedFormat === "json"));
    body.replaceChildren();
    footer.replaceChildren();

    if (selectedFormat === "png") {
      const bounds = computeCanvasExportBounds(board, selectedScope);
      const secScope = make("section", "prefs-section");
      secScope.append(make("h3", "", "导出范围与清晰度尺寸"));

      const scopeRow = make("div", "prefs-row");
      const scopeText = make("div", "prefs-row-text");
      scopeText.append(
        make("span", "prefs-row-label", "画面范围"),
        make("span", "prefs-row-desc", "画布很大时，可按需选择整张画布或仅当前屏幕视野")
      );
      const scopeSel = make("select", "prefs-select");
      scopeSel.dataset.exportScope = "1";
      for (const [val, txt] of [["all", "整张画布（全部内容）"], ["viewport", "仅当前屏幕视野"]]) {
        const opt = make("option", "", txt);
        opt.value = val;
        opt.selected = selectedScope === val;
        scopeSel.append(opt);
      }
      scopeSel.addEventListener("change", () => { selectedScope = scopeSel.value; renderBody(); });
      scopeRow.append(scopeText, scopeSel);

      const presetRow = make("div", "prefs-row");
      const presetText = make("div", "prefs-row-text");
      presetText.append(
        make("span", "prefs-row-label", "清晰度倍率（调整图片尺寸）"),
        make("span", "prefs-row-desc", "倍率越高、输出像素越大，放大查看纸片小字越清晰")
      );
      const presetBtns = make("div", "canvas-export-presets");
      for (const [sc, label] of [[1, "1× 标准"], [2, "2× 高清"], [3, "3× 超清"], [4, "4× 极致"]]) {
        const pb = button(label, () => { selectedScale = sc; renderBody(); }, "canvas-export-preset-btn");
        pb.dataset.exportScale = String(sc);
        pb.setAttribute("aria-pressed", String(Math.abs(selectedScale - sc) < 0.05));
        presetBtns.append(pb);
      }
      presetRow.append(presetText, presetBtns);

      const sliderRow = make("div", "prefs-row");
      const sliderText = make("div", "prefs-row-text");
      sliderText.append(
        make("span", "prefs-row-label", "精细微调倍率"),
        make("span", "prefs-row-desc", "自由拖动微调最终导出宽高（0.5× ～ 4.0×）")
      );
      const sliderCtrl = make("div", "canvas-export-slider-ctrl");
      const slider = make("input");
      slider.type = "range"; slider.min = "0.5"; slider.max = "4"; slider.step = "0.25";
      slider.value = String(selectedScale);
      const scaleOut = make("span", "canvas-export-scale-val", `${selectedScale.toFixed(selectedScale % 1 ? 2 : 1)}×`);
      sliderCtrl.append(slider, scaleOut);
      sliderRow.append(sliderText, sliderCtrl);

      const metaBox = make("div", "canvas-export-meta-box");
      const updateMeta = () => {
        if (!bounds) {
          metaBox.textContent = "当前画布暂无可导出内容，请先添加纸片或文字。";
          return;
        }
        const d = resolveCanvasPngDimensions(bounds, selectedScale);
        const textPx = Math.round(avgFontSize * d.scale);
        const clarity = textPx >= 42 ? "极清锐利（适合超大画布放大阅读与论文插图）"
          : textPx >= 28 ? "高清清晰（文字阅读舒适）"
          : "标准清晰（建议调高至 2× 以上以便看清小字）";
        const capHint = d.capped ? ` · 已自动按浏览器最大安全画幅限制为 ${d.scale.toFixed(2)}×` : "";
        metaBox.replaceChildren(
          make("strong", "", `预计输出尺寸：${d.width} × ${d.height} px`),
          make("span", "", `纸片文字像素高度约 ${textPx} px · ${clarity}${capHint}`)
        );
      };
      slider.addEventListener("input", () => {
        selectedScale = Number(slider.value);
        scaleOut.textContent = `${selectedScale.toFixed(selectedScale % 1 ? 2 : 1)}×`;
        for (const b of presetBtns.querySelectorAll("button")) {
          b.setAttribute("aria-pressed", String(Math.abs(Number(b.dataset.exportScale) - selectedScale) < 0.05));
        }
        updateMeta();
      });
      updateMeta();

      secScope.append(scopeRow, presetRow, sliderRow, metaBox);
      body.append(secScope);

      const doExportBtn = button("导出 PNG 图片", async () => {
        doExportBtn.disabled = true;
        doExportBtn.textContent = "正在生成高清图片…";
        try {
          await exportCanvasAsPng(board, { scale: selectedScale, scope: selectedScope });
          $("dialog").close();
        } finally {
          doExportBtn.disabled = false;
          doExportBtn.textContent = "导出 PNG 图片";
        }
      }, "primary");
      doExportBtn.dataset.confirmExportPng = "1";
      doExportBtn.disabled = !bounds;
      footer.append(
        button("取消", () => $("dialog").close()),
        doExportBtn
      );
    } else {
      const secJson = make("section", "prefs-section");
      secJson.append(make("h3", "", "画布完整数据包（JSON）"));
      const stats = computeBoardWordStats(board);
      secJson.append(
        make("p", "prefs-row-desc", `将导出「${board.title}」的全部 ${(board.notes || []).length} 张纸片（约 ${stats.totalChars} 字）、连线关系、大括号、分组、嵌入图片与多版本文稿顺序。`),
        make("p", "prefs-row-desc", "导出的 JSON 文件可在主页画布卡片「···」菜单或画布标题右键菜单中随时重新导入。")
      );
      body.append(secJson);
      const doJsonBtn = button("导出 JSON 文件", () => {
        exportSingleBoard(board);
        $("dialog").close();
      }, "primary");
      doJsonBtn.dataset.confirmExportJson = "1";
      footer.append(
        button("取消", () => $("dialog").close()),
        doJsonBtn
      );
    }
  };

  renderBody();
  showDialog("导出当前画布", wrap);
  $("dialog").classList.add("prefs-dialog");
}

$("export-canvas-png")?.addEventListener("click", () => openCanvasExportDialog(active));
window.exportCanvasAsPng = exportCanvasAsPng;
window.openCanvasExportDialog = openCanvasExportDialog;

function closeBoardTitleMenu() {
  const menu = $("board-title-menu");
  if (menu) menu.hidden = true;
}

function openBoardTitleMenu(clientX, clientY) {
  if (!active || $("editor").hidden) return;
  closeBoardMenu?.();
  const menu = $("board-title-menu");
  if (!menu) return;
  menu.replaceChildren();

  const addItem = (id, label, glyph, hint, run, accent = false) => {
    const btn = make("button", `board-title-menu-item${accent ? " is-accent" : ""}`);
    btn.type = "button";
    btn.dataset.titleMenuAction = id;
    btn.setAttribute("role", "menuitem");
    const left = make("span", "btm-left");
    left.append(icon(glyph), make("span", "", label));
    btn.append(left);
    if (hint) btn.append(make("span", "btm-hint", hint));
    btn.addEventListener("click", () => {
      closeBoardTitleMenu();
      run();
    });
    menu.append(btn);
    return btn;
  };
  const addSep = () => menu.append(make("div", "board-title-menu-sep"));

  const saveComboText = formatShortcutCombo(workspacePrefs.shortcuts?.["action.save"] || "Mod+KeyS");
  const cloudEnabled = Boolean(window.CloudSync?.isEnabled?.() && active.syncEnabled !== false);
  addItem(
    "formal-save",
    cloudEnabled ? "正式保存并同步云盘" : "正式保存当前画布",
    "check",
    saveComboText,
    () => formalSaveBoard(active),
    true
  );
  addItem(
    "auto-backups",
    "找回自动备份（最近 3 份）",
    "clock",
    "",
    () => openBoardAutoBackupDialog(active)
  );
  addSep();
  addItem("rename", "重命名画布", "pen-line", "", () => beginBoardTitleRename());
  addItem("export-png", "导出当前画布（图片 / JSON）…", "download", "", () => openCanvasExportDialog(active));
  addItem("import-board", "导入此画布 (JSON)", "upload", "", () => triggerSingleBoardImport(active));
  addItem("duplicate", "创建画布副本", "file-text", "", () => {
    const copy = structuredClone(active);
    copy.id = createId();
    copy.favorite = false;
    copy.title += " · 副本";
    copy.updated = Date.now();
    state.boards.unshift(copy);
    save({ nonContent: true });
    renderHome();
    showToast(`已创建画布副本「${copy.title}」`);
  });
  addSep();
  addItem(
    "favorite",
    active.favorite ? "取消收藏画布" : "收藏此画布",
    "star",
    active.favorite ? "已收藏" : "",
    () => {
      active.favorite = !active.favorite;
      save({ nonContent: true });
      renderHome();
      showToast(active.favorite ? `已收藏「${active.title}」` : `已取消收藏「${active.title}」`);
    },
    Boolean(active.favorite)
  );
  if (window.CloudSync?.isAvailable?.()) {
    const syncOn = active.syncEnabled !== false;
    addItem(
      "toggle-sync",
      syncOn ? "此画布云同步：已开启" : "此画布云同步：已暂停",
      "cloud-check",
      window.CloudSync.isEnabled() ? (syncOn ? "点击暂停" : "点击开启") : "去配置",
      () => {
        if (!window.CloudSync.isEnabled()) {
          window.CloudSync.openDialog();
          return;
        }
        active.syncEnabled = !syncOn;
        save({ nonContent: true });
        renderHome();
        window.CloudSync.refreshStatus?.();
        showToast(active.syncEnabled ? `已开启「${active.title}」云同步` : `已暂停「${active.title}」云同步（仅存本机）`);
      },
      Boolean(syncOn && window.CloudSync.isEnabled())
    );
  }
  addSep();
  const stats = countBoardStats(active);
  const lastTs = boardLastFormalSave.get(active.id);
  const statsText = `${stats.noteCount} 张纸片 · ${stats.charCount} 字${stats.groupCount ? ` · ${stats.groupCount} 个分组` : ""}\n上次正式保存：${lastTs ? formatBackupClock(lastTs) : "本次打开尚未正式保存"}`;
  const statsEl = make("div", "board-title-menu-stats");
  statsEl.style.whiteSpace = "pre-line";
  statsEl.textContent = statsText;
  menu.append(statsEl);

  menu.hidden = false;
  const box = menu.getBoundingClientRect();
  menu.style.left = `${clamp(clientX, 10, innerWidth - box.width - 10)}px`;
  menu.style.top = `${clamp(clientY + 6, 10, innerHeight - box.height - 10)}px`;
}

function beginBoardTitleRename() {
  if (!active || $("editor").hidden) return;
  closeBoardTitleMenu();
  const titleEl = $("board-title");
  if (!titleEl || $("board-name-input")) return;
  const wrap = titleEl.parentElement;
  const input = make("input");
  input.id = "board-name-input";
  input.type = "text";
  input.value = active.title || "";
  input.maxLength = 60;
  input.setAttribute("aria-label", "重命名画布");
  const syncInputWidth = () => {
    const text = input.value || " ";
    let units = 0;
    for (const ch of text) units += /[\u4e00-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1.05;
    input.style.width = `${Math.max(4, Math.min(34, units + 1.5))}ch`;
  };
  syncInputWidth();
  titleEl.hidden = true;
  wrap.insertBefore(input, titleEl);
  input.focus({ preventScroll: true });
  input.select();
  let finished = false;
  const onOutsidePointerDown = event => {
    if (finished) return;
    if (event.target === input || input.contains(event.target)) return;
    finish(true);
    if (event.target?.closest?.("#viewport")) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  document.addEventListener("pointerdown", onOutsidePointerDown, true);
  const finish = commit => {
    if (finished) return;
    finished = true;
    document.removeEventListener("pointerdown", onOutsidePointerDown, true);
    const next = commit ? input.value.trim() : "";
    try { input.blur(); } catch {}
    input.remove();
    titleEl.hidden = false;
    if (commit && next && active && next !== active.title) {
      active.title = next;
      active.updated = Date.now();
      titleEl.textContent = next;
      save();
      renderHome();
      showToast(`已重命名为「${next}」`);
    }
  };
  input.addEventListener("input", syncInputWidth);
  input.addEventListener("keydown", event => {
    if (event.isComposing || event.keyCode === 229) return;
    event.stopPropagation();
    if (event.key === "Enter") { event.preventDefault(); finish(true); }
    else if (event.key === "Escape") { event.preventDefault(); finish(false); }
  });
  input.addEventListener("blur", () => finish(true));
}

function initCanvasSearchAndHelpers() {
  const titleEl = $("board-title");
  if (titleEl && !titleEl.dataset.renameBound) {
    titleEl.dataset.renameBound = "1";
    titleEl.addEventListener("click", () => beginBoardTitleRename());
    const openMenuOnContext = event => {
      event.preventDefault();
      event.stopPropagation();
      openBoardTitleMenu(event.clientX, event.clientY);
    };
    titleEl.addEventListener("contextmenu", openMenuOnContext);
    titleEl.parentElement?.addEventListener("contextmenu", openMenuOnContext);
    document.addEventListener("pointerdown", event => {
      const m = $("board-title-menu");
      if (m && !m.hidden && !m.contains(event.target)) closeBoardTitleMenu();
    }, true);
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && !$("board-title-menu")?.hidden) {
        event.preventDefault();
        closeBoardTitleMenu();
      }
    });
  }
  const helpBtn = $("shortcuts-help");
  if (helpBtn && !helpBtn.dataset.bound) {
    helpBtn.dataset.bound = "1";
    helpBtn.addEventListener("click", openShortcutsDialog);
  }
  const prefsHomeBtn = $("open-prefs-home");
  if (prefsHomeBtn && !prefsHomeBtn.dataset.bound) {
    prefsHomeBtn.dataset.bound = "1";
    prefsHomeBtn.addEventListener("click", () => openPreferencesDialog("general"));
  }
  const bmBtn = $("bookmarks-toggle");
  if (bmBtn && !bmBtn.dataset.bound) {
    bmBtn.dataset.bound = "1";
    bmBtn.addEventListener("click", event => { event.stopPropagation(); toggleBookmarksPopover(); });
    document.addEventListener("pointerdown", event => {
      const pop = $("bookmarks-popover");
      if (pop && !pop.hidden && !pop.contains(event.target) && !bmBtn.contains(event.target)) {
        closeBookmarksPopover();
      }
    }, true);
  }
  if (!window.__prefsGlobalShortcutBound) {
    window.__prefsGlobalShortcutBound = true;
    document.addEventListener("keydown", event => {
      // Formal Save (Ctrl+S / Cmd+S) works even while typing inside paper notes!
      if (!$("dialog")?.open && !document.querySelector(".prefs-key-btn.is-recording")) {
        if (matchesShortcutEvent(event, "action.save")) {
          event.preventDefault();
          event.stopPropagation();
          if (active && !$("editor").hidden) {
            formalSaveBoard(active);
          } else if (active && !$("export-page").hidden) {
            closeExportPopovers();
            if (!guardPendingExportAiReview()) openExportSaveDialog();
          } else {
            commitSaveNow({ nonContent: true });
            showToast("当前数据已保存");
          }
          return;
        }
      }
      if ($("dialog")?.open || event.target?.closest?.("input, textarea, select, [contenteditable]")) return;
      if (matchesShortcutEvent(event, "action.prefs")) {
        event.preventDefault();
        openPreferencesDialog("general");
      }
    }, true);
  }
  const searchInput = $("canvas-search-input");
  if (searchInput && !searchInput.dataset.bound) {
    searchInput.dataset.bound = "1";
    searchInput.addEventListener("input", () => runCanvasSearch(true));
    searchInput.addEventListener("keydown", event => {
      if (event.isComposing || event.keyCode === 229) return;
      event.stopPropagation();
      if (event.key === "Enter") { event.preventDefault(); focusCanvasSearchMatch(canvasSearchIdx + (event.shiftKey ? -1 : 1)); }
      else if (event.key === "Escape") { event.preventDefault(); closeCanvasSearch(true); }
    });
    $("canvas-search-prev")?.addEventListener("click", () => focusCanvasSearchMatch(canvasSearchIdx - 1));
    $("canvas-search-next")?.addEventListener("click", () => focusCanvasSearchMatch(canvasSearchIdx + 1));
    $("canvas-search-close")?.addEventListener("click", () => closeCanvasSearch(true));
  }
  syncDynamicShortcutTooltips();
  // Adapt static Ctrl tooltips to ⌘ on macOS
  if (isMacPlatform()) {
    document.querySelectorAll("[title]").forEach(el => {
      if (el.title.includes("Ctrl")) el.title = el.title.replace(/\bCtrl\b/g, "⌘");
    });
  }
}
initCanvasSearchAndHelpers();

// =========================================================================
// Per-Board 3-Way Cloud-Folder Sync Controller (OneDrive / iCloud / Baidu)
// Auto-uploads changed synced boards after 3-way baseline check;
// Manual user-triggered pull for remote changes; zero silent overwrites!
// =========================================================================
(() => {
  const syncApi = window.ShiyeDesktop?.sync;
  const homeBtn = $("home-sync-btn");
  let lastInspection = null;
  let boardStatusMap = new Map();
  let autoPushTimer = 0;
  let autoPushInFlight = false;
  let autoPushPending = false;
  let lastRemoteToastAt = 0;
  let conflictDialogOpenFor = "";

  function isAvailable() {
    return Boolean(syncApi);
  }
  function isEnabled() {
    return Boolean(lastInspection?.config?.enabled);
  }
  function getBoardStatus(boardId) {
    return boardStatusMap.get(String(boardId)) || "";
  }
  function getLastInspection() {
    return lastInspection;
  }

  function updateSidebarButton() {
    if (!homeBtn) return;
    if (window.GitHubSync?.syncSidebarButton) {
      window.GitHubSync.syncSidebarButton(lastInspection);
      return;
    }
    if (!isAvailable()) {
      homeBtn.hidden = false;
      homeBtn.dataset.syncState = "disabled";
      homeBtn.title = "GitHub 跨端云同步（未配置 · 点击配置）";
      return;
    }
    homeBtn.hidden = false;
    const st = lastInspection?.overallStatus || "disabled";
    homeBtn.dataset.syncState = st;
    const cfg = lastInspection?.config || {};
    const c = lastInspection?.counts || {};
    if (!cfg.enabled) {
      homeBtn.title = "云盘同步（未开启 · 点击一键配置 OneDrive / iCloud / 百度网盘）";
    } else if (st === "conflict") {
      homeBtn.title = `云盘同步存在 ${c.conflict || 1} 处冲突 · 点击处理`;
    } else if (st === "error") {
      homeBtn.title = `云盘同步异常：${lastInspection?.error || "目录未连接"}`;
    } else if (st === "pending") {
      const parts = [];
      if (c.cloudOnly) parts.push(`${c.cloudOnly} 个新云端画布`);
      if (c.pending) parts.push(`${c.pending} 项待同步`);
      homeBtn.title = `云盘同步（${cfg.providerName}）· ${parts.join("、") || "有更新"} · 点击查看`;
    } else {
      homeBtn.title = `云盘已同步（${cfg.providerName}）\n上次同步：${formatDesktopTime(cfg.lastSyncAt)}`;
    }
  }

  async function hydrateForSync() {
    if (window.MediaStore?.hydrateState) {
      try { await window.MediaStore.hydrateState(state); } catch {}
    }
  }

  function buildInspectPayload() {
    return {
      localBoards: (state.boards || []).map(b => ({
        id: b.id,
        title: b.title,
        updated: b.updated || 0,
        syncEnabled: b.syncEnabled !== false,
        noteCount: (b.notes || []).length,
        board: b,
      })),
      localAssets: state.assets || [],
    };
  }

  async function refreshStatus({ notifyRemote = false, rerenderHome = true } = {}) {
    if (!isAvailable()) return null;
    await hydrateForSync();
    try {
      const res = await syncApi.inspect(buildInspectPayload());
      lastInspection = res;
      boardStatusMap = new Map();
      for (const row of res?.boards || []) {
        boardStatusMap.set(String(row.id), row.status);
      }
      updateSidebarButton();
      if (rerenderHome && !$("home").hidden) renderHome();
      if (notifyRemote && res?.config?.enabled) {
        const remoteCount = (res.boards || []).filter(r => r.status === "remote-newer" || r.status === "cloud-only").length;
        const conflictCount = res.counts?.conflict || 0;
        if ((remoteCount > 0 || conflictCount > 0) && Date.now() - lastRemoteToastAt > 12000) {
          lastRemoteToastAt = Date.now();
          if (conflictCount > 0) {
            showToast(`检测到云盘有 ${conflictCount} 个画布冲突，请点左侧云朵按钮处理`, "error");
          } else {
            showToast(`检测到云盘有 ${remoteCount} 个画布更新，点左侧云朵按钮可按需拉取`);
          }
        }
      }
      return res;
    } catch {
      return null;
    }
  }

  function formatShortTime(ts) {
    if (!ts) return "未知时间";
    try {
      const d = new Date(ts);
      const pad = n => String(n).padStart(2, "0");
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    } catch { return "刚刚"; }
  }

  function applyPulledBoardToState(cloudBoard) {
    const incoming = structuredClone(cloudBoard);
    incoming.syncEnabled = true;
    const idx = state.boards.findIndex(b => b.id === incoming.id);
    if (idx >= 0) state.boards[idx] = incoming;
    else state.boards.push(incoming);
    normalizeWorkspaceState(state);
    boardDirtyFormal.delete(incoming.id);
    boardLastContentSig.set(incoming.id, computeBoardContentSig(incoming));
    save({ nonContent: true });
    renderHome();
    if (active && active.id === incoming.id) {
      active = state.boards.find(b => b.id === incoming.id) || active;
      if (typeof resetCanvasSession === "function") resetCanvasSession();
      if (!$("editor").hidden) {
        $("board-title").textContent = active.title;
        $("paper").value = active.paper;
        renderEditor();
        updateSaveStatusUI("已拉取云端版");
      } else if (!$("export-page").hidden) {
        prepareExportPageDom();
      }
    }
    window.MediaStore?.hydrateState?.({ boards: [incoming], assets: [] }, () => {
      refreshHydratedMediaUI();
      if (!$("home").hidden) renderHome();
    });
  }

  async function pullSingleBoard(boardId, localBackupBoard = null) {
    if (!isAvailable()) return false;
    let backupToPass = localBackupBoard;
    const existingLocal = state.boards.find(b => b.id === boardId);
    if (!backupToPass && existingLocal && boardDirtyFormal.has(boardId)) {
      backupToPass = structuredClone(existingLocal);
      await BoardAutoBackup.saveNow(existingLocal, "拉取云盘前本地保底", true).catch(() => {});
    }
    const res = await syncApi.pullBoard({ boardId, localBackupBoard: backupToPass });
    if (!res?.ok || !res.board) {
      showToast(`拉取失败：${res?.error || "请检查云盘目录"}`, "error");
      return false;
    }
    applyPulledBoardToState(res.board);
    await refreshStatus({ rerenderHome: true });
    showToast(`已从云盘拉取画布「${res.board.title || "未命名画布"}」`);
    return true;
  }

  async function pushSingleBoard(board, force = false, quiet = false) {
    if (!isAvailable() || !board) return { ok: false };
    await hydrateForSync();
    const res = await syncApi.pushBoard({ board, force });
    if (res?.status === "conflict") {
      await refreshStatus({ rerenderHome: true });
      if (!quiet) openSyncConflictDialog(res);
      return res;
    }
    if (!res?.ok) {
      if (!quiet) showToast(`上传失败：${res?.error || "请检查云盘连接"}`, "error");
      await refreshStatus({ rerenderHome: true });
      return res;
    }
    await refreshStatus({ rerenderHome: true });
    if (!quiet) showToast(`已上传画布「${board.title}」到云盘`);
    return res;
  }

  async function pullAssetsFromCloud(localBackup = null) {
    if (!isAvailable()) return false;
    const res = await syncApi.pullAssets({ localBackupAssets: localBackup });
    if (!res?.ok || !Array.isArray(res.assets)) {
      showToast(`拉取资产库失败：${res?.error || "云盘暂无资产库"}`, "error");
      return false;
    }
    state.assets = structuredClone(res.assets);
    normalizeWorkspaceState(state);
    save();
    if (typeof renderAssetsPage === "function" && !$("assets-page").hidden) renderAssetsPage();
    if (typeof renderAssetDock === "function") renderAssetDock();
    await refreshStatus({ rerenderHome: false });
    showToast(`已从云盘同步 ${state.assets.length} 项创作资产`);
    return true;
  }

  async function pushAssetsToCloud(force = false, quiet = false) {
    if (!isAvailable()) return { ok: false };
    await hydrateForSync();
    const res = await syncApi.pushAssets({ assets: state.assets || [], force });
    if (!res?.ok && !quiet) {
      if (res?.status === "conflict") showToast("创作资产库在云盘已有新版本，请在云同步中心选择覆盖或拉取", "error");
      else showToast(`上传资产库失败：${res?.error || "请检查云盘"}`, "error");
    } else if (res?.ok && !quiet) {
      showToast("已上传创作资产库到云盘");
    }
    await refreshStatus({ rerenderHome: false });
    return res;
  }

  function openSyncConflictDialog(conflict) {
    if (!conflict?.boardId) return;
    const localBoard = state.boards.find(b => b.id === conflict.boardId);
    if (!localBoard) return;
    conflictDialogOpenFor = conflict.boardId;

    const box = make("div", "sync-conflict-box");
    box.append(make("p", "", `画布「${localBoard.title}」在本机和云盘（另一台电脑）都有新改动，已自动暂停上传以防覆盖。请选择处理方式：`));

    const meta = make("div", "sync-conflict-meta");
    const left = make("div", "sync-conflict-side");
    left.append(
      make("strong", "", "本机当前版本"),
      make("span", "", `纸片数：${(localBoard.notes || []).length} 张`),
      make("span", "", `修改时间：${formatShortTime(localBoard.updated)}`)
    );
    const right = make("div", "sync-conflict-side");
    right.append(
      make("strong", "", "云盘最新版本"),
      make("span", "", `纸片数：${(conflict.cloudBoard?.notes || []).length} 张`),
      make("span", "", `修改时间：${formatShortTime(conflict.cloudUpdated)}`)
    );
    meta.append(left, right);
    box.append(meta);

    const actions = make("div", "sync-conflict-actions");
    const keepBothBtn = button("生成新副本（推荐，两份都留）", async () => {
      keepBothBtn.disabled = true;
      const copy = structuredClone(conflict.cloudBoard);
      copy.id = createId();
      copy.title = `${copy.title || localBoard.title}（云端副本 · ${formatShortTime(conflict.cloudUpdated)}）`;
      copy.syncEnabled = true;
      copy.updated = Date.now();
      state.boards.push(copy);
      normalizeWorkspaceState(state);
      save();
      await pushSingleBoard(localBoard, true, true);
      await pushSingleBoard(copy, true, true);
      boardDirtyFormal.delete(localBoard.id);
      boardLastContentSig.set(localBoard.id, computeBoardContentSig(localBoard));
      conflictDialogOpenFor = "";
      $("dialog").close();
      renderHome();
      updateSaveStatusUI("已解决冲突并同步");
      showToast(`已保留两份：原画布已上传，云端版已另存为「${copy.title}」`);
    }, "primary");

    const overwriteBtn = button("覆盖云盘（保留本机）", async () => {
      overwriteBtn.disabled = true;
      await pushSingleBoard(localBoard, true, true);
      boardDirtyFormal.delete(localBoard.id);
      boardLastContentSig.set(localBoard.id, computeBoardContentSig(localBoard));
      conflictDialogOpenFor = "";
      $("dialog").close();
      updateSaveStatusUI("已覆盖并同步");
      showToast(`已用本机版本覆盖云盘（原云端版已备份至历史快照）`);
    });

    const useCloudBtn = button("改用云盘版", async () => {
      useCloudBtn.disabled = true;
      await pullSingleBoard(conflict.boardId, structuredClone(localBoard));
      conflictDialogOpenFor = "";
      $("dialog").close();
      showToast(`已切换为云盘版本（本机原版本已备份至历史快照）`);
    });

    const laterBtn = button("暂不处理", () => {
      conflictDialogOpenFor = "";
      $("dialog").close();
    });

    actions.append(laterBtn, useCloudBtn, overwriteBtn, keepBothBtn);
    box.append(actions);
    showDialog("发现云同步冲突", box);
    $("dialog").classList.add("prefs-dialog");
  }

  async function runAutoPush() {
    if (!isAvailable() || !isEnabled()) return;
    if (autoPushInFlight) { autoPushPending = true; return; }
    autoPushInFlight = true;
    autoPushPending = false;
    try {
      const inspected = await refreshStatus({ rerenderHome: false });
      if (!inspected?.ok || !inspected.config?.enabled) return;
      let firstConflict = null;
      for (const row of inspected.boards || []) {
        if (!row.syncEnabled || row.status !== "local-newer") continue;
        const board = state.boards.find(b => b.id === row.id);
        if (!board) continue;
        const res = await syncApi.pushBoard({ board, force: false });
        if (res?.status === "conflict" && !firstConflict) {
          firstConflict = res;
        }
      }
      if (inspected.assets?.status === "local-newer") {
        await syncApi.pushAssets({ assets: state.assets || [], force: false });
      }
      await refreshStatus({ rerenderHome: true });
      if (firstConflict && !$("dialog").open && conflictDialogOpenFor !== firstConflict.boardId) {
        openSyncConflictDialog(firstConflict);
      }
    } finally {
      autoPushInFlight = false;
      if (autoPushPending) {
        autoPushPending = false;
        scheduleAutoPush(1800);
      }
    }
  }

  function scheduleAutoPush(delay = 2200) {
    if (!isAvailable() || !isEnabled()) return;
    if (autoPushTimer) clearTimeout(autoPushTimer);
    autoPushTimer = setTimeout(() => {
      autoPushTimer = 0;
      runAutoPush();
    }, delay);
  }

  async function flushAutoPush() {
    if (!isAvailable() || !isEnabled()) return;
    if (autoPushTimer) {
      clearTimeout(autoPushTimer);
      autoPushTimer = 0;
      await runAutoPush();
    }
  }

  async function openCloudSyncDialog(forceSetup = false) {
    if (!isAvailable()) {
      showToast("云盘双向同步仅在桌面版（Windows / Mac）中可用");
      return;
    }
    const inspected = await refreshStatus({ rerenderHome: false });
    const cfg = inspected?.config || (await syncApi.getConfig());
    const wrap = make("div", "sync-center");

    if (!cfg?.enabled || forceSetup) {
      const providers = await syncApi.detectProviders();
      wrap.append(make("p", "prefs-row-desc", "选择一个你正在使用的网盘客户端，软件会自动在其中创建「拾页笔记同步」目录，并在本机软件专属目录建立对比文件。新电脑打开选同一个网盘即可一键识别拉取。"));

      const grid = make("div", "sync-provider-grid");
      if (providers.length) {
        for (const p of providers) {
          const card = make("div", "sync-provider-card");
          const info = make("div", "sync-provider-info");
          const title = make("div", "sync-provider-title", p.name);
          if (p.hasExisting) {
            title.append(make("span", "sync-pill is-synced", `已发现 ${p.existingBoardCount} 个云端画布`));
          }
          info.append(title, make("div", "sync-provider-path", p.syncDir));
          const pickBtn = button(p.hasExisting ? "一键接入同步" : "一键创建同步目录", async () => {
            pickBtn.disabled = true;
            const res = await syncApi.setup({ providerId: p.id, providerName: p.name, rootDir: p.rootDir });
            if (res?.ok) {
              await refreshStatus({ rerenderHome: true });
              showToast(res.hasExisting
                ? `已接入「${p.name}」，发现 ${res.existingBoardCount} 个云端画布，请按需拉取`
                : `已在「${p.name}」创建拾页笔记同步目录`);
              openCloudSyncDialog(false);
            } else {
              pickBtn.disabled = false;
              showToast(res?.error || "创建同步目录失败", "error");
            }
          }, "primary");
          card.append(info, pickBtn);
          grid.append(card);
        }
      } else {
        grid.append(make("div", "sync-guide-box", "未自动检测到 OneDrive / iCloud / 百度网盘同步空间默认目录，你可以点击下方按钮手动选择任意网盘同步文件夹。"));
      }
      wrap.append(grid);

      const guide = make("div", "sync-guide-box");
      guide.innerHTML = "<strong>百度网盘同步提示：</strong>在百度网盘电脑端开启「同步空间」后，点下方「手动选择网盘目录」选中同步空间文件夹即可；软件会自动在里面建好 <code>拾页笔记同步</code> 子目录，绝不弄乱你的网盘根目录。";
      wrap.append(guide);

      const foot = make("div", "prefs-footer");
      const manualBtn = button("手动选择网盘文件夹…", async () => {
        const res = await syncApi.chooseDir();
        if (res?.canceled) return;
        if (res?.ok) {
          await refreshStatus({ rerenderHome: true });
          showToast("已绑定云盘同步目录");
          openCloudSyncDialog(false);
        } else {
          showToast(res?.error || "绑定失败", "error");
        }
      });
      const rightActs = make("div", "desktop-settings-actions");
      if (cfg?.enabled) rightActs.append(button("返回同步列表", () => openCloudSyncDialog(false)));
      rightActs.append(button("关闭", () => $("dialog").close()));
      foot.append(manualBtn, rightActs);
      wrap.append(foot);

      showDialog("一键配置云盘同步", wrap);
      $("dialog").classList.add("prefs-dialog");
      return;
    }

    // Connected view: Per-board Sync Center!
    const topCard = make("section", "desktop-settings-card");
    const topHead = make("div", "desktop-settings-head");
    const statusText = {
      synced: "全部已同步",
      pending: "有云端更新或本地改动",
      conflict: "存在冲突待处理",
      error: "目录不可访问",
    }[inspected?.overallStatus] || "已连接";
    const statusCls = inspected?.overallStatus === "synced" ? "is-synced"
      : inspected?.overallStatus === "conflict" || inspected?.overallStatus === "error" ? "is-conflict"
      : "is-pending";
    topHead.append(
      make("h3", "", `${cfg.providerName || "云盘同步"}`),
      make("span", `sync-pill ${statusCls}`, statusText)
    );
    topCard.append(
      topHead,
      make("p", "desktop-settings-path", `云盘目录：${cfg.cloudDir}`),
      make("p", "desktop-settings-meta", `本机对比目录：${cfg.localDir} · 上次同步：${formatDesktopTime(cfg.lastSyncAt)}`)
    );

    const topActs = make("div", "desktop-settings-actions");
    const remoteRows = (inspected?.boards || []).filter(r => r.status === "remote-newer" || r.status === "cloud-only");
    const localRows = (inspected?.boards || []).filter(r => r.syncEnabled && r.status === "local-newer");
    if (remoteRows.length) {
      topActs.append(button(`一键拉取 ${remoteRows.length} 个云端更新`, async () => {
        for (const r of remoteRows) await pullSingleBoard(r.id);
        openCloudSyncDialog(false);
      }, "primary"));
    }
    if (localRows.length) {
      topActs.append(button(`上传 ${localRows.length} 个本地改动`, async () => {
        for (const r of localRows) {
          const b = state.boards.find(x => x.id === r.id);
          if (b) {
            const res = await pushSingleBoard(b, false, false);
            if (res?.status === "conflict") return;
          }
        }
        openCloudSyncDialog(false);
      }, remoteRows.length ? "" : "primary"));
    }
    topActs.append(
      button("刷新检查", () => openCloudSyncDialog(false)),
      button("打开云盘目录", () => syncApi.openDir("cloud")),
      button("打开对比目录", () => syncApi.openDir("local")),
      button("更换云盘", () => openCloudSyncDialog(true)),
      button("断开", async () => {
        await syncApi.disable();
        await refreshStatus({ rerenderHome: true });
        showToast("已断开云盘同步（云盘和本机文件均完整保留）");
        openCloudSyncDialog(true);
      }, "danger")
    );
    topCard.append(topActs);
    wrap.append(topCard);

    // Per-board selective sync list
    const listWrap = make("ul", "sync-board-list");
    const pillMeta = {
      synced: ["已同步", "is-synced"],
      "local-newer": ["待上传", "is-pending"],
      "remote-newer": ["云盘有新版", "is-pending"],
      "cloud-only": ["仅在云盘", "is-cloud"],
      conflict: ["有冲突", "is-conflict"],
      "local-only": ["仅存本机", "is-local"],
    };

    const rows = inspected?.boards || [];
    if (!rows.length) {
      listWrap.append(make("li", "sync-guide-box", "本机和云盘中还没有画布，新建画布后将默认自动参与云同步。"));
    } else {
      for (const row of rows) {
        const li = make("li", `sync-board-row${row.status === "conflict" ? " is-conflict" : ""}`);
        li.dataset.syncBoardRow = row.id;

        if (row.hasLocal) {
          const chk = make("input", "sync-board-check");
          chk.type = "checkbox";
          chk.checked = row.syncEnabled;
          chk.title = row.syncEnabled ? "取消勾选则此画布仅存本机，不自动上传" : "勾选后此画布保存时自动上传到云盘";
          chk.addEventListener("change", async () => {
            const b = state.boards.find(x => x.id === row.id);
            if (!b) return;
            b.syncEnabled = chk.checked;
            save();
            if (b.syncEnabled) {
              const res = await pushSingleBoard(b, false, false);
              if (res?.status === "conflict") return;
            }
            openCloudSyncDialog(false);
          });
          li.append(chk);
        }

        const meta = make("div", "sync-board-meta");
        meta.append(
          make("span", "sync-board-title", row.title),
          make("span", "sync-board-sub", `${row.noteCount} 张纸片${row.cloudUpdated ? ` · 云端 ${formatShortTime(row.cloudUpdated)}` : ""}`)
        );
        const [pTxt, pCls] = pillMeta[row.status] || ["已同步", "is-synced"];
        const acts = make("div", "sync-board-actions");
        acts.append(make("span", `sync-pill ${pCls}`, pTxt));

        if (row.status === "cloud-only" || row.status === "remote-newer") {
          acts.append(button("拉取", async () => {
            await pullSingleBoard(row.id);
            openCloudSyncDialog(false);
          }, "primary"));
        } else if (row.status === "local-newer") {
          acts.append(button("上传", async () => {
            const b = state.boards.find(x => x.id === row.id);
            if (!b) return;
            const res = await pushSingleBoard(b, false, false);
            if (res?.status !== "conflict") openCloudSyncDialog(false);
          }));
        } else if (row.status === "conflict") {
          acts.append(button("处理冲突", async () => {
            const b = state.boards.find(x => x.id === row.id);
            if (!b) return;
            await pushSingleBoard(b, false, false);
          }, "danger-primary"));
        }

        li.append(meta, acts);
        listWrap.append(li);
      }
    }

    // Separate Assets Library row
    const aInfo = inspected?.assets || { status: "synced", localCount: 0, cloudCount: 0 };
    const aRow = make("li", `sync-board-row${aInfo.status === "conflict" ? " is-conflict" : ""}`);
    const aMeta = make("div", "sync-board-meta");
    aMeta.append(
      make("span", "sync-board-title", "创作资产库（角色 / 场景 / 道具）"),
      make("span", "sync-board-sub", `本机 ${aInfo.localCount} 项 · 云盘 ${aInfo.cloudCount} 项`)
    );
    const [aTxt, aCls] = pillMeta[aInfo.status] || ["已同步", "is-synced"];
    const aActs = make("div", "sync-board-actions");
    aActs.append(make("span", `sync-pill ${aCls}`, aTxt));
    if (aInfo.status === "remote-newer" || aInfo.status === "conflict") {
      aActs.append(button("拉取资产库", async () => {
        await pullAssetsFromCloud(aInfo.status === "conflict" ? structuredClone(state.assets) : null);
        openCloudSyncDialog(false);
      }, "primary"));
    }
    if (aInfo.status === "local-newer" || aInfo.status === "conflict") {
      aActs.append(button(aInfo.status === "conflict" ? "覆盖云盘资产库" : "上传资产库", async () => {
        await pushAssetsToCloud(aInfo.status === "conflict");
        openCloudSyncDialog(false);
      }));
    }
    aRow.append(aMeta, aActs);
    listWrap.append(aRow);
    wrap.append(listWrap);

    const foot = make("div", "prefs-footer");
    foot.append(
      make("span", "prefs-footer-hint", "按 Ctrl+S 正式保存时经中间对比文件上传 · 云端更新由你手动点拉取"),
      button("完成", () => $("dialog").close(), "primary")
    );
    wrap.append(foot);

    showDialog("云同步中心（单画布独立同步）", wrap);
    $("dialog").classList.add("prefs-dialog");
  }

  if (homeBtn && !homeBtn.dataset.bound) {
    homeBtn.dataset.bound = "1";
    homeBtn.addEventListener("click", () => {
      if (window.GitHubSync?.isEnabled?.() || !isAvailable()) {
        window.GitHubSync?.openDialog?.();
      } else {
        openCloudSyncDialog(false);
      }
    });
  }
  if (isAvailable()) {
    syncApi.onRemoteChanged?.(() => {
      refreshStatus({ notifyRemote: true, rerenderHome: true });
    });
    setTimeout(() => { refreshStatus({ notifyRemote: true, rerenderHome: true }); }, 600);
  }
  updateSidebarButton();

  window.CloudSync = {
    isAvailable,
    isEnabled,
    getBoardStatus,
    getLastInspection,
    refreshStatus,
    scheduleAutoPush,
    flushAutoPush,
    pushSingleBoard,
    pullSingleBoard,
    openDialog: openCloudSyncDialog,
    openConflictDialog: openSyncConflictDialog,
  };
})();

// =========================================================================
// Cross-Device GitHub Private-Repo HTTPS 3-Way Sync (Win / Mac / iPhone)
// Zero server cost; each user binds their own private GitHub repository.
// Stores per-board JSON + deduplicated media + per-item auto-merged assets.
// =========================================================================
(() => {
  const CFG_KEY = "shiyebiji.ghSync.config.v1";
  const BASE_KEY = "shiyebiji.ghSync.baselines.v1";
  const PAIR_PREFIX = "SYB-GH1:";
  const MAX_MEDIA_BYTES = 10 * 1024 * 1024;
  const MEDIA_REF_PREFIX = "gh-media://";

  function detectDefaultDeviceName() {
    const ua = navigator.userAgent || "";
    if (/iPhone/i.test(ua)) return "iPhone";
    if (/iPad/i.test(ua)) return "iPad";
    if (/Android/i.test(ua)) return "Android";
    if (window.ShiyeDesktop?.platform === "darwin" || /Macintosh|Mac OS/i.test(ua)) return "Mac";
    if (window.ShiyeDesktop?.platform === "win32" || /Windows/i.test(ua)) return "Windows";
    return "Web 设备";
  }

  function loadConfig() {
    const fallback = {
      enabled: false,
      owner: "",
      repo: "",
      branch: "main",
      token: "",
      deviceName: detectDefaultDeviceName(),
      lastSyncAt: 0,
      lastError: "",
    };
    try {
      const raw = localStorage.getItem(CFG_KEY);
      if (!raw) return fallback;
      const p = JSON.parse(raw);
      return {
        enabled: Boolean(p?.enabled && p?.owner && p?.repo && p?.token),
        owner: String(p?.owner || "").trim(),
        repo: String(p?.repo || "").trim(),
        branch: String(p?.branch || "main").trim() || "main",
        token: String(p?.token || "").trim(),
        deviceName: String(p?.deviceName || detectDefaultDeviceName()).trim() || detectDefaultDeviceName(),
        lastSyncAt: Number(p?.lastSyncAt) || 0,
        lastError: String(p?.lastError || ""),
      };
    } catch {
      return fallback;
    }
  }

  function saveConfig(patch) {
    const cur = loadConfig();
    const next = { ...cur, ...(patch || {}) };
    next.owner = String(next.owner || "").trim();
    next.repo = String(next.repo || "").trim();
    next.branch = String(next.branch || "main").trim() || "main";
    next.token = String(next.token || "").trim();
    next.deviceName = String(next.deviceName || detectDefaultDeviceName()).trim() || detectDefaultDeviceName();
    if (!next.owner || !next.repo || !next.token) next.enabled = false;
    try { localStorage.setItem(CFG_KEY, JSON.stringify(next)); } catch {}
    syncSidebarButton();
    return next;
  }

  function loadBaselines() {
    const empty = { boards: {}, assets: { baseHash: "", remoteSha: "", itemHashes: {}, syncedAt: 0 }, indexSha: "" };
    try {
      const raw = localStorage.getItem(BASE_KEY);
      if (!raw) return empty;
      const p = JSON.parse(raw);
      return {
        boards: p?.boards && typeof p.boards === "object" ? p.boards : {},
        assets: p?.assets && typeof p.assets === "object"
          ? {
              baseHash: String(p.assets.baseHash || ""),
              remoteSha: String(p.assets.remoteSha || ""),
              itemHashes: p.assets.itemHashes && typeof p.assets.itemHashes === "object" ? p.assets.itemHashes : {},
              syncedAt: Number(p.assets.syncedAt) || 0,
            }
          : empty.assets,
        indexSha: String(p?.indexSha || ""),
      };
    } catch {
      return empty;
    }
  }

  function saveBaselines(next) {
    try { localStorage.setItem(BASE_KEY, JSON.stringify(next)); } catch {}
  }

  function parseRepoSpec(input) {
    const s = String(input || "").trim().replace(/\.git$/i, "").replace(/\/+$/, "");
    const mUrl = s.match(/github\.com\/([^/\s]+)\/([^/\s]+)/i);
    if (mUrl) return { owner: mUrl[1], repo: mUrl[2] };
    const mPair = s.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
    if (mPair) return { owner: mPair[1], repo: mPair[2] };
    return null;
  }

  function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(String(str || ""));
    let binary = "";
    const chunk = 8192;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function base64ToUtf8(b64) {
    const clean = String(b64 || "").replace(/\s+/g, "");
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder("utf-8").decode(bytes);
  }

  function makePairingCode(cfg = loadConfig()) {
    if (!cfg.owner || !cfg.repo || !cfg.token) return "";
    const payload = JSON.stringify({ o: cfg.owner, r: cfg.repo, b: cfg.branch || "main", t: cfg.token });
    return PAIR_PREFIX + utf8ToBase64(payload).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function parsePairingCode(code) {
    const raw = String(code || "").trim();
    if (!raw.startsWith(PAIR_PREFIX)) return null;
    try {
      const b64 = raw.slice(PAIR_PREFIX.length).replace(/-/g, "+").replace(/_/g, "/");
      const pad = b64.length % 4 ? "=".repeat(4 - (b64.length % 4)) : "";
      const parsed = JSON.parse(base64ToUtf8(b64 + pad));
      if (!parsed?.o || !parsed?.r || !parsed?.t) return null;
      return {
        owner: String(parsed.o).trim(),
        repo: String(parsed.r).trim(),
        branch: String(parsed.b || "main").trim() || "main",
        token: String(parsed.t).trim(),
      };
    } catch {
      return null;
    }
  }

  async function sha256Hex(str) {
    const text = String(str || "");
    if (typeof crypto !== "undefined" && crypto.subtle?.digest) {
      try {
        const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
        return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
      } catch {}
    }
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
      const ch = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
  }

  async function safeBoardFileName(boardId) {
    const raw = String(boardId || "board");
    if (/^[a-z0-9_-]{1,64}$/.test(raw)) return `${raw}.json`;
    const clean = raw.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 36) || "board";
    const digest = await sha256Hex(raw);
    return `${clean}-${digest.slice(0, 12)}.json`;
  }

  function apiBaseUrl() {
    const custom = typeof window.__GH_SYNC_API_BASE === "string" ? window.__GH_SYNC_API_BASE.trim() : "";
    return (custom || "https://api.github.com").replace(/\/+$/, "");
  }

  async function ghRequest(cfg, apiPath, { method = "GET", body = null, timeoutMs = 20000, retries = 2 } = {}) {
    const url = `${apiBaseUrl()}${apiPath}`;
    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const headers = {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${cfg.token}`,
          "X-GitHub-Api-Version": "2022-11-28",
        };
        if (body !== null) headers["Content-Type"] = "application/json";
        const resp = await fetch(url, {
          method,
          headers,
          body: body !== null ? JSON.stringify(body) : undefined,
          cache: "no-store",
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        if (resp.status >= 500 && attempt < retries) {
          await new Promise(r => setTimeout(r, 450 * (attempt + 1)));
          continue;
        }
        let data = null;
        try { data = await resp.json(); } catch {}
        return { ok: resp.ok, status: resp.status, data };
      } catch (err) {
        clearTimeout(timer);
        lastErr = err;
        if (attempt < retries) {
          await new Promise(r => setTimeout(r, 450 * (attempt + 1)));
          continue;
        }
      }
    }
    return { ok: false, status: 0, error: lastErr?.name === "AbortError" ? "连接 GitHub 超时" : "无法连接 GitHub（请检查网络）" };
  }

  function explainGhError(res) {
    if (!res) return "未知网络错误";
    if (res.error) return res.error;
    if (res.status === 401) return "GitHub 令牌无效或已过期，请重新生成令牌";
    if (res.status === 403) return "令牌权限不足，请确认已勾选该仓库的 Contents 读写权限";
    if (res.status === 404) return "未找到该仓库，请检查「用户名/仓库名」是否正确";
    if (res.status === 409) return "云端文件刚被另一台设备更新，请重试同步";
    if (res.status === 422) return `请求被 GitHub 拒绝（HTTP 422：${res.data?.message || "请检查仓库分支或文件冲突"}）`;
    return res.data?.message || `GitHub 返回异常（HTTP ${res.status}）`;
  }

  async function readRepoJson(cfg, filePath) {
    const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
    const res = await ghRequest(cfg, `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodedPath}?ref=${encodeURIComponent(cfg.branch || "main")}`, {
      timeoutMs: 25000,
    });
    if (res.status === 404) return { ok: true, missing: true, sha: "", data: null };
    if (!res.ok) return { ok: false, status: res.status, error: explainGhError(res) };
    try {
      let b64 = String(res.data?.content || "");
      // GitHub Contents API omits `content` for files > 1 MB; fall back to Git Blobs API (up to 100 MB)
      if (!b64.trim() && res.data?.sha) {
        const blobRes = await ghRequest(cfg, `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/git/blobs/${encodeURIComponent(res.data.sha)}`, {
          timeoutMs: 45000,
        });
        if (!blobRes.ok) return { ok: false, status: blobRes.status, error: explainGhError(blobRes) };
        b64 = String(blobRes.data?.content || "");
      }
      const text = base64ToUtf8(b64);
      return { ok: true, missing: false, sha: String(res.data?.sha || ""), data: JSON.parse(text) };
    } catch {
      return { ok: false, status: 500, error: `解析云端文件 ${filePath} 失败` };
    }
  }

  async function writeRepoJson(cfg, filePath, obj, sha = "", message = "Sync from ShiyeBiji") {
    const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
    const contentB64 = utf8ToBase64(JSON.stringify(obj));
    const doPut = async useSha => {
      const payload = {
        message,
        content: contentB64,
        branch: cfg.branch || "main",
      };
      if (useSha) payload.sha = useSha;
      return ghRequest(cfg, `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodedPath}`, {
        method: "PUT",
        body: payload,
        timeoutMs: 45000,
        retries: 2,
      });
    };
    let res = await doPut(sha);
    // If GitHub says 422 ("sha wasn't supplied") or 409 because a previous attempt already created/updated the file, fetch fresh sha and retry once
    if (!res.ok && (res.status === 422 || res.status === 409)) {
      const fresh = await ghRequest(cfg, `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodedPath}?ref=${encodeURIComponent(cfg.branch || "main")}`, {
        timeoutMs: 20000,
        retries: 1,
      });
      if (fresh.ok && fresh.data?.sha && fresh.data.sha !== sha) {
        res = await doPut(String(fresh.data.sha));
      }
    }
    if (!res.ok) return { ok: false, status: res.status, error: explainGhError(res) };
    return { ok: true, sha: String(res.data?.content?.sha || "") };
  }

  async function deleteRepoFile(cfg, filePath, sha, message = "Delete file from ShiyeBiji") {
    const encodedPath = filePath.split("/").map(encodeURIComponent).join("/");
    const res = await ghRequest(cfg, `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodedPath}`, {
      method: "DELETE",
      body: { message, sha, branch: cfg.branch || "main" },
      retries: 1,
    });
    if (res.status === 404) return { ok: true, alreadyMissing: true };
    if (!res.ok) return { ok: false, status: res.status, error: explainGhError(res) };
    return { ok: true };
  }

  function normalizeTitleKey(title) {
    return String(title || "").trim().toLowerCase();
  }

  function relinkLocalBoardId(localBoard, nextId) {
    const oldId = localBoard?.id;
    if (!oldId || !nextId || oldId === nextId) return;
    localBoard.id = nextId;
    state.recent = (state.recent || []).map(id => (id === oldId ? nextId : id));
    if (active === localBoard) active.id = nextId;
    if (boardDirtyFormal.has(oldId)) {
      boardDirtyFormal.delete(oldId);
      boardDirtyFormal.add(nextId);
    }
    if (boardLastContentSig.has(oldId)) {
      boardLastContentSig.set(nextId, boardLastContentSig.get(oldId));
      boardLastContentSig.delete(oldId);
    }
    boardStatusMap.delete(oldId);
  }

  const uploadedMediaSet = new Set();
  const mediaDataCache = new Map();

  function isDataImageUrl(v) {
    return typeof v === "string" && /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(v);
  }

  async function extractAndDedupeMedia(cloneObj) {
    const foundMedia = new Map();
    const walk = async node => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          if (isDataImageUrl(node[i])) {
            const h = await sha256Hex(node[i]);
            foundMedia.set(h, node[i]);
            node[i] = `${MEDIA_REF_PREFIX}${h}`;
          } else {
            await walk(node[i]);
          }
        }
        return;
      }
      for (const k of Object.keys(node)) {
        const v = node[k];
        if (isDataImageUrl(v)) {
          const h = await sha256Hex(v);
          foundMedia.set(h, v);
          node[k] = `${MEDIA_REF_PREFIX}${h}`;
        } else if (v && typeof v === "object") {
          await walk(v);
        }
      }
    };
    await walk(cloneObj);
    return foundMedia;
  }

  async function restoreMediaRefs(cfg, cloneObj) {
    const missingRefs = new Set();
    const collect = node => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (const item of node) {
          if (typeof item === "string" && item.startsWith(MEDIA_REF_PREFIX)) missingRefs.add(item.slice(MEDIA_REF_PREFIX.length));
          else collect(item);
        }
        return;
      }
      for (const k of Object.keys(node)) {
        const v = node[k];
        if (typeof v === "string" && v.startsWith(MEDIA_REF_PREFIX)) missingRefs.add(v.slice(MEDIA_REF_PREFIX.length));
        else if (v && typeof v === "object") collect(v);
      }
    };
    collect(cloneObj);

    for (const h of missingRefs) {
      if (mediaDataCache.has(h)) continue;
      const got = await readRepoJson(cfg, `media/${h}.json`);
      if (got.ok && !got.missing && isDataImageUrl(got.data?.dataUrl)) {
        mediaDataCache.set(h, got.data.dataUrl);
        uploadedMediaSet.add(h);
      }
    }

    const replace = node => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          if (typeof node[i] === "string" && node[i].startsWith(MEDIA_REF_PREFIX)) {
            const h = node[i].slice(MEDIA_REF_PREFIX.length);
            if (mediaDataCache.has(h)) node[i] = mediaDataCache.get(h);
          } else {
            replace(node[i]);
          }
        }
        return;
      }
      for (const k of Object.keys(node)) {
        const v = node[k];
        if (typeof v === "string" && v.startsWith(MEDIA_REF_PREFIX)) {
          const h = v.slice(MEDIA_REF_PREFIX.length);
          if (mediaDataCache.has(h)) node[k] = mediaDataCache.get(h);
        } else if (v && typeof v === "object") {
          replace(v);
        }
      }
    };
    replace(cloneObj);
  }

  async function ensureMediaUploaded(cfg, mediaMap) {
    for (const [h, dataUrl] of mediaMap.entries()) {
      mediaDataCache.set(h, dataUrl);
      if (uploadedMediaSet.has(h)) continue;
      const approxBytes = Math.ceil(dataUrl.length * 0.75);
      if (approxBytes > MAX_MEDIA_BYTES) {
        throw new Error(`单张配图超过 10 MB 限制，请压缩图片后再同步`);
      }
      const exists = await readRepoJson(cfg, `media/${h}.json`);
      if (exists.ok && !exists.missing) {
        uploadedMediaSet.add(h);
        continue;
      }
      const put = await writeRepoJson(cfg, `media/${h}.json`, { sha256: h, dataUrl }, "", `Upload media ${h.slice(0, 10)}`);
      if (!put.ok && put.status !== 422 && put.status !== 409) {
        throw new Error(`上传配图失败：${put.error}`);
      }
      uploadedMediaSet.add(h);
    }
  }

  async function prepareBoardPayload(board) {
    if (window.MediaStore?.hydrateState) {
      try { await window.MediaStore.hydrateState({ boards: [board], assets: [] }); } catch {}
    }
    const clean = structuredClone(board);
    delete clean.camera;
    for (const n of clean.notes || []) {
      delete n._renderedWidth;
      delete n._renderedHeight;
    }
    const mediaMap = await extractAndDedupeMedia(clean);
    const hashObj = structuredClone(clean);
    delete hashObj.updated;
    const hash = await sha256Hex(JSON.stringify(hashObj));
    const stats = typeof countBoardStats === "function" ? countBoardStats(board) : { noteCount: (board.notes || []).length, charCount: 0 };
    return { clean, mediaMap, hash, stats };
  }

  async function prepareAssetsPayload(assetsList) {
    if (window.MediaStore?.hydrateState) {
      try { await window.MediaStore.hydrateState({ boards: [], assets: assetsList }); } catch {}
    }
    const clean = structuredClone(Array.isArray(assetsList) ? assetsList : []);
    const mediaMap = await extractAndDedupeMedia(clean);
    const itemHashes = {};
    for (const a of clean) {
      if (!a?.id) continue;
      const copy = structuredClone(a);
      delete copy.updated;
      itemHashes[a.id] = await sha256Hex(JSON.stringify(copy));
    }
    const sortedForHash = clean.slice().sort((a, b) => String(a.id || "").localeCompare(String(b.id || ""))).map(a => {
      const c = structuredClone(a);
      delete c.updated;
      return c;
    });
    const hash = await sha256Hex(JSON.stringify(sortedForHash));
    return { clean, mediaMap, hash, itemHashes };
  }

  let syncInFlight = false;
  let syncPending = false;
  let autoPushTimer = 0;
  let lastAutoCheckAt = 0;
  let pendingConflicts = [];
  let hasLocalUnsyncedHint = false;
  const boardStatusMap = new Map();
  let lastInspection = null;
  let lastRemoteIndex = null;
  let lastRemoteAssetsList = null;
  let lastRemoteAssetsSha = "";
  let pendingCloudBoardCount = 0;
  let pendingCloudAssetCount = 0;

  function assetKindLabel(kind) {
    return { character: "角色", scene: "场景", prop: "道具" }[kind] || "资产";
  }

  function assetNameKey(asset) {
    return `${String(asset?.kind || "character")}::${normalizeTitleKey(asset?.name)}`;
  }

  function isAssetLinkedToBoards(asset, boards) {
    if (!asset || !Array.isArray(boards) || !boards.length) return false;
    const proj = normalizeTitleKey(asset.project);
    const rawTerms = String(asset.linkTerms || asset.name || "")
      .split(/[、,，;；/|\s]+/)
      .map(s => s.trim().toLowerCase())
      .filter(Boolean);
    const nameKey = normalizeTitleKey(asset.name);
    if (nameKey && !rawTerms.includes(nameKey)) rawTerms.unshift(nameKey);

    for (const b of boards) {
      if (!b || b.syncEnabled === false) continue;
      const bTitle = normalizeTitleKey(b.title);
      if (proj && bTitle && (bTitle === proj || bTitle.includes(proj) || proj.includes(bTitle))) {
        return true;
      }
      for (const n of b.notes || []) {
        if (!n) continue;
        const nTerms = normalizeTitleKey(n.linkTerms);
        const nTitle = normalizeTitleKey(n.paperTitle);
        for (const t of rawTerms) {
          if (nTerms && nTerms.includes(t)) return true;
          if (nTitle && nTitle.includes(t)) return true;
          if (t.length >= 2) {
            const body = normalizeTitleKey(n.body);
            if (body && body.includes(t)) return true;
            for (const c of n.contents || []) {
              const ct = normalizeTitleKey(c?.text);
              if (ct && ct.includes(t)) return true;
            }
          }
        }
      }
      for (const it of b.items || []) {
        const itText = normalizeTitleKey(it?.text);
        if (!itText) continue;
        for (const t of rawTerms) {
          if (t.length >= 2 && itText.includes(t)) return true;
        }
      }
    }
    return false;
  }

  function isEnabled() {
    return loadConfig().enabled;
  }

  function formatShortTime(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function getBoardStatus(boardId) {
    if (!isEnabled() || !boardId) return "";
    const localBoard = (state.boards || []).find(b => b.id === boardId);
    if (localBoard && localBoard.syncEnabled === false) return "local-only";
    if (pendingConflicts.some(c => c.kind === "board" && c.boardId === boardId)) return "conflict";
    if (boardDirtyFormal.has(boardId)) return "local-newer";
    if (boardStatusMap.has(boardId)) return boardStatusMap.get(boardId);
    const baselines = loadBaselines();
    return baselines.boards?.[boardId]?.baseHash ? "synced" : "local-newer";
  }

  function recomputeUnsyncedHint() {
    if (pendingConflicts.length > 0) {
      hasLocalUnsyncedHint = true;
      return;
    }
    let dirty = false;
    for (const b of state.boards || []) {
      if (!b || b.syncEnabled === false) continue;
      const st = getBoardStatus(b.id);
      if (st && st !== "synced" && st !== "local-only") {
        dirty = true;
        break;
      }
    }
    hasLocalUnsyncedHint = dirty;
  }

  async function inspectStatus({ fetchRemote = true } = {}) {
    const cfg = loadConfig();
    if (!cfg.enabled) return null;
    const baselines = loadBaselines();
    let remoteIndex = lastRemoteIndex;
    if (fetchRemote || !remoteIndex) {
      const idxRead = await readRepoJson(cfg, "index.json");
      if (!idxRead.ok) {
        saveConfig({ lastError: idxRead.error });
        syncSidebarButton();
        return lastInspection || { overallStatus: "error", error: idxRead.error, boards: [], assets: { status: "error", localCount: (state.assets || []).length, remoteCount: 0 } };
      }
      remoteIndex = idxRead.missing || !idxRead.data || typeof idxRead.data !== "object"
        ? { version: 1, boards: {}, assets: null }
        : idxRead.data;
      if (!remoteIndex.boards || typeof remoteIndex.boards !== "object") remoteIndex.boards = {};
      lastRemoteIndex = remoteIndex;
    }

    const localAllMap = new Map((state.boards || []).filter(Boolean).map(b => [b.id, b]));
    const remoteBoardsObj = remoteIndex.boards || {};
    const matchedLocalIds = new Set();
    const matchedRemoteIds = new Set();

    // Detect unmatched local & remote boards sharing the exact same title
    const sameTitlePairs = [];
    const unmatchedRemoteByTitle = new Map();
    for (const [rid, rmeta] of Object.entries(remoteBoardsObj)) {
      if (localAllMap.has(rid)) continue;
      if ((state.trash || []).some(t => t?.id === rid)) continue;
      const tKey = normalizeTitleKey(rmeta?.title);
      if (tKey && !unmatchedRemoteByTitle.has(tKey)) unmatchedRemoteByTitle.set(tKey, { rid, rmeta });
    }
    for (const [lid, lboard] of localAllMap.entries()) {
      if (remoteBoardsObj[lid] || lboard.syncEnabled === false) continue;
      const tKey = normalizeTitleKey(lboard.title);
      if (tKey && unmatchedRemoteByTitle.has(tKey)) {
        const pair = unmatchedRemoteByTitle.get(tKey);
        unmatchedRemoteByTitle.delete(tKey);
        sameTitlePairs.push({ localBoard: lboard, remoteId: pair.rid, remoteMeta: pair.rmeta });
        matchedLocalIds.add(lid);
        matchedRemoteIds.add(pair.rid);
      }
    }

    const rows = [];
    for (const pair of sameTitlePairs) {
      const { localBoard, remoteId, remoteMeta } = pair;
      const stats = typeof countBoardStats === "function" ? countBoardStats(localBoard) : { noteCount: (localBoard.notes || []).length, charCount: 0 };
      const { hash: localHash } = await prepareBoardPayload(localBoard);
      const status = localHash === String(remoteMeta.hash || "") ? "synced" : "conflict";
      boardStatusMap.set(localBoard.id, status);
      boardStatusMap.set(remoteId, status);
      rows.push({
        id: localBoard.id,
        remoteId,
        title: localBoard.title || remoteMeta.title || "未命名画布",
        noteCount: stats.noteCount,
        charCount: stats.charCount,
        hasLocal: true,
        hasRemote: true,
        syncEnabled: true,
        status,
        sameTitleMatch: true,
        localUpdated: localBoard.updated || 0,
        remoteUpdated: remoteMeta.updatedAt || 0,
        remoteBy: remoteMeta.updatedBy || "",
      });
    }

    const allIds = new Set([...localAllMap.keys(), ...Object.keys(remoteBoardsObj)]);
    for (const bid of allIds) {
      if (matchedLocalIds.has(bid) || matchedRemoteIds.has(bid)) continue;
      const localBoard = localAllMap.get(bid) || null;
      const remoteMeta = remoteBoardsObj[bid] || null;
      if (!localBoard && (state.trash || []).some(t => t?.id === bid)) continue;

      let status = "synced";
      let noteCount = remoteMeta?.noteCount ?? 0;
      let charCount = remoteMeta?.charCount ?? 0;

      if (localBoard) {
        const stats = typeof countBoardStats === "function" ? countBoardStats(localBoard) : { noteCount: (localBoard.notes || []).length, charCount: 0 };
        noteCount = stats.noteCount;
        charCount = stats.charCount;
      }

      if (localBoard && localBoard.syncEnabled === false) {
        status = "local-only";
      } else if (pendingConflicts.some(c => c.kind === "board" && c.boardId === bid)) {
        status = "conflict";
      } else if (localBoard && !remoteMeta) {
        status = "local-newer";
      } else if (!localBoard && remoteMeta) {
        status = "cloud-only";
      } else if (localBoard && remoteMeta) {
        const { hash: localHash } = await prepareBoardPayload(localBoard);
        const remoteHash = String(remoteMeta.hash || "");
        const baseHash = baselines.boards[bid]?.baseHash || "";
        if (localHash === remoteHash) {
          status = "synced";
        } else {
          const localChanged = !baseHash || localHash !== baseHash;
          const remoteChanged = !baseHash || remoteHash !== baseHash;
          if (localChanged && !remoteChanged) status = "local-newer";
          else if (!localChanged && remoteChanged) status = "remote-newer";
          else status = "conflict";
        }
      }

      boardStatusMap.set(bid, status);
      rows.push({
        id: bid,
        title: localBoard?.title || remoteMeta?.title || "未命名画布",
        noteCount,
        charCount,
        hasLocal: Boolean(localBoard),
        hasRemote: Boolean(remoteMeta),
        syncEnabled: localBoard ? localBoard.syncEnabled !== false : true,
        status,
        localUpdated: localBoard?.updated || 0,
        remoteUpdated: remoteMeta?.updatedAt || 0,
        remoteBy: remoteMeta?.updatedBy || "",
      });
    }

    const orderRank = { conflict: 0, "remote-newer": 1, "cloud-only": 2, "local-newer": 3, synced: 4, "local-only": 5 };
    rows.sort((a, b) => (orderRank[a.status] ?? 9) - (orderRank[b.status] ?? 9) || (b.localUpdated || b.remoteUpdated) - (a.localUpdated || a.remoteUpdated));

    const localAssetsPrep = await prepareAssetsPayload(state.assets || []);
    const remoteAssetsMeta = remoteIndex.assets || null;
    let remoteAssetsList = lastRemoteAssetsList;
    if (remoteAssetsMeta && (fetchRemote || !remoteAssetsList)) {
      const aGot = await readRepoJson(cfg, "assets.json");
      if (aGot.ok && !aGot.missing && Array.isArray(aGot.data?.assets)) {
        remoteAssetsList = structuredClone(aGot.data.assets);
        lastRemoteAssetsList = remoteAssetsList;
        lastRemoteAssetsSha = aGot.sha || "";
      }
    } else if (!remoteAssetsMeta) {
      remoteAssetsList = [];
      lastRemoteAssetsList = [];
      lastRemoteAssetsSha = "";
    }

    const remoteAssetsById = new Map();
    const remoteAssetHashes = {};
    for (const a of remoteAssetsList || []) {
      if (!a?.id) continue;
      remoteAssetsById.set(a.id, a);
      const c = structuredClone(a);
      delete c.updated;
      remoteAssetHashes[a.id] = await sha256Hex(JSON.stringify(c));
    }
    const localAssetsById = new Map((localAssetsPrep.clean || []).map(a => [a.id, a]));
    const baseItemHashes = baselines.assets?.itemHashes || {};

    // Match unmatched local & remote assets by same kind+name
    const matchedLocalAssetIds = new Set();
    const matchedRemoteAssetIds = new Set();
    const assetRows = [];
    const unmatchedRemoteAssetByName = new Map();
    for (const [rid, rItem] of remoteAssetsById.entries()) {
      if (localAssetsById.has(rid)) continue;
      const k = assetNameKey(rItem);
      if (k && !unmatchedRemoteAssetByName.has(k)) unmatchedRemoteAssetByName.set(k, { rid, rItem });
    }
    for (const [lid, lItem] of localAssetsById.entries()) {
      if (remoteAssetsById.has(lid)) continue;
      const k = assetNameKey(lItem);
      if (!k || !unmatchedRemoteAssetByName.has(k)) continue;
      const { rid, rItem } = unmatchedRemoteAssetByName.get(k);
      unmatchedRemoteAssetByName.delete(k);
      matchedLocalAssetIds.add(lid);
      matchedRemoteAssetIds.add(rid);
      const lHash = localAssetsPrep.itemHashes[lid] || "";
      const rHash = remoteAssetHashes[rid] || "";
      const st = lHash === rHash ? "synced" : "conflict";
      assetRows.push({
        id: lid,
        remoteId: rid,
        kind: lItem.kind || rItem.kind || "character",
        name: lItem.name || rItem.name || "未命名资产",
        project: lItem.project || rItem.project || "",
        summary: lItem.summary || rItem.summary || "",
        hasLocal: true,
        hasRemote: true,
        status: st,
        sameNameMatch: true,
      });
    }

    const allAssetIds = new Set([...localAssetsById.keys(), ...remoteAssetsById.keys()]);
    for (const aid of allAssetIds) {
      if (matchedLocalAssetIds.has(aid) || matchedRemoteAssetIds.has(aid)) continue;
      const lItem = localAssetsById.get(aid) || null;
      const rItem = remoteAssetsById.get(aid) || null;
      const lHash = localAssetsPrep.itemHashes[aid] || "";
      const rHash = remoteAssetHashes[aid] || "";
      const bHash = baseItemHashes[aid] || "";
      let st = "synced";
      if (pendingConflicts.some(c => c.kind === "asset" && (c.assetId === aid || c.localAssetId === aid))) {
        st = "conflict";
      } else if (lItem && !rItem) {
        st = bHash ? "synced" : "local-newer";
      } else if (!lItem && rItem) {
        st = "cloud-only";
      } else if (lItem && rItem) {
        if (lHash === rHash) st = "synced";
        else if (bHash && lHash === bHash) st = "remote-newer";
        else if (bHash && rHash === bHash) st = "local-newer";
        else st = "conflict";
      }
      const refItem = lItem || rItem;
      assetRows.push({
        id: aid,
        kind: refItem?.kind || "character",
        name: refItem?.name || "未命名资产",
        project: refItem?.project || "",
        summary: refItem?.summary || "",
        hasLocal: Boolean(lItem),
        hasRemote: Boolean(rItem),
        status: st,
      });
    }

    const aOrderRank = { conflict: 0, "cloud-only": 1, "remote-newer": 2, "local-newer": 3, synced: 4 };
    assetRows.sort((a, b) => (aOrderRank[a.status] ?? 9) - (aOrderRank[b.status] ?? 9) || a.name.localeCompare(b.name, "zh-CN"));

    const pendingBoardsCount = rows.filter(r => r.status === "cloud-only").length;
    const pendingAssetsCount = assetRows.filter(r => r.status === "cloud-only").length;
    pendingCloudBoardCount = pendingBoardsCount;
    pendingCloudAssetCount = pendingAssetsCount;

    const assetsStatus = assetRows.some(r => r.status === "conflict")
      ? "conflict"
      : assetRows.some(r => r.status === "local-newer" || r.status === "remote-newer" || r.status === "cloud-only")
        ? "pending"
        : "synced";

    const assetsInfo = {
      status: assetsStatus,
      localCount: (state.assets || []).length,
      remoteCount: remoteAssetsList?.length ?? (remoteAssetsMeta?.count ?? 0),
      remoteUpdated: remoteAssetsMeta?.updatedAt || 0,
      remoteBy: remoteAssetsMeta?.updatedBy || "",
      rows: assetRows,
    };

    const allStatuses = [...rows.filter(r => r.syncEnabled).map(r => r.status), ...assetRows.map(r => r.status)];
    const overallStatus = allStatuses.includes("conflict")
      ? "conflict"
      : allStatuses.some(s => s === "local-newer" || s === "remote-newer" || s === "cloud-only")
        ? "pending"
        : "synced";

    lastInspection = {
      overallStatus,
      boards: rows,
      assets: assetsInfo,
      pendingCloudBoards: pendingBoardsCount,
      pendingCloudAssets: pendingAssetsCount,
      inspectedAt: Date.now(),
    };
    recomputeUnsyncedHint();
    syncSidebarButton();
    if (!$("home").hidden) renderHome();
    return lastInspection;
  }

  async function pullLinkedAssetsForBoards(cfg, baselines, targetBoards) {
    if (!Array.isArray(targetBoards) || !targetBoards.length) return 0;
    let remoteList = lastRemoteAssetsList;
    if (!Array.isArray(remoteList)) {
      const aGot = await readRepoJson(cfg, "assets.json");
      if (aGot.ok && !aGot.missing && Array.isArray(aGot.data?.assets)) {
        remoteList = structuredClone(aGot.data.assets);
        lastRemoteAssetsList = remoteList;
        lastRemoteAssetsSha = aGot.sha || "";
      } else {
        return 0;
      }
    }
    const localIds = new Set((state.assets || []).map(a => a?.id));
    const localKeys = new Set((state.assets || []).map(a => assetNameKey(a)));
    const toPull = [];
    for (const rItem of remoteList) {
      if (!rItem?.id || localIds.has(rItem.id) || localKeys.has(assetNameKey(rItem))) continue;
      if (isAssetLinkedToBoards(rItem, targetBoards)) toPull.push(structuredClone(rItem));
    }
    if (!toPull.length) return 0;
    await restoreMediaRefs(cfg, toPull);
    const normNew = normalizeWorkspaceState({ boards: [], recent: [], trash: [], assets: toPull }).assets;
    if (!baselines.assets) baselines.assets = { baseHash: "", remoteSha: lastRemoteAssetsSha, itemHashes: {}, syncedAt: Date.now() };
    if (!baselines.assets.itemHashes) baselines.assets.itemHashes = {};
    for (const item of normNew) {
      state.assets.push(item);
      const prep = await prepareAssetsPayload([item]);
      baselines.assets.itemHashes[item.id] = prep.itemHashes[item.id] || "";
    }
    return normNew.length;
  }

  async function pullSingleBoard(boardId, { interactive = true } = {}) {
    const cfg = loadConfig();
    if (!cfg.enabled || !boardId) return { ok: false, error: "参数无效" };
    if (syncInFlight) return { ok: false, error: "正在同步中，请稍候" };
    syncInFlight = true;
    syncSidebarButton();
    try {
      const baselines = loadBaselines();
      const idxRead = await readRepoJson(cfg, "index.json");
      if (!idxRead.ok) throw new Error(idxRead.error);
      const remoteMeta = idxRead.data?.boards?.[boardId];
      if (!remoteMeta) throw new Error("云端未找到该画布");
      const fileName = remoteMeta.file || await safeBoardFileName(boardId);
      const got = await readRepoJson(cfg, `boards/${fileName}`);
      if (!got.ok || got.missing || !got.data?.board) throw new Error(got.error || "读取云端画布失败");

      const localBoard = (state.boards || []).find(b => b.id === boardId);
      if (localBoard && boardDirtyFormal.has(boardId)) {
        await window.BoardAutoBackup?.saveNow?.(localBoard, "GitHub 拉取覆盖前备份", true).catch(() => {});
      }
      const incoming = structuredClone(got.data.board);
      await restoreMediaRefs(cfg, incoming);
      const applied = applyRemoteBoardLocally(incoming);
      baselines.boards[boardId] = { baseHash: String(got.data.hash || remoteMeta.hash || ""), remoteSha: got.sha, syncedAt: Date.now() };
      const linkedAssetsPulled = await pullLinkedAssetsForBoards(cfg, baselines, applied ? [applied] : []);
      saveBaselines(baselines);
      boardStatusMap.set(boardId, "synced");
      pendingConflicts = pendingConflicts.filter(c => !(c.kind === "board" && c.boardId === boardId));
      if (pendingCloudBoardCount > 0) pendingCloudBoardCount = Math.max(0, pendingCloudBoardCount - 1);
      if (linkedAssetsPulled > 0) pendingCloudAssetCount = Math.max(0, pendingCloudAssetCount - linkedAssetsPulled);
      recomputeUnsyncedHint();
      commitSaveNow({ nonContent: true });
      saveConfig({ lastSyncAt: Date.now(), lastError: "" });
      if (!$("home").hidden) renderHome();
      if (linkedAssetsPulled > 0) {
        if (!$("assets-page").hidden && typeof renderAssetsPage === "function") renderAssetsPage();
        if (typeof renderAssetDock === "function") renderAssetDock();
      }
      window.MediaStore?.hydrateState?.(state, () => refreshHydratedMediaUI());
      if (interactive) {
        showToast(linkedAssetsPulled > 0
          ? `已下载「${incoming.title || "未命名画布"}」（并自动同步 ${linkedAssetsPulled} 个关联资产）`
          : `已从 GitHub 下载「${incoming.title || "未命名画布"}」`);
      }
      return { ok: true, linkedAssetsPulled };
    } catch (err) {
      const msg = String(err?.message || err || "下载失败");
      saveConfig({ lastError: msg });
      if (interactive) showToast(`下载失败：${msg}`, "error");
      return { ok: false, error: msg };
    } finally {
      syncInFlight = false;
      syncSidebarButton();
    }
  }

  async function pullAllCloudBoards({ interactive = true } = {}) {
    const insp = lastInspection || await inspectStatus({ fetchRemote: true });
    const pending = (insp?.boards || []).filter(r => r.status === "cloud-only");
    if (!pending.length) {
      if (interactive) showToast("没有待下载的云端画布");
      return { ok: true, count: 0 };
    }
    let count = 0;
    let totalLinkedAssets = 0;
    for (const r of pending) {
      const res = await pullSingleBoard(r.id, { interactive: false });
      if (res.ok) {
        count++;
        totalLinkedAssets += res.linkedAssetsPulled || 0;
      }
    }
    if (interactive) {
      showToast(totalLinkedAssets > 0
        ? `已下载全部 ${count} 个画布（并自动同步 ${totalLinkedAssets} 个关联资产）`
        : `已下载全部 ${count} 个画布`);
    }
    return { ok: true, count, linkedAssetsPulled: totalLinkedAssets };
  }

  async function pullSingleAsset(assetId, { interactive = true } = {}) {
    const cfg = loadConfig();
    if (!cfg.enabled || !assetId) return { ok: false, error: "参数无效" };
    if (syncInFlight) return { ok: false, error: "正在同步中，请稍候" };
    syncInFlight = true;
    syncSidebarButton();
    try {
      const baselines = loadBaselines();
      const got = await readRepoJson(cfg, "assets.json");
      if (!got.ok || got.missing || !Array.isArray(got.data?.assets)) throw new Error(got.error || "云端资产库不可用");
      lastRemoteAssetsList = structuredClone(got.data.assets);
      lastRemoteAssetsSha = got.sha || "";
      const target = got.data.assets.find(a => a?.id === assetId);
      if (!target) throw new Error("云端未找到该资产");
      const incoming = structuredClone(target);
      await restoreMediaRefs(cfg, [incoming]);
      const norm = normalizeWorkspaceState({ boards: [], recent: [], trash: [], assets: [incoming] }).assets[0];
      if (!norm) throw new Error("资产数据无效");
      const idx = (state.assets || []).findIndex(a => a.id === norm.id);
      if (idx >= 0) state.assets[idx] = norm;
      else state.assets.push(norm);
      if (!baselines.assets) baselines.assets = { baseHash: "", remoteSha: got.sha || "", itemHashes: {}, syncedAt: Date.now() };
      if (!baselines.assets.itemHashes) baselines.assets.itemHashes = {};
      const prep = await prepareAssetsPayload([norm]);
      baselines.assets.itemHashes[norm.id] = prep.itemHashes[norm.id] || "";
      saveBaselines(baselines);
      if (pendingCloudAssetCount > 0) pendingCloudAssetCount = Math.max(0, pendingCloudAssetCount - 1);
      commitSaveNow({ nonContent: true });
      if (!$("assets-page").hidden && typeof renderAssetsPage === "function") renderAssetsPage();
      if (typeof renderAssetDock === "function") renderAssetDock();
      window.MediaStore?.hydrateState?.(state, () => refreshHydratedMediaUI());
      if (interactive) showToast(`已下载资产「${norm.name}」`);
      return { ok: true };
    } catch (err) {
      const msg = String(err?.message || err || "下载资产失败");
      if (interactive) showToast(`下载资产失败：${msg}`, "error");
      return { ok: false, error: msg };
    } finally {
      syncInFlight = false;
      syncSidebarButton();
    }
  }

  async function pullAllCloudAssets({ interactive = true } = {}) {
    const insp = lastInspection || await inspectStatus({ fetchRemote: true });
    const pending = (insp?.assets?.rows || []).filter(r => r.status === "cloud-only");
    if (!pending.length) {
      if (interactive) showToast("没有待下载的云端资产");
      return { ok: true, count: 0 };
    }
    let count = 0;
    for (const r of pending) {
      const res = await pullSingleAsset(r.id, { interactive: false });
      if (res.ok) count++;
    }
    if (interactive) showToast(`已下载全部 ${count} 个云端资产`);
    return { ok: true, count };
  }

  function hasBoardInCloud(boardId) {
    if (!isEnabled() || !boardId) return false;
    if (lastRemoteIndex?.boards?.[boardId]) return true;
    const baselines = loadBaselines();
    if (baselines.boards?.[boardId]?.baseHash) return true;
    const st = boardStatusMap.get(boardId);
    return st === "synced" || st === "remote-newer" || st === "cloud-only" || st === "conflict";
  }

  async function deleteBoardFromCloud(boardId, { interactive = true } = {}) {
    const cfg = loadConfig();
    if (!cfg.enabled || !boardId) return { ok: false, error: "GitHub 跨端同步未开启" };
    if (syncInFlight) return { ok: false, error: "正在同步中，请稍候" };
    syncInFlight = true;
    syncSidebarButton();
    try {
      const baselines = loadBaselines();
      const idxRead = await readRepoJson(cfg, "index.json");
      if (!idxRead.ok) throw new Error(idxRead.error);
      const remoteMeta = idxRead.data?.boards?.[boardId] || null;
      const title = remoteMeta?.title || (state.boards || []).find(b => b.id === boardId)?.title || (state.trash || []).find(b => b.id === boardId)?.title || "该画布";
      const fileName = remoteMeta?.file || await safeBoardFileName(boardId);
      const repoPath = `boards/${fileName}`;
      const existing = await readRepoJson(cfg, repoPath);
      if (existing.ok && !existing.missing && existing.sha) {
        const delRes = await deleteRepoFile(cfg, repoPath, existing.sha, `Delete board "${title}" from ${cfg.deviceName}`);
        if (!delRes.ok) throw new Error(delRes.error);
      }
      if (remoteMeta) {
        const idxPut = await saveIndexWithRetry(cfg, idx => { delete idx.boards[boardId]; }, baselines);
        if (!idxPut.ok) throw new Error(idxPut.error);
        if (idxPut.index) lastRemoteIndex = idxPut.index;
      }
      delete baselines.boards[boardId];
      saveBaselines(baselines);
      boardStatusMap.delete(boardId);
      pendingConflicts = pendingConflicts.filter(c => !(c.kind === "board" && (c.boardId === boardId || c.localBoardId === boardId)));
      recomputeUnsyncedHint();
      saveConfig({ lastSyncAt: Date.now(), lastError: "" });
      if (!$("home").hidden) renderHome();
      if (interactive) showToast(`已从 GitHub 云端删除「${title}」`);
      return { ok: true };
    } catch (err) {
      const msg = String(err?.message || err || "删除云端画布失败");
      saveConfig({ lastError: msg });
      if (interactive) showToast(`删除云端画布失败：${msg}`, "error");
      return { ok: false, error: msg };
    } finally {
      syncInFlight = false;
      syncSidebarButton();
    }
  }

  function getStatusSummary() {
    const cfg = loadConfig();
    if (!cfg.enabled) return { state: "disabled", cfg, conflicts: 0, pendingBoards: 0, pendingAssets: 0 };
    if (pendingConflicts.length > 0) return { state: "conflict", cfg, conflicts: pendingConflicts.length, pendingBoards: pendingCloudBoardCount, pendingAssets: pendingCloudAssetCount };
    if (cfg.lastError) return { state: "error", cfg, conflicts: 0, pendingBoards: pendingCloudBoardCount, pendingAssets: pendingCloudAssetCount };
    if (syncInFlight || hasLocalUnsyncedHint || pendingCloudBoardCount > 0 || pendingCloudAssetCount > 0) {
      return { state: "pending", cfg, conflicts: 0, pendingBoards: pendingCloudBoardCount, pendingAssets: pendingCloudAssetCount };
    }
    return { state: "synced", cfg, conflicts: 0, pendingBoards: 0, pendingAssets: 0 };
  }

  function syncSidebarButton(localCloudInspection = null) {
    const homeBtn = $("home-sync-btn");
    if (!homeBtn) return;
    homeBtn.hidden = false;
    const gh = getStatusSummary();
    const localInsp = localCloudInspection || window.CloudSync?.getLastInspection?.() || null;
    const localEnabled = Boolean(localInsp?.config?.enabled);

    if (gh.state !== "disabled") {
      homeBtn.dataset.syncState = gh.state;
      const repoLabel = `${gh.cfg.owner}/${gh.cfg.repo}`;
      if (gh.state === "conflict") {
        homeBtn.title = `GitHub 跨端同步有 ${gh.conflicts} 处冲突 · 点击处理`;
      } else if (gh.state === "error") {
        homeBtn.title = `GitHub 同步暂未完成：${gh.cfg.lastError}（点击重试）`;
      } else if (gh.state === "pending") {
        if (syncInFlight) {
          homeBtn.title = `正在同步至 GitHub（${repoLabel}）…`;
        } else if (gh.pendingBoards > 0 || gh.pendingAssets > 0) {
          const dlParts = [];
          if (gh.pendingBoards > 0) dlParts.push(`${gh.pendingBoards} 个画布`);
          if (gh.pendingAssets > 0) dlParts.push(`${gh.pendingAssets} 个资产`);
          homeBtn.title = `云端有 ${dlParts.join("、")}待下载 · 点击查看`;
        } else {
          homeBtn.title = `有待同步的改动 · 点击立即同步至 GitHub`;
        }
      } else {
        homeBtn.title = `GitHub 跨端已同步（${repoLabel}）\n上次同步：${formatDesktopTime(gh.cfg.lastSyncAt)}`;
      }
      return;
    }

    if (localEnabled) {
      const st = localInsp.overallStatus || "synced";
      homeBtn.dataset.syncState = st;
      homeBtn.title = `本地网盘同步（${localInsp.config.providerName || "已开启"}）`;
      return;
    }

    homeBtn.dataset.syncState = "disabled";
    homeBtn.title = "云同步中心（未开启 · 点击配置 GitHub 手机+电脑跨端同步）";
  }

  async function testConnection(candidateCfg) {
    const cfg = {
      owner: String(candidateCfg?.owner || "").trim(),
      repo: String(candidateCfg?.repo || "").trim(),
      branch: String(candidateCfg?.branch || "main").trim() || "main",
      token: String(candidateCfg?.token || "").trim(),
      deviceName: String(candidateCfg?.deviceName || detectDefaultDeviceName()).trim() || detectDefaultDeviceName(),
    };
    if (!cfg.owner || !cfg.repo) return { ok: false, error: "请填写有效的「用户名/仓库名」" };
    if (!cfg.token) return { ok: false, error: "请粘贴 GitHub 精细权限令牌（Token）" };

    const repoRes = await ghRequest(cfg, `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`, { retries: 1 });
    if (!repoRes.ok) return { ok: false, error: explainGhError(repoRes) };
    if (repoRes.data?.private === false) {
      return {
        ok: false,
        isPublicRepo: true,
        error: "检测到该仓库当前为公开仓库（Public），任何人都能看到你的笔记！请先在 GitHub 仓库 Settings 中改为私有（Private）后再连接。",
      };
    }
    const defaultBranch = String(repoRes.data?.default_branch || cfg.branch || "main");
    cfg.branch = defaultBranch;

    // Verify read/write access by reading index.json (and initializing if repo is brand new)
    const idx = await readRepoJson(cfg, "index.json");
    if (!idx.ok) return { ok: false, error: idx.error };
    if (idx.missing) {
      const initIdx = { version: 1, updatedAt: Date.now(), updatedBy: cfg.deviceName, boards: {}, assets: null };
      const initPut = await writeRepoJson(cfg, "index.json", initIdx, "", "Initialize ShiyeBiji cloud sync");
      if (!initPut.ok) return { ok: false, error: `仓库可读取但无法写入：${initPut.error}` };
    }
    return { ok: true, branch: defaultBranch, private: true };
  }

  function applyRemoteBoardLocally(remoteBoard) {
    const norm = normalizeWorkspaceState({ boards: [remoteBoard], recent: [], trash: [], assets: [] }).boards[0];
    if (!norm) return null;
    const idx = state.boards.findIndex(b => b.id === norm.id);
    if (idx >= 0) {
      norm.camera = state.boards[idx].camera || norm.camera;
      norm.favorite = Boolean(state.boards[idx].favorite);
      norm.syncEnabled = state.boards[idx].syncEnabled !== false;
      state.boards[idx] = norm;
    } else {
      state.boards.unshift(norm);
    }
    if (active?.id === norm.id) {
      active = norm;
      if (typeof resetCanvasSession === "function") resetCanvasSession();
      if (!$("editor").hidden) {
        $("board-title").textContent = active.title;
        $("paper").value = active.paper;
        renderEditor();
      } else if (!$("export-page").hidden) {
        prepareExportPageDom();
      }
    }
    boardDirtyFormal.delete(norm.id);
    boardLastContentSig.set(norm.id, computeBoardContentSig(norm));
    return norm;
  }

  async function saveIndexWithRetry(cfg, mutator, baselines) {
    for (let tries = 0; tries < 3; tries++) {
      const cur = await readRepoJson(cfg, "index.json");
      if (!cur.ok) return cur;
      const baseObj = cur.missing || !cur.data || typeof cur.data !== "object"
        ? { version: 1, updatedAt: Date.now(), updatedBy: cfg.deviceName, boards: {}, assets: null }
        : structuredClone(cur.data);
      if (!baseObj.boards || typeof baseObj.boards !== "object") baseObj.boards = {};
      mutator(baseObj);
      baseObj.updatedAt = Date.now();
      baseObj.updatedBy = cfg.deviceName;
      const put = await writeRepoJson(cfg, "index.json", baseObj, cur.sha || "", `Update index from ${cfg.deviceName}`);
      if (put.ok) {
        baselines.indexSha = put.sha;
        return { ok: true, index: baseObj, sha: put.sha };
      }
      if (put.status !== 409) return put;
    }
    return { ok: false, error: "云端目录并发更新繁忙，请稍后重试" };
  }

  async function pushBoardToRepo(cfg, board, baselines, { force = false } = {}) {
    const { clean, mediaMap, hash, stats } = await prepareBoardPayload(board);
    await ensureMediaUploaded(cfg, mediaMap);
    const fileName = await safeBoardFileName(board.id);
    const repoPath = `boards/${fileName}`;
    const existing = await readRepoJson(cfg, repoPath);
    if (!existing.ok) return { ok: false, error: existing.error };

    const remoteHash = existing.missing ? "" : String(existing.data?.hash || "");
    const baseEntry = baselines.boards[board.id] || null;
    const baseHash = baseEntry?.baseHash || "";

    if (!force && !existing.missing && remoteHash && remoteHash !== hash && remoteHash !== baseHash) {
      const remoteBoard = existing.data?.board;
      return {
        ok: false,
        status: "conflict",
        conflict: {
          kind: "board",
          boardId: board.id,
          title: board.title || remoteBoard?.title || "未命名画布",
          localBoard: board,
          localHash: hash,
          localStats: stats,
          localUpdated: board.updated || Date.now(),
          localDevice: cfg.deviceName,
          remoteBoard,
          remoteHash,
          remoteSha: existing.sha,
          remotePath: repoPath,
          remoteMeta: existing.data?.meta || {},
        },
      };
    }

    const meta = {
      id: board.id,
      title: board.title || "未命名画布",
      file: fileName,
      hash,
      updatedAt: board.updated || Date.now(),
      updatedBy: cfg.deviceName,
      noteCount: stats.noteCount,
      charCount: stats.charCount,
    };
    const put = await writeRepoJson(
      cfg,
      repoPath,
      { version: 1, hash, meta, board: clean },
      existing.sha || "",
      `Sync board "${meta.title}" from ${cfg.deviceName}`
    );
    if (!put.ok) return { ok: false, error: put.error };
    baselines.boards[board.id] = { baseHash: hash, remoteSha: put.sha, syncedAt: Date.now() };
    return { ok: true, status: "pushed", meta, hash };
  }

  async function pushSingleBoard(board, { force = false, interactive = true } = {}) {
    const cfg = loadConfig();
    if (!cfg.enabled) return { ok: false, error: "GitHub 跨端同步未开启" };
    if (!board) return { ok: false, error: "画布无效" };
    if (syncInFlight) return { ok: false, error: "正在同步中，请稍候" };
    syncInFlight = true;
    syncSidebarButton();
    try {
      const baselines = loadBaselines();
      const res = await pushBoardToRepo(cfg, board, baselines, { force });
      if (res.status === "conflict") {
        pendingConflicts = [...pendingConflicts.filter(c => !(c.kind === "board" && c.boardId === board.id)), res.conflict];
        boardStatusMap.set(board.id, "conflict");
        hasLocalUnsyncedHint = true;
        saveConfig({ lastError: "" });
        if (!$("home").hidden) renderHome();
        if (interactive) openConflictDialog(pendingConflicts);
        return { ok: false, status: "conflict", conflict: res.conflict };
      }
      if (!res.ok) {
        const msg = res.error || "同步失败";
        saveConfig({ lastError: msg });
        if (interactive) showToast(`上传「${board.title || "画布"}」失败：${msg}`, "error");
        return res;
      }
      const idxRes = await saveIndexWithRetry(cfg, idx => { idx.boards[board.id] = res.meta; }, baselines);
      if (!idxRes.ok) {
        const msg = idxRes.error || "更新云端目录失败";
        saveConfig({ lastError: msg });
        if (interactive) showToast(`更新云端目录失败：${msg}`, "error");
        return idxRes;
      }
      if (idxRes.index) lastRemoteIndex = idxRes.index;
      saveBaselines(baselines);
      boardDirtyFormal.delete(board.id);
      boardLastContentSig.set(board.id, computeBoardContentSig(board));
      boardStatusMap.set(board.id, "synced");
      pendingConflicts = pendingConflicts.filter(c => !(c.kind === "board" && c.boardId === board.id));
      recomputeUnsyncedHint();
      saveConfig({ lastSyncAt: Date.now(), lastError: "" });
      if (!$("home").hidden) renderHome();
      return { ok: true, status: "pushed" };
    } catch (err) {
      const msg = String(err?.message || err || "同步失败");
      saveConfig({ lastError: msg });
      if (interactive) showToast(`上传「${board.title || "画布"}」失败：${msg}`, "error");
      return { ok: false, error: msg };
    } finally {
      syncInFlight = false;
      syncSidebarButton();
    }
  }

  async function syncAll({ interactive = true, silentUpToDate = false } = {}) {
    const cfg = loadConfig();
    if (!cfg.enabled) return { ok: false, disabled: true };
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      hasLocalUnsyncedHint = true;
      syncSidebarButton();
      return { ok: false, offline: true, error: "当前处于离线状态，联网后将自动同步" };
    }
    if (syncInFlight) { syncPending = true; return { ok: true, busy: true }; }
    syncInFlight = true;
    syncSidebarButton();
    try {
      const baselines = loadBaselines();
      const idxRead = await readRepoJson(cfg, "index.json");
      if (!idxRead.ok) {
        saveConfig({ lastError: idxRead.error });
        if (interactive && !silentUpToDate) showToast(`GitHub 同步失败：${idxRead.error}`, "error");
        return { ok: false, error: idxRead.error };
      }
      const remoteIndex = idxRead.missing || !idxRead.data || typeof idxRead.data !== "object"
        ? { version: 1, boards: {}, assets: null }
        : idxRead.data;
      if (!remoteIndex.boards || typeof remoteIndex.boards !== "object") remoteIndex.boards = {};

      const conflicts = [];
      const uploadErrors = [];
      const pushedBoardMetas = {};
      let pulledCount = 0;
      let pushedCount = 0;
      let stateChangedLocally = false;
      let nextPendingBoards = 0;
      let nextPendingAssets = 0;

      // 1. Sync every board (3-way baseline comparison + same-title collision matching)
      const localMap = new Map();
      for (const b of state.boards || []) {
        if (!b) continue;
        if (b.syncEnabled === false) {
          boardStatusMap.set(b.id, "local-only");
        } else {
          localMap.set(b.id, b);
        }
      }

      const handledLocalIds = new Set();
      const handledRemoteIds = new Set();

      // 1a. Match unmatched local & remote boards that have the exact same title
      const unmatchedRemoteByTitle = new Map();
      for (const [rid, rmeta] of Object.entries(remoteIndex.boards)) {
        if (localMap.has(rid)) continue;
        if ((state.trash || []).some(t => t?.id === rid)) continue;
        const tKey = normalizeTitleKey(rmeta?.title);
        if (tKey && !unmatchedRemoteByTitle.has(tKey)) unmatchedRemoteByTitle.set(tKey, { rid, rmeta });
      }
      for (const [lid, localBoard] of localMap.entries()) {
        if (remoteIndex.boards[lid]) continue;
        const tKey = normalizeTitleKey(localBoard.title);
        if (!tKey || !unmatchedRemoteByTitle.has(tKey)) continue;
        const { rid: remoteId, rmeta: remoteMeta } = unmatchedRemoteByTitle.get(tKey);
        unmatchedRemoteByTitle.delete(tKey);
        handledLocalIds.add(lid);
        handledRemoteIds.add(remoteId);

        const { hash: localHash, stats: localStats } = await prepareBoardPayload(localBoard);
        const remoteHash = String(remoteMeta.hash || "");
        if (localHash === remoteHash) {
          // Identical content with same title -> silently unify ID to remoteId
          relinkLocalBoardId(localBoard, remoteId);
          baselines.boards[remoteId] = { baseHash: localHash, remoteSha: baselines.boards[remoteId]?.remoteSha || "", syncedAt: Date.now() };
          boardDirtyFormal.delete(remoteId);
          boardLastContentSig.set(remoteId, computeBoardContentSig(localBoard));
          boardStatusMap.set(remoteId, "synced");
          stateChangedLocally = true;
        } else {
          const fileName = remoteMeta.file || await safeBoardFileName(remoteId);
          const got = await readRepoJson(cfg, `boards/${fileName}`);
          if (got.ok && !got.missing && got.data?.board) {
            boardStatusMap.set(lid, "conflict");
            boardStatusMap.set(remoteId, "conflict");
            conflicts.push({
              kind: "board",
              boardId: remoteId,
              localBoardId: lid,
              sameTitleMatch: true,
              title: localBoard.title || remoteMeta.title || "未命名画布",
              localBoard,
              localHash,
              localStats,
              localUpdated: localBoard.updated || Date.now(),
              localDevice: cfg.deviceName,
              remoteBoard: got.data.board,
              remoteHash: String(got.data.hash || remoteHash),
              remoteSha: got.sha,
              remotePath: `boards/${fileName}`,
              remoteMeta: got.data.meta || remoteMeta,
            });
          }
        }
      }

      const allBoardIds = new Set([...localMap.keys(), ...Object.keys(remoteIndex.boards)]);

      for (const bid of allBoardIds) {
        if (handledLocalIds.has(bid) || handledRemoteIds.has(bid)) continue;
        const localBoard = localMap.get(bid) || null;
        const remoteMeta = remoteIndex.boards[bid] || null;
        const baseHash = baselines.boards[bid]?.baseHash || "";

        if (localBoard && !remoteMeta) {
          // Local-only board -> push to GitHub
          const pRes = await pushBoardToRepo(cfg, localBoard, baselines, { force: true });
          if (pRes.ok) {
            pushedBoardMetas[bid] = pRes.meta;
            pushedCount++;
            boardDirtyFormal.delete(bid);
            boardLastContentSig.set(bid, computeBoardContentSig(localBoard));
            boardStatusMap.set(bid, "synced");
          } else {
            uploadErrors.push(`「${localBoard.title || bid}」：${pRes.error || "上传失败"}`);
          }
          continue;
        }

        if (!localBoard && remoteMeta) {
          // Cloud-only board -> DO NOT auto-download; surface as pending download ("几个画布待下载")
          const inLocalTrash = (state.trash || []).some(t => t?.id === bid);
          if (inLocalTrash) continue;
          boardStatusMap.set(bid, "cloud-only");
          nextPendingBoards++;
          continue;
        }

        if (localBoard && remoteMeta) {
          const { hash: localHash, stats: localStats } = await prepareBoardPayload(localBoard);
          const remoteHash = String(remoteMeta.hash || "");
          if (localHash === remoteHash) {
            baselines.boards[bid] = { baseHash: localHash, remoteSha: baselines.boards[bid]?.remoteSha || "", syncedAt: Date.now() };
            boardDirtyFormal.delete(bid);
            boardLastContentSig.set(bid, computeBoardContentSig(localBoard));
            boardStatusMap.set(bid, "synced");
            continue;
          }
          const localChanged = !baseHash || localHash !== baseHash;
          const remoteChanged = !baseHash || remoteHash !== baseHash;

          if (localChanged && !remoteChanged) {
            const pRes = await pushBoardToRepo(cfg, localBoard, baselines, { force: false });
            if (pRes.status === "conflict") {
              conflicts.push(pRes.conflict);
              boardStatusMap.set(bid, "conflict");
            } else if (pRes.ok) {
              pushedBoardMetas[bid] = pRes.meta;
              pushedCount++;
              boardDirtyFormal.delete(bid);
              boardLastContentSig.set(bid, computeBoardContentSig(localBoard));
              boardStatusMap.set(bid, "synced");
            } else {
              uploadErrors.push(`「${localBoard.title || bid}」：${pRes.error || "上传失败"}`);
            }
          } else if (!localChanged && remoteChanged) {
            const fileName = remoteMeta.file || await safeBoardFileName(bid);
            const got = await readRepoJson(cfg, `boards/${fileName}`);
            if (got.ok && !got.missing && got.data?.board) {
              if (boardDirtyFormal.has(bid)) {
                await window.BoardAutoBackup?.saveNow?.(localBoard, "GitHub 同步覆盖前备份", true).catch(() => {});
              }
              const incoming = structuredClone(got.data.board);
              await restoreMediaRefs(cfg, incoming);
              applyRemoteBoardLocally(incoming);
              baselines.boards[bid] = { baseHash: String(got.data.hash || remoteHash), remoteSha: got.sha, syncedAt: Date.now() };
              boardStatusMap.set(bid, "synced");
              pulledCount++;
              stateChangedLocally = true;
            }
          } else {
            // Both sides changed since last baseline (or first-time merge with differing content) -> conflict!
            const fileName = remoteMeta.file || await safeBoardFileName(bid);
            const got = await readRepoJson(cfg, `boards/${fileName}`);
            if (got.ok && !got.missing && got.data?.board) {
              boardStatusMap.set(bid, "conflict");
              conflicts.push({
                kind: "board",
                boardId: bid,
                title: localBoard.title || remoteMeta.title || "未命名画布",
                localBoard,
                localHash,
                localStats,
                localUpdated: localBoard.updated || Date.now(),
                localDevice: cfg.deviceName,
                remoteBoard: got.data.board,
                remoteHash: String(got.data.hash || remoteHash),
                remoteSha: got.sha,
                remotePath: `boards/${fileName}`,
                remoteMeta: got.data.meta || remoteMeta,
              });
            }
          }
        }
      }

      // 2. Sync Assets individually (per-asset 3-way reconcile: only linked cloud-only assets auto-download; unlinked stay pending download!)
      let pushedAssetsMeta = null;
      const localAssetsPrep = await prepareAssetsPayload(state.assets || []);
      const remoteAssetsMeta = remoteIndex.assets || null;
      const syncedLocalBoards = (state.boards || []).filter(b => b && b.syncEnabled !== false);

      if (!remoteAssetsMeta && (state.assets || []).length > 0) {
        await ensureMediaUploaded(cfg, localAssetsPrep.mediaMap);
        const put = await writeRepoJson(cfg, "assets.json", {
          version: 1,
          hash: localAssetsPrep.hash,
          updatedAt: Date.now(),
          updatedBy: cfg.deviceName,
          assets: localAssetsPrep.clean,
        }, "", `Upload assets from ${cfg.deviceName}`);
        if (put.ok) {
          pushedAssetsMeta = { hash: localAssetsPrep.hash, count: localAssetsPrep.clean.length, updatedAt: Date.now(), updatedBy: cfg.deviceName };
          baselines.assets = { baseHash: localAssetsPrep.hash, remoteSha: put.sha, itemHashes: localAssetsPrep.itemHashes, syncedAt: Date.now() };
          lastRemoteAssetsList = structuredClone(localAssetsPrep.clean);
          lastRemoteAssetsSha = put.sha || "";
          pushedCount++;
        }
      } else if (remoteAssetsMeta) {
        const got = await readRepoJson(cfg, "assets.json");
        if (got.ok && !got.missing && Array.isArray(got.data?.assets)) {
          const remoteRawList = structuredClone(got.data.assets);
          lastRemoteAssetsList = structuredClone(remoteRawList);
          lastRemoteAssetsSha = got.sha || "";

          const remoteById = new Map();
          const remoteItemHashes = {};
          for (const a of remoteRawList) {
            if (!a?.id) continue;
            remoteById.set(a.id, a);
            const copy = structuredClone(a);
            delete copy.updated;
            remoteItemHashes[a.id] = await sha256Hex(JSON.stringify(copy));
          }
          const localById = new Map((localAssetsPrep.clean || []).map(a => [a.id, a]));
          const baseItemHashes = baselines.assets?.itemHashes || {};

          const handledLocalAids = new Set();
          const handledRemoteAids = new Set();
          const nextLocalAssets = [];
          const nextCloudAssets = [];
          const nextBaseItemHashes = { ...baseItemHashes };
          const assetConflicts = [];
          let localAssetsChanged = false;
          let cloudAssetsChanged = false;

          // 2a. Match unmatched local & remote assets with the same kind + name
          const unmatchedRemoteByName = new Map();
          for (const [rid, rItem] of remoteById.entries()) {
            if (localById.has(rid)) continue;
            const k = assetNameKey(rItem);
            if (k && !unmatchedRemoteByName.has(k)) unmatchedRemoteByName.set(k, { rid, rItem });
          }
          for (const [lid, lItem] of localById.entries()) {
            if (remoteById.has(lid)) continue;
            const k = assetNameKey(lItem);
            if (!k || !unmatchedRemoteByName.has(k)) continue;
            const { rid, rItem } = unmatchedRemoteByName.get(k);
            unmatchedRemoteByName.delete(k);
            handledLocalAids.add(lid);
            handledRemoteAids.add(rid);
            const lHash = localAssetsPrep.itemHashes[lid] || "";
            const rHash = remoteItemHashes[rid] || "";
            if (lHash === rHash) {
              const unified = structuredClone(lItem);
              unified.id = rid;
              nextLocalAssets.push(unified);
              nextCloudAssets.push(unified);
              nextBaseItemHashes[rid] = lHash;
              localAssetsChanged = true;
            } else {
              assetConflicts.push({
                kind: "asset",
                assetId: rid,
                localAssetId: lid,
                sameNameMatch: true,
                title: lItem.name || rItem.name || "未命名资产",
                localAsset: lItem,
                remoteAsset: rItem,
                localDevice: cfg.deviceName,
                remoteDevice: got.data?.updatedBy || remoteAssetsMeta.updatedBy || "另一设备",
                remoteUpdatedAt: got.data?.updatedAt || remoteAssetsMeta.updatedAt || Date.now(),
                remoteSha: got.sha,
              });
              nextLocalAssets.push(lItem);
              nextCloudAssets.push(rItem);
            }
          }

          // 2b. Reconcile all remaining assets individually
          const allAssetIds = new Set([...localById.keys(), ...remoteById.keys()]);
          for (const aid of allAssetIds) {
            if (handledLocalAids.has(aid) || handledRemoteAids.has(aid)) continue;
            const lItem = localById.get(aid) || null;
            const rItem = remoteById.get(aid) || null;
            const lHash = localAssetsPrep.itemHashes[aid] || "";
            const rHash = remoteItemHashes[aid] || "";
            const bHash = baseItemHashes[aid] || "";

            if (lItem && !rItem) {
              if (!bHash) {
                // Brand new local asset -> upload to cloud!
                nextLocalAssets.push(lItem);
                nextCloudAssets.push(lItem);
                nextBaseItemHashes[aid] = lHash;
                cloudAssetsChanged = true;
              } else if (lHash !== bHash) {
                // Remote deleted it, but local modified it -> keep local & re-upload
                nextLocalAssets.push(lItem);
                nextCloudAssets.push(lItem);
                nextBaseItemHashes[aid] = lHash;
                cloudAssetsChanged = true;
              } else {
                // Remote deleted it and local untouched -> remove locally
                delete nextBaseItemHashes[aid];
                localAssetsChanged = true;
              }
            } else if (!lItem && rItem) {
              if (isAssetLinkedToBoards(rItem, syncedLocalBoards)) {
                // Linked to a synced local board -> auto-download immediately!
                nextLocalAssets.push(rItem);
                nextCloudAssets.push(rItem);
                nextBaseItemHashes[aid] = rHash;
                localAssetsChanged = true;
                pulledCount++;
              } else {
                // Unlinked cloud-only asset -> keep in cloud (never delete!), do NOT auto-download; count as pending download!
                nextCloudAssets.push(rItem);
                nextPendingAssets++;
              }
            } else if (lItem && rItem) {
              if (lHash === rHash) {
                nextLocalAssets.push(lItem);
                nextCloudAssets.push(lItem);
                nextBaseItemHashes[aid] = lHash;
              } else if (bHash && lHash === bHash) {
                // Only remote changed -> pull this asset!
                nextLocalAssets.push(rItem);
                nextCloudAssets.push(rItem);
                nextBaseItemHashes[aid] = rHash;
                localAssetsChanged = true;
                pulledCount++;
              } else if (bHash && rHash === bHash) {
                // Only local changed -> push this asset!
                nextLocalAssets.push(lItem);
                nextCloudAssets.push(lItem);
                nextBaseItemHashes[aid] = lHash;
                cloudAssetsChanged = true;
              } else {
                // Both sides edited the SAME asset -> conflict ONLY for this asset!
                assetConflicts.push({
                  kind: "asset",
                  assetId: aid,
                  title: lItem.name || rItem.name || "未命名资产",
                  localAsset: lItem,
                  remoteAsset: rItem,
                  localDevice: cfg.deviceName,
                  remoteDevice: got.data?.updatedBy || remoteAssetsMeta.updatedBy || "另一设备",
                  remoteUpdatedAt: got.data?.updatedAt || remoteAssetsMeta.updatedAt || Date.now(),
                  remoteSha: got.sha,
                });
                nextLocalAssets.push(lItem);
                nextCloudAssets.push(rItem);
              }
            }
          }

          if (assetConflicts.length > 0) conflicts.push(...assetConflicts);

          if (localAssetsChanged) {
            const hydratedLocal = structuredClone(nextLocalAssets);
            await restoreMediaRefs(cfg, hydratedLocal);
            state.assets = normalizeWorkspaceState({ boards: [], recent: [], trash: [], assets: hydratedLocal }).assets;
            stateChangedLocally = true;
          }

          if (cloudAssetsChanged) {
            // Upload only changed/new local assets while preserving all un-downloaded cloud-only assets!
            await ensureMediaUploaded(cfg, localAssetsPrep.mediaMap);
            const sortedCloud = nextCloudAssets.slice().sort((a, b) => String(a.id || "").localeCompare(String(b.id || ""))).map(a => {
              const c = structuredClone(a);
              delete c.updated;
              return c;
            });
            const nextCloudHash = await sha256Hex(JSON.stringify(sortedCloud));
            const put = await writeRepoJson(cfg, "assets.json", {
              version: 1,
              hash: nextCloudHash,
              updatedAt: Date.now(),
              updatedBy: cfg.deviceName,
              assets: nextCloudAssets,
            }, got.sha || "", `Sync assets from ${cfg.deviceName}`);
            if (put.ok) {
              pushedAssetsMeta = { hash: nextCloudHash, count: nextCloudAssets.length, updatedAt: Date.now(), updatedBy: cfg.deviceName };
              lastRemoteAssetsList = structuredClone(nextCloudAssets);
              lastRemoteAssetsSha = put.sha || "";
              pushedCount++;
            }
          }

          baselines.assets = {
            baseHash: pushedAssetsMeta?.hash || remoteAssetsMeta.hash || "",
            remoteSha: lastRemoteAssetsSha || got.sha || "",
            itemHashes: nextBaseItemHashes,
            syncedAt: Date.now(),
          };
        }
      }

      // 3. Persist updated index.json if anything was pushed
      if (Object.keys(pushedBoardMetas).length > 0 || pushedAssetsMeta) {
        const idxPut = await saveIndexWithRetry(cfg, idx => {
          for (const [k, v] of Object.entries(pushedBoardMetas)) idx.boards[k] = v;
          if (pushedAssetsMeta) idx.assets = pushedAssetsMeta;
        }, baselines);
        if (!idxPut.ok) {
          saveConfig({ lastError: idxPut.error });
          return { ok: false, error: idxPut.error };
        }
        if (idxPut.index) lastRemoteIndex = idxPut.index;
      } else {
        lastRemoteIndex = remoteIndex;
      }

      saveBaselines(baselines);
      if (stateChangedLocally) {
        commitSaveNow({ nonContent: true });
        if (!$("assets-page").hidden && typeof renderAssetsPage === "function") renderAssetsPage();
        if (typeof renderAssetDock === "function") renderAssetDock();
        window.MediaStore?.hydrateState?.(state, () => refreshHydratedMediaUI());
        window.CloudSync?.refreshStatus?.({ rerenderHome: false });
      }

      pendingConflicts = conflicts;
      pendingCloudBoardCount = nextPendingBoards;
      pendingCloudAssetCount = nextPendingAssets;
      hasLocalUnsyncedHint = conflicts.length > 0 || uploadErrors.length > 0;
      saveConfig({ lastSyncAt: pushedCount > 0 || pulledCount > 0 || !uploadErrors.length ? Date.now() : cfg.lastSyncAt, lastError: uploadErrors[0] || "" });
      if (!$("home").hidden) renderHome();
      updateSaveStatusUI();

      if (uploadErrors.length > 0) {
        if (interactive) showToast(`部分画布上传失败：${uploadErrors[0]}`, "error");
        return { ok: false, error: uploadErrors[0], uploadErrors, pushedCount, pulledCount, pendingCloudBoards: nextPendingBoards, pendingCloudAssets: nextPendingAssets, conflicts };
      }

      if (conflicts.length > 0) {
        if (interactive) openConflictDialog(conflicts);
        else showToast(`GitHub 同步检测到 ${conflicts.length} 处冲突，请点左下角云朵处理`, "error");
        return { ok: true, pushedCount, pulledCount, pendingCloudBoards: nextPendingBoards, pendingCloudAssets: nextPendingAssets, conflicts };
      }

      const dlHints = [];
      if (nextPendingBoards > 0) dlHints.push(`${nextPendingBoards} 个画布待下载`);
      if (nextPendingAssets > 0) dlHints.push(`${nextPendingAssets} 个资产待下载`);

      if (pulledCount > 0 || pushedCount > 0) {
        const parts = [];
        if (pulledCount) parts.push(`拉取 ${pulledCount} 项`);
        if (pushedCount) parts.push(`上传 ${pushedCount} 项`);
        const suffix = dlHints.length ? ` · 另有 ${dlHints.join("、")}` : "";
        showToast(`GitHub 同步完成（${parts.join("，")}）${suffix}`);
      } else if (dlHints.length > 0 && interactive) {
        showToast(`云端有 ${dlHints.join("、")}，点击左下角云朵可选择下载`);
      } else if (interactive && !silentUpToDate) {
        showToast("已关联画布与资产均已是最新状态");
      }
      return { ok: true, pushedCount, pulledCount, pendingCloudBoards: nextPendingBoards, pendingCloudAssets: nextPendingAssets, conflicts: [] };
    } catch (err) {
      const msg = String(err?.message || err || "同步失败");
      saveConfig({ lastError: msg });
      if (interactive && !silentUpToDate) showToast(`GitHub 同步失败：${msg}`, "error");
      return { ok: false, error: msg };
    } finally {
      syncInFlight = false;
      syncSidebarButton();
      if (syncPending) {
        syncPending = false;
        setTimeout(() => { syncAll({ interactive: false, silentUpToDate: true }); }, 1500);
      }
    }
  }

  async function resolveConflictItem(item, choice) {
    const cfg = loadConfig();
    const baselines = loadBaselines();

    if (item.kind === "board") {
      if (choice === "local") {
        if (item.sameTitleMatch && item.localBoardId && item.localBoardId !== item.boardId) {
          relinkLocalBoardId(item.localBoard, item.boardId);
        }
        const res = await pushBoardToRepo(cfg, item.localBoard, baselines, { force: true });
        if (!res.ok) throw new Error(res.error);
        const idxRes = await saveIndexWithRetry(cfg, idx => { idx.boards[item.boardId] = res.meta; }, baselines);
        if (!idxRes.ok) throw new Error(idxRes.error);
        if (idxRes.index) lastRemoteIndex = idxRes.index;
        boardDirtyFormal.delete(item.boardId);
        boardStatusMap.set(item.boardId, "synced");
      } else if (choice === "remote") {
        await window.BoardAutoBackup?.saveNow?.(item.localBoard, "冲突采用云端前备份", true).catch(() => {});
        if (item.sameTitleMatch && item.localBoardId && item.localBoardId !== item.boardId) {
          state.boards = state.boards.filter(b => b.id !== item.localBoardId);
          state.recent = (state.recent || []).filter(id => id !== item.localBoardId);
          boardDirtyFormal.delete(item.localBoardId);
          boardStatusMap.delete(item.localBoardId);
        }
        const incoming = structuredClone(item.remoteBoard);
        await restoreMediaRefs(cfg, incoming);
        applyRemoteBoardLocally(incoming);
        baselines.boards[item.boardId] = { baseHash: item.remoteHash, remoteSha: item.remoteSha, syncedAt: Date.now() };
        boardStatusMap.set(item.boardId, "synced");
      } else if (choice === "both") {
        // Keep remote as the original board ID, save local version as a brand-new conflict copy & push it!
        let copy;
        if (item.sameTitleMatch && item.localBoardId && item.localBoardId !== item.boardId) {
          copy = item.localBoard;
          copy.title = `${item.title} · ${cfg.deviceName}冲突副本`;
          copy.updated = Date.now();
        } else {
          copy = structuredClone(item.localBoard);
          copy.id = createId();
          copy.title = `${item.title} · ${cfg.deviceName}冲突副本`;
          copy.updated = Date.now();
          state.boards.unshift(copy);
        }

        const incoming = structuredClone(item.remoteBoard);
        await restoreMediaRefs(cfg, incoming);
        applyRemoteBoardLocally(incoming);
        baselines.boards[item.boardId] = { baseHash: item.remoteHash, remoteSha: item.remoteSha, syncedAt: Date.now() };
        boardStatusMap.set(item.boardId, "synced");

        const copyPush = await pushBoardToRepo(cfg, copy, baselines, { force: true });
        if (copyPush.ok) {
          const idxRes = await saveIndexWithRetry(cfg, idx => { idx.boards[copy.id] = copyPush.meta; }, baselines);
          if (idxRes.index) lastRemoteIndex = idxRes.index;
          boardDirtyFormal.delete(copy.id);
          boardStatusMap.set(copy.id, "synced");
        }
      }
    } else if (item.kind === "asset") {
      const targetLocalId = item.sameNameMatch && item.localAssetId ? item.localAssetId : item.assetId;
      const idx = (state.assets || []).findIndex(a => a.id === targetLocalId || a.id === item.assetId);
      if (choice === "local") {
        if (item.sameNameMatch && item.localAssetId && idx >= 0) {
          state.assets[idx].id = item.assetId;
        }
      } else if (choice === "remote") {
        const incoming = structuredClone(item.remoteAsset);
        await restoreMediaRefs(cfg, [incoming]);
        if (idx >= 0) state.assets[idx] = incoming;
        else state.assets.push(incoming);
      } else if (choice === "both") {
        const copy = structuredClone(item.localAsset);
        copy.id = createId();
        copy.name = `${item.title}（${cfg.deviceName}副本）`;
        const incoming = structuredClone(item.remoteAsset);
        await restoreMediaRefs(cfg, [incoming]);
        if (idx >= 0) state.assets[idx] = incoming;
        else state.assets.push(incoming);
        state.assets.push(copy);
      }
      // Push resolved local assets while preserving any untouched cloud-only assets!
      const prep = await prepareAssetsPayload(state.assets || []);
      await ensureMediaUploaded(cfg, prep.mediaMap);
      const curRemote = await readRepoJson(cfg, "assets.json");
      const remoteExisting = curRemote.ok && !curRemote.missing && Array.isArray(curRemote.data?.assets) ? curRemote.data.assets : [];
      const localIdSet = new Set(prep.clean.map(a => a.id));
      const mergedCloudAssets = [...prep.clean];
      for (const r of remoteExisting) {
        if (r?.id && !localIdSet.has(r.id) && r.id !== targetLocalId) mergedCloudAssets.push(r);
      }
      const sortedCloud = mergedCloudAssets.slice().sort((a, b) => String(a.id || "").localeCompare(String(b.id || ""))).map(a => {
        const c = structuredClone(a);
        delete c.updated;
        return c;
      });
      const cloudHash = await sha256Hex(JSON.stringify(sortedCloud));
      const put = await writeRepoJson(cfg, "assets.json", {
        version: 1,
        hash: cloudHash,
        updatedAt: Date.now(),
        updatedBy: cfg.deviceName,
        assets: mergedCloudAssets,
      }, curRemote.sha || "", `Resolve asset conflict from ${cfg.deviceName}`);
      if (!put.ok) throw new Error(put.error);
      lastRemoteAssetsList = structuredClone(mergedCloudAssets);
      lastRemoteAssetsSha = put.sha || "";
      baselines.assets = {
        baseHash: cloudHash,
        remoteSha: put.sha,
        itemHashes: { ...(baselines.assets?.itemHashes || {}), ...prep.itemHashes },
        syncedAt: Date.now(),
      };
      await saveIndexWithRetry(cfg, indexObj => {
        indexObj.assets = { hash: cloudHash, count: mergedCloudAssets.length, updatedAt: Date.now(), updatedBy: cfg.deviceName };
      }, baselines);
    }

    saveBaselines(baselines);
    commitSaveNow({ nonContent: true });
    if (!$("home").hidden) renderHome();
    if (!$("assets-page").hidden && typeof renderAssetsPage === "function") renderAssetsPage();
    window.MediaStore?.hydrateState?.(state, () => refreshHydratedMediaUI());
  }

  function openConflictDialog(conflicts = pendingConflicts) {
    if (!Array.isArray(conflicts) || !conflicts.length) return;
    const current = conflicts[0];
    const remaining = conflicts.slice(1);
    const wrap = make("div", "gh-conflict-wrap");
    const kindLabel = current.kind === "asset" ? "创作资产" : "画布";
    wrap.append(make("p", "prefs-row-desc",
      `检测到${kindLabel}「${current.title}」在两台设备上均有修改（待处理冲突：共 ${conflicts.length} 项），请选择保留方式：`));

    const compare = make("div", "gh-conflict-compare");
    const makeSide = (heading, device, timeTs, metaLines) => {
      const box = make("div", "gh-conflict-card");
      box.append(make("strong", "", heading));
      box.append(make("span", "gh-conflict-meta", `来源设备：${device || "本机"}`));
      box.append(make("span", "gh-conflict-meta", `修改时间：${formatDesktopTime(timeTs)}`));
      for (const line of metaLines) box.append(make("span", "gh-conflict-meta", line));
      return box;
    };

    if (current.kind === "board") {
      const rm = current.remoteMeta || {};
      compare.append(
        makeSide("本机版本", current.localDevice, current.localUpdated, [
          `纸片：${current.localStats?.noteCount ?? (current.localBoard?.notes?.length || 0)} 张 · 约 ${current.localStats?.charCount ?? 0} 字`,
        ]),
        makeSide("GitHub 云端版本", rm.updatedBy || "另一设备", rm.updatedAt || 0, [
          `纸片：${rm.noteCount ?? (current.remoteBoard?.notes?.length || 0)} 张 · 约 ${rm.charCount ?? 0} 字`,
        ])
      );
    } else {
      compare.append(
        makeSide("本机版本", current.localDevice, current.localAsset?.updated || Date.now(), [
          `正文长度：${String(current.localAsset?.body || "").length} 字`,
        ]),
        makeSide("GitHub 云端版本", current.remoteDevice, current.remoteUpdatedAt, [
          `正文长度：${String(current.remoteAsset?.body || "").length} 字`,
        ])
      );
    }
    wrap.append(compare);

    const actions = make("div", "gh-conflict-actions");
    const runChoice = async choice => {
      for (const b of actions.querySelectorAll("button")) b.disabled = true;
      try {
        await resolveConflictItem(current, choice);
        pendingConflicts = remaining;
        hasLocalUnsyncedHint = pendingConflicts.length > 0;
        syncSidebarButton();
        $("dialog").close();
        const labelMap = { local: "已保留本机版本并同步至云端", remote: "已采用云端版本（本机旧版已自动留备份）", both: "已保留两份副本并同步" };
        showToast(labelMap[choice]);
        if (remaining.length > 0) {
          setTimeout(() => openConflictDialog(remaining), 120);
        }
      } catch (err) {
        for (const b of actions.querySelectorAll("button")) b.disabled = false;
        showToast(`处理冲突失败：${err?.message || err}`, "error");
      }
    };
    actions.append(
      button("保留本机版", () => runChoice("local")),
      button("采用云端版", () => runChoice("remote")),
      button("两份都保留（推荐）", () => runChoice("both"), "primary")
    );
    wrap.append(actions);
    showDialog(`解决跨端同步冲突 · ${current.title}`, wrap);
    $("dialog").classList.add("prefs-dialog");
  }

  function renderSettingsCardInto(host, onRefresh) {
    if (!host) return;
    host.replaceChildren();
    const cfg = loadConfig();
    const card = make("section", "desktop-settings-card gh-sync-card");
    const head = make("div", "desktop-settings-head");
    const pillClass = cfg.enabled
      ? (pendingConflicts.length ? "is-warn" : cfg.lastError ? "is-error" : "is-on")
      : "";
    const pillText = cfg.enabled
      ? (pendingConflicts.length ? `${pendingConflicts.length} 处冲突` : cfg.lastError ? "同步待重试" : `已启用 · ${cfg.owner}/${cfg.repo}`)
      : "未配置";
    head.append(
      make("h3", "", "GitHub 私有云跨端同步（电脑 + 手机）"),
      make("span", `desktop-status-pill ${pillClass}`, pillText)
    );
    card.append(head);

    const desc = make("p", "desktop-settings-meta",
      cfg.enabled
        ? `设备名「${cfg.deviceName}」· 上次同步：${formatDesktopTime(cfg.lastSyncAt)}。所有画布、配图与全局资产库自动增量同步至你的私人仓库，令牌仅保存在本机。`
        : "每个用户绑定自己的免费 GitHub 私有仓，即可在 Windows、Mac、iPhone 间离线写作、联网自动同步，冲突时弹窗三选一（0 费用、无需装证书）。"
    );
    card.append(desc);

    if (!cfg.enabled) {
      const guide = make("div", "gh-guide-steps");
      const openExt = url => {
        if (window.ShiyeDesktop?.isDesktop) window.open(url, "_blank", "noopener,noreferrer");
        else window.open(url, "_blank", "noopener,noreferrer");
      };
      const s1 = make("div", "gh-guide-step");
      s1.append(
        make("span", "gh-step-num", "1"),
        make("span", "", "在 GitHub 新建一个私有仓（勾选 Private，如 shiyebiji-sync）"),
        button("去新建私有仓 ↗", () => openExt("https://github.com/new"), "gh-step-link")
      );
      const s2 = make("div", "gh-guide-step");
      s2.append(
        make("span", "gh-step-num", "2"),
        make("span", "", "生成精细令牌（Only select repositories 选该仓，Contents 选 Read and write）"),
        button("去生成令牌 ↗", () => openExt("https://github.com/settings/personal-access-tokens/new"), "gh-step-link")
      );
      const s3 = make("div", "gh-guide-step");
      s3.append(
        make("span", "gh-step-num", "3"),
        make("span", "", "在下方粘贴仓库名与令牌（或直接点「粘贴配对码导入」1 秒导入）")
      );
      guide.append(s1, s2, s3);
      card.append(guide);
    }

    const form = make("div", "gh-sync-form");
    const repoInp = make("input", "prefs-select");
    repoInp.id = "gh-sync-repo-input";
    repoInp.type = "text";
    repoInp.placeholder = "仓库名（如 YMY59693676/shiyebiji-sync）";
    repoInp.value = cfg.owner && cfg.repo ? `${cfg.owner}/${cfg.repo}` : "";
    repoInp.autocomplete = "off";
    repoInp.spellcheck = false;

    const tokenInp = make("input", "prefs-select");
    tokenInp.id = "gh-sync-token-input";
    tokenInp.type = "password";
    tokenInp.placeholder = cfg.token ? "已保存本机令牌（留空则保持不变，输入新值可替换）" : "粘贴 GitHub 令牌（github_pat_... 或 ghp_...）";
    tokenInp.autocomplete = "off";
    tokenInp.spellcheck = false;

    const devInp = make("input", "prefs-select");
    devInp.id = "gh-sync-device-input";
    devInp.type = "text";
    devInp.placeholder = "本机设备名（冲突时用于区分，如 iPhone / 家里电脑）";
    devInp.value = cfg.deviceName || detectDefaultDeviceName();

    form.append(repoInp, tokenInp, devInp);
    card.append(form);

    const statusLine = make("p", "gh-sync-status-line", cfg.lastError ? `上次异常：${cfg.lastError}` : "");
    statusLine.hidden = !cfg.lastError;
    card.append(statusLine);

    const actions = make("div", "desktop-settings-actions");
    const saveAndTestBtn = button(cfg.enabled ? "保存并测试连接" : "测试并开启同步", async () => {
      const parsed = parseRepoSpec(repoInp.value);
      if (!parsed) {
        statusLine.textContent = "仓库格式有误，请填「用户名/仓库名」（如 YMY59693676/shiyebiji-sync）";
        statusLine.hidden = false;
        return;
      }
      const nextToken = tokenInp.value.trim() || cfg.token;
      if (!nextToken) {
        statusLine.textContent = "请先粘贴 GitHub 令牌";
        statusLine.hidden = false;
        return;
      }
      saveAndTestBtn.disabled = true;
      saveAndTestBtn.textContent = "连接检测中…";
      statusLine.hidden = true;
      try {
        const res = await testConnection({
          owner: parsed.owner,
          repo: parsed.repo,
          branch: cfg.branch || "main",
          token: nextToken,
          deviceName: devInp.value.trim() || detectDefaultDeviceName(),
        });
        if (!res.ok) {
          statusLine.textContent = res.error;
          statusLine.hidden = false;
          showToast(res.error, "error");
          return;
        }
        saveConfig({
          enabled: true,
          owner: parsed.owner,
          repo: parsed.repo,
          branch: res.branch || "main",
          token: nextToken,
          deviceName: devInp.value.trim() || detectDefaultDeviceName(),
          lastError: "",
        });
        showToast("GitHub 私有仓连接成功，正在执行首次全量同步…");
        onRefresh?.();
        await syncAll({ interactive: true, silentUpToDate: false });
        onRefresh?.();
      } finally {
        saveAndTestBtn.disabled = false;
        saveAndTestBtn.textContent = loadConfig().enabled ? "保存并测试连接" : "测试并开启同步";
      }
    }, "primary");
    actions.append(saveAndTestBtn);

    if (cfg.enabled) {
      actions.append(button("立即同步", async () => {
        await syncAll({ interactive: true, silentUpToDate: false });
        onRefresh?.();
      }));
      actions.append(button("复制配对码", async () => {
        const code = makePairingCode();
        if (!code) return;
        try {
          if (window.ShiyeDesktop?.writeClipboardText) window.ShiyeDesktop.writeClipboardText(code);
          else await navigator.clipboard.writeText(code);
          showToast("已复制配对码（含本机令牌，请仅发给自己并尽快删除消息）");
        } catch {
          prompt("请手动复制下方配对码并在其他设备粘贴导入：", code);
        }
      }));
      if (pendingConflicts.length > 0) {
        actions.append(button(`处理 ${pendingConflicts.length} 处冲突`, () => openConflictDialog(pendingConflicts), "danger"));
      }
    }

    actions.append(button("粘贴配对码导入", async () => {
      let raw = "";
      try { raw = await navigator.clipboard.readText(); } catch {}
      if (!raw || !raw.trim().startsWith(PAIR_PREFIX)) {
        raw = prompt("请粘贴其他设备生成的配对码（SYB-GH1:...）：", "") || "";
      }
      const parsed = parsePairingCode(raw);
      if (!parsed) {
        showToast("配对码格式无效，请确认完整复制了 SYB-GH1: 开头的内容", "error");
        return;
      }
      repoInp.value = `${parsed.owner}/${parsed.repo}`;
      tokenInp.value = parsed.token;
      const res = await testConnection({ ...parsed, deviceName: devInp.value.trim() || detectDefaultDeviceName() });
      if (!res.ok) {
        statusLine.textContent = res.error;
        statusLine.hidden = false;
        showToast(res.error, "error");
        return;
      }
      saveConfig({
        enabled: true,
        owner: parsed.owner,
        repo: parsed.repo,
        branch: res.branch || parsed.branch || "main",
        token: parsed.token,
        deviceName: devInp.value.trim() || detectDefaultDeviceName(),
        lastError: "",
      });
      showToast("配对导入成功，正在拉齐全部画布与资产库…");
      onRefresh?.();
      await syncAll({ interactive: true, silentUpToDate: false });
      onRefresh?.();
    }));

    if (cfg.enabled) {
      actions.append(button("停用同步", () => {
        saveConfig({ enabled: false, lastError: "" });
        pendingConflicts = [];
        hasLocalUnsyncedHint = false;
        showToast("已停用 GitHub 跨端同步（本机画布与仓库数据均保留）");
        onRefresh?.();
      }, "danger"));
    }

    card.append(actions);
    host.append(card);
  }

  async function openDialog(showConfig = false) {
    const cfg = loadConfig();
    if (!cfg.enabled) {
      openPreferencesDialog("sync");
      return;
    }

    if (showConfig) {
      const wrap = make("div", "gh-center-wrap");
      const host = make("div", "desktop-settings-wrap");
      renderSettingsCardInto(host, () => {
        if ($("dialog")?.open) openDialog(loadConfig().enabled ? false : true);
      });
      wrap.append(host);

      const foot = make("div", "prefs-footer");
      const left = make("div", "desktop-settings-actions");
      left.append(button("返回同步列表", () => openDialog(false)));
      if (window.CloudSync?.isAvailable?.()) {
        left.append(button("切换至本地网盘同步", () => window.CloudSync.openDialog(false)));
      }
      foot.append(left, button("完成", () => $("dialog").close(), "primary"));
      wrap.append(foot);
      showDialog("GitHub 跨端同步配置", wrap);
      $("dialog").classList.add("prefs-dialog");
      return;
    }

    const wrap = make("div", "sync-dialog-wrap gh-center-wrap");
    const topCard = make("section", "desktop-settings-card");
    const topHead = make("div", "desktop-settings-head");
    const statusPill = make("span", "sync-pill is-pending", "检查状态中…");
    topHead.append(
      make("h3", "", `GitHub 私有云同步 · ${cfg.owner}/${cfg.repo}`),
      statusPill
    );
    const metaLine = make("p", "desktop-settings-meta",
      `设备名「${cfg.deviceName}」· 上次同步：${formatDesktopTime(cfg.lastSyncAt)} · 本地修改默认暂存本机，按 Ctrl+S 上传云端`);
    const errLine = make("p", "gh-sync-status-line", cfg.lastError ? `上次异常：${cfg.lastError}` : "");
    errLine.hidden = !cfg.lastError;
    const topActs = make("div", "desktop-settings-actions");
    const listWrap = make("ul", "sync-board-list");
    listWrap.append(make("li", "sync-guide-box", "正在比对本机画布与 GitHub 私有仓状态…"));
    let showAllSyncedAssets = false;

    const renderListFromInspection = inspected => {
      const latestCfg = loadConfig();
      const cloudBoards = (inspected?.boards || []).filter(r => r.status === "cloud-only");
      const linkedBoards = (inspected?.boards || []).filter(r => r.status !== "cloud-only");
      const allAssetRows = inspected?.assets?.rows || [];
      const cloudAssets = allAssetRows.filter(r => r.status === "cloud-only");
      const linkedAssets = allAssetRows.filter(r => r.status !== "cloud-only");

      const dlSummaryParts = [];
      if (cloudBoards.length > 0) dlSummaryParts.push(`${cloudBoards.length} 个画布待下载`);
      if (cloudAssets.length > 0) dlSummaryParts.push(`${cloudAssets.length} 个资产待下载`);

      metaLine.textContent = dlSummaryParts.length
        ? `设备名「${latestCfg.deviceName}」· 云端有 ${dlSummaryParts.join("、")}（默认不自动下载，可下方按需下载）`
        : `设备名「${latestCfg.deviceName}」· 上次同步：${formatDesktopTime(latestCfg.lastSyncAt)} · 已关联工程直接同步，本机修改按 Ctrl+S 上传`;
      errLine.textContent = latestCfg.lastError ? `上次异常：${latestCfg.lastError}` : "";
      errLine.hidden = !latestCfg.lastError;

      const ov = inspected?.overallStatus || "synced";
      if (ov === "conflict") {
        statusPill.textContent = "存在冲突待处理";
        statusPill.className = "sync-pill is-conflict";
      } else if (ov === "error") {
        statusPill.textContent = "连接暂未完成";
        statusPill.className = "sync-pill is-conflict";
      } else if (dlSummaryParts.length > 0) {
        statusPill.textContent = dlSummaryParts.join(" · ");
        statusPill.className = "sync-pill is-cloud";
      } else if (ov === "pending") {
        statusPill.textContent = "有待同步改动";
        statusPill.className = "sync-pill is-pending";
      } else {
        statusPill.textContent = "全部已同步";
        statusPill.className = "sync-pill is-synced";
      }

      topActs.replaceChildren();
      const syncNowBtn = button("同步已关联项", async () => {
        syncNowBtn.disabled = true;
        syncNowBtn.textContent = "同步中…";
        await syncAll({ interactive: true, silentUpToDate: false });
        if ($("dialog")?.open) {
          const next = await inspectStatus({ fetchRemote: true });
          renderListFromInspection(next);
        }
      }, "primary");
      topActs.append(
        syncNowBtn,
        button("刷新检查", async () => {
          statusPill.textContent = "检查状态中…";
          statusPill.className = "sync-pill is-pending";
          const next = await inspectStatus({ fetchRemote: true });
          if ($("dialog")?.open) renderListFromInspection(next);
        }),
        button("复制配对码", async () => {
          const code = makePairingCode();
          if (!code) return;
          try {
            if (window.ShiyeDesktop?.writeClipboardText) window.ShiyeDesktop.writeClipboardText(code);
            else await navigator.clipboard.writeText(code);
            showToast("已复制配对码（含本机令牌，请仅发给自己并尽快删除消息）");
          } catch {
            prompt("请手动复制下方配对码并在其他设备粘贴导入：", code);
          }
        }),
        button("修改配置", () => openDialog(true)),
        button("停用同步", () => {
          saveConfig({ enabled: false, lastError: "" });
          pendingConflicts = [];
          pendingCloudBoardCount = 0;
          pendingCloudAssetCount = 0;
          hasLocalUnsyncedHint = false;
          boardStatusMap.clear();
          lastInspection = null;
          syncSidebarButton();
          if (!$("home").hidden) renderHome();
          showToast("已停用 GitHub 跨端同步（本机画布与仓库数据均保留）");
          $("dialog").close();
        }, "danger")
      );

      listWrap.replaceChildren();
      if (inspected?.error) {
        listWrap.append(make("li", "sync-guide-box", `读取 GitHub 仓库失败：${inspected.error}`));
        return;
      }

      const pillMeta = {
        synced: ["已同步", "is-synced"],
        "local-newer": ["待上传", "is-pending"],
        "remote-newer": ["云端有新版", "is-pending"],
        "cloud-only": ["待下载", "is-cloud"],
        conflict: ["有冲突", "is-conflict"],
        "local-only": ["仅存本机", "is-local"],
      };

      // Group 1A: Cloud-only boards pending download
      if (cloudBoards.length > 0) {
        const hd = make("li", "gh-sync-section-head is-pending-dl");
        hd.dataset.pendingBoardsBanner = String(cloudBoards.length);
        hd.append(
          make("span", "", `有 ${cloudBoards.length} 个画布待下载（云端新增，默认不同步）`),
          button("全部下载", async () => {
            await pullAllCloudBoards({ interactive: true });
            if ($("dialog")?.open) {
              const next = await inspectStatus({ fetchRemote: true });
              renderListFromInspection(next);
            }
          }, "primary")
        );
        listWrap.append(hd);

        for (const row of cloudBoards) {
          const li = make("li", "sync-board-row");
          li.dataset.syncBoardRow = row.id;
          li.dataset.cloudOnlyBoard = row.id;
          const meta = make("div", "sync-board-meta");
          const subParts = [`${row.noteCount} 张纸片`];
          if (row.charCount) subParts.push(`${row.charCount} 字`);
          if (row.remoteUpdated) subParts.push(`云端 ${formatShortTime(row.remoteUpdated)}${row.remoteBy ? `（${row.remoteBy}）` : ""}`);
          meta.append(
            make("span", "sync-board-title", row.title),
            make("span", "sync-board-sub", subParts.join(" · "))
          );
          const acts = make("div", "sync-board-actions");
          acts.append(
            make("span", "sync-pill is-cloud", "待下载"),
            button("下载", async () => {
              await pullSingleBoard(row.id, { interactive: true });
              if ($("dialog")?.open) {
                const next = await inspectStatus({ fetchRemote: true });
                renderListFromInspection(next);
              }
            }, "primary"),
            button("删除云端", async () => {
              if (!confirm(`确定要从 GitHub 云端永久删除「${row.title}」吗？此操作无法撤销。`)) return;
              await deleteBoardFromCloud(row.id, { interactive: true });
              if ($("dialog")?.open) {
                const next = await inspectStatus({ fetchRemote: true });
                renderListFromInspection(next);
              }
            }, "danger")
          );
          li.append(meta, acts);
          listWrap.append(li);
        }
      }

      // Group 1B: Cloud-only unlinked assets pending download
      if (cloudAssets.length > 0) {
        const ahd = make("li", "gh-sync-section-head is-pending-dl");
        ahd.dataset.pendingAssetsBanner = String(cloudAssets.length);
        ahd.append(
          make("span", "", `有 ${cloudAssets.length} 个资产待下载（未关联当前画布，可按需下载）`),
          button("全部下载资产", async () => {
            await pullAllCloudAssets({ interactive: true });
            if ($("dialog")?.open) {
              const next = await inspectStatus({ fetchRemote: true });
              renderListFromInspection(next);
            }
          }, "primary")
        );
        listWrap.append(ahd);

        for (const aRow of cloudAssets) {
          const li = make("li", "sync-board-row");
          li.dataset.cloudOnlyAsset = aRow.id;
          const meta = make("div", "sync-board-meta");
          const sub = [assetKindLabel(aRow.kind)];
          if (aRow.project) sub.push(`项目：${aRow.project}`);
          if (aRow.summary) sub.push(aRow.summary);
          meta.append(
            make("span", "sync-board-title", aRow.name),
            make("span", "sync-board-sub", sub.join(" · "))
          );
          const acts = make("div", "sync-board-actions");
          acts.append(
            make("span", "sync-pill is-cloud", "待下载"),
            button("下载", async () => {
              await pullSingleAsset(aRow.id, { interactive: true });
              if ($("dialog")?.open) {
                const next = await inspectStatus({ fetchRemote: true });
                renderListFromInspection(next);
              }
            }, "primary")
          );
          li.append(meta, acts);
          listWrap.append(li);
        }
      }

      // Group 2: Linked local boards
      const bHead = make("li", "gh-sync-section-head");
      bHead.append(make("span", "", `已关联画布（${linkedBoards.length}）`));
      listWrap.append(bHead);

      if (!linkedBoards.length) {
        listWrap.append(make("li", "sync-guide-box", "本机暂无画布，可从上方下载云端画布或新建画布。"));
      } else {
        for (const row of linkedBoards) {
          const li = make("li", `sync-board-row${row.status === "conflict" ? " is-conflict" : ""}`);
          li.dataset.syncBoardRow = row.id;

          if (row.hasLocal) {
            const chk = make("input", "sync-board-check");
            chk.type = "checkbox";
            chk.checked = row.syncEnabled;
            chk.title = row.syncEnabled ? "取消勾选则此画布仅存本机，不上传到 GitHub" : "勾选后此画布将参与 GitHub 跨端同步";
            chk.addEventListener("change", async () => {
              const b = state.boards.find(x => x.id === row.id);
              if (!b) return;
              b.syncEnabled = chk.checked;
              commitSaveNow({ nonContent: true });
              if (b.syncEnabled) {
                const res = await pushSingleBoard(b, { interactive: true });
                if (res?.status === "conflict") return;
              } else {
                boardStatusMap.set(b.id, "local-only");
                if (!$("home").hidden) renderHome();
              }
              if ($("dialog")?.open) {
                const next = await inspectStatus({ fetchRemote: true });
                renderListFromInspection(next);
              }
            });
            li.append(chk);
          }

          const meta = make("div", "sync-board-meta");
          const subParts = [`${row.noteCount} 张纸片`];
          if (row.charCount) subParts.push(`${row.charCount} 字`);
          if (row.remoteUpdated) {
            subParts.push(`云端 ${formatShortTime(row.remoteUpdated)}${row.remoteBy ? `（${row.remoteBy}）` : ""}`);
          } else {
            subParts.push("尚未上传至 GitHub");
          }
          meta.append(
            make("span", "sync-board-title", row.title),
            make("span", "sync-board-sub", subParts.join(" · "))
          );

          const [pTxt, pCls] = pillMeta[row.status] || ["已同步", "is-synced"];
          const acts = make("div", "sync-board-actions");
          acts.append(make("span", `sync-pill ${pCls}`, pTxt));

          if (row.status === "remote-newer") {
            acts.append(button("拉取", async () => {
              await pullSingleBoard(row.id, { interactive: true });
              if ($("dialog")?.open) {
                const next = await inspectStatus({ fetchRemote: true });
                renderListFromInspection(next);
              }
            }, "primary"));
          } else if (row.status === "local-newer") {
            const upBtn = button("上传", async () => {
              const b = state.boards.find(x => x.id === row.id);
              if (!b) return;
              upBtn.disabled = true;
              upBtn.textContent = "上传中…";
              const res = await pushSingleBoard(b, { interactive: true });
              if (res?.ok) showToast(`已上传「${b.title || "未命名画布"}」至 GitHub`);
              if (res?.status !== "conflict" && $("dialog")?.open) {
                const next = await inspectStatus({ fetchRemote: true });
                renderListFromInspection(next);
              }
            });
            acts.append(upBtn);
          } else if (row.status === "conflict") {
            acts.append(button("处理冲突", async () => {
              const hit = pendingConflicts.find(c => c.kind === "board" && (c.boardId === row.id || c.localBoardId === row.id || (row.remoteId && c.boardId === row.remoteId)));
              if (hit) {
                openConflictDialog([hit, ...pendingConflicts.filter(c => c !== hit)]);
                return;
              }
              await syncAll({ interactive: true, silentUpToDate: false });
            }, "danger-primary"));
          }

          li.append(meta, acts);
          listWrap.append(li);
        }
      }

      // Group 3: Individual linked assets (only conflicted/pending shown expanded by default; synced summarized cleanly)
      const activeAssets = linkedAssets.filter(r => r.status !== "synced");
      const syncedAssets = linkedAssets.filter(r => r.status === "synced");
      const aHead = make("li", "gh-sync-section-head");
      aHead.append(make("span", "", `已关联资产（${linkedAssets.length}）`));
      listWrap.append(aHead);

      const renderAssetRow = aRow => {
        const li = make("li", `sync-board-row${aRow.status === "conflict" ? " is-conflict" : ""}`);
        li.dataset.syncAssetRow = aRow.id;
        const meta = make("div", "sync-board-meta");
        const sub = [assetKindLabel(aRow.kind)];
        if (aRow.project) sub.push(`项目：${aRow.project}`);
        if (aRow.summary) sub.push(aRow.summary);
        meta.append(
          make("span", "sync-board-title", aRow.name),
          make("span", "sync-board-sub", sub.join(" · "))
        );
        const [aTxt, aCls] = pillMeta[aRow.status] || ["已同步", "is-synced"];
        const acts = make("div", "sync-board-actions");
        acts.append(make("span", `sync-pill ${aCls}`, aTxt));
        if (aRow.status === "conflict") {
          acts.append(button("处理冲突", async () => {
            const hit = pendingConflicts.find(c => c.kind === "asset" && (c.assetId === aRow.id || c.localAssetId === aRow.id || (aRow.remoteId && c.assetId === aRow.remoteId)));
            if (hit) {
              openConflictDialog([hit, ...pendingConflicts.filter(c => c !== hit)]);
              return;
            }
            await syncAll({ interactive: true, silentUpToDate: false });
          }, "danger-primary"));
        } else if (aRow.status !== "synced") {
          acts.append(button("同步", async () => {
            await syncAll({ interactive: true, silentUpToDate: false });
            if ($("dialog")?.open) {
              const next = await inspectStatus({ fetchRemote: true });
              renderListFromInspection(next);
            }
          }));
        }
        li.append(meta, acts);
        listWrap.append(li);
      };

      for (const aRow of activeAssets) renderAssetRow(aRow);
      if (syncedAssets.length > 0) {
        const sum = make("li", "gh-sync-assets-summary");
        sum.dataset.syncAssetsRow = "1";
        sum.append(
          make("span", "", `已同步 ${syncedAssets.length} 个资产（画布关联资产自动同步）`),
          button(showAllSyncedAssets ? "收起明细" : "查看明细", () => {
            showAllSyncedAssets = !showAllSyncedAssets;
            renderListFromInspection(inspected);
          })
        );
        listWrap.append(sum);
        if (showAllSyncedAssets) {
          for (const aRow of syncedAssets) renderAssetRow(aRow);
        }
      } else if (!activeAssets.length) {
        listWrap.append(make("li", "gh-sync-assets-summary", "本机暂无已关联资产"));
      }
    };

    topCard.append(topHead, metaLine, errLine, topActs);
    wrap.append(topCard, listWrap);

    const foot = make("div", "prefs-footer");
    const left = make("div", "desktop-settings-actions");
    if (window.CloudSync?.isAvailable?.()) {
      left.append(button("切换至本地网盘同步", () => window.CloudSync.openDialog(false)));
    }
    foot.append(left, button("完成", () => $("dialog").close(), "primary"));
    wrap.append(foot);

    showDialog("GitHub 跨端同步中心", wrap);
    $("dialog").classList.add("prefs-dialog");

    if (lastInspection) renderListFromInspection(lastInspection);
    const fresh = await inspectStatus({ fetchRemote: true });
    if ($("dialog")?.open && fresh) renderListFromInspection(fresh);
  }

  function scheduleAutoPush(delayMs = 5000, boardId = "") {
    if (!isEnabled()) return;
    if (boardId) boardStatusMap.set(boardId, "local-newer");
    hasLocalUnsyncedHint = true;
    syncSidebarButton();
    if (autoPushTimer) clearTimeout(autoPushTimer);
    autoPushTimer = setTimeout(() => {
      autoPushTimer = 0;
      if (isEnabled() && (typeof navigator === "undefined" || navigator.onLine !== false)) {
        syncAll({ interactive: false, silentUpToDate: true });
      }
    }, Math.max(1500, Number(delayMs) || 5000));
  }

  function markLocalActivity(boardId = "") {
    if (!isEnabled()) return;
    if (boardId) boardStatusMap.set(boardId, "local-newer");
    hasLocalUnsyncedHint = true;
    syncSidebarButton();
    if (!$("home").hidden) renderHome();
  }

  // Lifecycle auto-sync hooks (boot, foreground resume, network reconnect)
  setTimeout(() => {
    syncSidebarButton();
    if (isEnabled() && (typeof navigator === "undefined" || navigator.onLine !== false)) {
      lastAutoCheckAt = Date.now();
      syncAll({ interactive: true, silentUpToDate: true });
    }
  }, 2200);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && isEnabled() && Date.now() - lastAutoCheckAt > 8000) {
      lastAutoCheckAt = Date.now();
      syncAll({ interactive: true, silentUpToDate: true });
    }
  });

  window.addEventListener("online", () => {
    if (isEnabled()) {
      lastAutoCheckAt = Date.now();
      syncAll({ interactive: true, silentUpToDate: true });
    }
  });

  window.GitHubSync = {
    isEnabled,
    getConfig: () => {
      const c = loadConfig();
      return { ...c, token: c.token ? `${c.token.slice(0, 6)}••••${c.token.slice(-4)}` : "", hasToken: Boolean(c.token) };
    },
    saveConfig,
    parseRepoSpec,
    makePairingCode,
    parsePairingCode,
    testConnection,
    syncAll,
    pushSingleBoard,
    pullSingleBoard,
    pullAllCloudBoards,
    pullSingleAsset,
    pullAllCloudAssets,
    deleteBoardFromCloud,
    hasBoardInCloud,
    inspectStatus,
    getBoardStatus,
    getLastInspection: () => lastInspection,
    scheduleAutoPush,
    markLocalActivity,
    openConflictDialog,
    openDialog,
    renderSettingsCardInto,
    syncSidebarButton,
    getPendingConflicts: () => pendingConflicts.slice(),
  };
})();

/* Public Web Access Lock Screen (HTTPS web only; never shown in Desktop Electron or file:// portable HTML) */
(() => {
  const GATE_STORAGE_KEY = "shiyebiji.webAccessUnlocked.v1";
  const GATE_SALT = "shiyebiji-web-lock::";
  const EXPECTED_HASH = "3664abd62335ab35c05b4964e0dc7c51e693c2ea3b51bdae88d902953c542e33";
  const forceTest = new URLSearchParams(location.search).get("locktest") === "1";
  const shouldGate = !window.ShiyeDesktop && (location.protocol === "https:" || forceTest);
  if (!shouldGate) return;
  try {
    if (!forceTest && localStorage.getItem(GATE_STORAGE_KEY) === EXPECTED_HASH) return;
  } catch {}
  const gate = $("web-access-gate");
  const form = $("web-gate-form");
  const inp = $("web-gate-input");
  const eye = $("web-gate-eye");
  const err = $("web-gate-err");
  if (!gate || !form || !inp) return;
  gate.hidden = false;
  setTimeout(() => inp.focus({ preventScroll: true }), 40);
  eye?.addEventListener("click", () => {
    const show = inp.type === "password";
    inp.type = show ? "text" : "password";
    eye.textContent = show ? "隐藏" : "显示";
    inp.focus({ preventScroll: true });
  });
  async function sha256Hex(str) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
  }
  form.addEventListener("submit", async ev => {
    ev.preventDefault();
    if (err) err.hidden = true;
    const raw = inp.value.trim();
    if (!raw) return;
    try {
      const digest = await sha256Hex(GATE_SALT + raw);
      if (digest === EXPECTED_HASH) {
        try { localStorage.setItem(GATE_STORAGE_KEY, EXPECTED_HASH); } catch {}
        gate.hidden = true;
        if (__webGateRequiresLockNow) renderHome();
        return;
      }
    } catch {}
    if (err) {
      err.textContent = "访问口令不正确，请重试";
      err.hidden = false;
    }
    form.classList.remove("is-shake");
    void form.offsetWidth;
    form.classList.add("is-shake");
    inp.select();
  });
})();

/* Register offline PWA Service Worker on HTTPS/localhost web deployments (never inside Electron shell or file://) */
if (typeof navigator !== "undefined" && "serviceWorker" in navigator && !window.ShiyeDesktop && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
