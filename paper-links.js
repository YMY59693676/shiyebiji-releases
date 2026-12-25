"use strict";

(() => {
  const plane = document.getElementById("plane");
  const viewport = document.getElementById("viewport");
  if (!plane || !viewport) return;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg"); svg.id = "paper-links-layer"; svg.classList.add("paper-links-layer");
  svg.setAttribute("aria-label", "纸片连线");
  const labels = make("div", "paper-link-labels"); labels.id = "paper-link-labels";
  const editor = make("section", "paper-link-editor"); editor.id = "paper-link-editor"; editor.hidden = true;
  editor.setAttribute("aria-label", "编辑纸片关系");
  const dropPopover = make("div", "paper-link-drop-popover"); dropPopover.id = "paper-link-drop-popover"; dropPopover.hidden = true;
  dropPopover.setAttribute("role", "dialog");
  dropPopover.setAttribute("aria-label", "在空白处创建纸片");
  plane.prepend(svg); plane.append(labels, editor, dropPopover);
  let drag = null;
  let edit = null;
  let writing = null;
  let moving = null;
  let pendingDrop = null;
  let insertTargetId = null;

  function svgNode(tag, attributes) {
    const node = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attributes || {})) node.setAttribute(key, value);
    return node;
  }
  function connectionFor(id) { return active?.connections?.find(item => item.id === id); }
  function lineStyle(value = {}) {
    if (!value || typeof value !== "object") value = {};
    return {
      route: ["curve", "straight", "elbow"].includes(value.route) ? value.route : "curve",
      pattern: ["solid", "dashed", "dotted"].includes(value.pattern) ? value.pattern : "solid",
      width: Number.isFinite(Number(value.width)) ? Math.max(.75, Math.min(6, Number(value.width))) : 4,
      color: /^#[\da-f]{6}$/i.test(value.color || "") ? value.color.toLowerCase() : "#87967b",
      arrows: ["none", "end", "both"].includes(value.arrows) ? value.arrows : "none",
    };
  }
  function styleFor(connection) {
    return lineStyle(connection?.style || active?.linkStyle);
  }
  function ensureStyle() {
    const previous = active.connections?.find(connection => connection.style)?.style;
    active.linkStyle = lineStyle(active.linkStyle || { ...previous, width: 4 });
    for (const connection of active.connections || []) {
      const legacyAutoWidth = connection.widthMode === "auto" || (connection.style?.width === 1.35 && connection.widthMode !== "custom");
      const merged = { ...active.linkStyle, ...(connection.style || {}) };
      if (legacyAutoWidth) merged.width = active.linkStyle.width;
      connection.style = lineStyle(merged);
      delete connection.widthMode;
    }
  }
  function widthFor(connection) {
    const base = styleFor(connection).width;
    const from = rectFor(connection.from), to = rectFor(connection.to);
    const size = from && to ? Math.sqrt(Math.sqrt(from.w * from.h * to.w * to.h)) : 240;
    const stops = Math.log2(Math.max(1, size) / 240);
    // A broad neutral range and four further size doublings per line-width doubling.
    const factor = Math.max(.5, Math.min(2.5, 2 ** (Math.sign(stops) * Math.max(0, Math.abs(stops) - 1) / 4)));
    return { base, factor, width: base * factor };
  }
  let renderNoteElMap = null;
  let renderNoteMap = null;
  let renderRectCache = null;
  let lastCullBox = null;
  let lastCullBoard = null;
  let culledAnyLinks = false;
  let cullRefreshFrame = 0;
  function rectFor(id) {
    if (renderRectCache && renderRectCache.has(id)) return renderRectCache.get(id);
    const note = renderNoteMap ? renderNoteMap.get(id) : active.notes.find(note => note.id === id);
    if (!note) return null;
    const article = renderNoteElMap ? renderNoteElMap.get(id) : document.querySelector(`#notes [data-note="${id}"]`);
    const position = Array.isArray(moving) ? moving.find(item => item.id === id) : moving?.id === id ? moving : null;
    const x = position ? position.x : note.x;
    const y = position ? position.y : note.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const w = note._renderedWidth || article?.offsetWidth || note.width || 260;
    const h = note._renderedHeight || article?.offsetHeight || ((Number(note.contentHeight) || 114) + 36);
    if (!note._renderedWidth && article?.offsetWidth) note._renderedWidth = article.offsetWidth;
    if (!note._renderedHeight && article?.offsetHeight) note._renderedHeight = article.offsetHeight;
    const rect = { x, y, w, h, tilt: (note.tilt || 0) * Math.PI / 180, outline: article && (article._paperOutline || (note.contents?.some(item => item.kind === "ink") ? PaperSurface.outlineFor(article) : null)) };
    if (renderRectCache) renderRectCache.set(id, rect);
    return rect;
  }
  function edgePoint(rect, target) {
    const center = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
    const dx = target.x - center.x, dy = target.y - center.y;
    const cos = Math.cos(rect.tilt), sin = Math.sin(rect.tilt);
    const local = { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
    if (rect.outline?.length) {
      let boundary = 0;
      for(let i=0;i<rect.outline.length;i++) {
        const a=rect.outline[i],b=rect.outline[(i+1)%rect.outline.length],ex=b.x-a.x,ey=b.y-a.y;
        const cross=local.x*ey-local.y*ex; if(Math.abs(cross)<.000001)continue;
        const ax=a.x-rect.w/2,ay=a.y-rect.h/2,t=(ax*ey-ay*ex)/cross,u=(ax*local.y-ay*local.x)/cross;
        if(t>=0&&u>=0&&u<=1)boundary=Math.max(boundary,t);
      }
      if(boundary) return {x:center.x+(local.x*cos-local.y*sin)*boundary,y:center.y+(local.x*sin+local.y*cos)*boundary};
    }
    const factor = Math.min(rect.w / 2 / Math.max(.001, Math.abs(local.x)), rect.h / 2 / Math.max(.001, Math.abs(local.y)));
    return { x: center.x + (local.x * cos - local.y * sin) * factor, y: center.y + (local.x * sin + local.y * cos) * factor };
  }
  function geometry(from, to, pointer, route = "curve") {
    const a = rectFor(from), b = to && rectFor(to);
    if (!a || (!b && !pointer)) return null;
    const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
    const bc = b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : pointer;
    const start = edgePoint(a, bc), end = b ? edgePoint(b, ac) : bc;
    const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    let path = `M${start.x},${start.y}`;
    if (route === "straight") path += ` L${end.x},${end.y}`;
    else if (route === "elbow") path += Math.abs(end.x - start.x) >= Math.abs(end.y - start.y) ? ` H${mid.x} V${end.y} H${end.x}` : ` V${mid.y} H${end.x} V${end.y}`;
    else if (Math.abs(end.y - start.y) > Math.abs(end.x - start.x)) path += ` C${start.x},${mid.y} ${end.x},${mid.y} ${end.x},${end.y}`;
    else path += ` C${mid.x},${start.y} ${mid.x},${end.y} ${end.x},${end.y}`;
    return { start, end, mid, path };
  }
  function sampleConnectionPoints(start, end, mid, route = "curve") {
    const pts = [];
    if (route === "straight") {
      const steps = 20;
      for (let i = 1; i < steps; i++) {
        const t = i / steps;
        pts.push({ x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t });
      }
      return pts;
    }
    if (route === "elbow") {
      const corners = Math.abs(end.x - start.x) >= Math.abs(end.y - start.y)
        ? [start, { x: mid.x, y: start.y }, { x: mid.x, y: end.y }, end]
        : [start, { x: start.x, y: mid.y }, { x: end.x, y: mid.y }, end];
      for (let s = 0; s < corners.length - 1; s++) {
        const a = corners[s], b = corners[s + 1];
        const steps = 8;
        for (let i = (s === 0 ? 1 : 0); i <= (s === corners.length - 2 ? steps - 1 : steps); i++) {
          const t = i / steps;
          pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        }
      }
      return pts;
    }
    const vertical = Math.abs(end.y - start.y) > Math.abs(end.x - start.x);
    const p1 = vertical ? { x: start.x, y: mid.y } : { x: mid.x, y: start.y };
    const p2 = vertical ? { x: end.x, y: mid.y } : { x: mid.x, y: end.y };
    const steps = 24;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      pts.push({
        x: u * u * u * start.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * end.x,
        y: u * u * u * start.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * end.y,
      });
    }
    return pts;
  }
  function segDistSq(p, a, b) {
    const vx = b.x - a.x, vy = b.y - a.y;
    const len2 = vx * vx + vy * vy;
    if (len2 <= 1e-6) return (p.x - a.x) ** 2 + (p.y - a.y) ** 2;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2));
    const px = a.x + vx * t, py = a.y + vy * t;
    return (p.x - px) ** 2 + (p.y - py) ** 2;
  }
  function segHitsRect(a, b, r) {
    const inside = pt => pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h;
    if (inside(a) || inside(b)) return true;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (inside(mid)) return true;
    // Liang-Barsky segment-rect intersection
    let t0 = 0, t1 = 1;
    const dx = b.x - a.x, dy = b.y - a.y;
    const checks = [
      [-dx, a.x - r.x],
      [dx, r.x + r.w - a.x],
      [-dy, a.y - r.y],
      [dy, r.y + r.h - a.y],
    ];
    for (const [p, q] of checks) {
      if (Math.abs(p) < 1e-9) {
        if (q < 0) return false;
      } else {
        const t = q / p;
        if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
        else { if (t < t0) return false; if (t < t1) t1 = t; }
      }
    }
    return t0 <= t1;
  }
  function cssEsc(id) {
    return typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(String(id)) : String(id).replace(/["\\]/g, "\\$&");
  }
  function findDropConnection(noteRect, excludeNoteId = null) {
    if (!active || !noteRect || !(active.connections || []).length) return null;
    const pad = 4;
    const hitBox = { x: noteRect.x - pad, y: noteRect.y - pad, w: noteRect.w + pad * 2, h: noteRect.h + pad * 2 };
    const center = { x: noteRect.x + noteRect.w / 2, y: noteRect.y + noteRect.h / 2 };
    const hadCache = Boolean(renderNoteMap);
    if (!hadCache) {
      renderNoteMap = new Map();
      for (const n of active.notes || []) renderNoteMap.set(n.id, n);
      renderNoteElMap = new Map();
      const notesRoot = document.getElementById("notes");
      for (const el of notesRoot?.children || []) if (el.dataset?.note) renderNoteElMap.set(el.dataset.note, el);
      renderRectCache = new Map();
    }
    let bestId = null;
    let bestDistSq = Infinity;
    try {
      for (const conn of active.connections) {
        if (excludeNoteId && (conn.from === excludeNoteId || conn.to === excludeNoteId)) continue;
        const ra = rectFor(conn.from), rb = rectFor(conn.to);
        if (!ra || !rb) continue;
        // Fast AABB reject before computing Bezier samples
        const minX = Math.min(ra.x, rb.x) - 16, maxX = Math.max(ra.x + ra.w, rb.x + rb.w) + 16;
        const minY = Math.min(ra.y, rb.y) - 16, maxY = Math.max(ra.y + ra.h, rb.y + rb.h) + 16;
        if (maxX < hitBox.x || minX > hitBox.x + hitBox.w || maxY < hitBox.y || minY > hitBox.y + hitBox.h) continue;
        const st = styleFor(conn);
        const pos = geometry(conn.from, conn.to, null, st.route);
        if (!pos) continue;
        const pts = sampleConnectionPoints(pos.start, pos.end, pos.mid, st.route);
        if (pts.length < 2) continue;
        let hit = false;
        let minD2 = Infinity;
        for (let i = 0; i < pts.length - 1; i++) {
          if (segHitsRect(pts[i], pts[i + 1], hitBox)) hit = true;
          const d2 = segDistSq(center, pts[i], pts[i + 1]);
          if (d2 < minD2) minD2 = d2;
        }
        if (hit && minD2 < bestDistSq) {
          bestDistSq = minD2;
          bestId = conn.id;
        }
      }
    } finally {
      if (!hadCache) {
        renderNoteMap = null;
        renderNoteElMap = null;
        renderRectCache = null;
      }
    }
    return bestId;
  }
  function setInsertTarget(connId) {
    const next = connId || null;
    if (insertTargetId === next) return;
    insertTargetId = next;
    for (const el of svg.querySelectorAll(".paper-connection.is-insert-target")) el.classList.remove("is-insert-target");
    for (const el of labels.querySelectorAll(".paper-link-label.is-insert-target")) el.classList.remove("is-insert-target");
    if (next) {
      const esc = cssEsc(next);
      svg.querySelector(`.paper-connection[data-connection="${esc}"]`)?.classList.add("is-insert-target");
      labels.querySelector(`.paper-link-label[data-link-id="${esc}"]`)?.classList.add("is-insert-target");
    }
  }
  function insertNoteIntoConnection(noteId, connId, withCheckpoint = false) {
    if (!active || !noteId || !connId || !Array.isArray(active.connections)) return null;
    const idx = active.connections.findIndex(c => c.id === connId);
    if (idx < 0) return null;
    const orig = active.connections[idx];
    if (!orig || orig.from === noteId || orig.to === noteId) return null;
    if (!active.notes.some(n => n.id === noteId)) return null;
    if (withCheckpoint) checkpoint();
    const first = structuredClone(orig);
    first.to = noteId;
    const second = {
      id: createId(),
      from: noteId,
      to: orig.to,
      text: "",
      ink: [],
      style: orig.style ? structuredClone(orig.style) : lineStyle(active.linkStyle),
    };
    if (orig.textStyle) second.textStyle = structuredClone(orig.textStyle);
    active.connections.splice(idx, 1, first, second);
    insertTargetId = null;
    return { first, second };
  }
  function inkBounds(ink) {
    const points = ink.flat();
    if (!points.length) return { x: -1, y: -1, w: 2, h: 2 };
    const left = Math.min(...points.map(point => point.x)) - 3, top = Math.min(...points.map(point => point.y)) - 3;
    return { x: left, y: top, w: Math.max(6, Math.max(...points.map(point => point.x)) - left + 3), h: Math.max(6, Math.max(...points.map(point => point.y)) - top + 3) };
  }
  function pathData(points) { return points.map((point, index) => `${index ? "L" : "M"}${point.x},${point.y}`).join(" ") + (points.length === 1 ? " l.1,.1" : ""); }
  function inkSvg(ink, pad = false) {
    const bounds = pad ? { x: -130, y: -45, w: 260, h: 90 } : inkBounds(ink);
    const node = svgNode("svg", { viewBox: `${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`, width: bounds.w, height: bounds.h });
    node.classList.add(pad ? "relationship-ink-pad" : "relationship-ink-preview");
    if (pad) { node.id = "relationship-ink-pad"; node.setAttribute("aria-label", "直接手写关系，不转换为字体"); }
    else node.setAttribute("aria-hidden", "true");
    for (const points of ink) node.append(svgNode("path", { d: pathData(points) }));
    return node;
  }
  function refreshPad() {
    const pad = editor.querySelector("#relationship-ink-pad");
    if (!pad || !edit) return;
    pad.replaceChildren(...edit.connection.ink.map(points => svgNode("path", { d: pathData(points) })));
  }
  function saveChanged() {
    if (!edit.changed) {
      edit.undo = undoStack.slice(); edit.redo = redoStack.slice(); checkpoint(); edit.changed = true;
    }
    active.updated = Date.now();
  }
  function flush(deferred = false) { save(deferred ? { deferred: true } : undefined); updateUndoButtons(); }
  function positionEditor() {
    if (!edit) return;
    const position = geometry(edit.connection.from, edit.connection.to);
    if (!position) return;
    const camera = active.camera, bounds = viewport.getBoundingClientRect();
    const vv = window.visualViewport;
    const style = getComputedStyle(editor), halfW = parseFloat(style.width) / 2, halfH = parseFloat(style.height) / 2;
    const visibleRight = vv ? vv.offsetLeft + vv.width : innerWidth;
    const visibleTop = Math.max(0, (vv?.offsetTop || 0) - bounds.top);
    const visibleBottom = Math.min(bounds.height, (vv ? vv.offsetTop + vv.height : innerHeight) - bounds.top);
    const width = Math.min(bounds.width, visibleRight - bounds.left);
    const cx = camera.x + position.mid.x*camera.scale, cy = camera.y + position.mid.y*camera.scale;
    const label = [...labels.children].find(node=>node.dataset.linkId===edit.connection.id)?.getBoundingClientRect();
    const rect = label ? {left:label.left-bounds.left,right:label.right-bounds.left,top:label.top-bounds.top,bottom:label.bottom-bounds.top} : {left:cx,right:cx,top:cy,bottom:cy};
    const candidates = [{x:cx,y:rect.top-halfH-12},{x:cx,y:rect.bottom+halfH+12},{x:rect.right+halfW+12,y:cy},{x:rect.left-halfW-12,y:cy}];
    const minY = visibleTop + halfH + 8, maxY = Math.max(minY, visibleBottom - halfH - 8);
    const bounded = candidates.map(p=>({x:Math.max(halfW+8,Math.min(width-halfW-8,p.x)),y:Math.max(minY,Math.min(maxY,p.y))}));
    const point = bounded.find(p=>p.x+halfW<=rect.left-8||p.x-halfW>=rect.right+8||p.y+halfH<=rect.top-8||p.y-halfH>=rect.bottom+8) || bounded[0];
    const {x,y} = point;
    editor.style.left = `${(x - camera.x) / camera.scale}px`; editor.style.top = `${(y - camera.y) / camera.scale}px`;
    editor.style.transform = `translate(-50%, -50%) scale(${1 / camera.scale})`;
  }
  function promptSyncDuplicateRelations(board, editedConn, oldTrimmed, newRaw) {
    if (!board || board !== active || !oldTrimmed) return;
    const newTrimmed = String(newRaw || "").trim();
    if (newTrimmed === oldTrimmed) return;
    const peers = (board.connections || []).filter(
      c => c && c.id !== editedConn.id && String(c.text || "").trim() === oldTrimmed
    );
    if (!peers.length || typeof showDialog !== "function") return;
    const box = make("div", "dialog-form");
    const actionDesc = newTrimmed ? `改为「${newTrimmed}」` : "清空";
    const msg = make(
      "p",
      "",
      `当前画布中还有 ${peers.length} 条关系也是「${oldTrimmed}」，是否一并${actionDesc}？`
    );
    msg.style.margin = "0 0 12px";
    msg.style.lineHeight = "1.7";
    const actions = make("div", "");
    actions.style.display = "flex";
    actions.style.justifyContent = "flex-end";
    actions.style.gap = "8px";
    const keepOne = button("仅修改这一条", () => {
      $("dialog").close();
    });
    keepOne.dataset.syncRelationChoice = "one";
    const applyAllBtn = button(`全部修改（共 ${peers.length + 1} 条）`, () => {
      if (active === board) {
        checkpoint();
        for (const c of peers) c.text = newRaw;
        active.updated = Date.now();
        flush();
        render();
        if (typeof showToast === "function") {
          showToast(
            newTrimmed
              ? `已将全部 ${peers.length + 1} 条「${oldTrimmed}」同步改为「${newTrimmed}」`
              : `已清空全部 ${peers.length + 1} 条「${oldTrimmed}」关系`
          );
        }
      }
      $("dialog").close();
    }, "primary");
    applyAllBtn.dataset.syncRelationChoice = "all";
    actions.append(keepOne, applyAllBtn);
    box.append(msg, actions);
    showDialog("同步修改相同关系？", box);
    applyAllBtn.focus({ preventScroll: true });
  }
  function closeEditor(commit = true, redraw = true) {
    if (!edit) return;
    const state = edit; edit = null; writing = null; editor.hidden = true;
    let shouldPromptSync = null;
    if (!commit && state.board === active) {
      const targets = Array.isArray(state.batch) && state.batch.length ? state.batch : [state.connection];
      const originals = Array.isArray(state.batchOriginals) && state.batchOriginals.length ? state.batchOriginals : [state.original];
      targets.forEach((conn, idx) => {
        const orig = originals[idx];
        if (!conn || !orig || connectionFor(conn.id) !== conn) return;
        conn.text = orig.text;
        conn.ink = structuredClone(orig.ink);
        if (orig.textStyle) conn.textStyle = structuredClone(orig.textStyle);
        else delete conn.textStyle;
        if (orig.style) conn.style = structuredClone(orig.style);
        else delete conn.style;
        if (orig.widthMode !== undefined) conn.widthMode = orig.widthMode;
        else delete conn.widthMode;
      });
      active.linkStyle = structuredClone(state.originalSharedStyle);
      if (state.changed) { undoStack = state.undo; redoStack = state.redo; }
      flush();
    } else if (commit && state.board === active) {
      if (state.changed) flush(false);
      if (redraw && !state.batch && state.connection && connectionFor(state.connection.id) === state.connection) {
        const oldTrimmed = String(state.original?.text || "").trim();
        const newRaw = String(state.connection.text || "");
        if (oldTrimmed && newRaw.trim() !== oldTrimmed) {
          shouldPromptSync = { board: state.board, conn: state.connection, oldTrimmed, newRaw };
        }
      }
    }
    if (redraw) render();
    window.TextStyle?.render();
    if (shouldPromptSync) {
      promptSyncDuplicateRelations(shouldPromptSync.board, shouldPromptSync.conn, shouldPromptSync.oldTrimmed, shouldPromptSync.newRaw);
    }
  }
  function open(id, preferred, showStyles = false, batchConnections = null) {
    if (!active) return;
    const batch = Array.isArray(batchConnections) && batchConnections.length > 1
      ? batchConnections.map(c => connectionFor(c.id || c)).filter(Boolean)
      : null;
    if (!batch && edit?.connection.id === id && !edit.batch) { if (showStyles) toggleStyles(true); setMode(preferred || edit.mode); return; }
    closeEditor(true, false);
    const connection = batch ? batch[0] : connectionFor(id);
    if (!connection) return;
    ensureStyle();
    const editList = batch || [connection];
    for (const c of editList) { c.text ||= ""; c.ink ||= []; }
    preferred ||= !connection.text.trim() && connection.ink.some(points=>points.length) ? "pen" : "text";
    const snapshotOf = c => ({
      text: c.text,
      ink: structuredClone(c.ink),
      textStyle: c.textStyle && structuredClone(c.textStyle),
      style: c.style && structuredClone(c.style),
      widthMode: c.widthMode,
    });
    edit = {
      board: active,
      connection,
      batch,
      original: snapshotOf(connection),
      batchOriginals: editList.map(snapshotOf),
      originalSharedStyle: structuredClone(active.linkStyle),
      changed: false,
      mode: preferred,
      showStyles,
    };
    const isBatch = Boolean(batch && batch.length > 1);
    const applyAll = fn => { for (const c of (edit?.batch || [connection])) fn(c); };
    editor.replaceChildren();
    const bar = make("div", "relationship-tools");
    const caption = make("span", "", isBatch ? `批量关系 (${batch.length} 条)` : "关系"); bar.append(caption);
    for (const [mode, glyph, title] of [["text", "type", "输入关系"], ["pen", "pen-line", "手写关系"], ["eraser", "eraser", "擦除关系笔迹"]]) {
      const control = button("", () => setMode(mode), "", glyph); control.dataset.linkMode = mode; control.title = title; control.setAttribute("aria-label", title); bar.append(control);
    }
    const done = button("", () => closeEditor(true), "", "check"); done.dataset.linkAction = "save"; done.title = "完成关系编辑"; done.setAttribute("aria-label", done.title);
    const remove = button("", () => {
      const removeIds = new Set((edit?.batch || [connection]).map(c => c.id));
      checkpoint(); active.connections = active.connections.filter(item => !removeIds.has(item.id)); closeEditor(true, false); flush(); render();
    }, "", "trash-2"); remove.dataset.linkAction = "delete"; remove.title = isBatch ? `删除这 ${batch.length} 条连线` : "删除连线"; remove.setAttribute("aria-label", remove.title);
    const cancelButton = button("", () => closeEditor(false), "", "x"); cancelButton.dataset.linkAction = "cancel"; cancelButton.title = "取消关系编辑"; cancelButton.setAttribute("aria-label", cancelButton.title);
    const fontControl = button("Aa", () => {
      closePaperMenu(false);
      const menu = $("paper-context-menu");
      menu.replaceChildren(); menu.classList.add("format-only"); menu.hidden = false;
      window.TextStyle.attach(menu, textarea);
      const box = fontControl.getBoundingClientRect();
      placePaperMenu(box.left, box.bottom + 6);
      menu.querySelector("select")?.focus({ preventScroll: true });
    }, "relationship-font-button");
    fontControl.dataset.linkAction = "font";
    fontControl.title = "关系文字字体与字号";
    fontControl.setAttribute("aria-label", fontControl.title);
    const appearance = button("", () => toggleStyles(!edit.showStyles), "", "sliders-horizontal"); appearance.dataset.linkAction = "style";
    appearance.title = "连线样式"; appearance.setAttribute("aria-label", appearance.title); appearance.setAttribute("aria-expanded", String(showStyles)); appearance.setAttribute("aria-controls", "connection-style-panel");
    bar.append(fontControl, appearance, done, remove, cancelButton);
    const textarea = make("textarea", "relationship-text-input"); textarea.name = "relationship"; textarea.value = connection.text;
    textarea.placeholder = isBatch ? `写下关系，同时应用到这 ${batch.length} 条连线` : "写下两个纸片的关系";
    textarea.setAttribute("aria-label", isBatch ? "批量关系文字" : "关系文字"); textarea.rows = 2;
    textarea.addEventListener("input", () => { if (!edit) return; saveChanged(); applyAll(c => { c.text = textarea.value; }); flush(true); render(); });
    window.TextStyle.bind(textarea, () => connection.textStyle || { fontSize: 15 }, value => { if (!edit) return; saveChanged(); applyAll(c => { c.textStyle = structuredClone(value); }); applyTextStyle(textarea, value); flush(); render(); }, 1, "link");
    textarea.addEventListener("keydown", event => {
      if (!event.isComposing && event.keyCode !== 229 && event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.stopPropagation(); closeEditor(true); }
    });
    const pad = inkSvg(connection.ink, true);
    const hint = make("p", "relationship-hint", isBatch ? `在这里直接书写，同时应用到这 ${batch.length} 条连线` : "在这里直接书写，保留原笔迹");
    editor.append(bar, textarea, pad, hint, buildStylePanel());
    const syncInkBatch = () => {
      if (isBatch) applyAll(c => { if (c !== connection) c.ink = structuredClone(connection.ink); });
    };
    pad.addEventListener("pointerdown", event => {
      if (!edit || event.button !== 0 || edit.mode === "text") return;
      event.preventDefault(); event.stopPropagation();
      const point = padPoint(event, pad);
      writing = { id: event.pointerId, original: structuredClone(connection.ink), point };
      saveChanged();
      if (edit.mode === "pen") connection.ink.push([point]);
      else eraseAt(point);
      syncInkBatch();
      pad.setPointerCapture(event.pointerId); refreshPad();
    });
    pad.addEventListener("pointermove", event => {
      if (!writing || writing.id !== event.pointerId || !edit) return;
      const point = padPoint(event, pad);
      if (edit.mode === "pen") connection.ink.at(-1).push(point);
      else eraseAt(point);
      syncInkBatch();
      refreshPad();
    });
    const finish = (event, cancel = false) => {
      if (!writing || writing.id !== event.pointerId || !edit) return;
      if (cancel) connection.ink = writing.original;
      syncInkBatch();
      writing = null; refreshPad(); flush(); render();
    };
    pad.addEventListener("pointerup", event => finish(event));
    pad.addEventListener("pointercancel", event => finish(event, true));
    editor.hidden = false; setMode(preferred); positionEditor(); render();
    if (showStyles) editor.querySelector("[data-line-route]")?.focus({preventScroll:true});
  }
  function toggleStyles(shown) {
    if (!edit) return;
    edit.showStyles = shown;
    editor.querySelector("#connection-style-panel").hidden = !shown;
    const toggle = editor.querySelector('[data-link-action="style"]');
    toggle.setAttribute("aria-expanded", String(shown)); toggle.setAttribute("aria-pressed", String(shown));
    positionEditor();
  }
  function buildStylePanel() {
    const panel = make("div", "connection-style-panel"); panel.id = "connection-style-panel"; panel.hidden = !edit.showStyles;
    panel.append(make("p", "connection-style-scope", "每条连线独立设置，新建下一根将沿用此样式。"));
    const groups = [
      ["route", "走线", [["curve", "曲线", "M3 17C12 17 12 7 21 7"], ["straight", "直线", "M3 17L21 7"], ["elbow", "折线", "M3 17H12V7H21"]]],
      ["pattern", "线型", [["solid", "实线", "M3 12H21"], ["dashed", "虚线", "M3 12H21"], ["dotted", "点线", "M3 12H21"]]],
      ["arrows", "箭头", [["none", "无箭头", "M3 12H21"], ["end", "单向箭头", "M3 12H15.5"], ["both", "双向箭头", "M8.5 12H15.5"]]],
    ];
    for (const [kind, label, choices] of groups) {
      const group = make("fieldset", "connection-style-row"), legend = make("legend", "", label); group.append(legend);
      for (const [value, title, path] of choices) {
        const control = button("", () => changeStyle({ [kind]: value }), "connection-style-choice");
        control.dataset[`line${kind[0].toUpperCase() + kind.slice(1)}`] = value; control.title = title; control.setAttribute("aria-label", title);
        const sample = svgNode("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
        const stroke = svgNode("path", { d: path, fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" });
        if (value === "dashed") stroke.setAttribute("stroke-dasharray", "4 4");
        if (value === "dotted") stroke.setAttribute("stroke-dasharray", ".1 4");
        sample.append(stroke);
        if (kind === "arrows" && (value === "end" || value === "both")) {
          sample.append(svgNode("path", { d: "M13.2 7L21.5 12L13.2 17L15.1 12Z", fill: "currentColor" }));
        }
        if (kind === "arrows" && value === "both") {
          sample.append(svgNode("path", { d: "M10.8 7L2.5 12L10.8 17L8.9 12Z", fill: "currentColor" }));
        }
        control.append(sample); group.append(control);
      }
      panel.append(group);
    }
    const weight = make("label", "connection-weight connection-global-weight"), caption = make("span", "", "粗细"), slider = make("input"), value = make("output");
    slider.type = "range"; slider.min = .75; slider.max = 6; slider.step = .05; slider.setAttribute("aria-label", "当前连线的基准粗细"); slider.id = "connection-width"; value.htmlFor = slider.id;
    slider.addEventListener("input", () => changeStyle({ width: slider.valueAsNumber }));
    weight.append(caption, slider, value); panel.append(weight);
    const actual = make("p", "connection-width-actual"); actual.setAttribute("aria-live", "polite"); panel.append(actual);
    const colors = make("fieldset", "connection-colors"), legend = make("legend", "", "颜色"); colors.append(legend);
    for (const [color, name] of [["#87967b", "灰绿"], ["#3a3a36", "墨黑"], ["#6e82a3", "蓝灰"], ["#a47f78", "暖红"], ["#947ca1", "灰紫"]]) {
      const control = button("", () => changeStyle({ color }), "connection-color"); control.dataset.lineColor = color;
      control.style.setProperty("--line-swatch", color); control.title = name; control.setAttribute("aria-label", name); colors.append(control);
    }
    const customColor = make("input", "connection-custom-color"); customColor.type = "color"; customColor.setAttribute("aria-label", "自定义连线颜色"); customColor.title = "自定义连线颜色";
    customColor.addEventListener("input", () => changeStyle({ color: customColor.value })); colors.append(customColor); panel.append(colors);
    return panel;
  }
  function refreshStylePanel() {
    if (!edit) return;
    const style = styleFor(edit.connection), weight = widthFor(edit.connection);
    for (const kind of ["route", "pattern", "arrows", "color"]) editor.querySelectorAll(`[data-line-${kind}]`).forEach(control => control.setAttribute("aria-pressed", String(control.dataset[`line${kind[0].toUpperCase() + kind.slice(1)}`] === style[kind])));
    const slider = editor.querySelector("#connection-width"); if (slider.valueAsNumber !== style.width) slider.value = style.width;
    slider.title = `当前连线基准粗细 ${style.width} px，再叠加纸片大小系数`;
    editor.querySelector(".connection-global-weight output").value = `${style.width} px`;
    editor.querySelector(".connection-width-actual").textContent = `此条实际 ${Math.round(weight.width * 100) / 100} px（大小系数 ×${Math.round(weight.factor * 100) / 100}）`;
    editor.querySelector(".connection-custom-color").value = style.color;
    editor.querySelector('[data-link-action="style"]').setAttribute("aria-pressed", String(edit.showStyles));
  }
  function changeStyle(patch) {
    if (!edit) return;
    const current = styleFor(edit.connection);
    const next = lineStyle({ ...current, ...patch });
    if (JSON.stringify(next) === JSON.stringify(current)) return;
    saveChanged();
    const targets = Array.isArray(edit.batch) && edit.batch.length ? edit.batch : [edit.connection];
    for (const c of targets) c.style = structuredClone(next);
    active.linkStyle = structuredClone(next);
    flush(); render();
  }
  function padPoint(event, pad) {
    const bounds = pad.getBoundingClientRect();
    return { x: Math.max(-130, Math.min(130, (event.clientX - bounds.left) * 260 / bounds.width - 130)), y: Math.max(-45, Math.min(45, (event.clientY - bounds.top) * 90 / bounds.height - 45)) };
  }
  function eraseAt(point) {
    edit.connection.ink = edit.connection.ink.filter(points => !points.some((sample, index) => {
      if (Math.hypot(sample.x - point.x, sample.y - point.y) < 9) return true;
      const previous = points[index - 1];
      return previous && pointSegmentDistanceSquared(point, previous, sample) < 81;
    }));
  }
  function setMode(mode) {
    if (!edit) return;
    edit.mode = mode; editor.dataset.mode = mode;
    editor.querySelectorAll("[data-link-mode]").forEach(node => node.setAttribute("aria-pressed", String(node.dataset.linkMode === mode)));
    if (mode === "text" && !edit.showStyles) editor.querySelector("textarea").focus({ preventScroll: true });
    window.TextStyle?.render();
    positionEditor();
  }
  function currentViewportWorldBox(padPx = 420) {
    const cam = active?.camera || { x: 0, y: 0, scale: 1 };
    const scale = cam.scale || 1;
    const vw = viewport.clientWidth || 1200;
    const vh = viewport.clientHeight || 800;
    const pad = padPx / scale;
    return {
      l: -cam.x / scale - pad,
      t: -cam.y / scale - pad,
      r: (vw - cam.x) / scale + pad,
      b: (vh - cam.y) / scale + pad,
      pad,
    };
  }
  function scheduleCullRefresh() {
    if (cullRefreshFrame) return;
    cullRefreshFrame = requestAnimationFrame(() => {
      cullRefreshFrame = 0;
      if (active && !document.getElementById("editor").hidden) render({ skipBraces: true });
    });
  }
  function onCameraChange(scaleChanged = false) {
    if (!active || document.getElementById("editor").hidden) return;
    if (scaleChanged) {
      const scale = active.camera.scale || 1;
      const minHit = 14 / scale;
      for (const hit of svg.querySelectorAll(".paper-connection-hit")) {
        const baseW = Number(hit.dataset.strokeWidth) || 4;
        hit.style.strokeWidth = Math.max(minHit, baseW + 8 / scale);
      }
    }
    if (culledAnyLinks && lastCullBox && lastCullBoard === active) {
      const view = currentViewportWorldBox(120);
      if (view.l < lastCullBox.l || view.t < lastCullBox.t || view.r > lastCullBox.r || view.b > lastCullBox.b) {
        scheduleCullRefresh();
      }
    }
    if (edit) positionEditor();
    if (pendingDrop) positionDropPopover();
    window.PaperBraces?.onCameraChange(scaleChanged);
  }
  function positionDropPopover() {
    if (!pendingDrop || dropPopover.hidden || !active || pendingDrop.board !== active) return;
    const camera = active.camera || { x: 0, y: 0, scale: 1 };
    const scale = camera.scale || 1;
    const bounds = viewport.getBoundingClientRect();
    const vv = window.visualViewport;
    const { left: insetL, right: insetR } = typeof canvasInsets === "function" ? canvasInsets() : { left: 0, right: 0 };
    const halfW = (dropPopover.offsetWidth || 124) / 2;
    const halfH = (dropPopover.offsetHeight || 48) / 2;
    const visTop = Math.max(64, (vv ? vv.offsetTop : 0) - bounds.top + 12);
    const visBot = Math.min(bounds.height - 16, (vv ? vv.offsetTop + vv.height : innerHeight) - bounds.top - 12);
    const visLeft = insetL + 12;
    const visRight = Math.max(visLeft + halfW * 2, bounds.width - insetR - 12);
    const rawX = camera.x + pendingDrop.point.x * scale;
    const rawY = camera.y + pendingDrop.point.y * scale;
    const px = clamp(rawX, visLeft + halfW, Math.max(visLeft + halfW, visRight - halfW));
    const py = clamp(rawY, visTop + halfH, Math.max(visTop + halfH, visBot - halfH));
    dropPopover.style.left = `${(px - camera.x) / scale}px`;
    dropPopover.style.top = `${(py - camera.y) / scale}px`;
    dropPopover.style.transform = `translate(-50%, -50%) scale(${1 / scale})`;
  }
  function closeDropPopover(redraw = true) {
    if (!pendingDrop && dropPopover.hidden) return;
    pendingDrop = null;
    dropPopover.hidden = true;
    dropPopover.replaceChildren();
    if (redraw) render();
  }
  function createNoteFromDrop() {
    const state = pendingDrop;
    closeDropPopover(false);
    if (!state || state.board !== active) { render(); return; }
    const validSources = (state.sources || []).filter(srcId => active.notes.some(n => n.id === srcId));
    if (!validSources.length) { render(); return; }
    checkpoint();
    const firstSrc = active.notes.find(n => n.id === validSources[0]);
    const inherited = firstSrc && typeof paperBodyStyle === "function" ? paperBodyStyle(firstSrc) : null;
    const defaultW = 260;
    const estH = 76;
    const textItem = { id: createId(), kind: "text", x: 0, y: 0, w: defaultW - 40, h: 40, text: "" };
    if (inherited) {
      if (inherited.fontFamily) textItem.fontFamily = inherited.fontFamily;
      if (inherited.fontSize) textItem.fontSize = inherited.fontSize;
      if (inherited.color) textItem.color = inherited.color;
    }
    const newNote = {
      id: createId(),
      title: "",
      paperTitle: "",
      body: "",
      x: Math.round(state.point.x - defaultW / 2),
      y: Math.round(state.point.y - estH / 2),
      width: defaultW,
      tilt: 0,
      contents: [textItem],
    };
    normalizePaperNote(newNote);
    active.notes.push(newNote);
    active.connections ||= [];
    const connStyle = lineStyle(active.linkStyle);
    const linkTextStyle = window.TextStyle?.linkDefaults?.() || { fontSize: 15, fontFamily: "serif" };
    for (const srcId of validSources) {
      active.connections.push({
        id: createId(),
        from: srcId,
        to: newNote.id,
        text: "",
        ink: [],
        style: structuredClone(connStyle),
        textStyle: structuredClone(linkTextStyle),
      });
    }
    active.updated = Date.now();
    $("canvas-empty").hidden = true;
    updateEditor();
    window.PaperControls?.select(newNote.id);
    if (typeof editPaperContents === "function") {
      setTimeout(() => {
        if (active && active.notes.includes(newNote)) editPaperContents(newNote, false);
      }, 20);
    }
  }
  function openDropPopover(sources, point) {
    closeDropPopover(false);
    pendingDrop = { board: active, sources: [...sources], point: { x: point.x, y: point.y } };
    const createBtn = button("创建纸片", () => createNoteFromDrop(), "link-drop-create-btn", "plus");
    createBtn.dataset.linkDrop = "create-note";
    createBtn.title = "在此处新建纸片并自动连接";
    dropPopover.replaceChildren(createBtn);
    dropPopover.hidden = false;
    positionDropPopover();
    render();
    createBtn.focus({ preventScroll: true });
  }
  function render(options = {}) {
    moving = options.moving || null;
    if (!active || document.getElementById("editor").hidden) { reset(); return; }
    ensureStyle();
    if (edit && (edit.board !== active || connectionFor(edit.connection.id) !== edit.connection)) { edit = null; writing = null; editor.hidden = true; }
    renderNoteMap = new Map();
    for (const note of active.notes || []) renderNoteMap.set(note.id, note);
    renderNoteElMap = new Map();
    const notesRoot = document.getElementById("notes");
    if (notesRoot) {
      for (const node of notesRoot.children) if (node.dataset?.note) renderNoteElMap.set(node.dataset.note, node);
    }
    renderRectCache = new Map();
    const cullBox = currentViewportWorldBox(460);
    lastCullBox = cullBox;
    lastCullBoard = active;
    culledAnyLinks = false;
    const totalConnections = (active.connections || []).length;
    const enableCull = !options?.disableCull && totalConnections > 16;
    const svgFrag = document.createDocumentFragment();
    const labelsFrag = document.createDocumentFragment();
    const definitions = svgNode("defs"); svgFrag.append(definitions);
    const arrowMarkers = new Map();
    const ensureArrowMarker = (color, size) => {
      const key = `${color}_${Math.round(size * 10)}`;
      if (arrowMarkers.has(key)) return arrowMarkers.get(key);
      const id = `paper-arrow-${arrowMarkers.size}`;
      const marker = svgNode("marker", { id, viewBox: "0 0 16 16", refX: 13.2, refY: 8, markerWidth: size, markerHeight: size, markerUnits: "userSpaceOnUse", orient: "auto-start-reverse", overflow: "visible" });
      marker.append(svgNode("path", { d: "M1.2 2.2L15 8L1.2 13.8L4.4 8Z", fill: color, stroke: color, "stroke-width": 0.85, "stroke-linejoin": "round", "stroke-dasharray": "none" }));
      definitions.append(marker);
      arrowMarkers.set(key, id);
      return id;
    };
    for (const [index, connection] of (active.connections || []).entries()) {
      if (enableCull && edit?.connection?.id !== connection.id) {
        const a = rectFor(connection.from), b = rectFor(connection.to);
        if (!a || !b) continue;
        const minX = Math.min(a.x, b.x), maxX = Math.max(a.x + a.w, b.x + b.w);
        const minY = Math.min(a.y, b.y), maxY = Math.max(a.y + a.h, b.y + b.h);
        if (maxX < cullBox.l || minX > cullBox.r || maxY < cullBox.t || minY > cullBox.b) {
          culledAnyLinks = true;
          continue;
        }
      }
      const style = { ...styleFor(connection), width: widthFor(connection).width }, position = geometry(connection.from, connection.to, null, style.route);
      if (!position) continue;
      const group = svgNode("g", { "data-connection": connection.id });
      const line = svgNode("path", { d: position.path, class: `paper-connection${insertTargetId === connection.id ? " is-insert-target" : ""}`, "data-connection": connection.id });
      line.style.stroke = style.color; line.style.strokeWidth = style.width;
      line.style.strokeDasharray = style.pattern === "solid" ? "none" : style.pattern === "dashed" ? `${style.width*4+3} ${style.width*2+3}` : `.1 ${style.width*2+3}`;
      if (style.arrows !== "none") {
        const id = ensureArrowMarker(style.color, 16 + style.width * 2.5);
        line.setAttribute("marker-end", `url(#${id})`); if (style.arrows === "both") line.setAttribute("marker-start", `url(#${id})`);
      }
      const hit = svgNode("path", { d: position.path, class: "paper-connection-hit" });
      hit.dataset.strokeWidth = String(style.width);
      hit.style.strokeWidth = Math.max(14/active.camera.scale,style.width+8/active.camera.scale);
      hit.addEventListener("pointerdown", event => event.stopPropagation()); hit.addEventListener("click", event => { event.stopPropagation(); open(connection.id); });
      hit.addEventListener("contextmenu", event => { event.preventDefault(); event.stopPropagation(); open(connection.id,undefined,true); });
      group.append(line, hit); svgFrag.append(group);
      const label = button("", () => open(connection.id), `paper-link-label${insertTargetId === connection.id ? " is-insert-target" : ""}`); label.dataset.linkId = connection.id;
      label.setAttribute("aria-label", connection.text ? `编辑关系：${connection.text}` : connection.ink?.length ? "编辑手写关系" : "添加关系");
      label.style.left = `${position.mid.x}px`; label.style.top = `${position.mid.y}px`;
      label.style.color = style.color;
      if (connection.text) { const text = make("span", "relationship-text", connection.text); if (connection.textStyle) applyTextStyle(text, connection.textStyle); label.append(text); }
      if (connection.ink?.length) label.append(inkSvg(connection.ink));
      if (!connection.text && !connection.ink?.length) label.append(make("span", "relationship-placeholder", "关系"));
      label.addEventListener("pointerdown", event => event.stopPropagation()); labelsFrag.append(label);
      label.addEventListener("contextmenu", event => { event.preventDefault(); event.stopPropagation(); open(connection.id,undefined,true); });
    }
    const activePreview = drag?.board === active ? drag : (pendingDrop?.board === active ? { sources: pendingDrop.sources, source: pendingDrop.sources[0], target: null, point: pendingDrop.point } : null);
    if (activePreview) {
      const previewStyle = lineStyle(active.linkStyle);
      const sources = Array.isArray(activePreview.sources) && activePreview.sources.length ? activePreview.sources : [activePreview.source];
      if (previewStyle.arrows !== "none") {
        const pid = "paper-arrow-preview", psize = 16 + previewStyle.width * 2.5;
        const pmarker = svgNode("marker", { id: pid, viewBox: "0 0 16 16", refX: 13.2, refY: 8, markerWidth: psize, markerHeight: psize, markerUnits: "userSpaceOnUse", orient: "auto-start-reverse", overflow: "visible" });
        pmarker.append(svgNode("path", { d: "M1.2 2.2L15 8L1.2 13.8L4.4 8Z", fill: previewStyle.color, stroke: previewStyle.color, "stroke-width": 0.85, "stroke-linejoin": "round", "stroke-dasharray": "none" }));
        definitions.append(pmarker);
      }
      for (const srcId of sources) {
        const position = geometry(srcId, activePreview.target, activePreview.point, previewStyle.route);
        if (position) {
          const preview = svgNode("path", { d: position.path, class: "paper-connection paper-connection-preview" });
          preview.style.stroke = previewStyle.color;
          preview.style.strokeWidth = activePreview.target ? widthFor({ from: srcId, to: activePreview.target, style: previewStyle }).width : previewStyle.width;
          if (previewStyle.arrows !== "none") {
            preview.setAttribute("marker-end", "url(#paper-arrow-preview)");
            if (previewStyle.arrows === "both") preview.setAttribute("marker-start", "url(#paper-arrow-preview)");
          }
          svgFrag.append(preview);
        }
      }
    }
    svg.replaceChildren(svgFrag);
    labels.replaceChildren(labelsFrag);
    renderNoteMap = null;
    renderNoteElMap = null;
    renderRectCache = null;
    refreshStylePanel(); positionEditor();
    if (!options.skipBraces) window.PaperBraces?.render(options);
  }
  function targetAt(event) {
    const id = document.elementFromPoint(event.clientX, event.clientY)?.closest("#notes .paper-note")?.dataset.note;
    if (!id) return null;
    const sources = Array.isArray(drag?.sources) && drag.sources.length ? drag.sources : [drag?.source];
    return sources.includes(id) ? null : id;
  }
  let highlightedTargetId = null;
  let linkDragRenderFrame = 0;
  function highlightTarget(id) {
    const next = id || null;
    if (highlightedTargetId === next) return;
    highlightedTargetId = next;
    document.querySelectorAll("#notes .paper-note.link-target").forEach(node => node.classList.remove("link-target"));
    if (next) document.querySelector(`#notes [data-note="${cssEsc(next)}"]`)?.classList.add("link-target");
    queuePaperPaint();
  }
  function start(event, idOrIds) {
    if (event?.button > 0 || !active || drag) return;
    const rawList = Array.isArray(idOrIds) ? idOrIds : [idOrIds];
    const sources = [...new Set(rawList)].filter(id => active.notes.some(note => note.id === id));
    if (!sources.length) return;
    event?.preventDefault(); event?.stopPropagation();
    finishTextEditing(); closeEditor(true, false); closeDropPopover(false);
    if (typeof cancelLassoPreview === "function") cancelLassoPreview();
    const keyboard = event?.type !== "pointerdown" || !Number.isFinite(event?.pointerId);
    const source = rectFor(sources[0]);
    drag = { id: keyboard ? null : event.pointerId, keyboard, source: sources[0], sources, target: null, board: active,
      startClient: keyboard ? null : { x: event.clientX, y: event.clientY },
      point: keyboard ? { x: source.x + source.w / 2, y: source.y + source.h / 2 } : worldPoint(event.clientX, event.clientY) };
    if (!keyboard) { try { viewport.setPointerCapture(event.pointerId); } catch {} }
    render(); window.PaperControls?.render();
  }
  function cancel() { drag = null; insertTargetId = null; closeDropPopover(false); highlightTarget(null); window.PaperBraces?.cancel(); render(); window.PaperControls?.render(); }
  function reset() { drag = null; moving = null; edit = null; writing = null; pendingDrop = null; insertTargetId = null; editor.hidden = true; dropPopover.hidden = true; dropPopover.replaceChildren(); highlightTarget(null); culledAnyLinks = false; lastCullBox = null; lastCullBoard = null; if (cullRefreshFrame) { cancelAnimationFrame(cullRefreshFrame); cullRefreshFrame = 0; } svg.replaceChildren(); labels.replaceChildren(); window.PaperBraces?.reset(); }
  document.addEventListener("pointermove", event => {
    if (!drag || !drag.keyboard && event.pointerId !== drag.id) return;
    if (drag.board !== active) { reset(); return; }
    drag.point = worldPoint(event.clientX, event.clientY);
    drag.target = targetAt(event);
    highlightTarget(drag.target);
    if (!linkDragRenderFrame) {
      linkDragRenderFrame = requestAnimationFrame(() => {
        linkDragRenderFrame = 0;
        if (drag?.board === active) render({ skipBraces: true });
      });
    }
  });
  function finishConnection(target, releaseEvent = null) {
    const state = drag; drag = null; highlightTarget(null); window.PaperControls?.render();
    const validSources = (Array.isArray(state.sources) && state.sources.length ? state.sources : [state.source])
      .filter(srcId => srcId !== target && active?.notes.some(note => note.id === srcId));
    if (state.board !== active || !validSources.length) { render(); return; }
    if (!target) {
      const overViewport = !releaseEvent || (typeof containsPoint === "function"
        ? (containsPoint(viewport, releaseEvent) && !containsPoint($("drawer-content"), releaseEvent))
        : true);
      const draggedEnough = !state.startClient || !releaseEvent || Math.hypot(releaseEvent.clientX - state.startClient.x, releaseEvent.clientY - state.startClient.y) >= 16;
      if (overViewport && draggedEnough && state.point) {
        openDropPopover(validSources, state.point);
        return;
      }
      render();
      return;
    }
    active.connections ||= [];
    const matched = [];
    const toCreate = [];
    for (const srcId of validSources) {
      const existing = active.connections.find(item => (item.from === srcId && item.to === target) || (item.from === target && item.to === srcId));
      if (existing) matched.push(existing);
      else toCreate.push(srcId);
    }
    if (toCreate.length) {
      checkpoint();
      for (const srcId of toCreate) {
        const connection = { id: createId(), from: srcId, to: target, text: "", ink: [], style: lineStyle(active.linkStyle), textStyle: window.TextStyle?.linkDefaults?.() || { fontSize: 15, fontFamily: "serif" } };
        active.connections.push(connection);
        matched.push(connection);
      }
      active.updated = Date.now();
      flush();
    }
    render();
    if (matched.length === 1) open(matched[0].id);
    else if (matched.length > 1) open(matched[0].id, "text", false, matched);
  }
  document.addEventListener("pointerup", event => {
    if (!drag || drag.keyboard || event.pointerId !== drag.id) return;
    finishConnection(targetAt(event), event);
  });
  document.addEventListener("pointercancel", event => { if (drag?.id === event.pointerId) cancel(); });
  document.addEventListener("pointerdown", event => {
    if (drag?.keyboard) {
      event.preventDefault(); event.stopImmediatePropagation(); finishConnection(targetAt(event), event); return;
    }
    if (pendingDrop && !dropPopover.contains(event.target)) {
      closeDropPopover(true);
      if (event.target.closest("#viewport")) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (edit && !editor.contains(event.target) && !event.target.closest("#text-style-controls,.paper-link-label,.paper-connection-hit")) closeEditor(true);
  }, true);
  dropPopover.addEventListener("pointerdown", event => event.stopPropagation());
  dropPopover.addEventListener("wheel", event => event.stopPropagation());
  editor.addEventListener("pointerdown", event => event.stopPropagation());
  editor.addEventListener("wheel", event => event.stopPropagation());
  editor.addEventListener("keydown", event => {
    if (event.isComposing || event.keyCode === 229) return;
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); closeEditor(false); }
  });
  document.addEventListener("keydown", event => {
    if (event.target?.closest?.("#text-style-controls")) return;
    if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
    if (drag || edit || pendingDrop) {
      event.preventDefault(); event.stopPropagation();
      if (drag) cancel();
      else if (pendingDrop) closeDropPopover(true);
      else closeEditor(false);
    }
  }, true);
  window.PaperLinks = { render, onCameraChange, start, cancel, reset, open, closeDropPopover, findDropConnection, setInsertTarget, insertNoteIntoConnection, defaultStyle: () => lineStyle(active?.linkStyle), isConnecting: () => Boolean(drag || pendingDrop) };
  window.addEventListener("resize",positionEditor);
  window.visualViewport?.addEventListener("resize",positionEditor);
  window.visualViewport?.addEventListener("scroll",positionEditor);
})();

/* ===== Free Curly Brace Tool (4-direction summary brace with optional dashed guides & target note linking) ===== */
(() => {
  const plane = document.getElementById("plane");
  const viewport = document.getElementById("viewport");
  if (!plane || !viewport) return;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.id = "paper-braces-layer";
  svg.classList.add("paper-braces-layer");
  svg.setAttribute("aria-label", "画布大括号");
  const handlesLayer = make("div", "paper-brace-handles");
  handlesLayer.id = "paper-brace-handles";
  const bar = make("section", "paper-brace-editor");
  bar.id = "paper-brace-editor";
  bar.hidden = true;
  bar.setAttribute("aria-label", "大括号样式与操作");
  plane.append(svg, handlesLayer, bar);

  const SIDES = ["right", "left", "top", "bottom"];
  const PRESET_COLORS = [
    ["#87967b", "鼠尾草绿"],
    ["#3c4b36", "墨绿"],
    ["#2f5b8f", "群青蓝"],
    ["#8f4d3b", "赭红"],
    ["#586069", "暖岩灰"],
  ];

  let selectedIds = new Set();
  let selectedBoard = null;
  let axisLockedId = null;
  let lastHitDown = { id: null, time: 0, x: 0, y: 0 };
  let drawState = null;     // { id, start, current, board, brace }
  let handleDrag = null;    // { id, kind, brace, startWorld, orig, origBraces, extraNotes, collapseOnClick, moved, point, board }
  let movingNotes = null;

  const SUMMARY_GAP = 20;
  const braceSyncMemo = new WeakMap();

  function primarySelectedId() {
    if (selectedBoard !== active || selectedIds.size !== 1) return null;
    return [...selectedIds][0];
  }
  function getSelectedIds() {
    if (selectedBoard !== active || !active) return [];
    return [...selectedIds].filter(id => braceFor(id));
  }
  function getSelectedBraces() {
    if (selectedBoard !== active || !active) return [];
    return (active.braces || []).filter(b => selectedIds.has(b.id));
  }

  function svgNode(tag, attrs) {
    const el = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    return el;
  }
  function braceStyle(value = {}) {
    if (!value || typeof value !== "object") value = {};
    return {
      color: /^#[\da-f]{6}$/i.test(value.color || "") ? value.color.toLowerCase() : "#87967b",
      width: Number.isFinite(Number(value.width)) ? Math.max(1.2, Math.min(6, Number(value.width))) : 2.6,
      pattern: ["solid", "dashed"].includes(value.pattern) ? value.pattern : "solid",
    };
  }
  function normalizeBrace(b) {
    if (!b || typeof b !== "object") return null;
    if (!SIDES.includes(b.side)) b.side = "right";
    b.x = Number.isFinite(Number(b.x)) ? Number(b.x) : 0;
    b.y = Number.isFinite(Number(b.y)) ? Number(b.y) : 0;
    b.span = Number.isFinite(Number(b.span)) ? Math.max(56, Math.round(Number(b.span))) : 180;
    b.depth = Number.isFinite(Number(b.depth)) ? clamp(Number(b.depth), 16, 60) : 26;
    b.showGuides = Boolean(b.showGuides);
    b.guideStart = Number.isFinite(Number(b.guideStart)) ? Math.max(12, Math.round(Number(b.guideStart))) : 140;
    b.guideEnd = Number.isFinite(Number(b.guideEnd)) ? Math.max(12, Math.round(Number(b.guideEnd))) : 140;
    if (!b.targetNoteId) b.targetNoteId = null;
    b.style = braceStyle(b.style || active?.braceStyle);
    return b;
  }
  function ensureBraces() {
    if (!active) return [];
    if (!Array.isArray(active.braces)) active.braces = [];
    active.braceStyle = braceStyle(active.braceStyle);
    active.braces = active.braces.filter(Boolean).map(normalizeBrace);
    return active.braces;
  }
  function braceFor(id) {
    return (active?.braces || []).find(item => item.id === id) || null;
  }
  function axesFor(side) {
    // u = span direction (-half -> +half), n = outward normal toward apex
    if (side === "right") return { ux: 0, uy: 1, nx: 1, ny: 0 };
    if (side === "left") return { ux: 0, uy: 1, nx: -1, ny: 0 };
    if (side === "bottom") return { ux: 1, uy: 0, nx: 0, ny: 1 };
    return { ux: 1, uy: 0, nx: 0, ny: -1 }; // top
  }
  function localToWorld(b, s, n) {
    const a = axesFor(b.side);
    return { x: b.x + a.ux * s + a.nx * n, y: b.y + a.uy * s + a.ny * n };
  }
  function braceGeometry(b) {
    const half = b.span / 2;
    const depth = clamp(b.depth || 26, 18, Math.min(40, Math.max(18, b.span * 0.28)));
    const midN = depth * 0.48;
    const r = Math.min(half * 0.44, depth * 0.95, 26);
    const p = (s, n) => {
      const pt = localToWorld(b, s, n);
      return `${Math.round(pt.x * 10) / 10} ${Math.round(pt.y * 10) / 10}`;
    };
    const path = [
      `M ${p(-half, 0)}`,
      `C ${p(-half, midN * 0.88)} ${p(-half + r * 0.35, midN)} ${p(-half + r, midN)}`,
      `L ${p(-r, midN)}`,
      `C ${p(-r * 0.35, midN)} ${p(0, midN + (depth - midN) * 0.16)} ${p(0, depth)}`,
      `C ${p(0, midN + (depth - midN) * 0.16)} ${p(r * 0.35, midN)} ${p(r, midN)}`,
      `L ${p(half - r, midN)}`,
      `C ${p(half - r * 0.35, midN)} ${p(half, midN * 0.88)} ${p(half, 0)}`,
    ].join(" ");
    const startPt = localToWorld(b, -half, 0);
    const endPt = localToWorld(b, half, 0);
    const apexPt = localToWorld(b, 0, depth);
    const guideStartPt = localToWorld(b, -half, -b.guideStart);
    const guideEndPt = localToWorld(b, half, -b.guideEnd);
    return { path, startPt, endPt, apexPt, guideStartPt, guideEndPt, depth };
  }
  function computeSummaryPos(b, noteW, noteH) {
    const g = braceGeometry(b);
    if (b.side === "right") return { x: Math.round(g.apexPt.x + SUMMARY_GAP), y: Math.round(g.apexPt.y - noteH / 2) };
    if (b.side === "left") return { x: Math.round(g.apexPt.x - SUMMARY_GAP - noteW), y: Math.round(g.apexPt.y - noteH / 2) };
    if (b.side === "bottom") return { x: Math.round(g.apexPt.x - noteW / 2), y: Math.round(g.apexPt.y + SUMMARY_GAP) };
    return { x: Math.round(g.apexPt.x - noteW / 2), y: Math.round(g.apexPt.y - SUMMARY_GAP - noteH) };
  }
  function syncSummaryNote(b, notifyLinks = false, fromBraceUpdate = false) {
    if (!active || !b?.targetNoteId) return;
    const note = active.notes.find(n => n.id === b.targetNoteId);
    if (!note) { b.targetNoteId = null; braceSyncMemo.delete(b); return; }
    const article = document.querySelector(`#notes [data-note="${note.id}"]`);
    const noteW = article?.offsetWidth || note._renderedWidth || note.width || 168;
    const noteH = article?.offsetHeight || note._renderedHeight || (note.contentHeight || 40) + 36;
    const pos = computeSummaryPos(b, noteW, noteH);
    const memo = braceSyncMemo.get(b);
    const braceChanged = !memo || memo.bx !== b.x || memo.by !== b.y || memo.side !== b.side || memo.span !== b.span || memo.depth !== b.depth || memo.noteId !== note.id;
    const sizeChanged = !memo || memo.noteW !== noteW || memo.noteH !== noteH;
    if (!fromBraceUpdate && !braceChanged && !sizeChanged && (note.x !== pos.x || note.y !== pos.y)) {
      if (Math.hypot((note.x || 0) - pos.x, (note.y || 0) - pos.y) > 16) {
        b.targetNoteId = null;
        delete note.braceId;
        if (article) delete article.dataset.braceSummary;
        braceSyncMemo.delete(b);
        save({ deferred: true });
        return;
      }
    }
    const changed = note.x !== pos.x || note.y !== pos.y;
    note.x = pos.x;
    note.y = pos.y;
    braceSyncMemo.set(b, {
      bx: b.x,
      by: b.y,
      side: b.side,
      span: b.span,
      depth: b.depth,
      noteId: note.id,
      noteW,
      noteH,
      posX: pos.x,
      posY: pos.y,
    });
    if (article) {
      article.dataset.braceSummary = "true";
      article.style.left = `${pos.x}px`;
      article.style.top = `${pos.y}px`;
    }
    if (changed && !fromBraceUpdate) {
      save({ deferred: true });
    }
    if (changed && notifyLinks && (active.connections || []).some(c => c.from === note.id || c.to === note.id)) {
      window.PaperLinks?.render({ moving: { id: note.id, x: pos.x, y: pos.y }, skipBraces: true });
    }
  }
  function persistBraces(deferred = false) {
    if (!active) return;
    active.updated = Date.now();
    save(deferred ? { deferred: true } : undefined);
    updateUndoButtons();
    if (window.CanvasMap?.scheduleRender) window.CanvasMap.scheduleRender();
    else window.CanvasMap?.render();
  }
  function attachNewSummaryNote(b, focusEdit = false, withCheckpoint = true) {
    if (!active || !b) return null;
    if (withCheckpoint) checkpoint();
    const defaultW = 168;
    const estH = 76;
    const pos = computeSummaryPos(b, defaultW, estH);
    const note = {
      id: createId(),
      title: "",
      paperTitle: "",
      body: "",
      x: pos.x,
      y: pos.y,
      width: defaultW,
      tilt: 0,
      braceId: b.id,
      contents: [{ id: createId(), kind: "text", x: 0, y: 0, w: defaultW - 40, h: 40, text: "" }],
    };
    normalizePaperNote(note);
    active.notes.push(note);
    b.targetNoteId = note.id;
    const article = makePaperArticle(note);
    article.dataset.braceSummary = "true";
    $("notes").append(article);
    syncSummaryNote(b, false, true);
    queuePaperPaint();
    active.updated = Date.now();
    save();
    if (focusEdit && typeof editPaperContents === "function") {
      setTimeout(() => editPaperContents(note, false), 20);
    }
    return note;
  }
  function deleteBraces(ids, withCheckpoint = true) {
    if (!active) return false;
    const list = ensureBraces();
    const removeSet = new Set((Array.isArray(ids) ? ids : [ids]).filter(id => list.some(b => b.id === id)));
    if (!removeSet.size) return false;
    if (withCheckpoint) checkpoint();
    for (const target of list) {
      if (!removeSet.has(target.id)) continue;
      if (target.targetNoteId) {
        const note = active.notes.find(n => n.id === target.targetNoteId);
        if (note) {
          const isEmpty = !paperText(note).trim() && !String(note.paperTitle || "").trim() && !note.image && !(note.contents || []).some(c => c.kind === "ink");
          if (isEmpty) {
            active.notes = active.notes.filter(n => n.id !== note.id);
            if (typeof removeNoteFromAllDrafts === "function") removeNoteFromAllDrafts(active, [note.id]);
            else if (Array.isArray(active.order)) active.order = active.order.filter(id => id !== note.id);
            active.connections = (active.connections || []).filter(c => c.from !== note.id && c.to !== note.id);
            document.querySelector(`#notes [data-note="${note.id}"]`)?.remove();
          } else {
            delete note.braceId;
            const art = document.querySelector(`#notes [data-note="${note.id}"]`);
            if (art) delete art.dataset.braceSummary;
          }
        }
      }
      selectedIds.delete(target.id);
      if (axisLockedId === target.id) axisLockedId = null;
    }
    active.braces = list.filter(item => !removeSet.has(item.id));
    if (!selectedIds.size) { selectedBoard = null; bar.hidden = true; }
    persistBraces();
    render();
    window.PaperLinks?.render({ skipBraces: true });
    return true;
  }
  function deleteBrace(id) {
    return deleteBraces([id], true);
  }
  function positionBar() {
    if (bar.hidden || !active || selectedBoard !== active) return;
    const selList = getSelectedBraces();
    if (!selList.length) { bar.hidden = true; return; }
    const camera = active.camera;
    const scale = camera.scale || 1;
    const bounds = viewport.getBoundingClientRect();
    const vv = window.visualViewport;
    const { left: insetL, right: insetR } = canvasInsets();
    const halfW = (bar.offsetWidth || 310) / 2;
    const halfH = (bar.offsetHeight || 96) / 2;
    const visTop = Math.max(76, (vv ? vv.offsetTop : 0) - bounds.top + 12);
    const visBot = Math.min(bounds.height - 16, (vv ? vv.offsetTop + vv.height : innerHeight) - bounds.top - 12);
    const visLeft = insetL + 12;
    const visRight = Math.max(visLeft + halfW * 2, bounds.width - insetR - 12);
    let candidates;
    if (selList.length === 1) {
      const b = selList[0];
      const g = braceGeometry(b);
      const cx = camera.x + g.apexPt.x * scale;
      const cy = camera.y + g.apexPt.y * scale;
      candidates = b.side === "top"
        ? [{ x: cx, y: cy - halfH - 22 }, { x: cx, y: cy + halfH + 36 }]
        : b.side === "bottom"
          ? [{ x: cx, y: cy + halfH + 22 }, { x: cx, y: cy - halfH - 36 }]
          : [{ x: cx, y: Math.min(g.startPt.y, g.endPt.y) * scale + camera.y - halfH - 24 }, { x: cx, y: Math.max(g.startPt.y, g.endPt.y) * scale + camera.y + halfH + 24 }];
    } else {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const b of selList) {
        const g = braceGeometry(b);
        for (const pt of [g.startPt, g.endPt, g.apexPt]) {
          minX = Math.min(minX, pt.x); maxX = Math.max(maxX, pt.x);
          minY = Math.min(minY, pt.y); maxY = Math.max(maxY, pt.y);
        }
      }
      const cx = camera.x + ((minX + maxX) / 2) * scale;
      candidates = [
        { x: cx, y: camera.y + minY * scale - halfH - 24 },
        { x: cx, y: camera.y + maxY * scale + halfH + 24 },
      ];
    }
    const pick = candidates.find(pt => pt.y - halfH >= visTop && pt.y + halfH <= visBot) || candidates[0];
    const px = clamp(pick.x, visLeft + halfW, Math.max(visLeft + halfW, visRight - halfW));
    const py = clamp(pick.y, visTop + halfH, Math.max(visTop + halfH, visBot - halfH));
    bar.style.left = `${(px - camera.x) / scale}px`;
    bar.style.top = `${(py - camera.y) / scale}px`;
    bar.style.transform = `translate(-50%, -50%) scale(${1 / scale})`;
  }
  function toggleAxisLock(b) {
    if (!b) return;
    if (axisLockedId === b.id) {
      axisLockedId = null;
    } else {
      axisLockedId = b.id;
      if (!b.showGuides) {
        checkpoint();
        b.showGuides = true;
        persistBraces();
      }
    }
    render();
  }
  function renderBar() {
    const selList = selectedBoard === active ? getSelectedBraces() : [];
    if (!selList.length || drawState || handleDrag || document.getElementById("editor").hidden) {
      bar.hidden = true;
      return;
    }
    if (selList.length > 1) {
      bar.replaceChildren();
      const row = make("div", "brace-bar-row");
      row.append(make("span", "brace-multi-count", `已选 ${selList.length} 个大括号`));
      const allGuides = selList.every(b => b.showGuides);
      const guidesBtn = button("延伸虚线", () => {
        checkpoint();
        const next = !allGuides;
        for (const b of selList) b.showGuides = next;
        persistBraces();
        render();
      }, "brace-chip");
      guidesBtn.dataset.braceAction = "guides";
      guidesBtn.setAttribute("aria-pressed", String(allGuides));
      const allDashed = selList.every(b => b.style.pattern === "dashed");
      const patternBtn = button(allDashed ? "虚线" : "实线", () => {
        checkpoint();
        const nextPat = allDashed ? "solid" : "dashed";
        for (const b of selList) b.style = braceStyle({ ...b.style, pattern: nextPat });
        active.braceStyle = structuredClone(selList[0].style);
        persistBraces();
        render();
      }, "brace-chip");
      patternBtn.dataset.braceAction = "pattern";
      const colors = make("div", "brace-colors");
      for (const [hex, name] of PRESET_COLORS) {
        const sw = button("", () => {
          checkpoint();
          for (const b of selList) b.style = braceStyle({ ...b.style, color: hex });
          active.braceStyle = structuredClone(selList[0].style);
          persistBraces();
          render();
        }, "brace-swatch");
        sw.style.setProperty("--brace-swatch", hex);
        sw.title = name;
        sw.setAttribute("aria-label", `批量颜色：${name}`);
        sw.setAttribute("aria-pressed", String(selList.every(b => b.style.color === hex)));
        colors.append(sw);
      }
      const delBtn = button("", () => deleteBraces(selList.map(b => b.id), true), "brace-icon-btn brace-danger", "trash-2");
      delBtn.dataset.braceAction = "delete";
      delBtn.title = `删除选中的 ${selList.length} 个大括号 (Delete)`;
      delBtn.setAttribute("aria-label", delBtn.title);
      row.append(guidesBtn, patternBtn, colors, delBtn);
      bar.append(row);
      bar.hidden = false;
      positionBar();
      return;
    }
    const b = selList[0];
    const isAxisLocked = axisLockedId === b.id;
    bar.replaceChildren();
    const row1 = make("div", "brace-bar-row");
    const dirGroup = make("div", "brace-dir-group");
    const dirs = [["right", "右 }"], ["left", "左 {"], ["top", "上"], ["bottom", "下"]];
    for (const [side, label] of dirs) {
      const btn = button(label, () => {
        if (b.side === side) return;
        checkpoint();
        b.side = side;
        syncSummaryNote(b, true, true);
        persistBraces();
        render();
      }, "brace-chip");
      btn.dataset.braceSide = side;
      btn.setAttribute("aria-pressed", String(b.side === side));
      dirGroup.append(btn);
    }
    const guidesBtn = button("延伸虚线", () => {
      checkpoint();
      b.showGuides = !b.showGuides;
      if (!b.showGuides && axisLockedId === b.id) axisLockedId = null;
      persistBraces();
      render();
    }, "brace-chip");
    guidesBtn.dataset.braceAction = "guides";
    guidesBtn.setAttribute("aria-pressed", String(Boolean(b.showGuides)));
    guidesBtn.title = "开关括号两端的延伸虚线";

    const axisLabel = b.side === "left" || b.side === "right" ? "单轴铆钉 ↔" : "单轴铆钉 ↕";
    const axisBtn = button(axisLabel, () => toggleAxisLock(b), isAxisLocked ? "brace-chip brace-chip-accent" : "brace-chip");
    axisBtn.dataset.braceAction = "axis-lock";
    axisBtn.setAttribute("aria-pressed", String(isAxisLocked));
    axisBtn.title = "双击括号也可切换：固定虚线端头，仅沿括号朝向单轴移动括号与纸片";

    const hasNote = Boolean(b.targetNoteId && active.notes.some(n => n.id === b.targetNoteId));
    if (!hasNote) {
      const addNoteBtn = button("+ 概括纸片", () => {
        attachNewSummaryNote(b, true, true);
        render();
      }, "brace-chip brace-chip-accent");
      addNoteBtn.dataset.braceAction = "create-note";
      row1.append(dirGroup, guidesBtn, axisBtn, addNoteBtn);
    } else {
      row1.append(dirGroup, guidesBtn, axisBtn);
    }

    const delBtn = button("", () => deleteBrace(b.id), "brace-icon-btn brace-danger", "trash-2");
    delBtn.dataset.braceAction = "delete";
    delBtn.title = "删除大括号 (Delete)";
    delBtn.setAttribute("aria-label", "删除大括号");
    row1.append(delBtn);

    const row2 = make("div", "brace-bar-row brace-style-row");
    const colors = make("div", "brace-colors");
    for (const [hex, name] of PRESET_COLORS) {
      const sw = button("", () => {
        checkpoint();
        b.style = braceStyle({ ...b.style, color: hex });
        active.braceStyle = structuredClone(b.style);
        persistBraces();
        render();
      }, "brace-swatch");
      sw.style.setProperty("--brace-swatch", hex);
      sw.title = name;
      sw.setAttribute("aria-label", `颜色：${name}`);
      sw.setAttribute("aria-pressed", String(b.style.color === hex));
      colors.append(sw);
    }
    const picker = make("input", "brace-custom-color");
    picker.type = "color";
    picker.value = b.style.color;
    picker.title = "自定义颜色";
    picker.setAttribute("aria-label", "自定义大括号颜色");
    let pickerSaved = false;
    picker.addEventListener("input", () => {
      if (!pickerSaved) { checkpoint(); pickerSaved = true; }
      b.style = braceStyle({ ...b.style, color: picker.value });
      active.braceStyle = structuredClone(b.style);
      persistBraces(true);
      render();
    });
    picker.addEventListener("change", () => { pickerSaved = false; persistBraces(); });
    colors.append(picker);

    const patternBtn = button(b.style.pattern === "dashed" ? "虚线" : "实线", () => {
      checkpoint();
      b.style = braceStyle({ ...b.style, pattern: b.style.pattern === "dashed" ? "solid" : "dashed" });
      active.braceStyle = structuredClone(b.style);
      persistBraces();
      render();
    }, "brace-chip");
    patternBtn.dataset.braceAction = "pattern";
    patternBtn.title = "切换大括号本体实线/虚线";

    const weightWrap = make("label", "brace-weight");
    const slider = make("input");
    slider.type = "range";
    slider.min = "1.5";
    slider.max = "5";
    slider.step = "0.5";
    slider.value = String(b.style.width);
    slider.setAttribute("aria-label", "大括号粗细");
    const out = make("output", "", `${b.style.width}px`);
    let widthSaved = false;
    slider.addEventListener("input", () => {
      if (!widthSaved) { checkpoint(); widthSaved = true; }
      b.style = braceStyle({ ...b.style, width: Number(slider.value) });
      active.braceStyle = structuredClone(b.style);
      out.value = `${b.style.width}px`;
      persistBraces(true);
      render();
    });
    slider.addEventListener("change", () => { widthSaved = false; persistBraces(); });
    weightWrap.append(slider, out);

    row2.append(colors, patternBtn, weightWrap);
    bar.append(row1, row2);
    if (isAxisLocked) {
      bar.append(make("p", "brace-axis-hint", b.side === "left" || b.side === "right"
        ? "单轴铆钉模式：虚线端头已固定，左右拖动括号调整距离（再双击退出）"
        : "单轴铆钉模式：虚线端头已固定，上下拖动括号调整距离（再双击退出）"));
    }
    bar.hidden = false;
    positionBar();
  }
  function makeHandle(kind, pt, title, extraClass = "") {
    const scale = active?.camera?.scale || 1;
    const h = make("button", `brace-handle ${extraClass}`.trim());
    h.type = "button";
    h.dataset.braceHandle = kind;
    h.title = title;
    h.setAttribute("aria-label", title);
    h.style.left = `${pt.x}px`;
    h.style.top = `${pt.y}px`;
    h.style.transform = `translate(-50%, -50%) scale(${1 / scale})`;
    h.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !active) return;
      const pid = primarySelectedId();
      const b = pid ? braceFor(pid) : null;
      if (!b) return;
      event.preventDefault();
      event.stopPropagation();
      handleDrag = {
        id: event.pointerId,
        kind,
        brace: b,
        board: active,
        startWorld: worldPoint(event.clientX, event.clientY),
        point: worldPoint(event.clientX, event.clientY),
        orig: structuredClone(b),
        moved: false,
      };
      bar.hidden = true;
      try { h.setPointerCapture(event.pointerId); } catch {}
    });
    return h;
  }
  function makeRivetPin(pt) {
    const scale = active?.camera?.scale || 1;
    const pin = make("span", "brace-rivet-dot");
    pin.setAttribute("aria-hidden", "true");
    pin.title = "虚线端头已铆钉固定";
    pin.style.left = `${pt.x}px`;
    pin.style.top = `${pt.y}px`;
    pin.style.transform = `translate(-50%, -50%) scale(${1 / scale})`;
    return pin;
  }
  function drawBraceSvg(b, isSelected, isPreview = false) {
    const g = braceGeometry(b);
    const st = braceStyle(b.style);
    const scale = active?.camera?.scale || 1;
    const isAxisLocked = isSelected && axisLockedId === b.id;
    const axisDir = b.side === "left" || b.side === "right" ? "x" : "y";
    const group = svgNode("g", {
      class: `paper-brace-group${isSelected ? " is-selected" : ""}${isAxisLocked ? " is-axis-locked" : ""}${isPreview ? " is-preview" : ""}`,
      "data-brace": b.id || "preview",
      "data-axis": axisDir,
    });

    if (b.showGuides) {
      const dashLen = Math.max(8, st.width * 3.8);
      const gapLen = Math.max(7, st.width * 3.2);
      for (const [from, to] of [[g.guideStartPt, g.startPt], [g.guideEndPt, g.endPt]]) {
        const line = svgNode("path", {
          d: `M ${from.x} ${from.y} L ${to.x} ${to.y}`,
          class: "paper-brace-guide",
        });
        line.style.stroke = st.color;
        line.style.strokeWidth = Math.max(1.4, st.width * 0.85);
        line.style.strokeDasharray = `${dashLen} ${gapLen}`;
        group.append(line);
      }
    }

    const body = svgNode("path", { d: g.path, class: "paper-brace-path" });
    body.style.stroke = st.color;
    body.style.strokeWidth = st.width;
    body.style.strokeDasharray = st.pattern === "dashed" ? `${st.width * 3.6 + 3} ${st.width * 2.2 + 2}` : "none";
    group.append(body);

    if (!isPreview) {
      const hit = svgNode("path", {
        d: g.path,
        class: `paper-brace-hit${isAxisLocked ? ` axis-${axisDir}` : ""}`,
      });
      hit.dataset.strokeWidth = String(st.width);
      hit.style.strokeWidth = Math.max(16 / scale, st.width + 10 / scale);
      hit.addEventListener("pointerdown", event => {
        if (event.button !== 0 || spaceHeld || !active) return;
        event.preventDefault();
        event.stopPropagation();
        finishTextEditing();
        if (event.shiftKey) {
          lastHitDown = { id: null, time: 0, x: 0, y: 0 };
          toggle(b.id);
          return;
        }
        const now = Date.now();
        const isDoubleTap = lastHitDown.id === b.id && (now - lastHitDown.time) < 380 && Math.hypot(event.clientX - lastHitDown.x, event.clientY - lastHitDown.y) < 14;
        let collapseOnClick = false;
        if (isDoubleTap) {
          lastHitDown = { id: null, time: 0, x: 0, y: 0 };
          window.PaperControls?.clear();
          selectedIds = new Set([b.id]);
          selectedBoard = active;
          toggleAxisLock(b);
        } else {
          lastHitDown = { id: b.id, time: now, x: event.clientX, y: event.clientY };
          if (selectedBoard === active && selectedIds.has(b.id) && (selectedIds.size > 1 || (window.PaperControls?.getSelectedIds?.().length || 0) > 0)) {
            collapseOnClick = true;
          } else {
            select(b.id);
          }
        }
        const dragKind = (selectedIds.size === 1 && axisLockedId === b.id) ? "axis-move" : "move";
        const movingBraces = dragKind === "move" ? getSelectedBraces() : [b];
        const summaryNoteIds = new Set(movingBraces.map(item => item.targetNoteId).filter(Boolean));
        const extraNotes = dragKind === "move"
          ? (window.PaperControls?.getSelectedIds?.() || [])
              .filter(nid => !summaryNoteIds.has(nid))
              .map(nid => active.notes.find(n => n.id === nid))
              .filter(Boolean)
              .map(n => ({ note: n, origX: n.x, origY: n.y }))
          : [];
        handleDrag = {
          id: event.pointerId,
          kind: dragKind,
          brace: b,
          board: active,
          startWorld: worldPoint(event.clientX, event.clientY),
          point: worldPoint(event.clientX, event.clientY),
          orig: structuredClone(b),
          origBraces: movingBraces.map(item => ({ brace: item, origX: item.x, origY: item.y })),
          extraNotes,
          collapseOnClick,
          moved: false,
        };
        try { viewport.setPointerCapture(event.pointerId); } catch {}
      });
      hit.addEventListener("click", event => { event.stopPropagation(); });
      hit.addEventListener("contextmenu", event => {
        event.preventDefault();
        event.stopPropagation();
        if (!(selectedBoard === active && selectedIds.has(b.id))) select(b.id);
      });
      group.append(hit);
    }
    svg.append(group);
  }
  function render(options = {}) {
    movingNotes = options.moving || null;
    if (!active || document.getElementById("editor").hidden) { reset(); return; }
    const list = ensureBraces();
    if (selectedBoard !== active) {
      selectedIds.clear();
      selectedBoard = null;
      axisLockedId = null;
      bar.hidden = true;
    } else if (selectedIds.size) {
      const valid = new Set(list.map(b => b.id));
      for (const id of [...selectedIds]) if (!valid.has(id)) selectedIds.delete(id);
      if (!selectedIds.size) { selectedBoard = null; axisLockedId = null; bar.hidden = true; }
    }
    if (axisLockedId && (selectedIds.size !== 1 || !selectedIds.has(axisLockedId))) axisLockedId = null;
    svg.replaceChildren();
    handlesLayer.replaceChildren();
    for (const b of list) {
      if (b.targetNoteId && !movingNotes) syncSummaryNote(b, false);
      drawBraceSvg(b, selectedBoard === active && selectedIds.has(b.id), false);
    }
    if (drawState?.board === active && drawState.brace) {
      drawBraceSvg(drawState.brace, true, true);
    }
    const singleId = !drawState ? primarySelectedId() : null;
    const sel = singleId ? braceFor(singleId) : null;
    if (sel) {
      const g = braceGeometry(sel);
      const isAxisLocked = axisLockedId === sel.id;
      handlesLayer.append(
        makeHandle("start", g.startPt, "拖动调整首端跨度"),
        makeHandle("end", g.endPt, "拖动调整尾端跨度")
      );
      if (sel.showGuides) {
        if (isAxisLocked) {
          handlesLayer.append(makeRivetPin(g.guideStartPt), makeRivetPin(g.guideEndPt));
        } else {
          handlesLayer.append(
            makeHandle("guideStart", g.guideStartPt, "拖动调整上方/左侧虚线长度", "brace-handle-guide"),
            makeHandle("guideEnd", g.guideEndPt, "拖动调整下方/右侧虚线长度", "brace-handle-guide")
          );
        }
      }
    }
    renderBar();
  }
  function onCameraChange(scaleChanged = false) {
    if (!active || document.getElementById("editor").hidden) return;
    const scale = active.camera.scale || 1;
    if (scaleChanged) {
      const minHit = 16 / scale;
      for (const hit of svg.querySelectorAll(".paper-brace-hit")) {
        const baseW = Number(hit.dataset.strokeWidth) || 2.6;
        hit.style.strokeWidth = Math.max(minHit, baseW + 10 / scale);
      }
      for (const h of handlesLayer.children) {
        h.style.transform = `translate(-50%, -50%) scale(${1 / scale})`;
      }
    }
    if (!bar.hidden) positionBar();
  }
  function select(id, keepNotes = false) {
    if (!active || !braceFor(id)) { clear(); return; }
    if (selectedIds.size !== 1 || !selectedIds.has(id)) axisLockedId = null;
    selectedIds = new Set([id]);
    selectedBoard = active;
    if (!keepNotes) window.PaperControls?.clear();
    render();
  }
  function toggle(id) {
    if (!active || !braceFor(id)) return;
    if (selectedBoard !== active) {
      selectedIds = new Set([id]);
      selectedBoard = active;
      axisLockedId = null;
    } else if (selectedIds.has(id)) {
      selectedIds.delete(id);
      if (axisLockedId === id) axisLockedId = null;
      if (!selectedIds.size) { selectedBoard = null; bar.hidden = true; }
    } else {
      selectedIds.add(id);
      axisLockedId = null;
    }
    render();
  }
  function selectMany(ids, options = {}) {
    if (!active) { clear(); return; }
    const { additive = false, keepNotes = false } = options;
    const valid = (ids || []).filter(id => braceFor(id));
    if (additive && selectedBoard === active) {
      for (const id of valid) selectedIds.add(id);
    } else {
      selectedIds = new Set(valid);
    }
    selectedBoard = selectedIds.size ? active : null;
    if (selectedIds.size !== 1) axisLockedId = null;
    if (!keepNotes && selectedIds.size) window.PaperControls?.clear();
    render();
  }
  function selectAll(keepNotes = true) {
    if (!active?.braces?.length) return;
    selectMany(active.braces.map(b => b.id), { additive: false, keepNotes });
  }
  function clear() {
    if (!selectedIds.size && !axisLockedId && bar.hidden) return;
    selectedIds.clear();
    selectedBoard = null;
    axisLockedId = null;
    bar.hidden = true;
    render();
  }
  function cancel() {
    drawState = null;
    handleDrag = null;
    render();
  }
  function reset() {
    drawState = null;
    handleDrag = null;
    movingNotes = null;
    selectedIds.clear();
    selectedBoard = null;
    axisLockedId = null;
    bar.hidden = true;
    svg.replaceChildren();
    handlesLayer.replaceChildren();
  }
  function hitBracesInLasso(polygon, mask) {
    if (!active || !Array.isArray(active.braces) || !active.braces.length || typeof insideLoop !== "function") return [];
    const hits = [];
    for (const b of active.braces) {
      const g = braceGeometry(b);
      const half = b.span / 2;
      const d = g.depth || 26;
      const samples = [
        g.startPt,
        g.endPt,
        g.apexPt,
        localToWorld(b, -half * 0.5, d * 0.48),
        localToWorld(b, half * 0.5, d * 0.48),
        localToWorld(b, -half * 0.78, d * 0.3),
        localToWorld(b, half * 0.78, d * 0.3),
        localToWorld(b, -half * 0.22, d * 0.52),
        localToWorld(b, half * 0.22, d * 0.52),
      ];
      const inside = samples.filter(pt => insideLoop(pt, polygon, mask)).length;
      const threshold = Number(window.WorkspacePrefs?.get?.("lassoThreshold")) || 0.6;
      if (inside / samples.length >= threshold) hits.push(b.id);
    }
    return hits;
  }
  function moveSelectedBy(dx, dy) {
    const selList = getSelectedBraces();
    if (!selList.length) return false;
    for (const b of selList) {
      b.x = Math.round(b.x + dx);
      b.y = Math.round(b.y + dy);
      syncSummaryNote(b, true, true);
    }
    render();
    return true;
  }
  function computeDraftBrace(start, cur) {
    const dx = cur.x - start.x;
    const dy = cur.y - start.y;
    const style = braceStyle(active?.braceStyle);
    if (Math.abs(dy) >= Math.abs(dx)) {
      const side = dx < -22 ? "left" : "right";
      const span = Math.max(64, Math.abs(dy));
      return normalizeBrace({
        id: "preview",
        side,
        x: Math.round(start.x),
        y: Math.round((start.y + cur.y) / 2),
        span: Math.round(span),
        depth: 26,
        showGuides: false,
        guideStart: 140,
        guideEnd: 140,
        targetNoteId: null,
        style,
      });
    }
    const side = dy < -22 ? "top" : "bottom";
    const span = Math.max(64, Math.abs(dx));
    return normalizeBrace({
      id: "preview",
      side,
      x: Math.round((start.x + cur.x) / 2),
      y: Math.round(start.y),
      span: Math.round(span),
      depth: 26,
      showGuides: false,
      guideStart: 140,
      guideEnd: 140,
      targetNoteId: null,
      style,
    });
  }
  function startDraw(event) {
    if (!active || event.button !== 0) return;
    finishTextEditing();
    window.PaperControls?.clear();
    clear();
    const start = worldPoint(event.clientX, event.clientY);
    drawState = {
      id: event.pointerId,
      board: active,
      start,
      current: start,
      brace: computeDraftBrace(start, { x: start.x, y: start.y + 80 }),
      moved: false,
    };
    try { viewport.setPointerCapture(event.pointerId); } catch {}
    render();
  }
  document.addEventListener("pointermove", event => {
    if (drawState && event.pointerId === drawState.id) {
      if (drawState.board !== active) { cancel(); return; }
      const pt = worldPoint(event.clientX, event.clientY);
      drawState.current = pt;
      if (Math.hypot(pt.x - drawState.start.x, pt.y - drawState.start.y) >= 10) drawState.moved = true;
      drawState.brace = computeDraftBrace(drawState.start, pt);
      render();
      return;
    }
    if (handleDrag && event.pointerId === handleDrag.id) {
      if (handleDrag.board !== active) { cancel(); return; }
      const pt = worldPoint(event.clientX, event.clientY);
      const scale = active.camera.scale || 1;
      const dist = Math.hypot(pt.x - handleDrag.startWorld.x, pt.y - handleDrag.startWorld.y) * scale;
      if (!handleDrag.moved && dist < 4) return;
      if (!handleDrag.moved) {
        checkpoint();
        handleDrag.moved = true;
        bar.hidden = true;
      }
      handleDrag.point = pt;
      const b = handleDrag.brace;
      const o = handleDrag.orig;
      const a = axesFor(o.side);
      if (handleDrag.kind === "move") {
        const dx = Math.round(pt.x - handleDrag.startWorld.x);
        const dy = Math.round(pt.y - handleDrag.startWorld.y);
        const origBraces = handleDrag.origBraces || [{ brace: b, origX: o.x, origY: o.y }];
        const movingList = [];
        for (const item of origBraces) {
          item.brace.x = item.origX + dx;
          item.brace.y = item.origY + dy;
          syncSummaryNote(item.brace, false, true);
          if (item.brace.targetNoteId) {
            const sn = active.notes.find(n => n.id === item.brace.targetNoteId);
            if (sn) movingList.push({ id: sn.id, x: sn.x, y: sn.y });
          }
        }
        for (const en of handleDrag.extraNotes || []) {
          en.note.x = en.origX + dx;
          en.note.y = en.origY + dy;
          const art = document.querySelector(`#notes [data-note="${en.note.id}"]`);
          if (art) { art.style.left = `${en.note.x}px`; art.style.top = `${en.note.y}px`; }
          movingList.push({ id: en.note.id, x: en.note.x, y: en.note.y });
        }
        if (movingList.length) {
          window.PaperLinks?.render({ moving: movingList, skipBraces: true });
          window.PaperControls?.syncPosition?.();
        }
      } else if (handleDrag.kind === "axis-move") {
        // Single-axis slide along brace facing direction; both dashed guide free heads stay riveted in world coords (no max length cap)!
        const rawDelta = (pt.x - handleDrag.startWorld.x) * a.nx + (pt.y - handleDrag.startWorld.y) * a.ny;
        const minDelta = b.showGuides ? -Math.min(o.guideStart, o.guideEnd) + 12 : -Infinity;
        const deltaN = Math.max(minDelta, Math.round(rawDelta));
        b.x = Math.round(o.x + a.nx * deltaN);
        b.y = Math.round(o.y + a.ny * deltaN);
        if (b.showGuides) {
          b.guideStart = o.guideStart + deltaN;
          b.guideEnd = o.guideEnd + deltaN;
        }
        syncSummaryNote(b, true, true);
      } else if (handleDrag.kind === "start" || handleDrag.kind === "end") {
        const fixedSign = handleDrag.kind === "start" ? 1 : -1;
        const fixedS = (o.span / 2) * fixedSign;
        const fixedWorld = localToWorld(o, fixedS, 0);
        const relS = (pt.x - fixedWorld.x) * a.ux + (pt.y - fixedWorld.y) * a.uy;
        const signedDir = handleDrag.kind === "start" ? -1 : 1;
        const nextSpan = Math.max(56, Math.round(relS * signedDir));
        const midS = (nextSpan / 2) * signedDir;
        b.span = nextSpan;
        b.x = Math.round(fixedWorld.x + a.ux * midS);
        b.y = Math.round(fixedWorld.y + a.uy * midS);
        syncSummaryNote(b, true, true);
      } else if (handleDrag.kind === "guideStart" || handleDrag.kind === "guideEnd") {
        const tipS = handleDrag.kind === "guideStart" ? -o.span / 2 : o.span / 2;
        const tipWorld = localToWorld(o, tipS, 0);
        const backDist = -((pt.x - tipWorld.x) * a.nx + (pt.y - tipWorld.y) * a.ny);
        const nextLen = Math.max(12, Math.round(backDist));
        if (handleDrag.kind === "guideStart") b.guideStart = nextLen;
        else b.guideEnd = nextLen;
      }
      render();
    }
  });
  function finishPointer(event, aborted = false) {
    if (drawState && event.pointerId === drawState.id) {
      const st = drawState;
      drawState = null;
      if (aborted || st.board !== active) { render(); return; }
      const list = ensureBraces();
      checkpoint();
      const created = st.moved
        ? { ...st.brace, id: createId() }
        : normalizeBrace({
            id: createId(),
            side: "right",
            x: Math.round(st.start.x),
            y: Math.round(st.start.y),
            span: 180,
            depth: 26,
            showGuides: false,
            guideStart: 140,
            guideEnd: 140,
            targetNoteId: null,
            style: braceStyle(active.braceStyle),
          });
      list.push(created);
      // Automatically create attached summary paper note on the brace apex side (no connecting line)
      attachNewSummaryNote(created, false, false);
      $("canvas-empty").hidden = true;
      selectedIds = new Set([created.id]);
      selectedBoard = active;
      persistBraces();
      setCanvasTool("select");
      select(created.id);
      return;
    }
    if (handleDrag && event.pointerId === handleDrag.id) {
      const st = handleDrag;
      handleDrag = null;
      if (aborted || st.board !== active) {
        if (st.moved) {
          if (st.kind === "move" && st.origBraces) {
            for (const item of st.origBraces) {
              item.brace.x = item.origX;
              item.brace.y = item.origY;
              syncSummaryNote(item.brace, false, true);
            }
            for (const en of st.extraNotes || []) {
              en.note.x = en.origX;
              en.note.y = en.origY;
              const art = document.querySelector(`#notes [data-note="${en.note.id}"]`);
              if (art) { art.style.left = `${en.note.x}px`; art.style.top = `${en.note.y}px`; }
            }
            window.PaperLinks?.render({ skipBraces: true });
            window.PaperControls?.syncPosition?.();
          } else {
            Object.assign(st.brace, st.orig);
            syncSummaryNote(st.brace, true, true);
          }
        }
        render();
        return;
      }
      if (st.moved) {
        if (st.kind === "move" && st.origBraces) {
          for (const item of st.origBraces) syncSummaryNote(item.brace, false, true);
          queuePaperPaint({ cameraOnly: true });
          window.PaperLinks?.render({ skipBraces: true });
          window.PaperControls?.syncPosition?.();
        } else {
          syncSummaryNote(st.brace, true, true);
        }
        persistBraces();
      } else if (st.collapseOnClick) {
        select(st.brace.id);
        return;
      }
      render();
    }
  }
  document.addEventListener("pointerup", event => finishPointer(event, false));
  document.addEventListener("pointercancel", event => finishPointer(event, true));
  document.addEventListener("pointerdown", event => {
    if (!selectedIds.size || handleDrag || drawState) return;
    if (event.shiftKey) return;
    if (bar.contains(event.target) || handlesLayer.contains(event.target) || event.target.closest(".paper-brace-hit")) return;
    const hitNote = event.target.closest("#notes .paper-note");
    if (hitNote && (window.PaperControls?.getSelectedIds?.() || []).includes(hitNote.dataset.note)) return;
    if (event.target.closest("#viewport")) clear();
  }, true);
  bar.addEventListener("pointerdown", event => event.stopPropagation());
  bar.addEventListener("wheel", event => event.stopPropagation());
  bar.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); clear(); }
  });
  document.addEventListener("keydown", event => {
    if (!active || $("editor").hidden || $("dialog")?.open || event.target?.closest?.("input, textarea, select, [contenteditable]")) return;
    if (event.key === "Escape" && (drawState || handleDrag || selectedIds.size)) {
      event.preventDefault();
      event.stopPropagation();
      if (drawState || handleDrag) cancel();
      else if (axisLockedId) { axisLockedId = null; render(); }
      else clear();
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && selectedIds.size && selectedBoard === active) {
      if ((window.PaperControls?.getSelectedIds?.() || []).length) return; // Let canvas.js delete notes + braces together in 1 undo step
      event.preventDefault();
      event.stopPropagation();
      deleteBraces(getSelectedIds(), true);
    }
  }, true);
  function bounds() {
    return (active?.braces || []).map(b => {
      const g = braceGeometry(b);
      const pts = [g.startPt, g.endPt, g.apexPt];
      if (b.showGuides) pts.push(g.guideStartPt, g.guideEndPt);
      const minX = Math.min(...pts.map(p => p.x));
      const maxX = Math.max(...pts.map(p => p.x));
      const minY = Math.min(...pts.map(p => p.y));
      const maxY = Math.max(...pts.map(p => p.y));
      return { x: minX, y: minY, w: Math.max(20, maxX - minX), h: Math.max(20, maxY - minY) };
    });
  }
  window.PaperBraces = {
    render,
    onCameraChange,
    startDraw,
    select,
    toggle,
    selectMany,
    selectAll,
    clear,
    cancel,
    reset,
    bounds,
    hitBracesInLasso,
    moveSelectedBy,
    deleteBraces,
    toggleAxisLock: id => toggleAxisLock(braceFor(id || primarySelectedId())),
    isAxisLocked: () => Boolean(axisLockedId && selectedBoard === active),
    deleteSelected: () => deleteBraces(getSelectedIds(), true),
    getSelectedId: () => primarySelectedId(),
    getSelectedIds,
    isActive: () => Boolean(drawState || handleDrag),
  };
  window.addEventListener("resize", positionBar);
})();
