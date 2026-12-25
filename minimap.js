"use strict";

(() => {
  const workspace = document.getElementById("workspace");
  const viewport = document.getElementById("viewport");
  if (!workspace || !viewport || document.getElementById("canvas-minimap")) return;

  const key = "paper-workspace-minimap-v1";
  let collapsed = false;
  try { collapsed = localStorage.getItem(key) === "collapsed"; } catch {}
  let projection = null;
  let drag = null;

  const panel = document.createElement("aside");
  panel.id = "canvas-minimap";
  panel.className = "canvas-minimap";
  panel.setAttribute("aria-label", "画布小地图");
  const toggle = document.createElement("button");
  toggle.id = "minimap-toggle";
  toggle.type = "button";
  toggle.setAttribute("aria-controls", "minimap-body");
  const title = document.createElement("span"); title.textContent = "小地图";
  const sign = document.createElement("span"); sign.className = "minimap-sign"; sign.setAttribute("aria-hidden", "true");
  toggle.append(title, sign);
  const body = document.createElement("div"); body.id = "minimap-body";
  const canvas = document.createElement("canvas");
  canvas.id = "minimap-canvas";
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "application");
  canvas.setAttribute("aria-label", "画布位置导航，点击定位，拖动视框移动，方向键浏览画布");
  body.append(canvas); panel.append(toggle, body); workspace.append(panel);

  function viewBox(board) {
    const camera = board.camera;
    const opened = document.getElementById("drawer-toggle")?.getAttribute("aria-expanded") === "true";
    const inset = opened ? Math.min(document.getElementById("drawer").offsetWidth, Math.max(0, viewport.clientWidth - 1)) : 0;
    const right = window.AgentPanel?.width() || 0;
    return { x: (inset - camera.x) / camera.scale, y: -camera.y / camera.scale,
      w: Math.max(1, viewport.clientWidth - inset - right) / camera.scale, h: Math.max(1, viewport.clientHeight) / camera.scale, inset };
  }
  function objects(board) {
    const boxes = [], edit = typeof inlineEdit === "undefined" ? null : inlineEdit;
    for (const g of board.groups || []) {
      boxes.push({ x: g.x, y: g.y, w: g.w || 240, h: g.h || 160, kind: "group", color: g.color });
    }
    for (const item of board.items) boxes.push({ x: item.x, y: item.y, w: item.w || 1, h: item.h || 1, kind: "raw" });
    for (const note of board.notes) {
      if (note.id === edit?.id) continue;
      boxes.push({ x: note.x, y: note.y, w: note.width || 300, h: note._renderedHeight || (note.contentHeight || 0) + 36 || 180, kind: "note" });
    }
    for (const box of edit?.boxes?.() || []) boxes.push({...box,kind:"raw"});
    return boxes.filter(box => [box.x, box.y, box.w, box.h].every(Number.isFinite));
  }
  function fit(boxes, view, width, height) {
    const all = [...boxes, view];
    const left = Math.min(...all.map(box => box.x)), top = Math.min(...all.map(box => box.y));
    const right = Math.max(...all.map(box => box.x + box.w)), bottom = Math.max(...all.map(box => box.y + box.h));
    const w = Math.max(200, right - left), h = Math.max(140, bottom - top);
    const scale = Math.min((width - 16) / (w * 1.15), (height - 16) / (h * 1.15));
    return { scale, x: width / 2 - (left + right) / 2 * scale, y: height / 2 - (top + bottom) / 2 * scale,
      bounds: { x: left, y: top, w: right - left, h: bottom - top } };
  }
  function mark(box, transform) {
    const x = box.x * transform.scale + transform.x, y = box.y * transform.scale + transform.y;
    return { x, y, w: box.w * transform.scale, h: box.h * transform.scale };
  }
  let renderFrame = 0;
  let datasetTimer = 0;
  function writeDatasets(proj, view, frame, count) {
    if (!proj) return;
    canvas.dataset.worldBounds = JSON.stringify(proj.bounds);
    canvas.dataset.viewBox = JSON.stringify(view);
    canvas.dataset.viewFrame = JSON.stringify(frame);
    canvas.dataset.projection = JSON.stringify({ x: proj.x, y: proj.y, scale: proj.scale });
    canvas.dataset.contentCount = count;
  }
  function paintMinimap(immediateMeta = true) {
    if (typeof active === "undefined" || !active || document.getElementById("editor").hidden) return;
    const enabled = window.WorkspacePrefs?.get?.("showMinimap") !== false;
    panel.hidden = !enabled;
    if (!enabled) return;
    panel.classList.toggle("collapsed", collapsed);
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.setAttribute("aria-label", collapsed ? "展开小地图" : "收起小地图");
    sign.textContent = collapsed ? "+" : "−";
    body.hidden = collapsed;
    if (collapsed || !canvas.clientWidth || !canvas.clientHeight) return;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    const ratio = window.devicePixelRatio || 1;
    const pixelWidth = Math.max(1, Math.round(width * ratio)), pixelHeight = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#f5f7f0"; ctx.fillRect(0, 0, width, height);
    const boxes = objects(active), view = viewBox(active);
    projection = drag?.board === active ? drag.projection : fit(boxes, view, width, height);
    const frame = mark(view, projection);
    ctx.fillStyle = "rgba(118,141,104,.09)";
    ctx.fillRect(frame.x, frame.y, frame.w, frame.h);
    for (const box of boxes) {
      const shape = mark(box, projection);
      if (box.kind === "group") {
        ctx.fillStyle = box.color && box.color !== "auto" ? `${box.color}24` : "rgba(116,130,108,.12)";
        ctx.strokeStyle = box.color && box.color !== "auto" ? `${box.color}66` : "rgba(116,130,108,.36)";
        ctx.lineWidth = 0.8;
        ctx.fillRect(shape.x, shape.y, Math.max(3, shape.w), Math.max(3, shape.h));
        ctx.strokeRect(shape.x, shape.y, Math.max(3, shape.w), Math.max(3, shape.h));
      } else {
        ctx.fillStyle = box.kind === "note" ? "#a5b298" : "#c4ccb9";
        ctx.fillRect(shape.x, shape.y, Math.max(2, shape.w), Math.max(2, shape.h));
      }
    }
    ctx.strokeStyle = "#59744c"; ctx.lineWidth = 1.25;
    ctx.strokeRect(frame.x, frame.y, Math.max(3, frame.w), Math.max(3, frame.h));
    if (immediateMeta) {
      clearTimeout(datasetTimer);
      datasetTimer = 0;
      writeDatasets(projection, view, frame, boxes.length);
    } else {
      const snapProj = projection, snapView = view, snapFrame = frame, snapCount = boxes.length;
      clearTimeout(datasetTimer);
      datasetTimer = setTimeout(() => {
        datasetTimer = 0;
        writeDatasets(snapProj, snapView, snapFrame, snapCount);
      }, 110);
    }
  }
  function render() {
    if (renderFrame) { cancelAnimationFrame(renderFrame); renderFrame = 0; }
    paintMinimap(true);
  }
  function scheduleRender() {
    if (collapsed || renderFrame) return;
    renderFrame = requestAnimationFrame(() => {
      renderFrame = 0;
      paintMinimap(false);
    });
  }
  function pointFor(event, transform) {
    const bounds = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(bounds.width, event.clientX - bounds.left));
    const y = Math.max(0, Math.min(bounds.height, event.clientY - bounds.top));
    return { x: (x - transform.x) / transform.scale, y: (y - transform.y) / transform.scale };
  }
  function centerAt(point, board) {
    const view = viewBox(board), camera = board.camera;
    camera.x = view.inset + view.w * camera.scale / 2 - point.x * camera.scale;
    camera.y = viewport.clientHeight / 2 - point.y * camera.scale;
    applyCamera(true);
    render();
  }
  panel.addEventListener("pointerdown", event => event.stopPropagation());
  panel.addEventListener("wheel", event => event.stopPropagation());
  toggle.addEventListener("click", () => {
    collapsed = !collapsed;
    try { localStorage.setItem(key, collapsed ? "collapsed" : "expanded"); } catch {}
    render();
    if (!collapsed) canvas.focus({ preventScroll: true });
  });
  canvas.addEventListener("pointerdown", event => {
    if (event.button !== 0 || !active || !projection) return;
    event.preventDefault();
    if (typeof finishTextEditing === "function") finishTextEditing();
    render();
    const view = viewBox(active), point = pointFor(event, projection);
    const within = point.x >= view.x && point.x <= view.x + view.w && point.y >= view.y && point.y <= view.y + view.h;
    drag = { id: event.pointerId, board: active, projection: { ...projection }, camera: { ...active.camera },
      start: { x: event.clientX, y: event.clientY }, within, moved: false };
    canvas.setPointerCapture(event.pointerId);
    canvas.focus({ preventScroll: true });
    if (!within) centerAt(point, active);
  });
  document.addEventListener("pointermove", event => {
    if (event.pointerId !== drag?.id || active !== drag.board) return;
    const dx = event.clientX - drag.start.x, dy = event.clientY - drag.start.y;
    if (Math.hypot(dx, dy) < 2 && !drag.moved) return;
    drag.moved = true;
    if (drag.within) {
      active.camera.x = drag.camera.x - dx / drag.projection.scale * active.camera.scale;
      active.camera.y = drag.camera.y - dy / drag.projection.scale * active.camera.scale;
      applyCamera(true); render();
    } else centerAt(pointFor(event, drag.projection), active);
  });
  function finish(event, cancel = false) {
    if (event.pointerId !== drag?.id) return;
    const previous = drag;
    if (active === previous.board) {
      if (cancel) { active.camera = previous.camera; applyCamera(true); }
      else if (previous.within && !previous.moved) centerAt(pointFor(event, previous.projection), active);
    }
    drag = null;
    render();
  }
  document.addEventListener("pointerup", event => finish(event));
  document.addEventListener("pointercancel", event => finish(event, true));
  canvas.addEventListener("keydown", event => {
    const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direction = directions[event.key];
    if (!direction || !active) return;
    event.preventDefault(); event.stopPropagation();
    if (typeof finishTextEditing === "function") finishTextEditing();
    const view = viewBox(active), distance = Math.max(32, Math.min(view.w, view.h) * (event.shiftKey ? .5 : .12));
    centerAt({ x: view.x + view.w / 2 + direction[0] * distance, y: view.y + view.h / 2 + direction[1] * distance }, active);
  });
  new ResizeObserver(() => render()).observe(canvas);
  window.CanvasMap = { render, scheduleRender };
})();
