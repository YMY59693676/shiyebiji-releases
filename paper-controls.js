"use strict";

(() => {
  const plane = $("plane");
  let selected = new Set(), selectedBoard = null, blankPress = null, lastHighlightKey = "";
  const ui = make("div", "paper-selection-ui"); ui.id = "paper-selection-ui"; ui.hidden = true;
  const connect = button("", null, "paper-connection-dot"); connect.dataset.paperControl = "link";
  connect.title = "拖动连接纸片"; connect.setAttribute("aria-label", "拖动圆点连接另一张纸片");
  ui.append(connect); plane.append(ui);

  // Multi-select batch style floating toolbar (appears when >= 2 paper notes selected)
  const batchBar = make("div", "batch-style-bar");
  batchBar.id = "batch-style-bar";
  batchBar.hidden = true;
  batchBar.setAttribute("role", "toolbar");
  batchBar.setAttribute("aria-label", "多选纸片批量样式");
  batchBar.addEventListener("pointerdown", e => e.stopPropagation());
  batchBar.addEventListener("click", e => e.stopPropagation());
  const batchCountEl = make("span", "batch-style-count");
  const batchFamily = make("select", "batch-style-select");
  batchFamily.title = "批量设置字体";
  batchFamily.setAttribute("aria-label", "批量设置字体");
  if (typeof textFonts === "object") {
    for (const [k, v] of Object.entries(textFonts)) {
      const opt = make("option", "", v.label);
      opt.value = k;
      batchFamily.append(opt);
    }
  }
  const batchMinus = button("A-", () => {
    const ids = [...selected];
    if (ids.length >= 2 && typeof applyBatchTextStyle === "function") applyBatchTextStyle(ids, { fontSizeDelta: -2 });
  }, "batch-style-btn");
  batchMinus.title = "批量减小字号";
  const batchSize = make("input", "batch-style-size");
  batchSize.type = "number"; batchSize.min = 8; batchSize.max = 96; batchSize.step = 1;
  batchSize.title = "批量设置字号";
  const batchPlus = button("A+", () => {
    const ids = [...selected];
    if (ids.length >= 2 && typeof applyBatchTextStyle === "function") applyBatchTextStyle(ids, { fontSizeDelta: 2 });
  }, "batch-style-btn");
  batchPlus.title = "批量增大字号";
  batchFamily.addEventListener("change", () => {
    const ids = [...selected];
    if (ids.length >= 2 && typeof applyBatchTextStyle === "function") applyBatchTextStyle(ids, { fontFamily: batchFamily.value });
  });
  batchSize.addEventListener("change", () => {
    const v = Number(batchSize.value);
    const ids = [...selected];
    if (ids.length >= 2 && Number.isFinite(v) && typeof applyBatchTextStyle === "function") applyBatchTextStyle(ids, { fontSize: v });
  });
  const batchColorsWrap = make("div", "batch-style-colors");
  const batchSep1 = make("span", "batch-style-sep");
  const batchSep2 = make("span", "batch-style-sep");
  const batchAlignL = button("左齐", () => typeof alignSelectedPapers === "function" && alignSelectedPapers("left"), "batch-style-btn");
  batchAlignL.title = "左对齐";
  const batchAlignC = button("居中", () => typeof alignSelectedPapers === "function" && alignSelectedPapers("center-x"), "batch-style-btn");
  batchAlignC.title = "水平居中对齐";
  const batchAlignT = button("顶齐", () => typeof alignSelectedPapers === "function" && alignSelectedPapers("top"), "batch-style-btn");
  batchAlignT.title = "顶对齐";
  const batchLockBtn = button("", () => {
    const ids = [...selected];
    const notes = ids.map(id => active?.notes?.find(n => n.id === id)).filter(Boolean);
    const allLocked = notes.length > 0 && notes.every(n => n.locked);
    if (typeof setNotesLocked === "function") setNotesLocked(ids, !allLocked);
  }, "batch-style-btn batch-lock-btn");
  batchLockBtn.title = "批量锁定或解锁位置";
  batchBar.append(batchCountEl, batchSep1, batchFamily, batchMinus, batchSize, batchPlus, batchSep2, batchColorsWrap, batchAlignL, batchAlignC, batchAlignT, batchLockBtn);
  $("workspace")?.append(batchBar);

  function renderBatchBar(shown, ids) {
    const showBatch = Boolean(shown && active && !$("editor").hidden && ids.length >= 2);
    batchBar.hidden = !showBatch;
    if (!showBatch) return;
    const notes = ids.map(id => active.notes.find(n => n.id === id)).filter(Boolean);
    batchCountEl.textContent = `已选 ${notes.length} 张`;
    const firstStyle = notes.length && typeof paperBodyStyle === "function" ? paperBodyStyle(notes[0]) : { fontFamily: "serif", fontSize: 19 };
    batchFamily.value = firstStyle.fontFamily || "serif";
    if (document.activeElement !== batchSize) batchSize.value = String(Math.round(firstStyle.fontSize || 19));
    const allLocked = notes.length > 0 && notes.every(n => n.locked);
    batchLockBtn.replaceChildren(icon(allLocked ? "unlock" : "lock"));
    batchLockBtn.title = allLocked ? "批量解锁位置" : "批量锁定位置";
    batchColorsWrap.replaceChildren();
    const rst = make("button", "batch-color-dot is-reset");
    rst.type = "button"; rst.textContent = "默"; rst.title = "恢复跟随画布色";
    rst.addEventListener("click", () => typeof setNotesPaperColor === "function" && setNotesPaperColor(ids, ""));
    batchColorsWrap.append(rst);
    const pal = window.PaperAppearance?.getPalette?.() || [];
    for (const [hex, label] of pal.slice(0, 7)) {
      const dot = make("button", "batch-color-dot");
      dot.type = "button";
      dot.style.background = hex;
      dot.title = `批量换色：${label}`;
      dot.addEventListener("click", () => typeof setNotesPaperColor === "function" && setNotesPaperColor(ids, hex));
      batchColorsWrap.append(dot);
    }
  }
  connect.addEventListener("pointerdown", event => {
    if (event.button !== 0 || !selected.size) return;
    event.preventDefault(); event.stopPropagation();
    const ids = [...selected];
    window.PaperLinks?.start(event, ids.length > 1 ? ids : ids[0]);
  });
  connect.addEventListener("click", event => {
    if (!event.detail && selected.size) {
      const ids = [...selected];
      window.PaperLinks?.start(event, ids.length > 1 ? ids : ids[0]);
    }
  });
  ui.addEventListener("pointerdown", event => event.stopPropagation());
  function clear() {
    const hadSelection = selected.size > 0 || lastHighlightKey !== "";
    selected.clear(); selectedBoard = null; blankPress = null; ui.hidden = true; batchBar.hidden = true; lastHighlightKey = "";
    $("notes").querySelectorAll(".paper-selected").forEach(node => node.classList.remove("paper-selected"));
    if (typeof applyLinkedEntityHighlights === "function") applyLinkedEntityHighlights([]);
    if (hadSelection) queuePaperPaint();
    window.AgentPanel?.refreshReference();
  }
  function select(id) {
    if (!active?.notes.some(note => note.id === id)) { clear(); return; }
    if (selectedBoard === active && selected.size === 1 && selected.has(id)) { render(); return; }
    selectMany([id]);
  }
  function toggle(id) {
    if (!active?.notes.some(note => note.id === id)) return;
    if (selectedBoard !== active) { selectMany([id]); return; }
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    if (!next.size) clear();
    else selectMany([...next]);
  }
  function addMany(ids) {
    const base = selectedBoard === active ? [...selected] : [];
    const merged = [...new Set([...base, ...ids])];
    if (!merged.length) return;
    selectMany(merged);
  }
  function selectAll() {
    if (!active?.notes?.length) return;
    selectMany(active.notes.map(note => note.id));
  }
  function selectMany(ids) {
    const changed = selectedBoard !== active || ids.length !== selected.size || ids.some(id => !selected.has(id));
    selected = new Set(ids.filter(id => active?.notes.some(note => note.id === id))); selectedBoard = active; render();
    if (changed && !ui.hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches) connect.animate([{opacity:0,transform:"scale(.55)"},{opacity:1,transform:"scale(1)"}], {duration:160,easing:"ease-out"});
  }
  function collectSelectedArticles(ids) {
    const nodeById = new Map();
    for (const node of $("notes").children) {
      if (node.dataset?.note) nodeById.set(node.dataset.note, node);
    }
    const noteById = new Map();
    for (const note of active?.notes || []) noteById.set(note.id, note);
    const out = [];
    for (const id of ids) {
      const note = noteById.get(id);
      const article = nodeById.get(id);
      if (note && article) out.push({ id, note, article });
    }
    return out;
  }
  function placeSelectionDot(ids, articles, fast = false) {
    const scale = active?.camera?.scale || 1;
    if (articles.length === 1) {
      const { id, note, article } = articles[0];
      ui.dataset.note = id;
      delete ui.dataset.multiCount;
      connect.title = "拖动连接纸片";
      connect.setAttribute("aria-label", "拖动圆点连接另一张纸片");
      const w = (fast && note._renderedWidth) || article.offsetWidth || note.width || 240;
      const h = (fast && note._renderedHeight) || article.offsetHeight || note._renderedHeight || 160;
      if (!fast) {
        if (w) note._renderedWidth = w;
        if (h) note._renderedHeight = h;
      }
      const angle = (note.tilt || 0) * Math.PI / 180;
      const center = { x: note.x + w / 2, y: note.y + h / 2 };
      const paperTop = note.contents.some(item => item.kind === "ink")
        ? Math.min(...(article._paperOutline || PaperSurface.outlineFor(article)).map(point => point.y))
        : 0;
      const distance = h / 2 - paperTop + 12 / scale;
      ui.style.left = `${center.x + Math.sin(angle) * distance}px`;
      ui.style.top = `${center.y - Math.cos(angle) * distance}px`;
    } else {
      ui.dataset.note = ids.join(",");
      ui.dataset.multiCount = String(articles.length);
      connect.title = `拖动将选中的 ${articles.length} 张纸片一起连接到目标纸片`;
      connect.setAttribute("aria-label", connect.title);
      let minX = Infinity, maxX = -Infinity, minY = Infinity;
      for (const { note, article } of articles) {
        const w = (fast && note._renderedWidth) || note.width || article.offsetWidth || 240;
        const paperTop = note.contents.some(item => item.kind === "ink")
          ? Math.min(...(article._paperOutline || PaperSurface.outlineFor(article)).map(point => point.y))
          : 0;
        minX = Math.min(minX, note.x);
        maxX = Math.max(maxX, note.x + w);
        minY = Math.min(minY, note.y + paperTop);
      }
      ui.style.left = `${(minX + maxX) / 2}px`;
      ui.style.top = `${minY - 14 / scale}px`;
    }
    ui.style.transform = `translate(-50%,-50%) scale(${1 / scale})`;
  }
  function syncPosition() {
    if (active !== selectedBoard || $("editor").hidden || ui.hidden || !selected.size) return;
    const ids = [...selected];
    const articles = collectSelectedArticles(ids);
    if (!articles.length) { ui.hidden = true; return; }
    placeSelectionDot(ids, articles, true);
  }
  function render() {
    if (active !== selectedBoard || $("editor").hidden) { if (selected.size) clear(); return; }
    const validNoteIds = new Set((active.notes || []).map(note => note.id));
    selected = new Set([...selected].filter(id => validNoteIds.has(id)));
    window.AgentPanel?.refreshReference();
    const shown = !noteDrag?.ghost && !window.PaperLinks?.isConnecting() && !inlineEdit;
    let classChanged = false;
    for (const node of $("notes").querySelectorAll(".paper-note")) {
      const want = shown && selected.has(node.dataset.note);
      if (node.classList.contains("paper-selected") !== want) {
        node.classList.toggle("paper-selected", want);
        classChanged = true;
      }
    }
    const ids = [...selected];
    const nextHighlightKey = shown && ids.length ? `${active.id}:${ids.slice().sort().join(",")}` : "";
    const highlightChanged = classChanged || nextHighlightKey !== lastHighlightKey;
    lastHighlightKey = nextHighlightKey;
    if (typeof applyLinkedEntityHighlights === "function") applyLinkedEntityHighlights(shown ? ids : []);
    const articles = collectSelectedArticles(ids);
    ui.hidden = !shown || !articles.length;
    renderBatchBar(shown, ids);
    if (ui.hidden) {
      if (highlightChanged) queuePaperPaint();
      return;
    }
    placeSelectionDot(ids, articles, false);
    if (highlightChanged) queuePaperPaint();
  }
  document.addEventListener("pointerdown", event => {
    blankPress = null;
    if (event.shiftKey) return;
    if (!selected.size || ui.contains(event.target) || batchBar.contains(event.target) || event.target.closest(".paper-note,#pen-style-bar,#paper-links-layer,#paper-link-labels,#paper-link-editor,#paper-link-drop-popover,#paper-braces-layer,#paper-brace-handles,#paper-brace-editor,.paper-group-header,.paper-group-edge,.paper-group-zoom-bubble,#paper-context-menu,#text-style-controls,#batch-style-bar")) return;
    if (event.target.closest("#viewport") && event.button === 0 && !spaceHeld && !(event.pointerType === "touch" && !event.isPrimary)) blankPress = {id:event.pointerId,x:event.clientX,y:event.clientY};
  }, true);
  document.addEventListener("pointermove",event=>{if(event.pointerId===blankPress?.id && Math.hypot(event.clientX-blankPress.x,event.clientY-blankPress.y)>=5)blankPress=null;});
  document.addEventListener("pointercancel",()=>{blankPress=null;});
  $("viewport").addEventListener("click",event=>{
    if(blankPress && !skipPaperClick && Math.hypot(event.clientX-blankPress.x,event.clientY-blankPress.y)<5)clear();
    blankPress=null;
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.defaultPrevented && selected.size && !event.target?.closest?.("input,textarea")) clear();
  });
  let paperResize = null;
  let paperResizeFrame = 0;
  function measureTightTextWidth(item, maxW) {
    const raw = String(item?.text || "");
    if (!raw.trim()) return Math.min(maxW, 120);
    const mirror = make("div", "paper-text text-measure-paper");
    applyTextStyle(mirror, item);
    mirror.style.width = `${maxW}px`;
    mirror.style.textAlign = "left";
    mirror.style.textAlignLast = "left";
    if (typeof renderPaperTextContent === "function") {
      renderPaperTextContent(mirror, raw);
    } else {
      mirror.textContent = raw;
    }
    document.body.append(mirror);
    let maxLineW = 0;
    try {
      const paras = mirror.querySelectorAll(".paper-para");
      if (paras.length) {
        for (const para of paras) {
          if (!para.textContent || para.textContent === " ") continue;
          const range = document.createRange();
          range.selectNodeContents(para);
          for (const rect of range.getClientRects()) {
            if (rect.width > maxLineW) maxLineW = rect.width;
          }
        }
      } else if (mirror.firstChild) {
        const range = document.createRange();
        range.selectNodeContents(mirror);
        for (const rect of range.getClientRects()) {
          if (rect.width > maxLineW) maxLineW = rect.width;
        }
      }
    } finally {
      mirror.remove();
    }
    if (maxLineW <= 0) return Math.min(maxW, 120);
    let candidate = Math.max(48, Math.min(maxW, Math.ceil(maxLineW) + 4));
    if (candidate < maxW && typeof textHeight === "function") {
      const baseH = textHeight(raw, maxW, item, true);
      while (candidate < maxW && textHeight(raw, candidate, item, true) > baseH) {
        candidate = Math.min(maxW, candidate + 2);
      }
    }
    return candidate;
  }
  function measureUnwrappedTextWidth(item) {
    const mirror = make("div", "text-layout-measure");
    applyTextStyle(mirror, item);
    mirror.style.width = "max-content";
    mirror.style.maxWidth = "none";
    mirror.style.whiteSpace = "pre";
    mirror.textContent = item.text || "";
    document.body.append(mirror);
    let maxLineW = 0;
    try {
      maxLineW = mirror.getBoundingClientRect().width;
    } finally {
      mirror.remove();
    }
    return Math.ceil(maxLineW) + 4;
  }
  function measureMaxResizeWidth(note) {
    const textItems = (note.contents || []).filter(item => item.kind === "text");
    let maxInnerW = 0;
    for (const item of textItems) {
      const w = measureUnwrappedTextWidth(item);
      if (w > maxInnerW) maxInnerW = w;
    }
    if (note.paperTitle) {
      const tw = Math.ceil(textWidth(note.paperTitle, paperBodyStyle(note), 1.25, 600)) + 4;
      if (tw > maxInnerW) maxInnerW = tw;
    }
    if (note.image) {
      const imgMax = Math.max(1600, Number(note.imageWidth) || 240);
      if (imgMax > maxInnerW) maxInnerW = imgMax;
    }
    // Theoretical max = all text on a single line (+ 40px paper horizontal padding),
    // never narrower than current width so user can always shrink back cleanly.
    const naturalW = maxInnerW > 0 ? maxInnerW + 40 : (note.width || 300);
    return Math.max(note.image ? 120 : 140, note.width || 140, naturalW);
  }
  function syncResizedArticle(note, article, anchors = null) {
    delete note.minContentHeight;
    delete note.customWidth;
    normalizePaperNote(note);
    if (anchors && anchors.rightEdge != null) {
      note.x = Math.round(anchors.rightEdge - note.width);
    }
    article.classList.toggle("paper-image-sized", !!note.image && !!note.imageSized);
    article.style.left = `${note.x}px`;
    article.style.width = `${note.width}px`;
    const contentsEl = article.querySelector(".paper-contents");
    if (contentsEl) {
      contentsEl.style.height = `${note.contentHeight}px`;
      const rawNodes = contentsEl.querySelectorAll(".raw-text");
      note.contents.forEach((item, idx) => {
        const el = rawNodes[idx];
        if (!el || item.kind !== "text") return;
        el.style.left = `${item.x}px`;
        el.style.top = `${item.y}px`;
        el.style.width = `${item.w}px`;
        el.style.height = `${item.h}px`;
        const pt = el.querySelector(".paper-text");
        if (pt && typeof isNarrowTextWidth === "function") pt.classList.toggle("narrow-align-left", isNarrowTextWidth(item.w, item));
      });
    }
    if (anchors && anchors.bottomEdge != null) {
      note.y = Math.round(anchors.bottomEdge - (article.offsetHeight || anchors.fallbackH || 160));
    }
    article.style.top = `${note.y}px`;
    note._renderedHeight = article.offsetHeight;
    PaperSurface.renderNote(article, { paper: active.paper, appearance: active.appearance, id: note.id, x: note.x, y: note.y, width: article.offsetWidth, height: article.offsetHeight, scale: active.camera.scale, tilt: note.tilt || 0, noteColor: note.paperColor || "" });
    window.PaperLinks?.render();
    render();
  }
  function attachResize(article, note) {
    if (!article || !note || (note.contents || []).some(item => item.kind === "ink")) return;
    const bindHandle = (handle, dir) => {
      handle.dataset.resize = dir;
      handle.setAttribute("aria-hidden", "true");
      handle.title = note.image ? "拖动缩放图片纸片（不改变原图画质）" : "拖动调整换行宽度";
      handle.addEventListener("pointerdown", event => {
        if (event.button !== 0 && event.pointerType !== "touch") return;
        if (note.locked) {
          if (typeof showToast === "function") showToast("该纸片已锁定位置，右键可解锁");
          return;
        }
        if (spaceHeld || inlineEdit || !active || canvasTool === "brace" || canvasTool === "eraser") return;
        event.preventDefault();
        event.stopPropagation();
        select(note.id);
        const im = article.querySelector(".paper-note-image");
        const imgAspect = im && im.naturalWidth > 0 && im.naturalHeight > 0
          ? im.naturalWidth / im.naturalHeight
          : 1;
        paperResize = {
          id: event.pointerId,
          dir,
          note,
          article,
          handle,
          startX: event.clientX,
          startY: event.clientY,
          origX: note.x,
          origY: note.y,
          origW: note.width || article.offsetWidth,
          origH: article.offsetHeight || 160,
          rightEdge: note.x + (note.width || article.offsetWidth),
          bottomEdge: note.y + (article.offsetHeight || 160),
          imgAspect,
          maxW: measureMaxResizeWidth(note),
          moved: false,
        };
        try { handle.setPointerCapture(event.pointerId); } catch {}
      });
      article.append(handle);
    };
    for (const dir of ["e", "w"]) {
      bindHandle(make("div", "paper-resize-edge"), dir);
    }
    if (note.image) {
      for (const dir of ["nw", "ne", "sw", "se"]) {
        bindHandle(make("div", "paper-resize-corner"), dir);
      }
    }
  }
  function applyPaperResizeStep(r, clientX, clientY) {
    if (!r || !active) return;
    const scale = active.camera.scale || 1;
    const dx = (clientX - r.startX) / scale;
    const dy = (clientY - r.startY) / scale;
    const note = r.note;
    const isWest = r.dir.includes("w");
    const isNorth = r.dir.includes("n");
    const isCorner = r.dir.length === 2;
    let deltaW = isWest ? -dx : dx;
    if (isCorner) {
      const signedDy = isNorth ? -dy : dy;
      const dyAsWidth = signedDy * (r.imgAspect || 1);
      deltaW = Math.abs(deltaW) >= Math.abs(dyAsWidth) ? deltaW : dyAsWidth;
    }
    const minW = note.image ? 120 : 140;
    const nextW = clamp(Math.round(r.origW + deltaW), minW, r.maxW);
    const innerW = Math.max(note.image ? 80 : 100, nextW - 40);
    if (note.image) {
      note.imageWidth = clamp(innerW, 80, 1600);
      note.imageSized = true;
    }
    let cursorY = 0;
    for (const item of note.contents || []) {
      if (item.kind !== "text") continue;
      item.x = 0;
      item.y = cursorY;
      item.w = innerW;
      item.h = textHeight(item.text, innerW, item, true);
      cursorY += item.h;
    }
    syncResizedArticle(note, r.article, {
      rightEdge: isWest ? r.rightEdge : null,
      bottomEdge: isNorth ? r.bottomEdge : null,
      fallbackH: r.origH,
    });
  }
  document.addEventListener("pointermove", event => {
    if (!paperResize || event.pointerId !== paperResize.id || !active) return;
    const r = paperResize;
    r.lastX = event.clientX;
    r.lastY = event.clientY;
    if (!r.moved && Math.hypot(event.clientX - r.startX, event.clientY - r.startY) < 3) return;
    if (!r.moved) {
      checkpoint();
      r.moved = true;
      r.article.classList.add("paper-resizing");
    }
    if (paperResizeFrame) return;
    paperResizeFrame = requestAnimationFrame(() => {
      paperResizeFrame = 0;
      if (!paperResize || paperResize !== r || !active) return;
      applyPaperResizeStep(r, r.lastX, r.lastY);
    });
  });
  const finishPaperResize = event => {
    if (!paperResize || event.pointerId !== paperResize.id) return;
    const r = paperResize;
    paperResize = null;
    if (paperResizeFrame) {
      cancelAnimationFrame(paperResizeFrame);
      paperResizeFrame = 0;
    }
    r.article.classList.remove("paper-resizing");
    if (r.moved && active) {
      const finalX = Number.isFinite(event.clientX) ? event.clientX : (r.lastX ?? r.startX);
      const finalY = Number.isFinite(event.clientY) ? event.clientY : (r.lastY ?? r.startY);
      applyPaperResizeStep(r, finalX, finalY);
      const note = r.note;
      const isWest = r.dir.includes("w");
      const isNorth = r.dir.includes("n");
      // Snap tightly to actual rendered text line width & height (skip tightening pure image notes!)
      let cursorY = 0;
      let maxTightW = 0;
      const textItems = (note.contents || []).filter(item => item.kind === "text");
      if (!note.image) {
        for (const item of textItems) {
          const tightW = measureTightTextWidth(item, item.w);
          if (tightW > maxTightW) maxTightW = tightW;
        }
        if (textItems.length && maxTightW > 0) {
          for (const item of textItems) {
            item.x = 0;
            item.y = cursorY;
            item.w = maxTightW;
            item.h = textHeight(item.text, maxTightW, item, true);
            cursorY += item.h;
          }
        }
      }
      syncResizedArticle(note, r.article, {
        rightEdge: isWest ? r.rightEdge : null,
        bottomEdge: isNorth ? r.bottomEdge : null,
        fallbackH: r.origH,
      });
      active.updated = Date.now();
      save();
      window.CanvasMap?.render();
      window.PaperLinks?.render();
      render();
    }
  };
  document.addEventListener("pointerup", finishPaperResize);
  document.addEventListener("pointercancel", finishPaperResize);
  window.addEventListener("resize", render);
  window.PaperControls = { select, toggle, addMany, selectAll, selectMany, clear, render, syncPosition, reset:clear, attachResize, measureTightTextWidth, getSelected:()=>selected.size === 1 ? [...selected][0] : null, getSelectedIds:()=>active === selectedBoard ? [...selected] : [] };
})();

/* ===== Ultra-Transparent Blueprint-Style Comment Group Boxes (C key) ===== */
(() => {
  const plane = $("plane");
  const viewport = $("viewport");
  if (!plane || !viewport) return;

  const layer = make("div", "paper-groups-layer");
  layer.id = "paper-groups-layer";
  layer.setAttribute("aria-label", "画布分组框");
  plane.prepend(layer);

  const GROUP_COLORS = [
    ["#7a9171", "鼠尾草绿"],
    ["#c69b6d", "暖米杏"],
    ["#6e90ab", "雾霭蓝"],
    ["#b97c72", "陶土粉"],
    ["#9482a8", "浅丁香"],
    ["#838b86", "暖岩灰"],
  ];
  const MIN_W = 160;
  const MIN_H = 104;

  let selectedId = null;
  let selectedBoard = null;
  let paletteGroupId = null;
  let editingTitleId = null;
  let lastHeaderTap = { id: null, board: null, time: 0, x: 0, y: 0 };
  let dragState = null; // { kind: "move"|"resize", dir?, id, group, board, startWorld, orig, moveChildren, childGroups, childNotes, childBraces, childItems, moved }

  function sanitizeColor(value) {
    if (value === "auto") return "auto";
    return /^#[\da-f]{6}$/i.test(value || "") ? value.toLowerCase() : "auto";
  }
  function defaultAutoHex() {
    const base = PaperSurface?.normalizeAppearance?.(active?.paper, active?.appearance)?.color || "#faf7f0";
    const m = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(base);
    if (!m) return "#b8b6ad";
    const mix = (hex, target, w) => Math.round(parseInt(hex, 16) * w + target * (1 - w)).toString(16).padStart(2, "0");
    return `#${mix(m[1], 0x46, 0.76)}${mix(m[2], 0x4d, 0.76)}${mix(m[3], 0x41, 0.76)}`;
  }
  function cssEscapeId(id) {
    return typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(String(id)) : String(id).replace(/["\\]/g, "\\$&");
  }
  function normalizeGroup(g, idx = 0) {
    if (!g || typeof g !== "object") return null;
    if (!g.id) g.id = createId();
    g.title = typeof g.title === "string" ? g.title : `分组 ${idx + 1}`;
    g.x = Number.isFinite(Number(g.x)) ? Math.round(Number(g.x)) : 0;
    g.y = Number.isFinite(Number(g.y)) ? Math.round(Number(g.y)) : 0;
    g.w = Number.isFinite(Number(g.w)) ? Math.max(MIN_W, Math.round(Number(g.w))) : 360;
    g.h = Number.isFinite(Number(g.h)) ? Math.max(MIN_H, Math.round(Number(g.h))) : 240;
    g.color = sanitizeColor(g.color ?? active?.groupColor ?? "auto");
    if (g.moveWithChildren === undefined) g.moveWithChildren = true;
    else g.moveWithChildren = Boolean(g.moveWithChildren);
    return g;
  }
  function ensureGroups() {
    if (!active) return [];
    if (!Array.isArray(active.groups)) active.groups = [];
    active.groupColor = sanitizeColor(active.groupColor ?? "auto");
    active.groups = active.groups.filter(Boolean).map((g, i) => normalizeGroup(g, i));
    return active.groups;
  }
  function groupFor(id) {
    return (active?.groups || []).find(g => g.id === id) || null;
  }
  function persistGroups(deferred = false) {
    if (!active) return;
    active.updated = Date.now();
    save(deferred ? { deferred: true } : undefined);
    updateUndoButtons();
    if (window.CanvasMap?.scheduleRender) window.CanvasMap.scheduleRender();
    else window.CanvasMap?.render();
  }
  function pointInRect(px, py, rect) {
    return px >= rect.x && px <= rect.x + rect.w && py >= rect.y && py <= rect.y + rect.h;
  }
  function collectContainedMembers(group) {
    const notesRoot = $("notes");
    const nodeMap = new Map();
    for (const el of notesRoot?.children || []) {
      if (el.dataset?.note) nodeMap.set(el.dataset.note, el);
    }
    const rawRoot = $("raw-content");
    const rawMap = new Map();
    for (const el of rawRoot?.children || []) {
      if (el.dataset?.item) rawMap.set(el.dataset.item, el);
    }
    const groupArea = group.w * group.h;
    const childGroups = [];
    for (const other of active?.groups || []) {
      if (other.id === group.id) continue;
      if (other.w * other.h >= groupArea) continue;
      const cx = other.x + other.w / 2;
      const cy = other.y + other.h / 2;
      if (pointInRect(cx, cy, group)) {
        childGroups.push({ group: other, origX: other.x, origY: other.y });
      }
    }
    const childNotes = [];
    const childNoteIds = new Set();
    for (const note of active?.notes || []) {
      if (note.locked) continue;
      const el = nodeMap.get(note.id) || null;
      const w = el?.offsetWidth || note._renderedWidth || note.width || 240;
      const h = el?.offsetHeight || note._renderedHeight || (note.contentHeight || 120) + 36;
      const cx = (note.x || 0) + w / 2;
      const cy = (note.y || 0) + h / 2;
      if (pointInRect(cx, cy, group)) {
        childNotes.push({ note, el, origX: note.x || 0, origY: note.y || 0 });
        childNoteIds.add(note.id);
      }
    }
    const childBraces = [];
    for (const brace of active?.braces || []) {
      if (pointInRect(brace.x || 0, brace.y || 0, group)) {
        childBraces.push({ brace, origX: brace.x || 0, origY: brace.y || 0 });
        if (brace.targetNoteId && !childNoteIds.has(brace.targetNoteId)) {
          const summaryNote = (active?.notes || []).find(n => n.id === brace.targetNoteId);
          if (summaryNote && !summaryNote.locked) {
            childNotes.push({
              note: summaryNote,
              el: nodeMap.get(summaryNote.id) || null,
              origX: summaryNote.x || 0,
              origY: summaryNote.y || 0,
            });
            childNoteIds.add(summaryNote.id);
          }
        }
      }
    }
    const childItems = [];
    for (const item of active?.items || []) {
      const cx = (item.x || 0) + (item.w || 40) / 2;
      const cy = (item.y || 0) + (item.h || 40) / 2;
      if (pointInRect(cx, cy, group)) {
        childItems.push({ item, el: rawMap.get(item.id) || null, origX: item.x || 0, origY: item.y || 0 });
      }
    }
    return { childGroups, childNotes, childBraces, childItems };
  }
  function updateZoomBubbles() {
    if (!active || $("editor").hidden) return;
    const scale = active.camera?.scale || 1;
    const showBubble = scale < 0.72;
    const inv = 1 / Math.max(0.08, scale);
    for (const box of layer.children) {
      const bubble = box.querySelector(":scope > .paper-group-zoom-bubble");
      if (!bubble) continue;
      const hasTitle = Boolean(bubble.textContent?.trim());
      bubble.hidden = !showBubble || !hasTitle;
      if (!bubble.hidden) {
        bubble.style.transform = `translateY(-100%) scale(${inv})`;
      }
    }
  }
  function select(id) {
    if (!active || !groupFor(id)) { clear(); return; }
    if (selectedId !== id) paletteGroupId = null;
    selectedId = id;
    selectedBoard = active;
    window.PaperControls?.clear();
    window.PaperBraces?.clear();
    render();
  }
  function clear() {
    if (!selectedId && !paletteGroupId && !editingTitleId) return;
    selectedId = null;
    selectedBoard = null;
    paletteGroupId = null;
    editingTitleId = null;
    render();
  }
  function deleteGroup(id) {
    if (!active || !id) return false;
    const list = ensureGroups();
    if (!list.some(g => g.id === id)) return false;
    checkpoint();
    active.groups = list.filter(g => g.id !== id);
    if (selectedId === id) { selectedId = null; selectedBoard = null; }
    if (paletteGroupId === id) paletteGroupId = null;
    if (editingTitleId === id) editingTitleId = null;
    persistGroups();
    render();
    if (typeof showToast === "function") showToast("已删除组框（框内纸片已保留）");
    return true;
  }
  function startTitleEdit(id) {
    if (!active || !groupFor(id)) return;
    if (editingTitleId === id && selectedBoard === active) return;
    lastHeaderTap = { id: null, board: null, time: 0, x: 0, y: 0 };
    selectedId = id;
    selectedBoard = active;
    paletteGroupId = null;
    editingTitleId = id;
    render();
    const input = layer.querySelector(`[data-group="${id}"] .paper-group-title-input`);
    if (input) {
      input.focus({ preventScroll: true });
      input.select();
    }
  }
  function createFromSelection() {
    if (!active || $("editor").hidden) return null;
    finishInlinePaper();
    finishTextEditing();
    const list = ensureGroups();
    const selectedIds = window.PaperControls?.getSelectedIds?.() || [];
    const nodeMap = new Map();
    for (const el of $("notes")?.children || []) {
      if (el.dataset?.note) nodeMap.set(el.dataset.note, el);
    }
    let x, y, w, h;
    if (selectedIds.length) {
      const idSet = new Set(selectedIds);
      const notes = active.notes.filter(n => idSet.has(n.id));
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const note of notes) {
        const el = nodeMap.get(note.id);
        const nw = el?.offsetWidth || note._renderedWidth || note.width || 240;
        const nh = el?.offsetHeight || note._renderedHeight || (note.contentHeight || 120) + 36;
        minX = Math.min(minX, note.x || 0);
        minY = Math.min(minY, note.y || 0);
        maxX = Math.max(maxX, (note.x || 0) + nw);
        maxY = Math.max(maxY, (note.y || 0) + nh);
      }
      const padX = 36, padTop = 64, padBottom = 36;
      x = Math.round(minX - padX);
      y = Math.round(minY - padTop);
      w = Math.max(MIN_W, Math.round((maxX - minX) + padX * 2));
      h = Math.max(MIN_H, Math.round((maxY - minY) + padTop + padBottom));
    } else {
      const bounds = viewport.getBoundingClientRect();
      const cam = active.camera || { x: 0, y: 0, scale: 1 };
      const scale = cam.scale || 1;
      const cx = (bounds.width / 2 - cam.x) / scale;
      const cy = (bounds.height / 2 - cam.y) / scale;
      w = 420;
      h = 280;
      x = Math.round(cx - w / 2);
      y = Math.round(cy - h / 2);
    }
    checkpoint();
    const group = normalizeGroup({
      id: createId(),
      title: `分组 ${list.length + 1}`,
      x,
      y,
      w,
      h,
      color: active.groupColor || "auto",
      moveWithChildren: true,
    }, list.length);
    list.push(group);
    $("canvas-empty").hidden = true;
    window.PaperControls?.clear();
    window.PaperBraces?.clear();
    persistGroups();
    startTitleEdit(group.id);
    return group;
  }
  function beginHeaderDrag(event, group) {
    if ((event.button !== 0 && event.pointerType !== "touch") || spaceHeld || !active) return;
    if (event.target.closest("button,input,.paper-group-palette")) return;
    event.preventDefault();
    event.stopPropagation();
    finishTextEditing();
    if (selectedId !== group.id || selectedBoard !== active) select(group.id);
    const moveChildren = group.moveWithChildren && !event.altKey;
    const members = moveChildren ? collectContainedMembers(group) : { childGroups: [], childNotes: [], childBraces: [], childItems: [] };
    dragState = {
      kind: "move",
      id: event.pointerId,
      group,
      board: active,
      startWorld: worldPoint(event.clientX, event.clientY),
      orig: { x: group.x, y: group.y, w: group.w, h: group.h },
      moveChildren,
      ...members,
      moved: false,
    };
    try { viewport.setPointerCapture(event.pointerId); } catch {}
  }
  function beginResizeDrag(event, group, dir) {
    if ((event.button !== 0 && event.pointerType !== "touch") || spaceHeld || !active) return;
    event.preventDefault();
    event.stopPropagation();
    finishTextEditing();
    if (selectedId !== group.id || selectedBoard !== active) select(group.id);
    dragState = {
      kind: "resize",
      dir,
      id: event.pointerId,
      group,
      board: active,
      startWorld: worldPoint(event.clientX, event.clientY),
      orig: { x: group.x, y: group.y, w: group.w, h: group.h },
      moved: false,
    };
    try { viewport.setPointerCapture(event.pointerId); } catch {}
  }
  function render() {
    if (!active || $("editor").hidden) { reset(); return; }
    const list = ensureGroups();
    if (selectedId && (selectedBoard !== active || !list.some(g => g.id === selectedId))) {
      selectedId = null;
      selectedBoard = null;
      paletteGroupId = null;
      editingTitleId = null;
    }
    const frag = document.createDocumentFragment();
    // Larger outer groups render first (behind), smaller nested child groups render on top
    const ordered = list.slice().sort((a, b) => (b.w * b.h) - (a.w * a.h));
    for (const g of ordered) {
      const box = make("section", "paper-group");
      box.dataset.group = g.id;
      if (g.color === "auto") {
        box.dataset.colorMode = "auto";
      } else {
        box.style.setProperty("--group-color", g.color);
      }
      box.style.left = `${g.x}px`;
      box.style.top = `${g.y}px`;
      box.style.width = `${g.w}px`;
      box.style.height = `${g.h}px`;
      if (selectedId === g.id) box.classList.add("is-selected");
      if (paletteGroupId === g.id) box.classList.add("is-palette-open");
      if (dragState?.group?.id === g.id && dragState.moved) box.classList.add("is-dragging");

      // Zoom-out readable floating title bubble (like UE Blueprint)
      const bubble = make("div", "paper-group-zoom-bubble", g.title || "");
      bubble.addEventListener("pointerdown", event => beginHeaderDrag(event, g));
      bubble.addEventListener("dblclick", event => { event.stopPropagation(); startTitleEdit(g.id); });
      box.append(bubble);

      const header = make("header", "paper-group-header");
      header.addEventListener("pointerdown", event => beginHeaderDrag(event, g));
      header.addEventListener("dblclick", event => {
        if (event.target.closest("button,input,.paper-group-palette")) return;
        event.stopPropagation();
        startTitleEdit(g.id);
      });

      if (editingTitleId === g.id) {
        const input = make("input", "paper-group-title-input");
        input.type = "text";
        input.value = g.title;
        input.placeholder = "输入组名…";
        input.maxLength = 60;
        input.setAttribute("aria-label", "编辑分组名称");
        const origTitle = g.title;
        let finished = false;
        const finish = commit => {
          if (finished) return;
          finished = true;
          const nextTitle = commit ? input.value.trim() : origTitle;
          if (commit && nextTitle !== origTitle) {
            checkpoint();
            g.title = nextTitle || origTitle;
            persistGroups();
          }
          if (editingTitleId === g.id) editingTitleId = null;
          render();
        };
        input.addEventListener("pointerdown", event => event.stopPropagation());
        input.addEventListener("keydown", event => {
          if (event.isComposing || event.keyCode === 229) return;
          event.stopPropagation();
          if (event.key === "Enter") { event.preventDefault(); finish(true); }
          else if (event.key === "Escape") { event.preventDefault(); finish(false); }
        });
        input.addEventListener("blur", () => finish(true));
        header.append(input);
      } else {
        const titleEl = make("span", "paper-group-title", g.title || "未命名分组");
        header.append(titleEl);
      }

      const actions = make("div", "paper-group-actions");
      const colorBtn = button("", event => {
        event.stopPropagation();
        selectedId = g.id;
        selectedBoard = active;
        paletteGroupId = paletteGroupId === g.id ? null : g.id;
        render();
      }, "paper-group-btn");
      colorBtn.dataset.groupAction = "color";
      colorBtn.title = "修改分组颜色";
      colorBtn.setAttribute("aria-label", "修改分组颜色");
      colorBtn.append(make("span", "paper-group-color-dot"));

      const modeBtn = button(g.moveWithChildren ? "联动" : "仅框", event => {
        event.stopPropagation();
        checkpoint();
        g.moveWithChildren = !g.moveWithChildren;
        persistGroups();
        render();
        if (typeof showToast === "function") {
          showToast(g.moveWithChildren ? "已切为整组联动：拖顶栏带动框内纸片与子组" : "已切为仅移组框：拖顶栏不带动内部纸片");
        }
      }, "paper-group-btn");
      modeBtn.dataset.groupAction = "mode";
      modeBtn.setAttribute("aria-pressed", String(g.moveWithChildren));
      modeBtn.title = g.moveWithChildren ? "当前：拖顶栏带动框内纸片与子组（点此切为仅移组框，或按住 Alt 临时仅移框）" : "当前：仅移动组框（点此恢复整组联动）";

      const delBtn = button("", event => {
        event.stopPropagation();
        deleteGroup(g.id);
      }, "paper-group-btn danger", "trash-2");
      delBtn.dataset.groupAction = "delete";
      delBtn.title = "删除组框（框内纸片保留）";
      delBtn.setAttribute("aria-label", "删除组框");

      actions.append(colorBtn, modeBtn, delBtn);
      header.append(actions);

      if (paletteGroupId === g.id) {
        const pal = make("div", "paper-group-palette");
        pal.addEventListener("pointerdown", event => event.stopPropagation());
        const autoSw = button("随画布", () => {
          checkpoint();
          g.color = "auto";
          active.groupColor = "auto";
          paletteGroupId = null;
          persistGroups();
          render();
        }, "paper-group-swatch paper-group-swatch-auto");
        autoSw.dataset.groupColor = "auto";
        autoSw.title = "跟随画布底色（轻淡同色系）";
        autoSw.setAttribute("aria-label", "分组颜色：随画布");
        autoSw.setAttribute("aria-pressed", String(g.color === "auto"));
        pal.append(autoSw);
        for (const [hex, name] of GROUP_COLORS) {
          const sw = button("", () => {
            checkpoint();
            g.color = hex;
            active.groupColor = hex;
            paletteGroupId = null;
            persistGroups();
            render();
          }, "paper-group-swatch");
          sw.style.setProperty("--swatch-color", hex);
          sw.title = name;
          sw.setAttribute("aria-label", `分组颜色：${name}`);
          sw.setAttribute("aria-pressed", String(g.color === hex));
          pal.append(sw);
        }
        const picker = make("input", "paper-group-custom-color");
        picker.type = "color";
        picker.value = g.color === "auto" ? defaultAutoHex() : g.color;
        picker.title = "自定义分组颜色";
        picker.setAttribute("aria-label", "自定义分组颜色");
        let pickerSaved = false;
        picker.addEventListener("input", () => {
          if (!pickerSaved) { checkpoint(); pickerSaved = true; }
          g.color = sanitizeColor(picker.value);
          active.groupColor = g.color;
          delete box.dataset.colorMode;
          box.style.setProperty("--group-color", g.color);
          persistGroups(true);
        });
        picker.addEventListener("change", () => { pickerSaved = false; persistGroups(); });
        pal.append(picker);
        header.append(pal);
      }

      box.append(header);
      for (const dir of ["n", "s", "e", "w", "nw", "ne", "sw", "se"]) {
        const edge = make("div", "paper-group-edge");
        edge.dataset.dir = dir;
        edge.setAttribute("aria-hidden", "true");
        edge.addEventListener("pointerdown", event => beginResizeDrag(event, g, dir));
        box.append(edge);
      }
      frag.append(box);
    }
    layer.replaceChildren(frag);
    updateZoomBubbles();
  }
  document.addEventListener("pointermove", event => {
    if (!dragState || event.pointerId !== dragState.id) return;
    if (dragState.board !== active) { dragState = null; return; }
    const pt = worldPoint(event.clientX, event.clientY);
    const scale = active.camera?.scale || 1;
    const rawDx = pt.x - dragState.startWorld.x;
    const rawDy = pt.y - dragState.startWorld.y;
    if (!dragState.moved && Math.hypot(rawDx, rawDy) * scale < 3) return;
    if (!dragState.moved) {
      checkpoint();
      dragState.moved = true;
      paletteGroupId = null;
      const box = layer.querySelector(`[data-group="${cssEscapeId(dragState.group.id)}"]`);
      if (box) box.classList.add("is-dragging");
    }
    const dx = Math.round(rawDx);
    const dy = Math.round(rawDy);
    const g = dragState.group;
    const o = dragState.orig;
    if (dragState.kind === "move") {
      g.x = o.x + dx;
      g.y = o.y + dy;
      const box = layer.querySelector(`[data-group="${cssEscapeId(g.id)}"]`);
      if (box) { box.style.left = `${g.x}px`; box.style.top = `${g.y}px`; }
      if (dragState.moveChildren) {
        for (const cg of dragState.childGroups) {
          cg.group.x = cg.origX + dx;
          cg.group.y = cg.origY + dy;
          const el = layer.querySelector(`[data-group="${cssEscapeId(cg.group.id)}"]`);
          if (el) { el.style.left = `${cg.group.x}px`; el.style.top = `${cg.group.y}px`; }
        }
        const movingList = [];
        for (const cn of dragState.childNotes) {
          cn.note.x = cn.origX + dx;
          cn.note.y = cn.origY + dy;
          if (cn.el) { cn.el.style.left = `${cn.note.x}px`; cn.el.style.top = `${cn.note.y}px`; }
          movingList.push({ id: cn.note.id, x: cn.note.x, y: cn.note.y });
        }
        for (const cb of dragState.childBraces) {
          cb.brace.x = cb.origX + dx;
          cb.brace.y = cb.origY + dy;
        }
        for (const ci of dragState.childItems) {
          ci.item.x = ci.origX + dx;
          ci.item.y = ci.origY + dy;
          if (ci.el) { ci.el.style.left = `${ci.item.x}px`; ci.el.style.top = `${ci.item.y}px`; }
        }
        if (movingList.length || dragState.childBraces.length) {
          window.PaperLinks?.render({ moving: movingList });
        }
      }
    } else if (dragState.kind === "resize") {
      const dir = dragState.dir;
      let nx = o.x, ny = o.y, nw = o.w, nh = o.h;
      if (dir.includes("e")) nw = Math.max(MIN_W, o.w + dx);
      if (dir.includes("s")) nh = Math.max(MIN_H, o.h + dy);
      if (dir.includes("w")) {
        const clampedDx = Math.min(dx, o.w - MIN_W);
        nx = o.x + clampedDx;
        nw = o.w - clampedDx;
      }
      if (dir.includes("n")) {
        const clampedDy = Math.min(dy, o.h - MIN_H);
        ny = o.y + clampedDy;
        nh = o.h - clampedDy;
      }
      g.x = Math.round(nx); g.y = Math.round(ny); g.w = Math.round(nw); g.h = Math.round(nh);
      const box = layer.querySelector(`[data-group="${cssEscapeId(g.id)}"]`);
      if (box) {
        box.style.left = `${g.x}px`; box.style.top = `${g.y}px`;
        box.style.width = `${g.w}px`; box.style.height = `${g.h}px`;
      }
    }
  });
  function finishDrag(event, aborted = false) {
    if (!dragState || event.pointerId !== dragState.id) return;
    const st = dragState;
    dragState = null;
    if (aborted || st.board !== active) {
      lastHeaderTap = { id: null, board: null, time: 0, x: 0, y: 0 };
      if (st.moved) {
        Object.assign(st.group, st.orig);
        if (st.kind === "move" && st.moveChildren) {
          for (const cg of st.childGroups) { cg.group.x = cg.origX; cg.group.y = cg.origY; }
          for (const cn of st.childNotes) {
            cn.note.x = cn.origX; cn.note.y = cn.origY;
            if (cn.el) { cn.el.style.left = `${cn.note.x}px`; cn.el.style.top = `${cn.note.y}px`; }
          }
          for (const cb of st.childBraces) { cb.brace.x = cb.origX; cb.brace.y = cb.origY; }
          for (const ci of st.childItems) {
            ci.item.x = ci.origX; ci.item.y = ci.origY;
            if (ci.el) { ci.el.style.left = `${ci.item.x}px`; ci.el.style.top = `${ci.item.y}px`; }
          }
        }
        render();
        window.PaperLinks?.render();
      }
      return;
    }
    if (st.moved) {
      lastHeaderTap = { id: null, board: null, time: 0, x: 0, y: 0 };
      persistGroups();
      queuePaperPaint({ cameraOnly: true });
      window.PaperLinks?.render();
      render();
      return;
    }
    if (st.kind === "move") {
      const now = Date.now();
      const cx = Number.isFinite(event.clientX) ? event.clientX : 0;
      const cy = Number.isFinite(event.clientY) ? event.clientY : 0;
      if (
        lastHeaderTap.id === st.group.id &&
        lastHeaderTap.board === active &&
        (now - lastHeaderTap.time) < 360 &&
        Math.hypot(cx - lastHeaderTap.x, cy - lastHeaderTap.y) < 32
      ) {
        lastHeaderTap = { id: null, board: null, time: 0, x: 0, y: 0 };
        startTitleEdit(st.group.id);
        return;
      }
      lastHeaderTap = { id: st.group.id, board: active, time: now, x: cx, y: cy };
    }
    render();
  }
  document.addEventListener("pointerup", event => finishDrag(event, false));
  document.addEventListener("pointercancel", event => finishDrag(event, true));
  document.addEventListener("pointerdown", event => {
    if (!selectedId && !paletteGroupId) return;
    if (event.target.closest(".paper-group-header,.paper-group-edge,.paper-group-zoom-bubble")) return;
    if (event.target.closest("#viewport")) clear();
  }, true);
  document.addEventListener("keydown", event => {
    if (!active || $("editor").hidden || $("dialog")?.open || event.target?.closest?.("input, textarea, select, [contenteditable]")) return;
    if (event.key === "Escape" && (selectedId || paletteGroupId || dragState)) {
      event.preventDefault();
      event.stopPropagation();
      if (dragState) finishDrag({ pointerId: dragState.id }, true);
      else clear();
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && selectedId && selectedBoard === active) {
      event.preventDefault();
      event.stopPropagation();
      deleteGroup(selectedId);
    }
  }, true);
  function reset() {
    dragState = null;
    selectedId = null;
    selectedBoard = null;
    paletteGroupId = null;
    editingTitleId = null;
    layer.replaceChildren();
  }
  function bounds() {
    return (active?.groups || []).map(g => ({ x: g.x, y: g.y, w: g.w, h: g.h }));
  }
  function nudgeSelected(dx, dy) {
    if (!active || !selectedId || selectedBoard !== active) return false;
    const g = groupFor(selectedId);
    if (!g) return false;
    g.x = Math.round(g.x + dx);
    g.y = Math.round(g.y + dy);
    if (g.moveWithChildren) {
      const m = collectContainedMembers({ ...g, x: g.x - dx, y: g.y - dy });
      for (const cg of m.childGroups) { cg.group.x = Math.round(cg.origX + dx); cg.group.y = Math.round(cg.origY + dy); }
      for (const cn of m.childNotes) {
        cn.note.x = Math.round(cn.origX + dx); cn.note.y = Math.round(cn.origY + dy);
        if (cn.el) { cn.el.style.left = `${cn.note.x}px`; cn.el.style.top = `${cn.note.y}px`; }
      }
      for (const cb of m.childBraces) { cb.brace.x = Math.round(cb.origX + dx); cb.brace.y = Math.round(cb.origY + dy); }
      for (const ci of m.childItems) {
        ci.item.x = Math.round(ci.origX + dx); ci.item.y = Math.round(ci.origY + dy);
        if (ci.el) { ci.el.style.left = `${ci.item.x}px`; ci.el.style.top = `${ci.item.y}px`; }
      }
    }
    render();
    return true;
  }
  function focusGroup(id) {
    const g = groupFor(id);
    if (!g || !active) return;
    const { left, right } = typeof canvasInsets === "function" ? canvasInsets() : { left: 0, right: 0 };
    const vw = Math.max(1, viewport.clientWidth - left - right);
    const vh = Math.max(1, viewport.clientHeight);
    const fitScale = Math.min(1, (vw - 120) / Math.max(200, g.w), (vh - 140) / Math.max(160, g.h));
    active.camera.scale = clamp(Math.max(active.camera.scale, fitScale), 0.25, 1.4);
    active.camera.x = left + vw / 2 - (g.x + g.w / 2) * active.camera.scale;
    active.camera.y = vh / 2 - (g.y + g.h / 2) * active.camera.scale;
    applyCamera(true);
    select(g.id);
  }
  window.PaperGroups = {
    render,
    onCameraChange: updateZoomBubbles,
    createFromSelection,
    select,
    clear,
    reset,
    bounds,
    deleteGroup,
    nudgeSelected,
    focusGroup,
    getSelectedId: () => (selectedBoard === active ? selectedId : null),
  };
})();
