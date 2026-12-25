"use strict";

const textFonts = {
  serif: { label: "宋体", family: '"Songti SC","SimSun",serif' },
  sans: { label: "黑体", family: '"PingFang SC","Microsoft YaHei",sans-serif' },
  kai: { label: "楷体", family: '"Kaiti SC","KaiTi",serif' },
  mono: { label: "等宽", family: '"SFMono-Regular","Consolas",monospace' },
};
function textStyle(value = {}) {
  return { fontSize: Math.max(8, Math.min(96, Number(value?.fontSize) || 19)), fontFamily: Object.hasOwn(textFonts, value?.fontFamily) ? value.fontFamily : "serif" };
}
function applyTextStyle(node, value, scale = 1) {
  const style = textStyle(value);
  Object.assign(node.style, { fontSize: `${style.fontSize * scale * (value?.fontScale || 1)}px`, fontFamily: textFonts[style.fontFamily].family, lineHeight: "1.8" });
  if (value?.fontWeight) node.style.fontWeight = value.fontWeight;
}
function paperBodyStyle(note) {
  const parts = note.contents.filter(item => item.kind === "text");
  const value=parts.length ? parts.reduce((largest,item)=>textStyle(item).fontSize*(item.fontScale || 1)>textStyle(largest).fontSize*(largest.fontScale || 1)?item:largest) : note.textStyle;
  return {...textStyle(value),...(value?.fontScale ? {fontScale:value.fontScale} : {})};
}
function applyPaperTitleStyle(node, note) { applyTextStyle(node, paperBodyStyle(note), 1.25); }
(() => {
  const bindings = new WeakMap();
  let context = null, interacting = false;
  const bar = make("div", "text-style-controls"); bar.id = "text-style-controls"; bar.hidden = true;
  bar.setAttribute("role", "toolbar"); bar.setAttribute("aria-label", "文字样式");
  const rawFormatBtn = button("Aa", () => {
    const field = activeRawField?.isConnected ? activeRawField : $("raw-content")?.querySelector(".editing textarea");
    if (!field) return;
    closePaperMenu(false);
    const menu = $("paper-context-menu");
    menu.replaceChildren(); menu.classList.add("format-only"); menu.hidden = false;
    attach(menu, field);
    const box = rawFormatBtn.getBoundingClientRect();
    placePaperMenu(box.left, box.bottom + 6);
    interacting = true; family.focus({ preventScroll: true }); setTimeout(() => { interacting = false; }, 0);
  }, "raw-text-format-btn");
  rawFormatBtn.id = "raw-text-format-btn";
  rawFormatBtn.title = "设置字体与字号";
  rawFormatBtn.setAttribute("aria-label", "设置画布文字字体与字号");
  rawFormatBtn.hidden = true;
  $("workspace")?.append(rawFormatBtn);
  let activeRawField = null;
  function positionRawFormatBtn() {
    const field = activeRawField;
    const shown = !!active && !$("editor").hidden && !!field?.isConnected && field.closest("#raw-content") && !inlineEdit;
    rawFormatBtn.hidden = !shown;
    if (!shown) return;
    const ws = $("workspace").getBoundingClientRect(), box = field.getBoundingClientRect(), vv = window.visualViewport;
    const minX = (vv?.offsetLeft || 0) + 8, maxX = (vv ? vv.offsetLeft + vv.width : innerWidth) - 52;
    const minY = (vv?.offsetTop || 0) + 8, maxY = (vv ? vv.offsetTop + vv.height : innerHeight) - 52;
    const left = clamp(box.right + 8, minX, Math.max(minX, maxX));
    const top = clamp(box.top - 6, minY, Math.max(minY, maxY));
    rawFormatBtn.style.left = `${left - ws.left}px`;
    rawFormatBtn.style.top = `${top - ws.top}px`;
  }
  rawFormatBtn.addEventListener("pointerdown", event => { event.stopPropagation(); event.preventDefault(); interacting = true; setTimeout(() => { interacting = false; }, 0); });
  document.addEventListener("focusin", event => {
    if (event.target?.matches?.("#raw-content textarea")) { activeRawField = event.target; positionRawFormatBtn(); }
    else if (activeRawField && !bar.contains(event.target) && !rawFormatBtn.contains(event.target) && !$("paper-context-menu")?.contains(event.target)) { activeRawField = null; rawFormatBtn.hidden = true; }
  });
  document.addEventListener("focusout", event => {
    if (event.target === activeRawField) setTimeout(() => {
      if (!activeRawField?.isConnected || document.activeElement !== activeRawField && !bar.contains(document.activeElement) && !rawFormatBtn.contains(document.activeElement) && !$("paper-context-menu")?.contains(document.activeElement)) {
        activeRawField = null; rawFormatBtn.hidden = true;
      }
    }, 0);
  });
  window.addEventListener("resize", positionRawFormatBtn);
  window.visualViewport?.addEventListener("resize", positionRawFormatBtn);
  window.visualViewport?.addEventListener("scroll", positionRawFormatBtn);
  const family = make("select"); family.setAttribute("aria-label", "字体"); family.title = "字体";
  for (const [value, font] of Object.entries(textFonts)) { const option = make("option", "", font.label); option.value = value; family.append(option); }
  const size = make("input"); size.type = "number"; size.min = 8; size.max = 96; size.step = 1; size.setAttribute("aria-label", "字号"); size.title = "字号";
  const smaller = button("", () => change({fontSize:Number(size.value)-1}), "", "minus"); smaller.setAttribute("aria-label", "缩小字号"); smaller.title = "缩小字号";
  const larger = button("", () => change({fontSize:Number(size.value)+1}), "", "plus"); larger.setAttribute("aria-label", "放大字号"); larger.title = "放大字号";
  bar.append(family, smaller, size, larger);
  function current() {
    const binding = context?.binding;
    return binding?.board === active && (!binding.field || binding.field.isConnected) && (!binding.valid || binding.valid()) ? binding : null;
  }
  function render() {
    positionRawFormatBtn();
    bar.hidden = !context || !active || $("editor").hidden || context.menu.hidden || !current();
    if (bar.hidden) return;
    const value = textStyle(current().get());
    family.value = value.fontFamily; if (document.activeElement !== size) size.value = value.fontSize;
  }
  function change(patch) {
    const binding = current(); if (!binding) return;
    const previous = textStyle(binding.get()), value = textStyle({ ...previous, ...patch });
    if (binding.scope === "link") state.linkTextStyle = value;
    else state.textStyle = value;
    if (value.fontSize !== previous.fontSize || value.fontFamily !== previous.fontFamily) {
      binding.change(value); if (binding.field?.isConnected) applyTextStyle(binding.field, binding.get(), binding.scale);
    }
    size.value = value.fontSize; family.value = value.fontFamily; save(); render();
  }
  function bind(field, get, change, scale = 1, scope = "body") { applyTextStyle(field, get(), scale); bindings.set(field, { field, get, change, scale, scope, board: active }); }
  function attach(menu,field=null,note=null,part="body") {
    let binding = bindings.get(field);
    if (!binding && note) {
      if (part !== "title" && !note.contents.some(item=>item.kind==="text")) { close(); return; }
      let captured = false;
      binding = { board:active, valid:()=>active.notes.includes(note),
        get:()=>paperBodyStyle(note),
        change:value=>{
          if (!captured) { checkpoint(); captured = true; }
          note.textStyle = value;
          for (const item of note.contents.filter(item=>item.kind==="text")) { Object.assign(item,value); item.h = textHeight(item.text,item.w,item,true); }
          normalizePaperNote(note); updateEditor();
        }
      };
    }
    binding ||= {board:active,get:()=>state.textStyle,change:value=>{state.textStyle=value;}};
    context = {menu,binding}; menu.append(bar); bar.hidden = false; render();
  }
  function close() { context = null; bar.hidden = true; }
  family.addEventListener("change",()=>change({fontFamily:family.value}));
  size.addEventListener("input",()=>{if(size.valueAsNumber>=8&&size.valueAsNumber<=96)change({fontSize:size.valueAsNumber});});
  size.addEventListener("blur",()=>{if(context&&size.value&&Number.isFinite(size.valueAsNumber))change({fontSize:Math.max(8,Math.min(96,size.valueAsNumber))});else render();});
  bar.addEventListener("pointerdown",event=>{event.stopPropagation();if(event.target.closest("button"))event.preventDefault();});
  bar.addEventListener("keydown",event=>{
    if(event.key === "Escape") {const field=current()?.field;event.preventDefault();event.stopPropagation();closePaperMenu(true);field?.focus({preventScroll:true});}
    if(event.key === "Enter" && event.target === size) {const field=current()?.field;event.preventDefault();event.stopPropagation();closePaperMenu(true);field?.focus({preventScroll:true});}
  });
  document.addEventListener("pointerdown",event=>{if(!bar.contains(event.target))return;interacting=true;setTimeout(()=>{interacting=false;},0);},true);
  document.addEventListener("contextmenu",event=>{
    if(inlineEdit?.kind === "canvas" && event.target.closest("#viewport")) {
      event.preventDefault();event.stopImmediatePropagation();finishInlinePaper();$("viewport").focus({preventScroll:true});return;
    }
    if(!active||event.target.closest("#drawer"))return;
    const field=event.target.closest("#raw-content textarea,.relationship-text-input,.paper-unpacked-editor textarea");
    if(!field)return;
    event.preventDefault();event.stopPropagation();closePaperMenu(false);
    const menu=$("paper-context-menu");menu.replaceChildren();menu.classList.add("format-only");menu.hidden=false;attach(menu,field);
    const bounds=(field||$("viewport")).getBoundingClientRect();
    placePaperMenu(event.clientX||bounds.left+16,event.clientY||bounds.top+16);
    interacting=true;family.focus({preventScroll:true});setTimeout(()=>{interacting=false;},0);
  },true);
  window.TextStyle = {
    bind, render, attach, close,
    defaults: () => textStyle(state.textStyle),
    linkDefaults: () => textStyle({ fontSize: 15, ...(state.linkTextStyle || {}) }),
    contains: node => !!node && (bar.contains(node) || rawFormatBtn.contains(node) || !!context && !context.menu.hidden && context.menu.contains(node)),
    isInteracting: () => interacting,
  };
})();
