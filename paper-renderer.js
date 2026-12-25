"use strict";

(() => {
  const profiles = [
    { color: "#faf7f0", texture: "plain", marks: "paper" },
    { color: "#f9f6ec", texture: "ruled", marks: "paper" },
    { color: "#f7f8f4", texture: "grid", marks: "paper" },
    { color: "#f1f6e9", texture: "dots", marks: "green" },
    { color: "#faf7ef", texture: "fiber", marks: "paper" },
    { color: "#f2e5cf", texture: "plain", marks: "paper" },
    { color: "#f4f5f0", texture: "fiber", marks: "paper" },
  ];
  const canvasStates = new WeakMap();
  const contours = new WeakMap();
  const coverIndices = new WeakMap();
  const isMobileTouch = typeof navigator !== "undefined" && (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent || "") || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
  const maxEdge = isMobileTouch ? 2048 : 8192;
  const maxArea = isMobileTouch ? 2500000 : 16000000;
  const textures = ["plain", "ruled", "grid", "dots", "fiber"];
  const marks = ["paper", "white", "green", "gray"];
  function defaultAppearance(index = 0) { return { ...(profiles[index] || profiles[0]), highlight: "#000000", paperOpacity: 1, noteFollowCanvas: true, noteColor: null }; }
  function normalizeAppearance(index = 0, value) {
    const fallback = defaultAppearance(index);
    const color = /^#[\da-f]{6}$/i.test(value?.color || "") ? value.color.toLowerCase() : fallback.color;
    const noteFollowCanvas = value?.noteFollowCanvas !== false;
    const noteColor = /^#[\da-f]{6}$/i.test(value?.noteColor || "") ? value.noteColor.toLowerCase() : null;
    return {
      color,
      texture: textures.includes(value?.texture) ? value.texture : fallback.texture,
      marks: marks.includes(value?.marks) ? value.marks : fallback.marks,
      highlight: /^#[\da-f]{6}$/i.test(value?.highlight || "") ? value.highlight.toLowerCase() : fallback.highlight,
      paperOpacity: typeof value?.paperOpacity === "number" && Number.isFinite(value.paperOpacity) ? Math.max(0, Math.min(1, value.paperOpacity)) : fallback.paperOpacity,
      noteFollowCanvas,
      noteColor,
    };
  }
  function resolveNoteAppearance(index = 0, value, noteColorOverride = null) {
    const norm = normalizeAppearance(index, value);
    const perNote = /^#[\da-f]{6}$/i.test(noteColorOverride || "") ? noteColorOverride.toLowerCase() : null;
    const effectiveColor = perNote || (!norm.noteFollowCanvas && norm.noteColor ? norm.noteColor : norm.color);
    return { ...norm, color: effectiveColor };
  }
  function markColor(appearance) {
    if (appearance.marks === "white") return "#ffffff";
    if (appearance.marks === "green") return "#8aab73";
    if (appearance.marks === "gray") return "#929b8d";
    const channels = appearance.color.match(/[\da-f]{2}/gi).map(value => Math.round(parseInt(value, 16) * .79));
    return "#" + channels.map(value => value.toString(16).padStart(2, "0")).join("");
  }
  const appearanceKey = appearance => `${appearance.color}:${appearance.texture}:${appearance.marks}:${appearance.highlight}:${appearance.paperOpacity}:${appearance.noteFollowCanvas !== false}:${appearance.noteColor || ""}`;
  function hash(x, y, seed = 0) {
    let value = Math.imul(x ^ seed, 374761393) + Math.imul(y, 668265263);
    value = Math.imul(value ^ value >>> 13, 1274126177);
    return ((value ^ value >>> 16) >>> 0) / 4294967296;
  }
  function stringSeed(value) {
    let result = 2166136261;
    for (const character of String(value)) result = Math.imul(result ^ character.charCodeAt(0), 16777619);
    return result >>> 0;
  }
  function paint(ctx, appearance, box, density) {
    ctx.fillStyle = appearance.color;
    ctx.fillRect(box.x, box.y, box.w, box.h);
    const spacing = 28;
    const lines = appearance.texture === "ruled" || appearance.texture === "grid";
    const dots = appearance.texture === "dots";
    ctx.save();
    ctx.globalAlpha = (appearance.marks === "white" ? .95 : .58) * Math.min(1, (dots ? 24 : 28) * density / 6);
    if (lines && ctx.globalAlpha > 0.02) {
      const step = spacing * Math.max(1, Math.ceil(4 / Math.max(0.01, spacing * density)));
      ctx.beginPath();
      for (let y = Math.ceil(box.y / step) * step; y <= box.y + box.h; y += step) { ctx.moveTo(box.x, y); ctx.lineTo(box.x + box.w, y); }
      if (appearance.texture === "grid") for (let x = Math.ceil(box.x / step) * step; x <= box.x + box.w; x += step) { ctx.moveTo(x, box.y); ctx.lineTo(x, box.y + box.h); }
      ctx.strokeStyle = markColor(appearance);
      ctx.lineWidth = .65; ctx.stroke();
    }
    if (dots && ctx.globalAlpha > 0.02) {
      const dotStep = 24 * Math.max(1, Math.ceil(5 / Math.max(0.01, 24 * density)));
      const r = .75;
      ctx.fillStyle = markColor(appearance);
      ctx.beginPath();
      for (let y = Math.ceil(box.y / dotStep) * dotStep; y <= box.y + box.h; y += dotStep) {
        for (let x = Math.ceil(box.x / dotStep) * dotStep; x <= box.x + box.w; x += dotStep) {
          ctx.rect(x - r, y - r, r * 2, r * 2);
        }
      }
      ctx.fill();
    }
    ctx.restore();
    if (appearance.texture !== "fiber" || density < 0.12) return;
    const step = 24 * Math.max(1, Math.ceil(.6 / Math.max(0.01, density)));
    ctx.lineWidth = .22;
    ctx.strokeStyle = "rgba(255,255,255,.28)";
    ctx.beginPath();
    for (let row = Math.floor(box.y / step); row <= Math.ceil((box.y + box.h) / step); row++) {
      for (let column = Math.floor(box.x / step); column <= Math.ceil((box.x + box.w) / step); column++) {
        const chance = hash(column, row, 771);
        if (chance > .08) continue;
        const x = (column + hash(column, row, 62)) * step;
        const y = (row + hash(column, row, 93)) * step;
        const angle = hash(column, row, 212) * Math.PI * 2;
        const length = 1 + hash(column, row, 363) * 2;
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + Math.cos(angle + .6) * length / 2, y + Math.sin(angle + .6) * length / 2, x + Math.cos(angle) * length, y + Math.sin(angle) * length);
      }
    }
    ctx.stroke();
  }
  function canvasFor(node, className) {
    let canvas = node.querySelector(`:scope > .${className}`);
    if (!canvas) {
      canvas = document.createElement("canvas"); canvas.className = className;
      canvas.setAttribute("aria-hidden", "true");
      node.prepend(canvas);
    }
    return canvas;
  }
  function resize(canvas, width, height, density, clear = false) {
    const targetW = Math.max(1, Math.ceil(width * density));
    const targetH = Math.max(1, Math.ceil(height * density));
    let resized = false;
    if (canvas.width !== targetW) { canvas.width = targetW; resized = true; }
    if (canvas.height !== targetH) { canvas.height = targetH; resized = true; }
    const cssW = `${width}px`, cssH = `${height}px`;
    if (canvas.style.width !== cssW) canvas.style.width = cssW;
    if (canvas.style.height !== cssH) canvas.style.height = cssH;
    const ctx = canvas.getContext("2d");
    if (clear && !resized) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, targetW, targetH);
    }
    return ctx;
  }
  function renderViewport(viewport, { paper = 0, camera = { x: 0, y: 0, scale: 1 }, appearance } = {}) {
    if (!viewport.clientWidth || !viewport.clientHeight) return;
    const canvas = canvasFor(viewport, "viewport-paper-canvas");
    const width = viewport.clientWidth, height = viewport.clientHeight;
    const rawDpr = window.devicePixelRatio || 1;
    const dpr = isMobileTouch ? Math.min(2, rawDpr) : rawDpr;
    const scale = camera.scale || 1;
    appearance = normalizeAppearance(paper, appearance);
    const key = `${paper}:${appearance.color}:${appearance.texture}:${appearance.marks}:${width}:${height}:${dpr}:${camera.x}:${camera.y}:${scale}`;
    if (canvasStates.get(canvas) === key) return;
    const appKey = `${paper}:${appearanceKey(appearance)}`;
    if (viewport._paperAppKey !== appKey) {
      apply(viewport, paper, appearance);
      viewport._paperAppKey = appKey;
    }
    const ctx = resize(canvas, width, height, dpr);
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * camera.x, dpr * camera.y);
    paint(ctx, appearance, { x: -camera.x / scale, y: -camera.y / scale, w: width / scale, h: height / scale }, dpr * scale);
    const metaKey = `${appKey}:${scale}:${dpr}`;
    if (canvas._paperMetaKey !== metaKey) {
      canvas.dataset.paper = paper; canvas.dataset.worldScale = scale; canvas.dataset.resolution = dpr;
      canvas.dataset.texture = appearance.texture; canvas.dataset.color = appearance.color; canvas.dataset.marks = appearance.marks;
      canvas._paperMetaKey = metaKey;
    }
    viewport._paperCamera = { ...camera };
    canvasStates.set(canvas, key);
  }
  function edgeNoise(distance, seed) {
    const noise = (step, salt) => {
      const cell = Math.floor(distance / step), fraction = distance / step - cell;
      const fade = fraction * fraction * (3 - 2 * fraction);
      return ((1 - fade) * hash(cell, salt, seed) + fade * hash(cell + 1, salt, seed) - .5) * 2;
    };
    return noise(57, 93) * 3.4 + noise(16, 67) * 2.4 + noise(4.5, 41) * 1.2 + noise(1.5, 29) * .55;
  }
  function localOffset(node, article) {
    let x = 0, y = 0;
    for (let current = node; current && current !== article; current = current.offsetParent) { x += current.offsetLeft; y += current.offsetTop; }
    return {x,y};
  }
  function contentBoxes(article) {
    if (article.classList.contains("editing-paper")) return [];
    const boxes = [];
    for (const node of article.querySelectorAll(".paper-title,.paper-text")) {
      if (!node.textContent.trim()) continue;
      const style = getComputedStyle(node), offset = localOffset(node,article);
      const mirror = document.createElement("div");
      Object.assign(mirror.style,{position:"fixed",left:"-100000px",top:"0",visibility:"hidden",width:style.width,
        fontFamily:style.fontFamily,fontSize:style.fontSize,fontWeight:style.fontWeight,fontStyle:style.fontStyle,lineHeight:style.lineHeight,
        letterSpacing:style.letterSpacing,textAlign:style.textAlign,textJustify:style.textJustify,textAlignLast:style.textAlignLast,
        textIndent:style.textIndent,whiteSpace:style.whiteSpace,overflowWrap:style.overflowWrap,wordBreak:style.wordBreak,lineBreak:style.lineBreak});
      const rawStr = String(node.dataset.rawText ?? node.textContent);
      if (node.classList.contains("paper-text")) {
        for (const line of rawStr.split("\n")) {
          const p = document.createElement("p");
          Object.assign(p.style, { margin: "0", textIndent: "0", whiteSpace: "pre-wrap", textAlign: style.textAlign, textJustify: style.textJustify, textAlignLast: style.textAlignLast });
          p.textContent = line || "\u00a0";
          mirror.append(p);
        }
      } else {
        mirror.append(document.createTextNode(rawStr));
      }
      document.body.append(mirror);
      const origin = mirror.getBoundingClientRect(), range = document.createRange(); range.selectNodeContents(mirror);
      for (const rect of range.getClientRects()) if (rect.width > .5 && rect.height > 0) boxes.push({x:offset.x+rect.x-origin.x,y:offset.y+rect.y-origin.y,w:rect.width,h:rect.height});
      mirror.remove();
    }
    for (const ink of article.querySelectorAll(".raw-ink")) {
      const offset = localOffset(ink.parentElement,article), style = getComputedStyle(ink);
      boxes.push({x:offset.x+parseFloat(style.left),y:offset.y+parseFloat(style.top),w:parseFloat(style.width),h:parseFloat(style.height),ink:true});
    }
    return boxes.filter(box=>[box.x,box.y,box.w,box.h].every(Number.isFinite));
  }
  function contourFor(article,width,height,id) {
    const key = `${id}:${width}:${height}:${article.classList.contains("editing-paper")}:${article.textContent}:${Array.from(article.querySelectorAll(".paper-title,.paper-text"),node=>node.getAttribute("style")).join("|")}`;
    if (contours.get(article)?.key === key) return contours.get(article);
    const seed = stringSeed(id), points = [], ink = [...article.querySelectorAll(".raw-ink")];
    const isInk = ink.length && !article.classList.contains("editing-paper");
    const measured = isInk ? contentBoxes(article) : [];
    let boundary = [{x:0,y:0},{x:width,y:0},{x:width,y:height},{x:0,y:height}];
    if (isInk) {
      const region = [];
      const expand = (x,y) => {
        for(const [dx,dy] of [[-34,-24],[-24,-34],[24,-34],[34,-24],[34,24],[24,34],[-24,34],[-34,24]]) region.push({x:Math.max(-12,Math.min(width+12,x+dx)),y:Math.max(-12,Math.min(height+12,y+dy))});
      };
      for(const box of measured.filter(box=>!box.ink)) for(const [x,y] of [[box.x,box.y],[box.x+box.w,box.y],[box.x+box.w,box.y+box.h],[box.x,box.y+box.h]]) expand(x,y);
      for(const node of ink) {
        const offset=localOffset(node.parentElement,article),style=getComputedStyle(node),path=node.querySelector("path"),length=path.getTotalLength(),count=Math.max(1,Math.min(1200,Math.ceil(length/10)));
        for(let i=0;i<=count;i++) { const p=path.getPointAtLength(length*i/count); expand(offset.x+parseFloat(style.left)+p.x,offset.y+parseFloat(style.top)+p.y); }
      }
      const sorted=region.sort((a,b)=>a.x-b.x||a.y-b.y),cross=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
      const half = list => {const hull=[];for(const point of list){while(hull.length>=2&&cross(hull.at(-2),hull.at(-1),point)<=0)hull.pop();hull.push(point);}return hull.slice(0,-1);};
      boundary=[...half(sorted),...half([...sorted].reverse())];
    }
    for(let side=0;side<boundary.length;side++) {
      const a=boundary[side],b=boundary[(side+1)%boundary.length],length=Math.hypot(b.x-a.x,b.y-a.y),nx=(b.y-a.y)/length,ny=-(b.x-a.x)/length,count=Math.max(2,Math.ceil(length/1.8));
      for(let i=0;i<count;i++) {
        const t=i/count,distance=length*t,envelope=Math.min(1,distance/8,(length-distance)/8);
        const shift=(edgeNoise(distance,seed+side*211)*(isInk?1.4:1)+(isInk?Math.sin(distance/39+side)*2:0))*envelope;
        points.push({x:a.x+(b.x-a.x)*t+nx*shift,y:a.y+(b.y-a.y)*t+ny*shift,nx,ny});
      }
    }
    const contour={key,points,path:pathFor(points),boxes:measured,kind:isInk?"ink-region":"rectangle"}; contours.set(article,contour); return contour;
  }
  function pathFor(points) {
    const path = new Path2D(); path.moveTo(points[0].x, points[0].y);
    for (const point of points) path.lineTo(point.x, point.y);
    path.closePath(); return path;
  }
  function outlineFor(article) {
    const contour = contourFor(article,article.offsetWidth,article.offsetHeight,article.dataset.note || "paper");
    article._paperOutline = contour.points; return contour.points;
  }
  function renderNote(article, { paper = 0, id = "paper", x = 0, y = 0, width, height, scale = 1, appearance, noteColor = null, densityCap = 0 } = {}) {
    width ||= article.offsetWidth; height ||= article.offsetHeight;
    if (!width || !height) return;
    appearance = resolveNoteAppearance(paper, appearance, noteColor || article.dataset?.noteColor || null);
    article.classList.add("procedural-note");
    const canvas = canvasFor(article, "note-paper-canvas");
    const rawDpr = window.devicePixelRatio || 1;
    // On iOS/mobile Safari, WebKit kills the tab when total canvas backing memory exceeds ~256MB.
    // Scale note canvas density with actual on-screen zoom instead of holding full 3x Retina while zoomed out.
    let density = isMobileTouch
      ? Math.max(0.25, Math.min(2, Math.min(2, rawDpr) * Math.max(0.25, scale)))
      : Math.min(3.5, Math.max(rawDpr, rawDpr * scale));
    if (densityCap > 0) density = Math.min(density, Math.max(0.2, densityCap));
    const padding = 38;
    let box = { x: -padding, y: -padding, w: width + padding * 2, h: height + padding * 2 };
    let cropped = false;
    if (box.w * density > maxEdge || box.h * density > maxEdge || box.w * box.h * density ** 2 > maxArea) {
      const viewport = article.closest(".canvas-viewport");
      const camera = viewport?._paperCamera;
      if (viewport && camera) {
        cropped = true;
        const margin = 160 + Math.max(width, height) * .05;
        const left = Math.max(-padding, -camera.x / scale - x - margin);
        const top = Math.max(-padding, -camera.y / scale - y - margin);
        const right = Math.min(width + padding, (viewport.clientWidth - camera.x) / scale - x + margin);
        const bottom = Math.min(height + padding, (viewport.clientHeight - camera.y) / scale - y + margin);
        if (right <= left || bottom <= top) {
          if (canvas.width !== 0) canvas.width = 0;
          if (canvas.height !== 0) canvas.height = 0;
          canvasStates.delete(canvas);
          article._paperCropped = true;
          return;
        }
        box = { x: left, y: top, w: right - left, h: bottom - top };
      }
    }
    article._paperCropped = cropped;
    // shortcut: a fragment larger than 8192px or 16MP outside the editor is sampled; editor fragments are cropped to the visible world region.
    const actualDensity = Math.min(density, maxEdge / box.w, maxEdge / box.h, Math.sqrt(maxArea / (box.w * box.h)));
    const highlighted = article.classList.contains("paper-selected") || article.classList.contains("link-target") || article.classList.contains("editing-paper");
    const contour = contourFor(article,width,height,id); article._paperOutline = contour.points; article._paperContentBoxes = contour.boxes;
    const key = `${paper}:${appearanceKey(appearance)}:${contour.key}:${actualDensity}:${box.x}:${box.y}:${box.w}:${box.h}:${highlighted}`;
    if (canvasStates.get(canvas) === key) return;
    const ctx = resize(canvas, box.w, box.h, actualDensity, true);
    const leftPx = `${box.x}px`, topPx = `${box.y}px`;
    if (canvas.style.left !== leftPx) canvas.style.left = leftPx;
    if (canvas.style.top !== topPx) canvas.style.top = topPx;
    ctx.setTransform(actualDensity, 0, 0, actualDensity, -box.x * actualDensity, -box.y * actualDensity);
    const path = contour.path || (contour.path = pathFor(contour.points));
    const shadowScale = Math.min(actualDensity, 1.5);
    ctx.save(); ctx.shadowColor = "rgba(49,59,44,.225)";
    ctx.shadowOffsetY = 8 * shadowScale; ctx.shadowBlur = Math.min(20, 14 * shadowScale);
    ctx.fillStyle = appearance.color; ctx.fill(path); ctx.restore();
    ctx.save(); ctx.shadowColor = "rgba(49,59,44,.195)";
    ctx.shadowOffsetY = 2 * shadowScale; ctx.shadowBlur = Math.min(6, 3 * shadowScale);
    ctx.fillStyle = appearance.color; ctx.fill(path); ctx.restore();
    ctx.save(); ctx.clip(path);
    paint(ctx, appearance, box, actualDensity);
    ctx.restore();
    ctx.strokeStyle = "rgba(255,255,250,.68)"; ctx.lineWidth = .85; ctx.stroke(path);
    if (appearance.paperOpacity < 1) {
      // Fade the finished paper once; text is separate and selection is drawn afterwards.
      ctx.save(); ctx.setTransform(1,0,0,1,0,0); ctx.globalCompositeOperation = "destination-in";
      ctx.globalAlpha = appearance.paperOpacity; ctx.fillStyle = "#000"; ctx.fillRect(0,0,canvas.width,canvas.height); ctx.restore();
      if (appearance.paperOpacity > 0) {
        // Keep underlying patterns out while fading the paper's own texture and shadow.
        ctx.save(); ctx.globalCompositeOperation = "destination-over"; ctx.fillStyle = appearance.color; ctx.fill(path); ctx.restore();
      }
    }
    if (highlighted) {
      ctx.save(); ctx.strokeStyle = appearance.highlight + "d9"; ctx.lineWidth = Math.min(28, 1.35 / Math.max(0.04, scale));
      ctx.shadowColor = appearance.highlight + "38"; ctx.shadowBlur = Math.min(8, 3.5 * shadowScale / Math.max(0.5, scale)); ctx.stroke(path); ctx.restore();
    }
    const noteMetaKey = `${paper}:${appearanceKey(appearance)}:${contour.kind}:${scale}:${actualDensity}:${highlighted}`;
    if (canvas._noteMetaKey !== noteMetaKey) {
      canvas.dataset.highlighted = String(highlighted);
      canvas.dataset.highlightColor = appearance.highlight; canvas.dataset.contour = contour.kind;
      canvas.dataset.paperOpacity = appearance.paperOpacity;
      canvas.dataset.paper = paper; canvas.dataset.worldScale = scale; canvas.dataset.resolution = actualDensity;
      canvas.dataset.texture = appearance.texture; canvas.dataset.color = appearance.color; canvas.dataset.marks = appearance.marks;
      canvas.dataset.gridSpacing = appearance.texture === "dots" ? 24 : ["grid", "ruled"].includes(appearance.texture) ? 28 : 0;
      canvas._noteMetaKey = noteMetaKey;
    }
    canvasStates.set(canvas, key);
  }
  function renderCover(node, paper, appearance) {
    if (!node.isConnected) { coverObserver.unobserve(node); return; }
    if (!node.clientWidth) return;
    if (document.getElementById("home")?.classList.contains("board-iris-exit")) return;
    appearance = normalizeAppearance(paper, appearance);
    renderViewport(node, { paper, appearance, camera: { x: 0, y: 0, scale: 1 } });
    const fragment = node.querySelector(".cover-paper");
    if (fragment) renderNote(fragment, { paper, appearance, id: `cover-${paper}`, scale: 1 });
  }
  const coverObserver = new ResizeObserver(entries => {
    for (const { target } of entries) { const settings = coverIndices.get(target); if (settings) renderCover(target, settings.paper, settings.appearance); }
  });
  function apply(node, index = 0, appearance) {
    index = Math.max(0, Math.min(profiles.length - 1, Number(index) || 0));
    appearance = normalizeAppearance(index, appearance);
    node.classList.add("procedural-paper");
    node.style.setProperty("--paper-image", "none");
    node.style.setProperty("--paper-card", "none");
    node.style.setProperty("--paper-color", appearance.color);
    node.style.setProperty("--paper-mark", markColor(appearance));
    node.dataset.texture = appearance.texture;
    node.dataset.color = appearance.color;
    node.dataset.marks = appearance.marks;
    if (node.matches(".cover")) {
      const previous = coverIndices.get(node);
      coverIndices.set(node, { paper: index, appearance }); coverObserver.observe(node);
      if (!previous || previous.paper !== index || appearanceKey(previous.appearance) !== appearanceKey(appearance)) requestAnimationFrame(() => renderCover(node, index, appearance));
    }
  }
  function releaseNote(article) {
    const canvas = article?.querySelector?.(":scope > canvas.note-paper-canvas");
    if (!canvas) return false;
    if (canvas.width > 0 || canvas.height > 0) {
      canvas.width = 0;
      canvas.height = 0;
      canvasStates.delete(canvas);
      return true;
    }
    return false;
  }
  function unobserveCovers(container) {
    if (!container) return;
    for (const node of container.querySelectorAll(".cover")) {
      coverObserver.unobserve(node);
      coverIndices.delete(node);
    }
  }
  window.PaperSurface = { apply, renderViewport, renderNote, releaseNote, renderCover, unobserveCovers, defaultAppearance, normalizeAppearance, resolveNoteAppearance, markColor, outlineFor, paint };
})();
