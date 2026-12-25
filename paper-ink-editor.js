"use strict";

(() => {
  function offset(node, article) {
    let x = 0, y = 0;
    for (; node && node !== article; node = node.offsetParent) { x += node.offsetLeft; y += node.offsetTop; }
    return {x,y};
  }
  function geometry(note, article) {
    const width = article.offsetWidth, height = article.offsetHeight, angle = (note.tilt || 0) * Math.PI / 180;
    return {
      width, height,
      world({x,y}) { x -= width/2; y -= height/2; return {x:note.x+width/2+x*Math.cos(angle)-y*Math.sin(angle),y:note.y+height/2+x*Math.sin(angle)+y*Math.cos(angle)}; },
      local({x,y}) { x -= note.x+width/2; y -= note.y+height/2; return {x:width/2+x*Math.cos(angle)+y*Math.sin(angle),y:height/2-x*Math.sin(angle)+y*Math.cos(angle)}; },
    };
  }
  function unpack(note) {
    finishInlinePaper();
    const article = $("notes").querySelector(`[data-note="${note.id}"]`);
    if (!article) return;
    const frame = geometry(note,article), body = offset(article.querySelector(".paper-contents"),article);
    const items = note.contents.map(item => ({...structuredClone(item),x:item.x+body.x,y:item.y+body.y}));
    if (note.paperTitle) {
      const title = article.querySelector(".paper-title"), position = offset(title,article), style = paperBodyStyle(note);
      const width = textWidth(note.paperTitle,style,1.25,600)+2;
      items.push({kind:"text",text:note.paperTitle,...style,fontScale:(style.fontScale || 1)*1.25,fontWeight:600,
        x:position.x+(title.offsetWidth-width)/2,y:position.y,w:width,h:title.offsetHeight});
    }
    checkpoint();
    for (const item of items) {
      const point = frame.world(item); item.id = createId();
      if (item.kind === "ink") {
        const pad = Math.max(3, (item.width || 2.6) / 2 + 1.5);
        const points = item.points.map(p => frame.world({x:item.x+p.x,y:item.y+p.y}));
        const x = Math.min(...points.map(p=>p.x))-pad, y = Math.min(...points.map(p=>p.y))-pad;
        Object.assign(item,{x,y,w:Math.max(...points.map(p=>p.x))-x+pad,h:Math.max(...points.map(p=>p.y))-y+pad,points:points.map(p=>({x:p.x-x,y:p.y-y}))});
      } else Object.assign(item,point,{rotation:(note.tilt || 0)+(item.rotation || 0)});
      active.items.push(item);
    }
    active.notes = active.notes.filter(part=>part.id!==note.id);
    if (typeof removeNoteFromAllDrafts === "function") removeNoteFromAllDrafts(active, [note.id]);
    else active.order = active.order.filter(id=>id!==note.id);
    active.connections = active.connections.filter(link=>link.from!==note.id&&link.to!==note.id);
    window.PaperControls?.clear(); closePaperMenu(false); updateEditor();
  }
  function start(note, focusTitle = false) {
    const source = $("notes").querySelector(`[data-note="${note.id}"]`);
    if (!source) return;
    if (noteDrag) finishNoteDrag({pointerId:noteDrag.id},true);
    const frame = geometry(note,source), bodyOffset = offset(source.querySelector(".paper-contents"),source);
    if (typeof coalescePureTextContents === "function") coalescePureTextContents(note);
    const temporaryIds = new Set();
    let parts = note.contents.map(item=>{const id=item.id || createId();if(!item.id)temporaryIds.add(id);return {...structuredClone(item),id,x:(Number.isFinite(item.x)?item.x:0)+bodyOffset.x,y:(Number.isFinite(item.y)?item.y:0)+bodyOffset.y};});
    const autoBlankBody = !parts.length && ((typeof normalizeEntityKind === "function" && !!normalizeEntityKind(note.entityKind)) || !!note.image);
    if (autoBlankBody) {
      const id = createId();
      temporaryIds.add(id);
      const anchor = source.querySelector(".paper-note-image-wrap") || source.querySelector(".paper-title");
      const bodyTop = anchor ? offset(anchor, source).y + anchor.offsetHeight + 10 : bodyOffset.y;
      parts.push({ id, kind: "text", ...paperBodyStyle(note), x: 20, y: bodyTop, w: Math.max(180, frame.width - 40), h: 40, text: "" });
    }
    let keepShell = !parts.some(item => item.kind === "ink");
    let titleValue = note.paperTitle || "", sharedStyle = paperBodyStyle(note), gesture = null;
    const selected = new Set(), history = [], future = [];
    const stage = make("div","paper-unpacked-editor"); stage.dataset.note = note.id;
    stage.dataset.editMode = keepShell ? "paper" : "canvas";
    Object.assign(stage.style,{left:`${note.x}px`,top:`${note.y}px`,width:`${frame.width}px`,height:`${frame.height}px`,transform:`rotate(${note.tilt || 0}deg)`,transformOrigin:`${frame.width/2}px ${frame.height/2}px`});
    $("plane").append(stage);
    const originalTitleNode = source.querySelector(".paper-title");
    const originalContentsNode = source.querySelector(".paper-contents");
    const originalContentsHeight = originalContentsNode ? originalContentsNode.style.height : "";
    const originalMinHeight = source.style.minHeight;
    const originalTitleOffset = originalTitleNode ? offset(originalTitleNode, source) : null;
    const badgeNode = source.querySelector(".paper-entity-badge");
    const baseBodyTop = badgeNode ? offset(badgeNode, source).y + badgeNode.offsetHeight + 4 : 18;
    let currentShift = 0;
    let lastRenderedShellW = source.querySelector(":scope > canvas.note-paper-canvas") ? source.offsetWidth : 0;
    let lastRenderedShellH = source.querySelector(":scope > canvas.note-paper-canvas") ? source.offsetHeight : 0;
    function restoreShellSize() {
      if (originalContentsNode) originalContentsNode.style.height = originalContentsHeight;
      source.style.minHeight = originalMinHeight;
    }
    function applyShellVisibility() {
      stage.dataset.editMode = keepShell ? "paper" : "canvas";
      source.classList.toggle("paper-edit-source", !keepShell);
      source.classList.toggle("paper-edit-keep-shell", keepShell);
      source.classList.toggle("editing-paper", keepShell);
      queuePaperPaint();
    }
    function syncKeepShellHeight(extraShift = currentShift, forcePaint = false) {
      if (!keepShell || !source.isConnected) return;
      const hasParts = parts.length > 0;
      const bodyHeight = hasParts ? Math.max(34.2, ...parts.map(item => (item.y - bodyOffset.y) + item.h)) + extraShift : 0;
      const nextContentsH = hasParts ? `${bodyHeight}px` : "0px";
      if (originalContentsNode && originalContentsNode.style.height !== nextContentsH) {
        originalContentsNode.style.height = nextContentsH;
      }
      const titleNode = stage.querySelector(".inline-title");
      const titleBottom = titleNode ? (parseFloat(titleNode.style.top) || 0) + (parseFloat(titleNode.style.height) || 34) : 0;
      const minHeight = hasParts
        ? Math.max(frame.height, (originalContentsNode ? offset(originalContentsNode, source).y : bodyOffset.y) + bodyHeight + 18)
        : Math.max(frame.height, titleBottom + 20);
      const nextMinH = `${minHeight}px`;
      if (source.style.minHeight !== nextMinH) {
        source.style.minHeight = nextMinH;
      }
      const curW = source.offsetWidth;
      const curH = source.offsetHeight;
      if (!forcePaint && curW === lastRenderedShellW && curH === lastRenderedShellH) return;
      lastRenderedShellW = curW;
      lastRenderedShellH = curH;
      PaperSurface.renderNote(source, { paper: active.paper, id: note.id, x: note.x, y: note.y, width: curW, height: curH, scale: active.camera.scale, tilt: note.tilt || 0, appearance: active.appearance, noteColor: note.paperColor || "" });
    }
    applyShellVisibility();
    const tools = make("div","canvas-paper-confirm"); tools.setAttribute("role","toolbar"); tools.setAttribute("aria-label","确认纸片编辑");
    const done = button("",()=>finishInlinePaper(),"","check"); done.title="完成编辑并包回纸片"; done.setAttribute("aria-label",done.title);
    done.dataset.paperEditAction="confirm";
    const cancel = button("",()=>finishInlinePaper(false),"","x"); cancel.title="取消本次编辑"; cancel.setAttribute("aria-label",cancel.title);
    cancel.dataset.paperEditAction="cancel";
    let lastField = null;
    const format = button("",()=>{
      const field=lastField?.isConnected ? lastField : stage.querySelector(".inline-body,.inline-title");
      closePaperMenu(false);contextPaper=note.id;
      const menu=$("paper-context-menu");menu.replaceChildren();menu.classList.add("format-only");menu.hidden=false;
      window.TextStyle.attach(menu,field);const box=format.getBoundingClientRect();placePaperMenu(box.left,box.bottom+6);menu.querySelector("select").focus({preventScroll:true});
    },"","type");
    format.dataset.paperFormat="";format.title="字体与字号";format.setAttribute("aria-label",format.title);format.hidden=true;
    tools.append(format,done,cancel); $("workspace").append(tools);
    stage.addEventListener("focusin",event=>{if(event.target.matches("textarea"))lastField=event.target;});
    const session = {id:note.id,kind:"canvas",article:stage,original:structuredClone(note),undo:undoStack.slice(),redo:redoStack.slice(),dirty:false,flushed:false,tool:canvasTool,previousTool:previousCanvasTool};
    inlineEdit = session;
    session.flush = () => {
      if (inlineEdit !== session || !active) return note;
      const titleField = stage.querySelector(".inline-title");
      if (titleField) {
        if (titleField.value !== titleValue) session.dirty = true;
        titleValue = titleField.value;
      }
      for (const item of parts) {
        if (item.kind !== "text") continue;
        const field = stage.querySelector(`[data-edit-item="${item.id}"]`);
        if (field) {
          if (field.value !== item.text) session.dirty = true;
          item.text = field.value;
        }
      }
      const activeParts = parts.filter(item => item.kind === "ink" || String(item.text || "").trim());
      const left = activeParts.length ? Math.min(...activeParts.map(item => item.x)) : bodyOffset.x;
      const top = activeParts.length ? Math.min(...activeParts.map(item => item.y)) : bodyOffset.y;
      note.contents = activeParts.map(item => {
        const part = structuredClone(item);
        part.x = item.x - left;
        part.y = item.y - top;
        if (temporaryIds.has(part.id)) delete part.id;
        if (part.kind === "text") part.h = textHeight(part.text, part.w, part, true);
        return part;
      });
      note.paperTitle = String(titleValue || "").trim();
      note.textStyle = structuredClone(sharedStyle);
      const mergedText = note.contents
        .filter(item => item.kind === "text")
        .slice()
        .sort((a, b) => a.y - b.y || a.x - b.x)
        .map(item => item.text)
        .join("\n");
      note.text = mergedText;
      note.body = mergedText;
      normalizePaperNote(note);
      if (note.paperTitle !== String(session.original.paperTitle || "").trim() || note.body !== String(session.original.body || "")) {
        session.dirty = true;
      }
      session.flushed = true;
      return note;
    };
    function positionConfirm() {
      if(inlineEdit!==session || !tools.isConnected)return;
      const viewport=$("viewport").getBoundingClientRect(),workspace=$("workspace").getBoundingClientRect(),anchor=source.getBoundingClientRect(),insets=canvasInsets(),w=tools.offsetWidth,h=tools.offsetHeight;
      const vv = window.visualViewport;
      const vvLeft = vv?.offsetLeft || 0, vvTop = vv?.offsetTop || 0, vvRight = vv ? vv.offsetLeft + vv.width : innerWidth, vvBottom = vv ? vv.offsetTop + vv.height : innerHeight;
      let left=Math.max(vvLeft+8,viewport.left+insets.left+8),right=Math.min(vvRight-8,viewport.right-insets.right-8);
      if(right-left<w){left=vvLeft+8;right=vvRight-8;}
      const top=Math.max(vvTop+8,viewport.top+8),bottom=Math.min(vvBottom-8,viewport.bottom-8);
      const content=[...stage.querySelectorAll("textarea,.raw-ink")].map(node=>node.getBoundingClientRect());
      const title=stage.querySelector(".inline-title")?.getBoundingClientRect(),upper=Math.min(anchor.top,title?.top ?? anchor.top);
      const candidates=[{x:anchor.right-w,y:upper-h-12},{x:anchor.right-w,y:anchor.bottom+12},{x:anchor.right+12,y:anchor.top},{x:anchor.left-w-12,y:anchor.top}];
      const obstacles=[...content,...document.querySelectorAll(".canvas-tools,#pen-style-bar,#select-style-bar,#asset-dock-zone,#canvas-minimap,.zoom-controls,.board-name-wrap,#appearance-toggle")].map(node=>node.getBoundingClientRect ? node.getBoundingClientRect() : node);
      const clear=p=>!obstacles.some(box=>p.x<box.right+4&&p.x+w>box.left-4&&p.y<box.bottom+4&&p.y+h>box.top-4);
      const point=candidates.find(p=>p.x>=left&&p.x+w<=right&&p.y>=top&&p.y+h<=bottom&&clear(p)) || candidates.map(p=>({x:clamp(p.x,left,Math.max(left,right-w)),y:clamp(p.y,top,Math.max(top,bottom-h))})).find(clear) || {x:clamp(anchor.right-w,left,Math.max(left,right-w)),y:clamp(upper-h-12,top,Math.max(top,bottom-h))};
      tools.style.left=`${point.x-workspace.left}px`;tools.style.top=`${point.y-workspace.top}px`;
    }
    session.position=positionConfirm;
    session.boxes = () => parts.map(item => {
      const angle=(item.rotation || 0)*Math.PI/180;
      const local=item.kind==="ink"?item.points.map(p=>({x:item.x+p.x,y:item.y+p.y})):[[0,0],[item.w,0],[item.w,item.h],[0,item.h]].map(([x,y])=>({x:item.x+x*Math.cos(angle)-y*Math.sin(angle),y:item.y+x*Math.sin(angle)+y*Math.cos(angle)}));
      const points=local.map(frame.world),x=Math.min(...points.map(p=>p.x)),y=Math.min(...points.map(p=>p.y));return {x,y,w:Math.max(1,...points.map(p=>p.x-x)),h:Math.max(1,...points.map(p=>p.y-y))};
    });
    const snapshot = () => structuredClone({parts,titleValue,sharedStyle});
    function restore(value) { ({parts,titleValue,sharedStyle}=structuredClone(value)); selected.clear(); render(); }
    function record() { history.push(snapshot()); if (history.length>40) history.shift(); future.length=0; session.dirty=true; updateUndoButtons(); }
    session.updateUndo = () => { $("undo").disabled=!history.length; $("redo").disabled=!future.length; };
    session.undoStep = redo => {
      const from=redo?future:history,to=redo?history:future;
      if(!from.length)return;
      to.push(snapshot());
      restore(from.pop());
      session.updateUndo();
      if (keepShell) {
        const activeBody = stage.querySelector(".inline-body") || stage.querySelector(".inline-title");
        activeBody?.focus({ preventScroll: true });
      }
    };
    const localPoint = event => frame.local(worldPoint(event.clientX,event.clientY));
    const isSingleKeepShellBody = item => keepShell && parts.length === 1 && item.kind === "text" && Math.abs(item.rotation || 0) <= 0.01;
    function applyBodyBox(field, item) {
      if (typeof isNarrowTextWidth === "function") field.classList.toggle("narrow-align-left", isNarrowTextWidth(item.w, item));
      if (isSingleKeepShellBody(item)) {
        const padX = Math.max(0, Math.min(20, item.x));
        const padBottom = 18;
        Object.assign(field.style, {
          left: `${item.x - padX}px`,
          top: `${item.y + currentShift}px`,
          width: `${item.w + padX * 2}px`,
          height: `${item.h + padBottom}px`,
          padding: `0 ${padX}px ${padBottom}px`,
          boxSizing: "border-box",
        });
      } else {
        Object.assign(field.style, {
          left: `${item.x}px`,
          top: `${item.y + currentShift}px`,
          width: `${item.w}px`,
          height: `${item.h}px`,
          padding: "0",
          boxSizing: "content-box",
        });
      }
    }
    function sizeText(field,item) {
      if (keepShell) {
        if (autoBlankBody && isSingleKeepShellBody(item) && typeof computeCanvasTextWidth === "function") {
          const autoW = computeCanvasTextWidth(item.text, item, Math.max(120, frame.width - 40));
          if (autoW > item.w) {
            item.w = autoW;
            frame.width = autoW + 40;
            source.style.width = `${frame.width}px`;
            stage.style.width = `${frame.width}px`;
          }
        }
        item.w = Math.max(48, isSingleKeepShellBody(item) ? Math.max(item.w || 0, frame.width - 40) : (item.w || (frame.width - 40)));
        item.h = textHeight(item.text, item.w, item, true);
      } else {
        item.w = Math.max(item.w || 40, ...item.text.split("\n").map(line => textWidth(line, item) + 2));
        item.h = textHeight(item.text, item.w, item, true);
      }
      applyBodyBox(field, item);
      syncKeepShellHeight();
      window.CanvasMap?.render();
    }
    function titleLayout(field) {
      if (keepShell) {
        const innerLeft = originalTitleOffset ? originalTitleOffset.x : 20;
        const innerWidth = originalTitleNode ? Math.max(80, originalTitleNode.offsetWidth) : Math.max(120, frame.width - 40);
        const showInside = !!originalTitleNode || !!titleValue || focusTitle;
        const titleLineHeight = Math.max(34, Math.ceil((sharedStyle.fontSize || 19) * (sharedStyle.fontScale || 1) * 1.25 * 1.8));
        const height = titleValue ? Math.max(titleLineHeight, textHeight(titleValue, innerWidth, { ...sharedStyle, fontScale: (sharedStyle.fontScale || 1) * 1.25, fontWeight: 600 })) : titleLineHeight;
        const top = !parts.length && originalTitleNode
          ? Math.max(20, (frame.height - height) / 2)
          : (originalTitleOffset ? originalTitleOffset.y : (showInside ? Math.max(14, baseBodyTop) : bodyOffset.y - height - 12));
        Object.assign(field.style, { left: `${innerLeft}px`, top: `${top}px`, width: `${innerWidth}px`, height: `${height}px` });
        const shift = !originalTitleNode && showInside && parts.length ? Math.max(0, top + height + 10 - bodyOffset.y) : 0;
        currentShift = shift;
        for (const item of parts) {
          const node = stage.querySelector(`[data-edit-item="${item.id}"]`);
          if (node) node.style.top = `${item.y + shift}px`;
        }
        syncKeepShellHeight(shift);
        positionConfirm();
        return;
      }
      const left=parts.length?Math.min(...parts.map(item=>item.x)):bodyOffset.x, right=parts.length?Math.max(...parts.map(item=>item.x+item.w)):bodyOffset.x+40;
      const width=Math.max(right-left,textWidth(titleValue,sharedStyle,1.25,600)+4,120);
      const height=Math.max(34,Math.ceil(sharedStyle.fontSize*1.25*1.8));
      Object.assign(field.style,{left:`${(left+right-width)/2}px`,top:`${(parts.length?Math.min(...parts.map(item=>item.y)):bodyOffset.y)-height-10}px`,width:`${width}px`,height:`${height}px`});
      positionConfirm();
    }
    function render() {
      stage.replaceChildren(); stage.dataset.tool=canvasTool;
      const title=make("textarea","inline-title"); title.value=titleValue; title.rows=1; title.placeholder="标题（可选）"; title.setAttribute("aria-label","纸片标题，可留空"); title.spellcheck=false;
      applyTextStyle(title,sharedStyle,1.25); stage.append(title);
      let titleCaptured=false;
      title.addEventListener("input",()=>{if(!titleCaptured){record();titleCaptured=true;}titleValue=title.value;titleLayout(title);});
      window.TextStyle.bind(title,()=>sharedStyle,value=>{
        record(); sharedStyle=value;
        for(const item of parts.filter(item=>item.kind==="text")){Object.assign(item,value);const field=stage.querySelector(`[data-edit-item="${item.id}"]`);applyTextStyle(field,item);sizeText(field,item);}
        sharedStyle=paperBodyStyle({contents:parts,textStyle:sharedStyle});applyTextStyle(title,sharedStyle,1.25);titleLayout(title);
      },1.25);
      for(const item of parts) {
        if(item.kind==="ink") { const svg=rawNode(item,true); svg.dataset.editItem=item.id; svg.classList.toggle("edit-item-selected",selected.has(item.id));stage.append(svg);continue; }
        const field=make("textarea","paper-ink-text inline-body");field.value=item.text;field.spellcheck=false;field.dataset.editItem=item.id;
        field.placeholder = autoBlankBody ? "填写内容…" : "";
        field.setAttribute("aria-label","画布中的纸片文字");
        if (keepShell) {
          item.w = Math.max(48, isSingleKeepShellBody(item) ? Math.max(item.w || 0, frame.width - 40) : (item.w || (frame.width - 40)));
          item.h = textHeight(item.text, item.w, item, true);
        }
        applyBodyBox(field, item);
        Object.assign(field.style, { transform: `rotate(${item.rotation || 0}deg)`, transformOrigin: "0 0" });
        applyTextStyle(field,item); field.classList.toggle("edit-item-selected",selected.has(item.id));
        let captured=false;
        if (typeof attachSmartIndent === "function") attachSmartIndent(field);
        field.addEventListener("input",()=>{if(!captured){record();captured=true;}item.text=field.value;sizeText(field,item);titleLayout(title);});
        field.addEventListener("keydown", event => {
          if (event.isComposing || event.keyCode === 229) return;
          if (event.key === "Enter" && event.shiftKey && typeof insertIndentedNewline === "function") {
            event.preventDefault();
            event.stopPropagation();
            insertIndentedNewline(field);
          }
        });
        window.TextStyle.bind(field,()=>item,value=>{
          record();Object.assign(item,value);sharedStyle=paperBodyStyle({contents:parts,textStyle:sharedStyle});
          applyTextStyle(field,item);sizeText(field,item);applyTextStyle(title,sharedStyle,1.25);titleLayout(title);
        });stage.append(field);
      }
      titleLayout(title);
      session.updateUndo();
      window.CanvasMap?.render();
      positionConfirm();
    }
    session.refresh = () => {
      if (keepShell && (canvasTool === "pen" || canvasTool === "eraser")) {
        keepShell = false;
        currentShift = 0;
        restoreShellSize();
        applyShellVisibility();
        render();
      }
      stage.dataset.tool=canvasTool;format.hidden=canvasTool!=="text";positionConfirm();
    };
    session.focus = title => {const field=stage.querySelector(title?".inline-title":".inline-body") || stage.querySelector(".inline-title");field.focus({preventScroll:true});field.setSelectionRange(field.value.length,field.value.length);};
    function redrawInk(item) { const node=stage.querySelector(`[data-edit-item="${item.id}"]`); if (!updateInkPath(node, item)) { const svg=rawNode(item,true); svg.dataset.editItem=item.id; node?.replaceWith(svg); } }
    function erase(from,to) {
      const removed=parts.filter(item=>item.kind==="ink"&&strokeTouchesEraser(item,from,to,10/active.camera.scale+1.3));
      if(!removed.length)return;
      if(!gesture.recorded){record();gesture.recorded=true;}
      parts=parts.filter(item=>!removed.includes(item));render();
    }
    function down(event) {
      if(inlineEdit!==session)return;
      if(event.pointerType==="touch") {
        touchPoints.set(event.pointerId,{x:event.clientX,y:event.clientY});
        if(touchPoints.size>=2){if(gesture)finish({pointerId:gesture.id},true);startPinch();event.preventDefault();event.stopImmediatePropagation();return;}
      }
      if(event.button!==0||spaceHeld)return;
      const field=event.target.closest(".paper-unpacked-editor textarea");
      if(field&&(field.classList.contains("inline-title")||canvasTool==="text")){return;}
      event.preventDefault();event.stopImmediatePropagation();closePaperMenu(false);
      const point=localPoint(event);
      if(canvasTool==="text") {
        if (keepShell) {
          const shellW = source.offsetWidth || frame.width;
          const shellH = source.offsetHeight || frame.height;
          const insideShell = point.x >= -8 && point.x <= shellW + 8 && point.y >= -8 && point.y <= shellH + 8;
          if (!insideShell) {
            finishInlinePaper(true);
            $("viewport").focus({ preventScroll: true });
            return;
          }
          const existingBody = stage.querySelector(".inline-body");
          if (existingBody) {
            existingBody.focus({ preventScroll: true });
            const bodyTop = parseFloat(existingBody.style.top) || bodyOffset.y;
            const pos = point.y < bodyTop ? 0 : existingBody.value.length;
            existingBody.setSelectionRange(pos, pos);
            return;
          }
          record();
          const item = { id: createId(), kind: "text", ...paperBodyStyle(note), x: 20, y: Math.max(bodyOffset.y, Math.min(point.y, Math.max(bodyOffset.y, shellH - 58))), w: Math.max(120, frame.width - 40), h: 40, text: "" };
          parts.push(item); render(); stage.querySelector(`[data-edit-item="${item.id}"]`)?.focus({ preventScroll: true });
          return;
        }
        record();
        const item = { id: createId(), kind: "text", ...window.TextStyle.defaults(), ...point, w: 40, h: 40, text: "" };
        parts.push(item);render();stage.querySelector(`[data-edit-item="${item.id}"]`).focus({preventScroll:true});return;
      }
      const before=snapshot();
      if(canvasTool==="pen") {
        record();const item={id:createId(),kind:"ink",...penStyle(),x:0,y:0,w:1,h:1,points:[point]};parts.push(item);const svg=rawNode(item,true);svg.dataset.editItem=item.id;stage.append(svg);gesture={id:event.pointerId,type:"ink",item,node:svg,before};
      } else if(canvasTool==="eraser") {gesture={id:event.pointerId,type:"erase",last:point,before};erase(point,point);}
      else {
        const hit=parts.slice().reverse().find(item=>item.kind==="ink"?strokeTouchesEraser(item,point,point,8/active.camera.scale):point.x>=item.x&&point.x<=item.x+item.w&&point.y>=item.y&&point.y<=item.y+item.h);
        if(hit){if(!selected.has(hit.id)){selected.clear();selected.add(hit.id);}gesture={id:event.pointerId,type:"move",start:point,before};render();}
        else {
          selected.clear();
          const mode = typeof selectMode === "function" ? selectMode() : "lasso";
          const wp = worldPoint(event.clientX, event.clientY);
          gesture={id:event.pointerId,type:"select",mode,start:wp,current:wp,shift:event.shiftKey,points:[wp],before};
          paintLasso(mode === "lasso" ? gesture.points : selectionPolygon(mode, wp, wp, gesture.points, event.shiftKey), mode !== "lasso");
        }
      }
      $("viewport").setPointerCapture(event.pointerId);$("viewport").focus({preventScroll:true});
    }
    function move(event) {
      if(event.pointerId!==gesture?.id)return;
      const point=localPoint(event);
      if(gesture.type==="ink"){gesture.item.points.push(point);if(!updateInkPath(gesture.node,gesture.item))redrawInk(gesture.item);}
      else if(gesture.type==="erase"){erase(gesture.last,point);gesture.last=point;}
      else if(gesture.type==="move") {
        const dx=point.x-gesture.start.x,dy=point.y-gesture.start.y;if(!gesture.recorded&&Math.hypot(dx,dy)*active.camera.scale<3)return;
        if(!gesture.recorded){record();gesture.recorded=true;}
        for(const item of parts.filter(item=>selected.has(item.id))){const before=gesture.before.parts.find(part=>part.id===item.id);item.x=before.x+dx;item.y=before.y+dy;}render();
      } else {
        const wp = worldPoint(event.clientX, event.clientY);
        if (gesture.mode === "lasso") { gesture.points.push(wp); paintLasso(gesture.points); }
        else { gesture.current = wp; gesture.shift = event.shiftKey; paintLasso(selectionPolygon(gesture.mode, gesture.start, wp, gesture.points, event.shiftKey), true); }
      }
    }
    function finish(event,cancel=false) {
      if(event.pointerId!==gesture?.id)return;
      const current=gesture;gesture=null;$("selection-box").hidden=true;
      if(cancel){restore(current.before);if(current.type==="ink"||current.recorded)history.pop();session.updateUndo();return;}
      if(current.type==="ink") {
        const item=current.item,points=item.points,pad=Math.max(3,(item.width || 2.6)/2+1.5),x=Math.min(...points.map(p=>p.x))-pad,y=Math.min(...points.map(p=>p.y))-pad;
        Object.assign(item,{x,y,w:Math.max(...points.map(p=>p.x))-x+pad,h:Math.max(...points.map(p=>p.y))-y+pad,points:points.map(p=>({x:p.x-x,y:p.y-y}))});render();
      } else if(current.type==="select") {
        const shape = current.mode === "lasso" ? current.points : selectionPolygon(current.mode, current.start, current.current || current.start, current.points, current.shift);
        if (closedLasso(shape)) {
          for(const item of parts)if([[item.x,item.y],[item.x+item.w,item.y],[item.x+item.w,item.y+item.h],[item.x,item.y+item.h]].every(([x,y])=>insideLoop(frame.world({x,y}),shape)))selected.add(item.id);
          paintLasso(shape,true);setTimeout(()=>{if(inlineEdit===session&&!canvasGesture&&!gesture)$("selection-box").hidden=true;},100);render();
        }
      }
    }
    function key(event) {
      if(inlineEdit!==session||event.isComposing||event.keyCode===229||event.target.closest("#text-style-controls,#paper-context-menu,#appearance-panel,#agent-drawer,#drawer"))return;
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="z"){event.preventDefault();event.stopImmediatePropagation();session.undoStep(event.shiftKey);return;}
      if((event.ctrlKey||event.metaKey)&&!event.shiftKey&&event.key.toLowerCase()==="y"){event.preventDefault();event.stopImmediatePropagation();session.undoStep(true);return;}
      if(event.key==="Escape") {
        event.preventDefault();event.stopImmediatePropagation();
        const shouldCommit = (window.WorkspacePrefs?.get?.("escBehavior") || "save") !== "cancel";
        finishInlinePaper(shouldCommit);$("viewport").focus({preventScroll:true});
      } else if(event.key==="Enter"&&!event.shiftKey&&!event.target.closest("button")) {
        event.preventDefault();event.stopImmediatePropagation();finishInlinePaper(true);$("viewport").focus({preventScroll:true});
      } else if(["Delete","Backspace"].includes(event.key)&&!event.target.closest("textarea,input")&&selected.size){event.preventDefault();event.stopImmediatePropagation();record();parts=parts.filter(item=>!selected.has(item.id));selected.clear();render();}
    }
    const cancelPointer=event=>finish(event,true);
    $("viewport").addEventListener("pointerdown",down,true);
    document.addEventListener("pointermove",move);
    document.addEventListener("pointerup",finish);
    document.addEventListener("pointercancel",cancelPointer);
    document.addEventListener("keydown",key,true);
    window.addEventListener("resize",positionConfirm);
    window.visualViewport?.addEventListener("resize",positionConfirm);
    window.visualViewport?.addEventListener("scroll",positionConfirm);
    session.cleanup = commit => {
      if(gesture)finish({pointerId:gesture.id},true);
      $("viewport").removeEventListener("pointerdown",down,true);
      document.removeEventListener("pointermove",move);document.removeEventListener("pointerup",finish);document.removeEventListener("pointercancel",cancelPointer);document.removeEventListener("keydown",key,true);
      window.removeEventListener("resize",positionConfirm);
      window.visualViewport?.removeEventListener("resize",positionConfirm);
      window.visualViewport?.removeEventListener("scroll",positionConfirm);
      stage.remove();tools.remove();source.classList.remove("paper-edit-source","paper-edit-keep-shell","editing-paper");restoreShellSize();queuePaperPaint();$("selection-box").hidden=true;
      canvasTool=session.tool;previousCanvasTool=session.previousTool;closePaperMenu(false);
      if(!commit||!session.dirty)return;
      if (session.flushed) {
        for (const k of Object.keys(note)) delete note[k];
        Object.assign(note, structuredClone(session.original));
      }
      checkpoint();
      const prevTitle = String(session.original.paperTitle || "").trim();
      parts=parts.filter(item=>item.kind==="ink"||item.text.trim());
      if (keepShell && window.PaperControls?.measureTightTextWidth) {
        let cursorY = parts.length ? Math.min(...parts.map(item => item.y)) : bodyOffset.y;
        const textOnly = parts.every(item => item.kind === "text");
        for (const item of parts) {
          if (item.kind !== "text") continue;
          const tightW = window.PaperControls.measureTightTextWidth(item, item.w);
          if (tightW > 0 && tightW < item.w) {
            item.w = tightW;
            item.h = textHeight(item.text, item.w, item, true);
          }
          if (textOnly) {
            item.y = cursorY;
            cursorY += item.h;
          }
        }
      }
      const left=parts.length?Math.min(...parts.map(item=>item.x)):bodyOffset.x,top=parts.length?Math.min(...parts.map(item=>item.y)):bodyOffset.y;
      note.contents=parts.map(item=>{const part={...item,x:item.x-left,y:item.y-top};if(temporaryIds.has(part.id))delete part.id;return part;});note.paperTitle=titleValue.trim();note.textStyle=sharedStyle;
      note.text=parts.filter(item=>item.kind==="text").slice().sort((a,b)=>a.y-b.y||a.x-b.x).map(item=>item.text).join("\n");normalizePaperNote(note);
      if (typeof syncLinkedEntityRename === "function") syncLinkedEntityRename(note, prevTitle, note.paperTitle);
      const measure=makePaperArticle(note);measure.style.visibility="hidden";$("notes").append(measure);
      const newBody=offset(measure.querySelector(".paper-contents"),measure),width=measure.offsetWidth,height=measure.offsetHeight;measure.remove();
      if (!parts.length) {
        const center=frame.world({x:frame.width/2,y:frame.height/2});
        note.x=center.x-width/2;note.y=center.y-height/2;
      } else {
        const target=frame.world({x:left,y:top}),angle=(note.tilt || 0)*Math.PI/180,dx=newBody.x-width/2,dy=newBody.y-height/2;
        note.x=target.x-width/2-dx*Math.cos(angle)+dy*Math.sin(angle);note.y=target.y-height/2-dx*Math.sin(angle)-dy*Math.cos(angle);
      }
      renderDraft();
    };
    render();
    if(focusTitle||!parts.some(item=>item.kind==="ink")) {setCanvasTool("text");session.focus(focusTitle);}
    else {setCanvasTool("pen");$("viewport").focus({preventScroll:true});}
  }
  window.CanvasPaperEditor = {start,unpack};
})();
