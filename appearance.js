"use strict";

(() => {
  const PALETTE_STORAGE_KEY = "shiyebiji.paperPalette.v1";
  const DEFAULT_PALETTE = [
    ["#faf7f0", "奶油"], ["#f9f6ec", "象牙"], ["#f7f8f4", "雾白"],
    ["#f1f6e9", "浅绿"], ["#faf7ef", "棉白"], ["#f2e5cf", "浅麦"], ["#f4f5f0", "灰白"],
  ];
  function loadPalette() {
    try {
      const raw = localStorage.getItem(PALETTE_STORAGE_KEY);
      if (!raw) return DEFAULT_PALETTE.map(([c, l]) => [c, l]);
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed) || parsed.length !== DEFAULT_PALETTE.length) return DEFAULT_PALETTE.map(([c, l]) => [c, l]);
      return parsed.map((item, i) => {
        const hex = typeof item === "string" ? item : item?.[0];
        const label = typeof item === "string" ? `自定 ${i + 1}` : (item?.[1] || DEFAULT_PALETTE[i][1]);
        return [/^#[\da-f]{6}$/i.test(hex || "") ? hex.toLowerCase() : DEFAULT_PALETTE[i][0], String(label)];
      });
    } catch {
      return DEFAULT_PALETTE.map(([c, l]) => [c, l]);
    }
  }
  let palette = loadPalette();
  function savePalette() {
    try { localStorage.setItem(PALETTE_STORAGE_KEY, JSON.stringify(palette)); } catch {}
  }

  const textures = [["plain", "纯净"], ["ruled", "横线"], ["grid", "方格"], ["dots", "点阵"], ["fiber", "轻纤维"]];
  const marks = [["paper", "随纸色"], ["white", "白色"], ["green", "绿色"], ["gray", "灰色"]];
  const toggle = document.createElement("button");
  toggle.id = "appearance-toggle";
  toggle.type = "button";
  toggle.setAttribute("aria-controls", "appearance-panel");
  toggle.setAttribute("aria-haspopup", "dialog");
  toggle.setAttribute("aria-expanded", "false");
  const swatch = document.createElement("span"); swatch.className = "appearance-toggle-swatch"; swatch.setAttribute("aria-hidden", "true");
  const toggleLabel = document.createElement("span"); toggleLabel.textContent = "外观";
  toggle.append(swatch, toggleLabel);
  if (typeof icon === "function") toggle.append(icon("chevron-down"));
  document.querySelector(".editor-actions").append(toggle);

  const panel = document.createElement("section");
  panel.id = "appearance-panel";
  panel.className = "appearance-panel";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-labelledby", "appearance-heading");
  const header = document.createElement("header");
  const heading = document.createElement("h2"); heading.id = "appearance-heading"; heading.textContent = "画布外观";
  const closeButton = document.createElement("button"); closeButton.type = "button"; closeButton.className = "icon-button";
  closeButton.setAttribute("aria-label", "关闭外观设置");
  if (typeof icon === "function") closeButton.append(icon("x")); else closeButton.textContent = "×";
  header.append(heading, closeButton); panel.append(header);

  function fieldset(label, className) {
    const group = document.createElement("fieldset"); group.className = className;
    const legend = document.createElement("legend"); legend.textContent = label;
    group.append(legend); panel.append(group); return group;
  }

  // 1. Canvas paper color + custom palette overwritable picker
  const colorGroup = fieldset("画布纸色", "appearance-colors-wrap");
  const canvasSwatchRow = document.createElement("div"); canvasSwatchRow.className = "appearance-colors";
  colorGroup.append(canvasSwatchRow);

  // 2. Paper note color (follow canvas toggle + independent color picker)
  const noteColorGroup = fieldset("", "appearance-note-colors-wrap");
  const noteColorHead = document.createElement("div"); noteColorHead.className = "appearance-legend-row";
  const noteLegendLabel = document.createElement("span"); noteLegendLabel.className = "appearance-legend-text"; noteLegendLabel.textContent = "纸片颜色";
  const followLabel = document.createElement("label"); followLabel.className = "appearance-follow-toggle";
  const followCheck = document.createElement("input"); followCheck.type = "checkbox"; followCheck.id = "note-follow-canvas";
  const followText = document.createElement("span"); followText.textContent = "跟随画布";
  followLabel.append(followCheck, followText);
  noteColorHead.append(noteLegendLabel, followLabel);
  noteColorGroup.querySelector("legend").replaceWith(noteColorHead);
  const noteSwatchRow = document.createElement("div"); noteSwatchRow.className = "appearance-colors appearance-note-swatches";
  noteColorGroup.append(noteSwatchRow);

  // Shared inline custom color wheel + overwrite-slot drawer
  let customPickerMode = null; // "canvas" | "note" | null
  let customPickerSlot = 0;
  let customPickerColor = palette[0][0];
  let customPickerOrigAppearance = null;
  const customDrawer = document.createElement("div");
  customDrawer.className = "appearance-custom-drawer";
  customDrawer.id = "appearance-custom-drawer";
  customDrawer.hidden = true;
  const customHead = document.createElement("div"); customHead.className = "appearance-custom-head";
  const customTitle = document.createElement("span"); customTitle.className = "appearance-custom-title"; customTitle.textContent = "自定色盘 · 覆盖色块";
  const customResetBtn = document.createElement("button"); customResetBtn.type = "button"; customResetBtn.className = "appearance-text-btn"; customResetBtn.textContent = "恢复默认7色";
  customHead.append(customTitle, customResetBtn);

  const customPickRow = document.createElement("div"); customPickRow.className = "appearance-custom-pick-row";
  const customColorInput = document.createElement("input"); customColorInput.type = "color"; customColorInput.className = "appearance-custom-wheel"; customColorInput.setAttribute("aria-label", "选取自定义颜色");
  const customHexInput = document.createElement("input"); customHexInput.type = "text"; customHexInput.className = "appearance-hex-input"; customHexInput.maxLength = 7; customHexInput.setAttribute("aria-label", "十六进制色值");
  const customApplyBtn = document.createElement("button"); customApplyBtn.type = "button"; customApplyBtn.className = "appearance-overwrite-btn"; customApplyBtn.textContent = "覆盖所选色块";
  customPickRow.append(customColorInput, customHexInput, customApplyBtn);

  const customSlotHint = document.createElement("p"); customSlotHint.className = "appearance-custom-hint"; customSlotHint.textContent = "点选下方任意一个现有色块，将用上面的颜色覆盖它：";
  const customSlotRow = document.createElement("div"); customSlotRow.className = "appearance-slot-row";
  customDrawer.append(customHead, customPickRow, customSlotHint, customSlotRow);
  noteColorGroup.after(customDrawer);

  function closeCustomDrawer(revert = false) {
    if (revert && customPickerOrigAppearance && active) {
      choose(customPickerOrigAppearance, false);
    }
    customPickerMode = null;
    customPickerOrigAppearance = null;
    customDrawer.hidden = true;
    render();
  }

  function openCustomDrawer(mode) {
    if (!active) return;
    if (customPickerMode === mode && !customDrawer.hidden) {
      closeCustomDrawer(true);
      return;
    }
    const app = PaperSurface.normalizeAppearance(active.paper, active.appearance);
    customPickerMode = mode;
    customPickerOrigAppearance = { ...app };
    const currentHex = mode === "note" ? (app.noteColor || app.color) : app.color;
    const matchIdx = palette.findIndex(([hex]) => hex.toLowerCase() === currentHex.toLowerCase());
    customPickerSlot = matchIdx >= 0 ? matchIdx : 0;
    customPickerColor = /^#[\da-f]{6}$/i.test(currentHex) ? currentHex.toLowerCase() : palette[0][0];
    customColorInput.value = customPickerColor;
    customHexInput.value = customPickerColor;
    customTitle.textContent = mode === "note" ? "自定纸片色 · 覆盖色块" : "自定画布色 · 覆盖色块";
    customDrawer.hidden = false;
    renderCustomSlots();
    position();
  }

  function previewCustomColor(hex) {
    if (!active || !/^#[\da-f]{6}$/i.test(hex)) return;
    customPickerColor = hex.toLowerCase();
    customColorInput.value = customPickerColor;
    if (document.activeElement !== customHexInput) customHexInput.value = customPickerColor;
    const app = PaperSurface.normalizeAppearance(active.paper, active.appearance);
    if (customPickerMode === "note") {
      choose({ ...app, noteFollowCanvas: false, noteColor: customPickerColor }, false);
    } else {
      choose({ ...app, color: customPickerColor }, false);
    }
  }

  function renderCustomSlots() {
    customSlotRow.replaceChildren();
    palette.forEach(([hex, label], idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "appearance-slot-btn";
      btn.style.setProperty("--swatch-color", hex);
      btn.dataset.slotIndex = String(idx);
      btn.setAttribute("aria-pressed", String(idx === customPickerSlot));
      btn.title = `覆盖色块 ${idx + 1}（当前：${label} ${hex}）`;
      btn.textContent = String(idx + 1);
      btn.addEventListener("click", () => {
        customPickerSlot = idx;
        renderCustomSlots();
      });
      customSlotRow.append(btn);
    });
  }

  customColorInput.addEventListener("input", () => previewCustomColor(customColorInput.value));
  customHexInput.addEventListener("input", () => {
    const v = customHexInput.value.trim();
    if (/^#[\da-f]{6}$/i.test(v)) previewCustomColor(v);
  });
  customApplyBtn.addEventListener("click", () => {
    if (!active) return;
    const hex = /^#[\da-f]{6}$/i.test(customPickerColor) ? customPickerColor.toLowerCase() : customColorInput.value.toLowerCase();
    palette[customPickerSlot] = [hex, `自定 ${customPickerSlot + 1}`];
    savePalette();
    const app = PaperSurface.normalizeAppearance(active.paper, active.appearance);
    const mode = customPickerMode;
    customPickerOrigAppearance = null;
    customPickerMode = null;
    customDrawer.hidden = true;
    rebuildPaletteSwatches();
    if (mode === "note") {
      choose({ ...app, noteFollowCanvas: false, noteColor: hex }, true);
    } else {
      choose({ ...app, color: hex }, true);
    }
    if (typeof showToast === "function") showToast(`已用 ${hex} 覆盖第 ${customPickerSlot + 1} 个色块`);
  });
  customResetBtn.addEventListener("click", () => {
    resetPalette();
    renderCustomSlots();
    if (typeof showToast === "function") showToast("已恢复默认 7 款浅色纸色板");
  });

  followCheck.addEventListener("change", () => {
    if (!active) return;
    const app = PaperSurface.normalizeAppearance(active.paper, active.appearance);
    if (followCheck.checked) {
      if (customPickerMode === "note") closeCustomDrawer(false);
      choose({ ...app, noteFollowCanvas: true });
    } else {
      const nextNoteColor = app.noteColor || (palette.find(([hex]) => hex !== app.color)?.[0] || "#ffffff");
      choose({ ...app, noteFollowCanvas: false, noteColor: nextNoteColor });
    }
  });

  const opacityGroup = fieldset("纸片不透明度", "appearance-paper-opacity");
  const opacityRow = document.createElement("div"); opacityRow.className = "appearance-opacity-row";
  const opacity = document.createElement("input"); opacity.type = "range"; opacity.id = "paper-opacity"; opacity.min = 0; opacity.max = 100; opacity.step = 1;
  opacity.setAttribute("aria-label", "全部纸片的不透明度"); opacity.title = "0% 完全透明，100% 不透明";
  const opacityValue = document.createElement("output"); opacityValue.htmlFor = opacity.id;
  opacityRow.append(opacity, opacityValue);
  const opacityHint = document.createElement("p"); opacityHint.className = "appearance-opacity-hint"; opacityHint.textContent = "全部纸片统一调整，文字与手写不变。";
  opacityGroup.append(opacityRow, opacityHint);
  opacity.addEventListener("input", () => { if (active) choose({ ...PaperSurface.normalizeAppearance(active.paper, active.appearance), paperOpacity: opacity.valueAsNumber / 100 }, false); });
  opacity.addEventListener("change", () => { if (active) choose({ ...PaperSurface.normalizeAppearance(active.paper, active.appearance), paperOpacity: opacity.valueAsNumber / 100 }); });
  const textureGroup = fieldset("纹理", "appearance-textures");
  const markGroup = fieldset("线点颜色", "appearance-marks");
  const highlightGroup = fieldset("选中高亮", "appearance-colors appearance-highlights");
  const historyGroup = fieldset("最近外观", "appearance-history");
  const history = document.getElementById("paper-history");
  if (history) historyGroup.append(history);

  function choice(group, kind, value, label, className) {
    const button = document.createElement("button");
    button.type = "button"; button.className = className;
    button.dataset[`appearance${kind[0].toUpperCase() + kind.slice(1)}`] = value;
    button.setAttribute("aria-pressed", "false");
    button.setAttribute("aria-label", label);
    button.title = label;
    button.addEventListener("click", () => {
      if (!active) return;
      const appearance = PaperSurface.normalizeAppearance(active.paper, active.appearance);
      choose({ ...appearance, [kind]: value });
    });
    group.append(button); return button;
  }

  function makePaletteWheelBtn(mode, titleText) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "appearance-color appearance-color-wheel-btn";
    btn.dataset.openCustomPalette = mode;
    btn.title = titleText;
    btn.setAttribute("aria-label", titleText);
    btn.textContent = "+";
    btn.addEventListener("click", () => openCustomDrawer(mode));
    return btn;
  }

  function rebuildPaletteSwatches() {
    canvasSwatchRow.replaceChildren();
    palette.forEach(([value, label], idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "appearance-color";
      btn.dataset.appearanceColor = value;
      btn.dataset.paletteSlot = String(idx);
      btn.setAttribute("aria-pressed", "false");
      btn.setAttribute("aria-label", `画布纸色：${label}`);
      btn.title = `${label} (${value})`;
      btn.style.setProperty("--swatch-color", value);
      btn.addEventListener("click", () => {
        if (!active) return;
        const app = PaperSurface.normalizeAppearance(active.paper, active.appearance);
        choose({ ...app, color: value });
      });
      canvasSwatchRow.append(btn);
    });
    canvasSwatchRow.append(makePaletteWheelBtn("canvas", "自定颜色并覆盖色块"));

    noteSwatchRow.replaceChildren();
    palette.forEach(([value, label], idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "appearance-color";
      btn.dataset.appearanceNoteColor = value;
      btn.dataset.paletteSlot = String(idx);
      btn.setAttribute("aria-pressed", "false");
      btn.setAttribute("aria-label", `纸片颜色：${label}`);
      btn.title = `${label} (${value})`;
      btn.style.setProperty("--swatch-color", value);
      btn.addEventListener("click", () => {
        if (!active) return;
        const app = PaperSurface.normalizeAppearance(active.paper, active.appearance);
        choose({ ...app, noteFollowCanvas: false, noteColor: value });
      });
      noteSwatchRow.append(btn);
    });
    noteSwatchRow.append(makePaletteWheelBtn("note", "自定纸片颜色并覆盖色块"));
  }
  rebuildPaletteSwatches();

  for (const [value, label] of [["#000000", "黑色"], ["#ffffff", "白色"], ["#5472b3", "蓝色"], ["#9a6f9e", "紫色"], ["#b68443", "赭色"]]) {
    const button = choice(highlightGroup, "highlight", value, label, "appearance-color");
    button.style.setProperty("--swatch-color", value);
  }
  const customHighlight = document.createElement("input"); customHighlight.type = "color"; customHighlight.className = "appearance-custom-highlight";
  customHighlight.setAttribute("aria-label", "自定义选中高亮颜色"); customHighlight.title = "自定义颜色"; highlightGroup.append(customHighlight);
  customHighlight.addEventListener("input", () => {
    if (active) choose({ ...PaperSurface.normalizeAppearance(active.paper, active.appearance), highlight: customHighlight.value }, false);
  });
  customHighlight.addEventListener("change", () => {
    if (active) choose({ ...PaperSurface.normalizeAppearance(active.paper, active.appearance), highlight: customHighlight.value }, true);
  });
  for (const [value, label] of textures) {
    const button = choice(textureGroup, "texture", value, label, "appearance-texture");
    const preview = document.createElement("span"); preview.className = "appearance-texture-preview"; preview.dataset.texture = value; preview.setAttribute("aria-hidden", "true");
    const name = document.createElement("span"); name.textContent = label;
    button.append(preview, name);
  }
  for (const [value, label] of marks) {
    const button = choice(markGroup, "marks", value, label, "appearance-mark");
    const sample = document.createElement("span"); sample.className = "appearance-mark-sample"; sample.setAttribute("aria-hidden", "true");
    const name = document.createElement("span"); name.textContent = label;
    button.append(sample, name);
  }
  const hint = document.createElement("p"); hint.className = "appearance-hint"; hint.textContent = "线点颜色用于横线、方格和点阵；右键单张纸片也可单独换色。"; panel.append(hint);
  document.body.append(panel);

  function close(restoreFocus = false) {
    if (!customDrawer.hidden) closeCustomDrawer(true);
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    if (restoreFocus) toggle.focus({ preventScroll: true });
  }
  function position() {
    if (panel.hidden) return;
    const bounds = toggle.getBoundingClientRect();
    panel.style.right = `${Math.max(12, innerWidth - bounds.right)}px`;
    panel.style.top = `${Math.max(12, Math.min(bounds.bottom + 8, innerHeight - panel.offsetHeight - 12))}px`;
  }
  function render() {
    if (!active || document.getElementById("editor").hidden) { close(); return; }
    const appearance = PaperSurface.normalizeAppearance(active.paper, active.appearance);
    swatch.style.setProperty("--swatch-color", appearance.color);
    panel.style.setProperty("--appearance-color", appearance.color);
    panel.style.setProperty("--appearance-mark", PaperSurface.markColor(appearance));
    for (const button of canvasSwatchRow.querySelectorAll("button[data-appearance-color]")) {
      button.setAttribute("aria-pressed", String(button.dataset.appearanceColor === appearance.color));
    }
    followCheck.checked = appearance.noteFollowCanvas !== false;
    noteSwatchRow.hidden = followCheck.checked;
    const activeNoteColor = appearance.noteFollowCanvas ? appearance.color : (appearance.noteColor || appearance.color);
    for (const button of noteSwatchRow.querySelectorAll("button[data-appearance-note-color]")) {
      button.setAttribute("aria-pressed", String(!followCheck.checked && button.dataset.appearanceNoteColor === activeNoteColor));
    }
    for (const button of highlightGroup.querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.appearanceHighlight === appearance.highlight));
    customHighlight.value = appearance.highlight;
    const percentage = Math.round(appearance.paperOpacity * 100);
    if (opacity.valueAsNumber !== percentage) opacity.value = percentage;
    opacityValue.value = `${percentage}%`;
    opacity.setAttribute("aria-valuetext", `${opacity.value}% 不透明`);
    $("workspace").style.setProperty("--paper-highlight", appearance.highlight);
    for (const button of textureGroup.querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.appearanceTexture === appearance.texture));
    for (const button of markGroup.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.appearanceMarks === appearance.marks));
      button.style.setProperty("--sample-color", PaperSurface.markColor({ ...appearance, marks: button.dataset.appearanceMarks }));
    }
    history?.querySelectorAll("button").forEach((button, index) => {
      const recent = active.appearanceHistory?.[index];
      if (!recent) return;
      const colorName = palette.find(([value]) => value === recent.color)?.[1] || recent.color || "浅色";
      const noteInfo = recent.noteFollowCanvas === false && recent.noteColor ? `纸片 ${recent.noteColor}` : "纸片随画布";
      const label = [colorName, noteInfo, textures.find(([value]) => value === recent.texture)?.[1], marks.find(([value]) => value === recent.marks)?.[1], `不透明度 ${Math.round((recent.paperOpacity ?? 1) * 100)}%`].join(" · ");
      button.title = label; button.setAttribute("aria-label", `使用${label}`);
      button.dataset.texture = recent.texture;
      button.style.setProperty("--history-mark", PaperSurface.markColor(recent));
    });
    position();
  }
  function choose(value, remember = true) {
    if (!active) return;
    const appearance = PaperSurface.normalizeAppearance(active.paper, value);
    active.appearance = appearance;
    state.lastAppearance = { ...appearance };
    const key = JSON.stringify(appearance);
    if (remember) active.appearanceHistory = [appearance, ...(active.appearanceHistory || []).map(item => PaperSurface.normalizeAppearance(active.paper, item)).filter(item => JSON.stringify(item) !== key)].slice(0, 7);
    active.updated = Date.now();
    save(remember ? undefined : { deferred: true });
    applyPaper($("workspace"), active.paper, appearance);
    if (typeof renderPaperHistory === "function") renderPaperHistory();
    queuePaperPaint();
    window.PaperGroups?.render?.();
    render();
  }
  function resetPalette() {
    palette = DEFAULT_PALETTE.map(([c, l]) => [c, l]);
    savePalette();
    rebuildPaletteSwatches();
    render();
  }
  function open() {
    if (!active) return;
    panel.hidden = false; toggle.setAttribute("aria-expanded", "true"); render();
    panel.querySelector(".appearance-color[aria-pressed=true]")?.focus({ preventScroll: true });
  }
  toggle.addEventListener("click", () => panel.hidden ? open() : close());
  closeButton.addEventListener("click", () => close(true));
  document.addEventListener("pointerdown", event => { if (!panel.hidden && !panel.contains(event.target) && !toggle.contains(event.target)) close(); }, true);
  document.addEventListener("keydown", event => { if (event.key === "Escape" && !panel.hidden) { event.preventDefault(); close(true); } });
  window.addEventListener("resize", position);
  window.PaperAppearance = {
    render, open, close, choose,
    getPalette: () => palette.map(([c, l]) => [c, l]),
    resetPalette,
    DEFAULT_PALETTE: DEFAULT_PALETTE.map(([c, l]) => [c, l]),
  };
})();
