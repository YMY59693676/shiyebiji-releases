"use strict";

/* ImageRefs: Unified torn-edge paper-note images (transparent PNG), asset images, noun hyperlinks & edge-aware popover */
window.ImageRefs = (() => {
  let popoverEl = null;
  let activeAnchor = null;
  let popoverPinned = false;
  let hoverOpenTimer = 0;
  let hoverCloseTimer = 0;
  let fileDragDepth = 0;

  function readFileAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.readAsDataURL(file);
    });
  }

  function loadImageElement(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("无法解析该图片"));
      img.src = src;
    });
  }

  function canvasHasTransparency(ctx, w, h) {
    try {
      const stepX = Math.max(1, Math.floor(w / Math.min(w, 128)));
      const stepY = Math.max(1, Math.floor(h / Math.min(h, 128)));
      const data = ctx.getImageData(0, 0, w, h).data;
      for (let y = 0; y < h; y += stepY) {
        for (let x = 0; x < w; x += stepX) {
          if (data[(y * w + x) * 4 + 3] < 250) return true;
        }
      }
    } catch {}
    return false;
  }

  async function processImageFile(file, maxSide = 1200) {
    if (!file || !(file.type || "").startsWith("image/")) {
      throw new Error("请选择 PNG、WebP、JPG 或 GIF 图片文件");
    }
    const rawDataUrl = await readFileAsDataURL(file);
    const img = await loadImageElement(rawDataUrl);
    const nw = Math.max(1, img.naturalWidth || img.width || 200);
    const nh = Math.max(1, img.naturalHeight || img.height || 200);
    const isSvg = /image\/svg\+xml/i.test(file.type || "") || /^data:image\/svg\+xml/i.test(rawDataUrl);
    const isAlphaFormat = !isSvg && (/image\/(png|webp|gif)/i.test(file.type || "") || /^data:image\/(png|webp|gif)/i.test(rawDataUrl));

    if (isAlphaFormat && nw <= maxSide && nh <= maxSide && rawDataUrl.length <= 480000) {
      return { src: rawDataUrl, naturalWidth: nw, naturalHeight: nh };
    }

    const scale = Math.min(1, maxSide / Math.max(nw, nh));
    const tw = Math.max(1, Math.round(nw * scale));
    const th = Math.max(1, Math.round(nh * scale));
    const canvas = document.createElement("canvas");
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, tw, th);
    ctx.drawImage(img, 0, 0, tw, th);

    const preserveAlpha = isSvg || isAlphaFormat || canvasHasTransparency(ctx, tw, th);
    const outSrc = preserveAlpha
      ? canvas.toDataURL("image/png")
      : canvas.toDataURL("image/jpeg", 0.88);
    return { src: outSrc, naturalWidth: nw, naturalHeight: nh };
  }

  // Reusable transparent-PNG-friendly uploader control for Asset / Entity dialogs
  function buildImageUploadControl(initialSrc = "", onChange = () => {}, labelText = "配图（支持透明 PNG）") {
    let currentSrc = String(initialSrc || "");
    const field = make("div", "img-upload-field");
    const label = make("span", "", labelText);
    const box = make("div", "img-upload-box");
    const preview = make("div", "img-upload-preview");
    const controls = make("div", "img-upload-controls");

    const fileInput = make("input");
    fileInput.type = "file";
    fileInput.accept = "image/png,image/webp,image/jpeg,image/gif,image/*";
    fileInput.hidden = true;

    const pickBtn = button(currentSrc ? "更换图片" : "上传图片", () => fileInput.click());
    const clearBtn = button("移除图片", () => {
      currentSrc = "";
      renderPreview();
      onChange("");
    });
    const note = make("p", "img-upload-note", "支持透明 PNG，悬停或点击正文对应名词时将直接弹出此图。");

    function renderPreview() {
      preview.replaceChildren();
      if (currentSrc) {
        const im = make("img");
        if (window.MediaStore?.isRef?.(currentSrc)) im.dataset.mediaRef = currentSrc;
        im.src = window.MediaStore ? window.MediaStore.renderableSrc(currentSrc) : currentSrc;
        im.alt = "已选配图预览";
        preview.append(im);
        pickBtn.textContent = "更换图片";
        clearBtn.hidden = false;
      } else {
        preview.append(make("span", "img-upload-empty", "暂无\n配图"));
        pickBtn.textContent = "上传图片";
        clearBtn.hidden = true;
      }
    }

    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      fileInput.value = "";
      if (!file) return;
      try {
        const res = await processImageFile(file, 960);
        currentSrc = res.src;
        renderPreview();
        onChange(currentSrc);
      } catch (err) {
        if (typeof showToast === "function") showToast(err.message || "图片上传失败", "error");
      }
    });

    renderPreview();
    controls.append(pickBtn, clearBtn, note, fileInput);
    box.append(preview, controls);
    field.append(label, box);
    return {
      element: field,
      getValue: () => currentSrc,
      setValue: (v) => { currentSrc = String(v || ""); renderPreview(); },
    };
  }

  // Collect all paper-note image references active on the CURRENT board (Option A), cached per board image signature
  let refCacheKey = "";
  let refCacheBoard = null;
  let refCacheUpdated = -1;
  let refCacheLen = -1;
  let refCacheAll = null;
  function boardImageSignature(board) {
    let sig = `${board.id || ""}:${board.notes?.length || 0}`;
    for (const note of board.notes || []) {
      if (!note?.image) continue;
      sig += `|${note.id}:${note.paperTitle || ""}:${note.linkTerms || ""}:${note.entityKind || ""}:${note.image.length}`;
    }
    return sig;
  }
  function collectBoardImageRefs(board = active, excludeNoteId = null) {
    if (!board) return { terms: [], map: new Map(), regex: null };
    const bUpdated = Number(board.updated) || 0;
    const bLen = board.notes?.length || 0;
    if (refCacheBoard !== board || refCacheUpdated !== bUpdated || refCacheLen !== bLen || !refCacheAll) {
      const sig = boardImageSignature(board);
      refCacheUpdated = bUpdated;
      refCacheLen = bLen;
      if (refCacheBoard !== board || refCacheKey !== sig || !refCacheAll) {
        const entries = [];
        for (const note of board.notes || []) {
          if (!note?.image) continue;
          const rawTerms = typeof entityTermsFor === "function" ? entityTermsFor(note) : [];
          const fallbackTitle = String(note.paperTitle || "").trim();
          const terms = rawTerms.length ? rawTerms : (fallbackTitle ? [fallbackTitle] : []);
          if (!terms.length) continue;
          const kindLabel = typeof normalizeEntityKind === "function" && normalizeEntityKind(note.entityKind)
            ? entityKinds[note.entityKind].label
            : "图片纸片";
          const snippet = typeof paperText === "function" ? paperText(note).replace(/\s+/g, " ").trim().slice(0, 44) : "";
          entries.push({ note, terms, fallbackTitle, kindLabel, snippet });
        }
        refCacheBoard = board;
        refCacheKey = sig;
        refCacheAll = { entries, byExclude: new Map() };
      }
    }
    const exKey = excludeNoteId || "";
    if (refCacheAll.byExclude.has(exKey)) return refCacheAll.byExclude.get(exKey);
    const map = new Map();
    for (const { note, terms, fallbackTitle, kindLabel, snippet } of refCacheAll.entries) {
      if (note.id === excludeNoteId) continue;
      for (const term of terms) {
        if (!term || map.has(term)) continue;
        map.set(term, {
          key: `note:${note.id}`,
          term,
          src: note.image,
          title: fallbackTitle || term,
          subtitle: snippet ? `${kindLabel} · ${snippet}` : kindLabel,
          sourceId: note.id,
        });
      }
    }
    const terms = [...map.keys()].sort((a, b) => b.length - a.length);
    const regex = terms.length ? new RegExp(terms.map(escapeRegExp).join("|"), "g") : null;
    const result = { terms, map, regex };
    refCacheAll.byExclude.set(exKey, result);
    return result;
  }

  // Render a single text line combining image-ref hyperlinks AND optional entity highlight marks
  function appendLineWithImageRefs(p, line, highlightRegex, highlightKind, noteId) {
    const refs = collectBoardImageRefs(active, noteId);
    const hasRefs = !!refs.regex;
    const hasHl = !!highlightRegex;
    if (!hasRefs && !hasHl) {
      p.textContent = line;
      return;
    }

    const refRanges = [];
    if (hasRefs) {
      refs.regex.lastIndex = 0;
      let m;
      while ((m = refs.regex.exec(line)) !== null) {
        if (!m[0].length) break;
        refRanges.push({ start: m.index, end: m.index + m[0].length, term: m[0], ref: refs.map.get(m[0]) });
      }
    }
    const hlRanges = [];
    if (hasHl) {
      highlightRegex.lastIndex = 0;
      let m;
      while ((m = highlightRegex.exec(line)) !== null) {
        if (!m[0].length) break;
        hlRanges.push({ start: m.index, end: m.index + m[0].length });
      }
    }

    const cuts = new Set([0, line.length]);
    for (const r of refRanges) { cuts.add(r.start); cuts.add(r.end); }
    for (const h of hlRanges) { cuts.add(h.start); cuts.add(h.end); }
    const points = [...cuts].sort((a, b) => a - b);

    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i], b = points[i + 1];
      if (a >= b) continue;
      const slice = line.slice(a, b);
      const refHit = refRanges.find(r => a >= r.start && b <= r.end);
      const hlHit = hlRanges.some(h => a >= h.start && b <= h.end);
      if (refHit && hlHit) {
        const el = make("mark", "entity-highlight img-ref-link", slice);
        el.dataset.entityKind = highlightKind;
        el.dataset.refTerm = refHit.term;
        el.dataset.refKey = refHit.ref.key;
        el.setAttribute("role", "button");
        el.tabIndex = 0;
        p.append(el);
      } else if (refHit) {
        const el = make("span", "img-ref-link", slice);
        el.dataset.refTerm = refHit.term;
        el.dataset.refKey = refHit.ref.key;
        el.setAttribute("role", "button");
        el.tabIndex = 0;
        p.append(el);
      } else if (hlHit) {
        const el = make("mark", "entity-highlight", slice);
        el.dataset.entityKind = highlightKind;
        p.append(el);
      } else {
        p.append(document.createTextNode(slice));
      }
    }
  }

  // --- Edge-aware Popover anchored to noun hyperlink ---
  function ensurePopover() {
    if (popoverEl?.isConnected) return popoverEl;
    popoverEl = make("div", "img-ref-popover");
    popoverEl.id = "img-ref-popover";
    popoverEl.setAttribute("role", "dialog");
    popoverEl.setAttribute("aria-label", "图片引用预览");
    popoverEl.hidden = true;

    const arrow = make("span", "img-ref-arrow");
    arrow.setAttribute("aria-hidden", "true");
    const stage = make("div", "img-ref-stage");
    const img = make("img");
    img.alt = "引用图片";
    stage.append(img);

    const footer = make("div", "img-ref-footer");
    const titleBox = make("div", "img-ref-title-box");
    titleBox.append(make("span", "img-ref-title"), make("span", "img-ref-sub"));
    const actions = make("div", "img-ref-actions");
    footer.append(titleBox, actions);

    popoverEl.append(arrow, stage, footer);
    popoverEl.addEventListener("pointerenter", () => clearTimeout(hoverCloseTimer));
    popoverEl.addEventListener("pointerleave", () => {
      if (!popoverPinned) scheduleClosePopover(200);
    });
    popoverEl.addEventListener("pointerdown", e => e.stopPropagation());
    document.body.append(popoverEl);
    return popoverEl;
  }

  function positionPopover(anchorEl) {
    if (!popoverEl || popoverEl.hidden || !anchorEl?.isConnected) return;
    const rect = anchorEl.getBoundingClientRect();
    const vv = window.visualViewport;
    const vw = vv ? vv.width : window.innerWidth;
    const vh = vv ? vv.height : window.innerHeight;
    const offX = vv ? vv.offsetLeft : 0;
    const offY = vv ? vv.offsetTop : 0;

    const topSafe = offY + 68;
    const bottomSafe = offY + vh - 16;
    const leftSafe = offX + 12;
    const rightSafe = offX + vw - 12;

    const popW = popoverEl.offsetWidth || 240;
    const popH = popoverEl.offsetHeight || 200;
    const gap = 11;

    const spaceAbove = rect.top - topSafe;
    const spaceBelow = bottomSafe - rect.bottom;

    let placement = "top";
    if (spaceAbove >= popH + gap) {
      placement = "top";
    } else if (spaceBelow >= popH + gap) {
      placement = "bottom";
    } else {
      placement = spaceBelow >= spaceAbove ? "bottom" : "top";
    }

    let top = placement === "top"
      ? rect.top - popH - gap
      : rect.bottom + gap;
    top = clamp(top, offY + 10, Math.max(offY + 10, bottomSafe - popH));

    const anchorCenterX = rect.left + rect.width / 2;
    const left = clamp(anchorCenterX - popW / 2, leftSafe, Math.max(leftSafe, rightSafe - popW));
    const arrowX = clamp(anchorCenterX - left, 18, Math.max(18, popW - 18));

    popoverEl.dataset.placement = placement;
    popoverEl.style.left = `${Math.round(left)}px`;
    popoverEl.style.top = `${Math.round(top)}px`;
    popoverEl.style.setProperty("--arrow-x", `${Math.round(arrowX)}px`);
  }

  function showPopoverForAnchor(anchorEl, pinned = false) {
    if (!active || !anchorEl?.isConnected) return;
    const term = anchorEl.dataset.refTerm;
    const noteId = anchorEl.closest(".paper-note")?.dataset.note || null;
    const refs = collectBoardImageRefs(active, noteId);
    const ref = refs.map.get(term);
    if (!ref) { hidePopover(); return; }

    clearTimeout(hoverOpenTimer);
    clearTimeout(hoverCloseTimer);

    const pop = ensurePopover();
    if (activeAnchor && activeAnchor !== anchorEl) activeAnchor.classList.remove("is-active");
    activeAnchor = anchorEl;
    popoverPinned = pinned;
    activeAnchor.classList.add("is-active");

    const img = pop.querySelector(".img-ref-stage img");
    img.onload = () => positionPopover(anchorEl);
    if (window.MediaStore?.isRef?.(ref.src)) img.dataset.mediaRef = ref.src;
    else delete img.dataset.mediaRef;
    img.src = window.MediaStore ? window.MediaStore.renderableSrc(ref.src) : ref.src;
    img.alt = ref.title;

    pop.querySelector(".img-ref-title").textContent = ref.title;
    const subEl = pop.querySelector(".img-ref-sub");
    subEl.textContent = ref.subtitle || "";
    subEl.hidden = !ref.subtitle;

    const actions = pop.querySelector(".img-ref-actions");
    actions.replaceChildren();
    const targetNote = (active.notes || []).find(n => n.id === ref.sourceId);
    if (targetNote) {
      actions.append(button("定位", () => {
        hidePopover();
        if (typeof focusPaper === "function") focusPaper(targetNote);
      }, "img-ref-btn"));
      actions.append(button("改图/词", () => {
        hidePopover();
        if (typeof editPaperEntityLink === "function") editPaperEntityLink(targetNote);
      }, "img-ref-btn"));
    }

    pop.hidden = false;
    pop.classList.remove("is-visible");
    positionPopover(anchorEl);
    requestAnimationFrame(() => {
      if (pop.hidden || activeAnchor !== anchorEl) return;
      positionPopover(anchorEl);
      pop.classList.add("is-visible");
    });
  }

  function scheduleClosePopover(delay = 220) {
    clearTimeout(hoverOpenTimer);
    clearTimeout(hoverCloseTimer);
    hoverCloseTimer = setTimeout(() => {
      if (!popoverPinned) hidePopover();
    }, delay);
  }

  function hidePopover() {
    clearTimeout(hoverOpenTimer);
    clearTimeout(hoverCloseTimer);
    popoverPinned = false;
    if (activeAnchor) {
      activeAnchor.classList.remove("is-active");
      activeAnchor = null;
    }
    if (popoverEl) {
      popoverEl.classList.remove("is-visible");
      popoverEl.hidden = true;
    }
  }

  // Add uploaded/dropped/pasted transparent PNG as a real torn-edge paper note!
  async function addImageFileToCanvas(file, dropWorldPoint = null) {
    if (!active || !file) return null;
    try {
      const { src, naturalWidth, naturalHeight } = await processImageFile(file, 1200);
      finishInlinePaper();
      finishTextEditing();
      checkpoint();

      const fitScale = Math.min(1, 260 / Math.max(1, naturalWidth), 230 / Math.max(1, naturalHeight));
      const imgContentWidth = clamp(Math.round(naturalWidth * fitScale), 120, 280);
      const cardWidth = imgContentWidth + 40;
      const estImgH = Math.round(naturalHeight * (imgContentWidth / Math.max(1, naturalWidth)));
      const estH = estImgH + 40;

      const bounds = $("viewport").getBoundingClientRect();
      const insets = typeof canvasInsets === "function" ? canvasInsets() : { left: 0, right: 0 };
      const center = dropWorldPoint || worldPoint(
        bounds.left + insets.left + (bounds.width - insets.left - insets.right) / 2,
        bounds.top + bounds.height / 2
      );

      let targetX = Math.round(center.x - cardWidth / 2);
      let targetY = Math.round(center.y - estH / 2);

      if (!dropWorldPoint) {
        const occupied = active.notes.map(n => ({ x: n.x, y: n.y, w: n.width || 300, h: (n.contentHeight || 100) + 120 }));
        const overlaps = (x, y) => occupied.some(box => x < box.x + box.w + 22 && x + cardWidth + 22 > box.x && y < box.y + box.h + 22 && y + estH + 22 > box.y);
        if (overlaps(targetX, targetY)) {
          let placed = false;
          for (let ring = 1; ring <= 10 && !placed; ring++) {
            const step = ring * 64;
            for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
              if (!overlaps(targetX + dx * step, targetY + dy * step)) {
                targetX += dx * step;
                targetY += dy * step;
                placed = true;
                break;
              }
            }
          }
          if (!placed && occupied.length) {
            targetX = Math.round(Math.max(...occupied.map(b => b.x + b.w)) + 48);
          }
        }
      }

      const baseName = String(file.name || "").replace(/\.[^.]+$/, "").trim().slice(0, 32);
      const note = {
        id: createId(),
        title: baseName || "图片纸片",
        paperTitle: "",
        body: "",
        image: src,
        imageWidth: imgContentWidth,
        x: targetX,
        y: targetY,
        width: cardWidth,
        tilt: Number((((active.notes.length % 5) - 2) * 0.55).toFixed(2)),
      };
      normalizePaperNote(note);
      active.notes.push(note);
      updateEditor();
      window.PaperControls?.select(note.id);
      if (typeof showToast === "function") showToast("已生成图片纸片（双击加标题，右键「实体链接与配图…」可绑定正文名词引用）");
      return note;
    } catch (err) {
      if (typeof showToast === "function") showToast(err.message || "添加图片失败", "error");
      return null;
    }
  }

  function bindEvents() {
    const imgBtn = $("image-tool");
    const imgFile = $("canvas-image-file");
    imgBtn?.addEventListener("click", () => {
      if (!active) return;
      imgFile?.click();
    });
    imgFile?.addEventListener("change", async () => {
      const files = [...(imgFile.files || [])];
      imgFile.value = "";
      for (const file of files) await addImageFileToCanvas(file);
    });

    // Noun hyperlink hover + click inside #notes
    const notesWrap = $("notes");
    if (notesWrap) {
      notesWrap.addEventListener("pointerover", event => {
        if (event.pointerType === "touch") return;
        const link = event.target.closest?.(".img-ref-link");
        if (!link) return;
        if (popoverPinned && activeAnchor === link) return;
        clearTimeout(hoverCloseTimer);
        clearTimeout(hoverOpenTimer);
        hoverOpenTimer = setTimeout(() => {
          if (!popoverPinned || activeAnchor !== link) showPopoverForAnchor(link, false);
        }, 70);
      });

      notesWrap.addEventListener("pointerout", event => {
        if (event.pointerType === "touch") return;
        const link = event.target.closest?.(".img-ref-link");
        if (!link) return;
        const to = event.relatedTarget;
        if (to && (link.contains(to) || popoverEl?.contains(to))) return;
        if (!popoverPinned) scheduleClosePopover(200);
      });

      notesWrap.addEventListener("pointerdown", event => {
        if (event.target.closest?.(".img-ref-link")) {
          event.stopPropagation();
        }
      }, true);

      notesWrap.addEventListener("click", event => {
        const link = event.target.closest?.(".img-ref-link");
        if (!link) return;
        event.preventDefault();
        event.stopPropagation();
        if (popoverPinned && activeAnchor === link && popoverEl && !popoverEl.hidden) {
          hidePopover();
        } else {
          showPopoverForAnchor(link, true);
        }
      }, true);

      notesWrap.addEventListener("dblclick", event => {
        if (event.target.closest?.(".img-ref-link")) {
          event.stopPropagation();
        }
      }, true);

      notesWrap.addEventListener("keydown", event => {
        const link = event.target.closest?.(".img-ref-link");
        if (!link) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          showPopoverForAnchor(link, true);
        }
      });
    }

    document.addEventListener("pointerdown", event => {
      if (popoverEl && !popoverEl.hidden && !popoverEl.contains(event.target) && !event.target.closest?.(".img-ref-link")) {
        hidePopover();
      }
    });

    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && popoverEl && !popoverEl.hidden) {
        event.stopPropagation();
        hidePopover();
      }
    });

    window.addEventListener("resize", () => {
      if (popoverEl && !popoverEl.hidden && activeAnchor) positionPopover(activeAnchor);
    });
    $("viewport")?.addEventListener("wheel", () => {
      if (popoverEl && !popoverEl.hidden && activeAnchor) {
        requestAnimationFrame(() => positionPopover(activeAnchor));
      }
    }, { passive: true });

    // Drag-drop image files onto workspace + Ctrl+V paste -> creates torn-edge image paper note
    const ws = $("workspace");
    if (ws) {
      let lastDragClient = null;
      const hasFiles = e => Array.from(e.dataTransfer?.types || []).includes("Files");
      const isImageFile = f => {
        if (!f) return false;
        if ((f.type || "").startsWith("image/")) return true;
        return /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(f.name || "");
      };
      const recordDragClient = e => {
        if (typeof e.clientX === "number" && typeof e.clientY === "number" && (e.clientX !== 0 || e.clientY !== 0)) {
          lastDragClient = { x: e.clientX, y: e.clientY, t: Date.now() };
        }
      };
      ws.addEventListener("dragenter", event => {
        if (!active || $("editor").hidden || !hasFiles(event)) return;
        event.preventDefault();
        recordDragClient(event);
        fileDragDepth++;
        ws.classList.add("image-file-drop");
      });
      ws.addEventListener("dragover", event => {
        if (!active || $("editor").hidden || !hasFiles(event)) return;
        event.preventDefault();
        recordDragClient(event);
        event.dataTransfer.dropEffect = "copy";
      });
      ws.addEventListener("dragleave", event => {
        if (!hasFiles(event)) return;
        fileDragDepth = Math.max(0, fileDragDepth - 1);
        if (!fileDragDepth) ws.classList.remove("image-file-drop");
      });
      ws.addEventListener("drop", async event => {
        fileDragDepth = 0;
        ws.classList.remove("image-file-drop");
        const savedClient = lastDragClient && (Date.now() - lastDragClient.t < 3000) ? lastDragClient : null;
        lastDragClient = null;
        if (!active || $("editor").hidden) return;
        const files = [...(event.dataTransfer?.files || [])].filter(isImageFile);
        if (!files.length) return;
        event.preventDefault();
        const hasEventPoint = typeof event.clientX === "number" && typeof event.clientY === "number" && (event.clientX !== 0 || event.clientY !== 0);
        const dropClient = hasEventPoint ? { x: event.clientX, y: event.clientY } : savedClient;
        const pt = dropClient ? worldPoint(dropClient.x, dropClient.y) : null;
        const step = Math.round(28 / Math.min(1, Math.max(0.35, active.camera?.scale || 1)));
        for (let i = 0; i < files.length; i++) {
          await addImageFileToCanvas(files[i], pt ? { x: pt.x + i * step, y: pt.y + i * step } : null);
        }
      });
    }

    document.addEventListener("paste", async event => {
      if (!active || $("editor")?.hidden || $("dialog")?.open) return;
      if (event.target.closest?.("input,textarea,[contenteditable]")) return;
      if (event.clipboardData?.getData?.("application/x-shiyebiji-paper")) return;
      const items = [...(event.clipboardData?.items || [])];
      const imgItem = items.find(i => i.kind === "file" && (i.type || "").startsWith("image/"));
      if (!imgItem) return;
      const file = imgItem.getAsFile();
      if (!file) return;
      event.preventDefault();
      await addImageFileToCanvas(file);
    });
  }

  bindEvents();

  return {
    processImageFile,
    buildImageUploadControl,
    collectBoardImageRefs,
    appendLineWithImageRefs,
    addImageFile: addImageFileToCanvas,
    hidePopover,
    repositionPopover: () => { if (popoverEl && !popoverEl.hidden && activeAnchor) positionPopover(activeAnchor); },
  };
})();
