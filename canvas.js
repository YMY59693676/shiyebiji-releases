"use strict";

const entityKinds = {
  character: { label: "角色" },
  scene: { label: "场景" },
  prop: { label: "道具" },
};
function normalizeEntityKind(value) {
  return Object.hasOwn(entityKinds, value) ? value : "";
}
function entityTermsFor(note) {
  if (!note) return [];
  const raw = String(note.linkTerms || "").trim();
  const list = raw
    ? raw.split(/[,，、;；\s]+/).map(item => item.trim()).filter(Boolean)
    : (normalizeEntityKind(note.entityKind) && String(note.paperTitle || "").trim() ? [String(note.paperTitle).trim()] : []);
  return [...new Set(list)].sort((a, b) => b.length - a.length);
}
function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
if (typeof paperIcons === "object" && paperIcons && !paperIcons["link-2"]) {
  paperIcons["link-2"] = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M9 17H7A5 5 0 0 1 7 7h2"/><path d="M15 7h2a5 5 0 1 1 0 10h-2"/><line x1="8" x2="16" y1="12" y2="12"/></svg>';
}
const DEFAULT_PARAGRAPH_INDENT = "\u3000\u3000";
function applyDefaultParagraphIndent(raw) {
  const lines = String(raw || "").split("\n");
  return lines.map((line, i) => {
    if (!line.trim()) return line;
    if (/^[\u3000 \t]/.test(line)) return line;
    if (isNonBodyParagraphLine(line, lines[i + 1])) return line;
    return DEFAULT_PARAGRAPH_INDENT + line;
  }).join("\n");
}
function leadingSpaceInfo(line) {
  const m = String(line || "").match(/^([\u3000 ]*)/);
  const prefix = m ? m[1] : "";
  const count = prefix.length;
  return {
    prefix,
    count,
    allAscii: count > 0 && /^ +$/.test(prefix),
    allFullWidth: count > 0 && /^[\u3000]+$/.test(prefix),
  };
}
function lineAtOffset(text, pos) {
  const safePos = Math.max(0, Math.min(text.length, pos ?? text.length));
  const lines = text.split("\n");
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    const end = offset + lines[i].length;
    if (safePos <= end || i === lines.length - 1) {
      return { lineIndex: i, col: safePos - offset, lineStart: offset, lines };
    }
    offset = end + 1;
  }
  return { lineIndex: 0, col: 0, lineStart: 0, lines };
}
function offsetForLineCol(lines, lineIndex, col) {
  let offset = 0;
  for (let i = 0; i < lineIndex && i < lines.length; i++) offset += lines[i].length + 1;
  return offset + Math.min(col, (lines[lineIndex] || "").length);
}
function insertIndentedNewline(field) {
  const start = field.selectionStart ?? field.value.length;
  const end = field.selectionEnd ?? start;
  const { lines, lineIndex } = lineAtOffset(field.value, start);
  const curInfo = leadingSpaceInfo(lines[lineIndex] || "");
  const insertion = curInfo.count === 2 ? ("\n" + DEFAULT_PARAGRAPH_INDENT) : "\n";
  field.value = field.value.slice(0, start) + insertion + field.value.slice(end);
  const nextPos = start + insertion.length;
  field.setSelectionRange(nextPos, nextPos);
  field._clearSmartIndentCascade?.();
  field.dispatchEvent(new Event("input", { bubbles: true }));
}
function attachSmartIndent(field) {
  if (!field || field._smartIndentBound) return;
  field._smartIndentBound = true;
  let activeCascade = null;
  let prev = { lineIndex: -1, count: -1, collapsed: true };

  const snapshotPrev = () => {
    const { lineIndex, col, lines } = lineAtOffset(field.value, field.selectionStart);
    const info = leadingSpaceInfo(lines[lineIndex] || "");
    prev = { lineIndex, count: info.count, collapsed: field.selectionStart === field.selectionEnd };
    if (activeCascade && (lineIndex !== activeCascade.lineIndex || col > info.count)) {
      activeCascade = null;
    }
  };
  field._clearSmartIndentCascade = () => { activeCascade = null; snapshotPrev(); };

  field.addEventListener("focus", snapshotPrev);
  field.addEventListener("keydown", snapshotPrev, true);
  field.addEventListener("pointerup", snapshotPrev);
  field.addEventListener("keyup", snapshotPrev);
  field.addEventListener("blur", () => { activeCascade = null; });

  field.addEventListener("input", event => {
    if (event.isComposing) return;
    const { lineIndex, col, lines } = lineAtOffset(field.value, field.selectionStart);
    const curLine = lines[lineIndex] || "";
    const info = leadingSpaceInfo(curLine);

    // 1. If a cascade is active on this line and user moves away or changes space count away from 2
    if (activeCascade) {
      if (lineIndex !== activeCascade.lineIndex || col > info.count) {
        activeCascade = null;
        prev = { lineIndex, count: info.count };
        return;
      }
      if (info.count !== 2) {
        const cascade = activeCascade;
        activeCascade = null;
        for (const idx of cascade.cascadedLines) {
          if (idx < lines.length && lines[idx].startsWith(DEFAULT_PARAGRAPH_INDENT)) {
            lines[idx] = lines[idx].slice(2);
          }
        }
        if (cascade.convertedFromAscii) {
          // Restore full-width spaces back to plain spaces when going to 1 or 3+ spaces
          lines[lineIndex] = " ".repeat(info.count) + curLine.slice(info.count);
        }
        field.value = lines.join("\n");
        const nextPos = offsetForLineCol(lines, lineIndex, Math.min(col, info.count));
        field.setSelectionRange(nextPos, nextPos);
        prev = { lineIndex, count: info.count };
        return;
      }
      prev = { lineIndex, count: info.count };
      return;
    }

    // 2. Trigger Rule 2 when user manually advances from 1 leading space -> exactly 2 leading spaces
    if (prev.collapsed && prev.lineIndex === lineIndex && prev.count === 1 && info.count === 2 && col <= 2) {
      const convertedFromAscii = info.allAscii;
      if (convertedFromAscii) {
        lines[lineIndex] = DEFAULT_PARAGRAPH_INDENT + curLine.slice(2);
      }
      const cascadedLines = new Set();
      for (let j = lineIndex + 1; j < lines.length; j++) {
        const target = lines[j];
        if (!target.trim()) continue;
        if (/^[\u3000 \t]/.test(target)) continue;
        if (isNonBodyParagraphLine(target, lines[j + 1])) continue;
        lines[j] = DEFAULT_PARAGRAPH_INDENT + target;
        cascadedLines.add(j);
      }
      activeCascade = { lineIndex, convertedFromAscii, cascadedLines };
      if (convertedFromAscii || cascadedLines.size > 0) {
        field.value = lines.join("\n");
        const nextPos = offsetForLineCol(lines, lineIndex, 2);
        field.setSelectionRange(nextPos, nextPos);
        prev = { lineIndex, count: 2 };
        return;
      }
    }

    prev = { lineIndex, count: info.count };
  });
}
function isNonBodyParagraphLine(line, nextLine = "") {
  const trimmed = String(line || "").trim();
  const nextTrimmed = String(nextLine || "").trim();
  if (!trimmed) return false;
  if (/^(?:第[一二三四五六七八九十百千0-9]+[场幕章回节集]|(?:[一二三四五六七八九十]+|[0-9]+)[、.．]\s*(?:外景|内景|内外景)|(?:外景|内景|内外景)\s+)/.test(trimmed)) return true;
  if (nextTrimmed && !/^(?:第[一二三四五六七八九十百千0-9]+[场幕章回节集]|(?:外景|内景|内外景)\s+)/.test(nextTrimmed) && trimmed.length <= 24 && !/[。！？!?；;：:，,、]$/.test(trimmed) && (trimmed.length <= 5 || /^[一-龥A-Za-z0-9·]{1,8}[（(][^）)]{1,18}[）)]$/.test(trimmed))) return true;
  return false;
}
function renderPaperTextContent(textNode, raw, highlightRegex = null, highlightKind = "", noteId = null, allowImageRefs = false) {
  const ns = textNode.namespaceURI;
  const lines = String(raw || "").split("\n");
  const frag = document.createDocumentFragment();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const p = ns === "http://www.w3.org/1999/xhtml" ? document.createElementNS(ns, "p") : document.createElement("p");
    p.className = isNonBodyParagraphLine(line, lines[i + 1]) ? "paper-para no-indent" : "paper-para";
    if (!line) {
      p.textContent = "\u00a0";
    } else if (allowImageRefs && window.ImageRefs?.appendLineWithImageRefs) {
      window.ImageRefs.appendLineWithImageRefs(p, line, highlightRegex, highlightKind, noteId);
    } else if (highlightRegex) {
      highlightRegex.lastIndex = 0;
      let last = 0, match;
      while ((match = highlightRegex.exec(line)) !== null) {
        if (match.index > last) p.append(document.createTextNode(line.slice(last, match.index)));
        const mark = make("mark", "entity-highlight", match[0]);
        mark.dataset.entityKind = highlightKind;
        p.append(mark);
        last = match.index + match[0].length;
      }
      if (last < line.length) p.append(document.createTextNode(line.slice(last)));
    } else {
      p.textContent = line;
    }
    frag.append(p);
  }
  textNode.replaceChildren(frag);
}
function clearActiveEntityHighlights(notesWrap) {
  if (!notesWrap) return;
  for (const textNode of notesWrap.querySelectorAll(".paper-text[data-raw-text]")) {
    if (textNode.querySelector("mark.entity-highlight")) {
      const noteId = textNode.closest(".paper-note")?.dataset.note || null;
      renderPaperTextContent(textNode, textNode.dataset.rawText, null, "", noteId, true);
    }
  }
  for (const article of notesWrap.children) delete article._hlAppliedSig;
  notesWrap._hasEntityMarks = false;
  notesWrap._activeHlSig = "";
}
function applyLinkedEntityHighlights(selectedIds = []) {
  const notesWrap = $("notes");
  if (!notesWrap) return;
  if (!active || inlineEdit || noteDrag?.ghost || selectedIds.length !== 1) {
    if (notesWrap._hasEntityMarks) clearActiveEntityHighlights(notesWrap);
    return;
  }
  const source = active.notes.find(note => note.id === selectedIds[0]);
  const terms = entityTermsFor(source);
  if (!terms.length) {
    if (notesWrap._hasEntityMarks) clearActiveEntityHighlights(notesWrap);
    return;
  }
  const peers = new Set();
  for (const link of active.connections || []) {
    if (link.from === source.id) peers.add(link.to);
    else if (link.to === source.id) peers.add(link.from);
  }
  if (!peers.size) {
    if (notesWrap._hasEntityMarks) clearActiveEntityHighlights(notesWrap);
    return;
  }
  const kind = normalizeEntityKind(source.entityKind) || "custom";
  const sig = `${active.id}:${source.id}:${kind}:${terms.join("\u0001")}:${[...peers].sort().join(",")}`;
  if (notesWrap._activeHlSig === sig) {
    let allPeersSynced = true;
    for (const article of notesWrap.children) {
      if (peers.has(article.dataset.note) && article._hlAppliedSig !== sig) {
        allPeersSynced = false;
        break;
      }
    }
    if (allPeersSynced) return;
  }
  if (notesWrap._hasEntityMarks) clearActiveEntityHighlights(notesWrap);
  const regex = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "g");
  let markedAny = false;
  for (const article of notesWrap.children) {
    if (!peers.has(article.dataset.note)) continue;
    article._hlAppliedSig = sig;
    for (const textNode of article.querySelectorAll(".paper-text[data-raw-text]")) {
      const full = textNode.dataset.rawText;
      if (!regex.test(full)) { regex.lastIndex = 0; continue; }
      regex.lastIndex = 0;
      renderPaperTextContent(textNode, full, regex, kind, article.dataset.note, true);
      markedAny = true;
    }
  }
  notesWrap._hasEntityMarks = markedAny;
  notesWrap._activeHlSig = sig;
}
function editPaperEntityLink(note) {
  const form = make("form", "dialog-form");
  const kindWrap = make("label", "", "实体分类");
  const select = make("select");
  select.name = "entityKind";
  for (const [val, label] of [["", "不设分类"], ["character", "角色"], ["scene", "场景"], ["prop", "道具"]]) {
    const opt = make("option", "", label);
    opt.value = val;
    select.append(opt);
  }
  select.value = normalizeEntityKind(note.entityKind);
  kindWrap.append(select);
  const termsWrap = make("label", "", "关联高亮词（多个词用顿号或逗号分隔，留空则默认按标题匹配；修改本纸片标题时会自动同步替换关联正文中的旧名称）");
  const input = make("input");
  input.name = "linkTerms";
  input.maxLength = 160;
  input.placeholder = note.paperTitle ? `默认：${note.paperTitle}` : "例如：周沉、老周";
  input.value = note.linkTerms || "";
  termsWrap.append(input);
  const imgUploader = window.ImageRefs?.buildImageUploadControl(note.image || "", () => {}, "关联配图（支持透明 PNG，悬停/点击正文名词弹出此图）");
  const submit = button("保存设置", null, "primary");
  submit.type = "submit";
  form.append(kindWrap, termsWrap);
  if (imgUploader) form.append(imgUploader.element);
  form.append(submit);
  form.addEventListener("submit", event => {
    event.preventDefault();
    checkpoint();
    const kind = normalizeEntityKind(select.value);
    const terms = input.value.trim();
    const imgSrc = imgUploader?.getValue() || "";
    if (kind) note.entityKind = kind; else delete note.entityKind;
    if (terms) note.linkTerms = terms; else delete note.linkTerms;
    if (imgSrc) note.image = imgSrc; else delete note.image;
    $("dialog").close();
    updateEditor();
    window.PaperControls?.select(note.id);
  });
  showDialog("实体链接与配图", form);
  select.focus();
}
function autoLinkTermsFor(note) {
  const explicit = entityTermsFor(note);
  if (explicit.length) return explicit;
  const title = String(note?.paperTitle || "").trim();
  return title.length >= 2 ? [title] : [];
}
function hasConnectionBetween(a, b) {
  return (active?.connections || []).some(link => (link.from === a && link.to === b) || (link.from === b && link.to === a));
}
const autoLinkCommonSurnames = "王李张刘陈杨黄赵周吴徐孙马朱胡郭何林罗高郑梁谢宋唐许邓冯韩曹曾彭萧蔡潘田董袁于余叶蒋杜苏魏程吕丁沈任姚卢傅钟姜崔谭廖范汪陆金石戴贾韦夏邱方侯邹熊孟秦白江阎薛尹段雷黎史龙陶贺顾毛郝龚邵万钱严覃武戚莫孔向汤乔赖文";
const autoLinkWordSegmenter = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter("zh-CN", { granularity: "word" }) : null;
const autoLinkStopwords = new Set([
  "没有", "已经", "终于", "但是", "可是", "虽然", "如果", "因为", "所以", "然后", "于是", "此时", "这时", "那里", "这里",
  "自己", "我们", "你们", "他们", "她们", "两人", "众人", "大家", "师傅", "房东", "外景", "内景", "时间", "东西", "时候",
  "什么", "怎么", "这样", "那样", "一样", "一直", "一起", "一边", "一点", "一切", "还是", "只是", "就是", "不是", "都是",
  "却是", "正是", "原本", "忽然", "突然", "仿佛", "似乎", "竟然", "居然", "其实", "本来", "原来", "最后", "最先", "刚才",
  "刚刚", "现在", "今天", "明天", "昨天", "今晚", "那天", "那晚", "上午", "下午", "傍晚", "清晨", "深夜", "晚上", "白天",
  "窗外", "门外", "远处", "对面", "旁边", "身后", "面前", "心里", "手里", "眼里", "嘴边", "空中", "雨中", "雾中", "江面",
  "风衣", "大衣", "书包", "地板", "话音", "眼神", "身影", "声音", "目光", "脸色", "手背", "手指", "空气", "灯光", "太阳",
  "雨水", "暴雨", "浓雾", "江雾", "渡轮", "货车", "车厢", "公交", "末班", "高窗", "铁门", "走廊", "楼道", "台里", "城东",
  "老式", "老屋", "老旧", "老师", "老板", "老台", "老广", "广播", "档案", "院落", "白墙", "高楼", "高峰", "高低", "高原",
  "林立", "江城", "方才", "方向", "方案", "方便", "方式", "地方", "白昼", "白天", "黑夜", "金黄", "石板", "田野", "历史"
]);
function isDictionaryWord(term) {
  if (!autoLinkWordSegmenter || term.length < 2) return false;
  const parts = [...autoLinkWordSegmenter.segment(term)].map(s => s.segment);
  return parts.length === 1;
}
function wordBoundarySet(text) {
  const boundaries = new Set([0, text.length]);
  if (!autoLinkWordSegmenter) return null;
  for (const seg of autoLinkWordSegmenter.segment(text)) {
    boundaries.add(seg.index);
    boundaries.add(seg.index + seg.segment.length);
  }
  return boundaries;
}
function extractEntitiesFromText(note) {
  const text = paperText(note);
  if (!text || !text.trim()) return [];
  const found = new Map();
  const add = (name, kind, boost = 0) => {
    const clean = String(name || "").trim();
    if (clean.length < 2 || clean.length > 10) return;
    if (autoLinkStopwords.has(clean)) return;
    if (note.paperTitle && clean === note.paperTitle.trim()) return;
    if (!text.includes(clean)) return;
    const count = text.split(clean).length - 1;
    const score = count * 3 + boost;
    const existing = found.get(clean);
    if (!existing || score > existing.score) found.set(clean, { name: clean, kind, count, score });
  };
  const lines = text.split("\n");
  let screenplayCues = 0;
  // Pass 1: High-confidence structural extraction (screenplay scene headings & speaker cues)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const sceneHead = line.match(/(?:外景|内景|内外景)\s+([^\s，。！？、；：（）()]{2,12})/);
    if (sceneHead) {
      add(sceneHead[1], "scene", 16);
      screenplayCues++;
      continue;
    }
    if (isNonBodyParagraphLine(line, lines[i + 1])) {
      const cue = line.replace(/[（(][^）)]*[）)]/g, "").trim();
      if (cue.length >= 2 && cue.length <= 5 && !/(?:磁带|录音|画外音|广播|旁白|字幕|电话|系统|收音机|场|幕|章|节|外景|内景)/.test(cue)) {
        add(cue, "character", 18);
        screenplayCues++;
      }
    }
  }
  // Pass 2: Prose scenes & props (locked BEFORE prose character guessing)
  const sceneRe = /(?:走进|来到|回到|停在|穿过|走出|离开|踏入|站在|坐在|藏在)[^，。！？、；：\n]{0,6}?([一-龥]{1,5}(?:老渡口|渡口|老站台|站台|车站|客舱|档案室|院落|教室|医院|便利店|咖啡馆|旧书店|书店|阁楼|楼道|老屋|阳台|厨房|走廊|天台|老码头|码头|电话亭|影院|操场|客厅|办公室|广播站|巷口))/g;
  for (const m of text.matchAll(sceneRe)) {
    const clean = m[1].replace(/^(?:的|着|这|那|一|个|片|座|间|空荡的|锈蚀的|老旧的|熟悉的|潮湿的)/, "");
    add(clean, "scene", 8);
  }
  // Generic item head nouns + rule-based naming & salience scoring (no story-specific hardcoding)
  const propHead = "(?:怀表|手表|磁带|录音带|母带|船票|车票|票根|雨伞|折伞|伞|台灯|钥匙|瓷碗|茶杯|错题本|笔记本|日记本|画筒|信封|明信片|毕业照|合照|照片|饼干盒|铁盒|随身听|手电|耳机|橡皮|钢笔|毛巾|背包|戒指|书签|画册|目镜|镊子|文件袋|档案袋|玉佩|手帕|项链)";
  const propNumberRe = new RegExp(`((?:第?[一二三四五六七八九十百千0-9]+|[A-Za-z0-9]+)号(?:的)?${propHead})`, "g");
  const propQuantRe = new RegExp(`(?:一(?:把|枚|盘|张|本|只|盏|封|件|盒|根|条|块|支|串|副|部|台|架|双|对|瓶|杯|袋|叠)|那(?:把|枚|盘|张|本|只|盏|封|件|盒)|半张|两张)[^，。！？、；：\n]{0,6}?([一-龥0-9A-Za-z]{0,5}${propHead})`, "g");
  const propHeadRe = new RegExp(`(${propHead})$`);
  const genericAdjOnly = /^[旧新大小长短破黑红白蓝绿灰棕黄轻重小老的]+$/;
  const propCandidates = new Map();
  const recordProp = (rawName, numbered = false) => {
    const clean = String(rawName || "").replace(/^.*(?:的|着)/, "").trim();
    const headMatch = clean.match(propHeadRe);
    if (!headMatch || clean.length < 2 || clean.length > 10) return;
    const head = headMatch[1];
    const modifier = clean.slice(0, clean.length - head.length);
    const hasUniqueNumber = numbered || /^(?:第?[一二三四五六七八九十百千0-9]+|[A-Za-z0-9]+)号$/.test(modifier);
    const hasSpecificModifier = modifier.length >= 2 && !genericAdjOnly.test(modifier);
    const headMentions = text.split(head).length - 1;
    const exactMentions = text.split(clean).length - 1;
    const qualifies = hasUniqueNumber
      || (hasSpecificModifier && (headMentions >= 2 || text.length <= 220))
      || (!hasUniqueNumber && !hasSpecificModifier && headMentions >= 3 && text.length <= 500);
    if (!qualifies) return;
    const tierBoost = hasUniqueNumber ? 14 : (hasSpecificModifier ? 9 : 4);
    const prev = propCandidates.get(head);
    if (!prev || tierBoost > prev.tierBoost || (tierBoost === prev.tierBoost && clean.length > prev.name.length)) {
      propCandidates.set(head, { name: clean, tierBoost, mentions: Math.max(exactMentions, headMentions) });
    }
  };
  for (const m of text.matchAll(propNumberRe)) recordProp(m[1], true);
  for (const m of text.matchAll(propQuantRe)) recordProp(m[1], false);
  for (const { name, tierBoost, mentions } of propCandidates.values()) {
    add(name, "prop", tierBoost + Math.min(8, mentions));
  }
  // Pass 3: Mask all already-recognized scene/prop/speaker spans so prose character scan NEVER slices into them
  let masked = text;
  const protectedTerms = [...found.keys()].sort((a, b) => b.length - a.length);
  for (const term of protectedTerms) {
    masked = masked.split(term).join("¶".repeat(term.length));
  }
  const boundaries = wordBoundarySet(masked);
  const validBoundary = (start, end) => !boundaries || (boundaries.has(start) && boundaries.has(end));
  // Only run aggressive prose character guessing when NOT already covered by screenplay speaker cues,
  // OR when a clear title/verb-anchored non-dictionary name appears on strict word boundaries
  if (screenplayCues < 2) {
    const prefixTitleRe = new RegExp(`(?:[老小阿][${autoLinkCommonSurnames}]|[${autoLinkCommonSurnames}](?:伯|叔|姨|姐|哥|总|医生|先生|女士|小姐))`, "g");
    for (const m of masked.matchAll(prefixTitleRe)) {
      const cand = m[0], start = m.index, end = start + cand.length;
      if (!validBoundary(start, end) || isDictionaryWord(cand)) continue;
      add(cand, "character", 6);
    }
    const personVerbRe = new RegExp(`([${autoLinkCommonSurnames}][一-龥]{1,2})(?=(?:说|问|笑|看|望|走进|走出|走近|转身|转过身|低头|抬头|撑着|背着|冲进|摘下|按住|沉默|点头|摇头|轻声|冷声|笑道|答道|递来|递给|接过|打开|合上|停在|伸手|侧身|坐在|站在|决定|要去|把))`, "g");
    for (const m of masked.matchAll(personVerbRe)) {
      const cand = m[1], start = m.index, end = start + cand.length;
      if (!validBoundary(start, end) || isDictionaryWord(cand)) continue;
      if (!/[的了着过在把被将让给向从到又也都还只就]/.test(cand)) add(cand, "character", 5);
    }
  }
  // Cross-kind deduplication: longer/higher-confidence entity ALWAYS suppresses any overlapping substring regardless of kind
  const list = [...found.values()].sort((a, b) => b.score - a.score || b.name.length - a.name.length || b.count - a.count);
  const deduped = [];
  for (const item of list) {
    if (deduped.some(kept => kept.name.includes(item.name) || item.name.includes(kept.name))) continue;
    deduped.push(item);
  }
  const orderRank = { character: 0, scene: 1, prop: 2 };
  return deduped.slice(0, 6).sort((a, b) => orderRank[a.kind] - orderRank[b.kind] || b.score - a.score);
}
function placeAutoLinkedCard(sourceNote, cardWidth, cardHeight, occupied) {
  const gapX = 96, gapY = 34;
  const overlaps = (x, y, w, h) => occupied.some(box => x < box.x + box.w + 24 && x + w + 24 > box.x && y < box.y + box.h + 24 && y + h + 24 > box.y);
  const cols = [sourceNote.x - cardWidth - gapX, sourceNote.x + (sourceNote.width || 360) + gapX, sourceNote.x - (cardWidth + gapX) * 2];
  for (const colX of cols) {
    for (let step = 0; step < 14; step++) {
      const y = sourceNote.y + step * (cardHeight + gapY);
      if (!overlaps(colX, y, cardWidth, cardHeight)) return { x: Math.round(colX), y: Math.round(y) };
    }
  }
  const maxY = Math.max(sourceNote.y, ...occupied.map(b => b.y + b.h));
  return { x: Math.round(sourceNote.x - cardWidth - gapX), y: Math.round(maxY + gapY) };
}
function autoLinkPaper(note) {
  if (!active || !note) return 0;
  const myText = paperText(note);
  const myTerms = autoLinkTermsFor(note);
  const pendingLinks = [];
  const linkedNoteIds = new Set();
  for (const other of active.notes) {
    if (other.id === note.id) continue;
    if (hasConnectionBetween(note.id, other.id)) { linkedNoteIds.add(other.id); continue; }
    const otherTerms = autoLinkTermsFor(other);
    const otherText = paperText(other);
    const noteMentionsOther = myText && otherTerms.some(term => term.length >= 2 && myText.includes(term));
    const otherMentionsNote = otherText && myTerms.some(term => term.length >= 2 && otherText.includes(term));
    if (noteMentionsOther) {
      const label = normalizeEntityKind(other.entityKind) ? entityKinds[other.entityKind].label : "自动链接";
      pendingLinks.push({ from: note.id, to: other.id, text: label, child: other, term: otherTerms[0] });
      linkedNoteIds.add(other.id);
    } else if (otherMentionsNote) {
      const label = normalizeEntityKind(note.entityKind) ? entityKinds[note.entityKind].label : "自动链接";
      pendingLinks.push({ from: other.id, to: note.id, text: label, child: note, term: myTerms[0] });
      linkedNoteIds.add(other.id);
    }
  }
  // Auto-extract character / scene / prop entities from non-entity story/paragraph note text and create missing entity paper cards
  const extracted = !normalizeEntityKind(note.entityKind) && myText.length >= 24 ? extractEntitiesFromText(note) : [];
  const pendingCards = [];
  const existingMatchesEntity = entityName => active.notes.some(other => {
    if (other.id === note.id) return false;
    const t = String(other.paperTitle || "").trim();
    const terms = entityTermsFor(other);
    return t === entityName || terms.includes(entityName) || (t.length >= 2 && (t.includes(entityName) || entityName.includes(t)));
  });
  for (const entity of extracted) {
    if (existingMatchesEntity(entity.name)) continue;
    pendingCards.push(entity);
  }
  if (!pendingLinks.length && !pendingCards.length) {
    if (typeof showToast === "function") showToast("已全部关联，未发现新的角色、场景或道具");
    return 0;
  }
  checkpoint();
  active.connections ||= [];
  const nextLinkStyle = () => window.PaperLinks?.defaultStyle?.() || structuredClone(active.linkStyle || { route: "curve", pattern: "solid", width: 4, color: "#87967b", arrows: "none" });
  for (const item of pendingLinks) {
    active.connections.push({ id: createId(), from: item.from, to: item.to, text: item.text, ink: [], style: nextLinkStyle() });
    if (!String(item.child.linkTerms || "").trim() && item.term) item.child.linkTerms = item.term;
  }
  const occupied = active.notes.map(n => ({ x: n.x, y: n.y, w: n.width || 300, h: (n.contentHeight || 120) + 90 }));
  const createdNotes = [];
  const tilts = [-1.2, 1.0, -0.9, 1.2, -1.1, 0.8];
  for (let i = 0; i < pendingCards.length; i++) {
    const entity = pendingCards[i];
    const draftCard = {
      id: createId(),
      title: entity.name,
      paperTitle: entity.name,
      entityKind: entity.kind,
      linkTerms: entity.name,
      body: "",
      x: 0,
      y: 0,
      width: 160,
      tilt: tilts[i % tilts.length],
    };
    normalizePaperNote(draftCard);
    const estH = 118;
    const pos = placeAutoLinkedCard(note, draftCard.width, estH, occupied);
    draftCard.x = pos.x;
    draftCard.y = pos.y;
    occupied.push({ x: pos.x, y: pos.y, w: draftCard.width, h: estH });
    active.notes.push(draftCard);
    active.connections.push({ id: createId(), from: note.id, to: draftCard.id, text: entityKinds[entity.kind].label, ink: [], style: nextLinkStyle() });
    createdNotes.push(draftCard);
  }
  updateEditor();
  window.PaperControls?.select(createdNotes[0]?.id || note.id);
  const totalLinks = pendingLinks.length + createdNotes.length;
  if (typeof showToast === "function") {
    showToast(createdNotes.length
      ? `已自动识别并生成 ${createdNotes.length} 张关联纸片、建立 ${totalLinks} 条连线`
      : `已自动建立 ${totalLinks} 条关联连线`);
  }
  return totalLinks;
}
function syncLinkedEntityRename(note, oldTitle, newTitle) {
  if (!active || !note) return 0;
  const from = String(oldTitle || "").trim();
  const to = String(newTitle || "").trim();
  if (!from || !to || from === to) return 0;
  const peerIds = new Set();
  for (const link of active.connections || []) {
    if (link.from === note.id) peerIds.add(link.to);
    else if (link.to === note.id) peerIds.add(link.from);
  }
  if (!peerIds.size) return 0;
  const currentTerms = entityTermsFor(note);
  const isEntity = !!normalizeEntityKind(note.entityKind) || currentTerms.includes(from);
  if (!isEntity && from.length < 2) return 0;
  let replacedCount = 0;
  const updatedPeers = [];
  for (const peer of active.notes) {
    if (!peerIds.has(peer.id)) continue;
    let peerChanged = false;
    for (const item of peer.contents || []) {
      if (item.kind !== "text" || !item.text || !item.text.includes(from)) continue;
      const segments = item.text.split(from);
      replacedCount += segments.length - 1;
      item.text = segments.join(to);
      item.h = textHeight(item.text, item.w, item, true);
      peerChanged = true;
    }
    if (peerChanged) {
      peer.text = peer.contents.filter(item => item.kind === "text").slice().sort((a, b) => a.y - b.y || a.x - b.x).map(item => item.text).join("\n");
      normalizePaperNote(peer);
      updatedPeers.push(peer);
    }
  }
  if (isEntity || replacedCount > 0) {
    const raw = String(note.linkTerms || "").trim();
    if (raw) {
      note.linkTerms = raw.split(/([,，、;；\s]+)/).map(tok => tok.trim() === from ? to : tok).join("");
    } else if (replacedCount > 0) {
      note.linkTerms = to;
    }
  }
  const notesWrap = $("notes");
  if (notesWrap) {
    for (const peer of updatedPeers) {
      const existing = notesWrap.querySelector(`[data-note="${peer.id}"]`);
      if (existing) existing.replaceWith(makePaperArticle(peer));
    }
  }
  if (replacedCount > 0 && typeof showToast === "function") {
    showToast(`已同步将关联正文中的「${from}」改为「${to}」（共 ${replacedCount} 处）`);
  }
  return replacedCount;
}
let canvasTool = "select";
let previousCanvasTool = "text";
const penColors = [
  { value: "#3c4b36", label: "墨绿" },
  { value: "#222521", label: "墨黑" },
  { value: "#2f4b6e", label: "靛蓝" },
  { value: "#8f4437", label: "赭红" },
  { value: "#6e756a", label: "暖灰" },
];
const penWidths = [
  { value: 1.8, label: "细笔" },
  { value: 2.6, label: "常规" },
  { value: 4.2, label: "粗笔" },
  { value: 6.5, label: "加粗" },
];
function penStyle(value = state.penStyle) {
  const color = penColors.some(item => item.value === value?.color) ? value.color : penColors[0].value;
  const width = Number.isFinite(Number(value?.width)) ? clamp(Number(value.width), 1, 12) : 2.6;
  return { color, width };
}
state.penStyle = penStyle(state.penStyle);
function inkPathData(points, offsetX = 0, offsetY = 0) {
  return points.map((point, index) => `${index ? "L" : "M"}${offsetX + point.x},${offsetY + point.y}`).join(" ") + (points.length === 1 ? " l.1,.1" : "");
}
function applyInkStroke(path, item) {
  if (typeof item?.color === "string" && /^#[\da-f]{6}$/i.test(item.color)) {
    path.setAttribute("stroke", item.color); path.style.stroke = item.color;
  }
  const w = Number(item?.width);
  if (Number.isFinite(w) && w > 0) {
    const safeW = clamp(w, 0.5, 24);
    path.setAttribute("stroke-width", String(safeW)); path.style.strokeWidth = `${safeW}px`;
  }
}
function updateInkPath(node, item) {
  const path = node?.querySelector("path");
  if (!path) return false;
  path.setAttribute("d", inkPathData(item.points));
  return true;
}
const penStyleBar = make("div", "pen-style-bar");
penStyleBar.id = "pen-style-bar";
penStyleBar.hidden = true;
penStyleBar.setAttribute("role", "toolbar");
penStyleBar.setAttribute("aria-label", "手写笔颜色与粗细");
penStyleBar.addEventListener("pointerdown", event => event.stopPropagation());
penStyleBar.addEventListener("click", event => event.stopPropagation());
let penStyleOpen = false;
let penStyleCloseTimer = 0;
let penStyleFadeTimer = 0;
function cancelPenStyleTimers() {
  clearTimeout(penStyleCloseTimer);
  clearTimeout(penStyleFadeTimer);
  penStyleBar.classList.remove("closing");
}
function setPenStyleOpen(open, fade = false) {
  cancelPenStyleTimers();
  const next = !!open && !!active && !$("editor").hidden && canvasTool === "pen";
  if (next) {
    penStyleOpen = true;
    renderPenStyleBar();
    return;
  }
  penStyleOpen = false;
  if (fade && !penStyleBar.hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    penStyleBar.classList.add("closing");
    penStyleFadeTimer = setTimeout(() => {
      penStyleBar.classList.remove("closing");
      if (!penStyleOpen) penStyleBar.hidden = true;
    }, 360);
    return;
  }
  renderPenStyleBar();
}
function schedulePenStyleFade() {
  if (!penStyleOpen) return;
  clearTimeout(penStyleCloseTimer);
  penStyleCloseTimer = setTimeout(() => {
    if (!penStyleBar.matches(":hover") && !canvasToolsBar?.matches(":hover")) setPenStyleOpen(false, true);
  }, 2000);
}
function renderPenStyleBar() {
  const shown = !!active && !$("editor").hidden && canvasTool === "pen" && penStyleOpen;
  if (!shown) { penStyleBar.classList.remove("closing"); penStyleBar.hidden = true; return; }
  penStyleBar.classList.remove("closing");
  penStyleBar.hidden = false;
  const current = penStyle();
  if (!penStyleBar.children.length) {
    const colors = make("div", "pen-style-group");
    for (const option of penColors) {
      const swatch = button("", () => { state.penStyle = penStyle({ ...penStyle(), color: option.value }); save(); renderPenStyleBar(); }, "pen-color-swatch");
      swatch.dataset.penColor = option.value;
      swatch.style.setProperty("--pen-swatch", option.value);
      swatch.title = option.label;
      swatch.setAttribute("aria-label", `笔色：${option.label}`);
      colors.append(swatch);
    }
    const divider = make("span", "pen-style-divider"); divider.setAttribute("aria-hidden", "true");
    const widths = make("div", "pen-style-group");
    for (const option of penWidths) {
      const control = button("", () => { state.penStyle = penStyle({ ...penStyle(), width: option.value }); save(); renderPenStyleBar(); }, "pen-width-choice");
      control.dataset.penWidth = String(option.value);
      control.title = `${option.label} (${option.value}px)`;
      control.setAttribute("aria-label", `笔迹粗细：${option.label}`);
      const dot = make("span", "pen-width-dot");
      dot.style.setProperty("--pen-size", `${Math.max(4, Math.min(13, option.value * 1.9))}px`);
      control.append(dot);
      widths.append(control);
    }
    penStyleBar.append(colors, divider, widths);
  }
  penStyleBar.querySelectorAll("[data-pen-color]").forEach(node => node.setAttribute("aria-pressed", String(node.dataset.penColor === current.color)));
  penStyleBar.querySelectorAll("[data-pen-width]").forEach(node => {
    node.setAttribute("aria-pressed", String(Number(node.dataset.penWidth) === current.width));
    node.style.setProperty("--pen-swatch", current.color);
  });
}
const selectModes = [
  { value: "lasso", label: "套索", title: "自由套索 · 任意圈选", icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 22a5 5 0 0 1-2-4"/><path d="M7 16.93c.96.43 1.96.74 2.99.91"/><path d="M3.34 14A6.8 6.8 0 0 1 2 10c0-4.42 4.48-8 10-8s10 3.58 10 8a7.19 7.19 0 0 1-.33 2"/><path d="M5 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"/><path d="M14.33 22h-.09a.35.35 0 0 1-.24-.32v-10a.34.34 0 0 1 .33-.34c.08 0 .15.03.21.08l7.34 6a.33.33 0 0 1-.21.59h-4.49l-2.57 3.85a.35.35 0 0 1-.28.14z"/></svg>' },
  { value: "rect", label: "框选", title: "矩形框选 · 拖出方框选择", icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" stroke-dasharray="4 3"/></svg>' },
  { value: "circle", label: "圆选", title: "圆形选区 · 拖出圆或椭圆（按住 Shift 为正圆）", icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" stroke-dasharray="4 3"/></svg>' },
];
function selectMode(value = state?.selectMode) {
  return selectModes.some(item => item.value === value) ? value : "lasso";
}
function selectionPolygon(mode, start, end, points = [], shift = false) {
  if (mode === "rect") {
    const x1 = Math.min(start.x, end.x), x2 = Math.max(start.x, end.x);
    const y1 = Math.min(start.y, end.y), y2 = Math.max(start.y, end.y);
    return [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }];
  }
  if (mode === "circle") {
    let rx = Math.abs(end.x - start.x) / 2, ry = Math.abs(end.y - start.y) / 2;
    let cx = (start.x + end.x) / 2, cy = (start.y + end.y) / 2;
    if (shift) {
      const r = Math.max(rx, ry);
      rx = ry = r;
      cx = start.x + Math.sign(end.x - start.x || 1) * r;
      cy = start.y + Math.sign(end.y - start.y || 1) * r;
    }
    const poly = [];
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      poly.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry });
    }
    return poly;
  }
  return points;
}
const selectStyleBar = make("div", "pen-style-bar select-style-bar");
selectStyleBar.id = "select-style-bar";
selectStyleBar.hidden = true;
selectStyleBar.setAttribute("role", "toolbar");
selectStyleBar.setAttribute("aria-label", "选择方式");
selectStyleBar.addEventListener("pointerdown", event => event.stopPropagation());
selectStyleBar.addEventListener("click", event => event.stopPropagation());
let selectStyleOpen = false;
let selectStyleCloseTimer = 0;
let selectStyleFadeTimer = 0;
function cancelSelectStyleTimers() {
  clearTimeout(selectStyleCloseTimer);
  clearTimeout(selectStyleFadeTimer);
  selectStyleBar.classList.remove("closing");
}
function setSelectStyleOpen(open, fade = false) {
  cancelSelectStyleTimers();
  const next = !!open && !!active && !$("editor").hidden && canvasTool === "select";
  if (next) {
    selectStyleOpen = true;
    renderSelectStyleBar();
    return;
  }
  selectStyleOpen = false;
  if (fade && !selectStyleBar.hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    selectStyleBar.classList.add("closing");
    selectStyleFadeTimer = setTimeout(() => {
      selectStyleBar.classList.remove("closing");
      if (!selectStyleOpen) selectStyleBar.hidden = true;
    }, 360);
    return;
  }
  renderSelectStyleBar();
}
function scheduleSelectStyleFade() {
  if (!selectStyleOpen) return;
  clearTimeout(selectStyleCloseTimer);
  selectStyleCloseTimer = setTimeout(() => {
    if (!selectStyleBar.matches(":hover") && !canvasToolsBar?.matches(":hover")) setSelectStyleOpen(false, true);
  }, 2000);
}
function renderSelectStyleBar() {
  const shown = !!active && !$("editor").hidden && canvasTool === "select" && selectStyleOpen;
  if (!shown) { selectStyleBar.classList.remove("closing"); selectStyleBar.hidden = true; return; }
  selectStyleBar.classList.remove("closing");
  selectStyleBar.hidden = false;
  const current = selectMode();
  if (!selectStyleBar.children.length) {
    const group = make("div", "pen-style-group");
    for (const option of selectModes) {
      const btn = button("", () => {
        state.selectMode = option.value;
        save();
        renderSelectStyleBar();
        if (canvasTool === "select") {
          $("tool-hint").textContent = { lasso: "自由套索 · 圈住纸片多选，圈住文字成片", rect: "矩形框选 · 框住纸片多选，框住文字成片", circle: "圆形选区 · 圈住纸片多选，圈住文字成片" }[option.value];
        }
      }, "select-mode-choice");
      btn.dataset.selectMode = option.value;
      btn.title = option.title;
      btn.setAttribute("aria-label", `选择模式：${option.label}`);
      const tpl = document.createElement("template");
      tpl.innerHTML = option.icon;
      const svg = tpl.content.firstElementChild;
      svg.setAttribute("aria-hidden", "true");
      btn.append(svg, make("span", "", option.label));
      group.append(btn);
    }
    selectStyleBar.append(group);
  }
  selectStyleBar.querySelectorAll("[data-select-mode]").forEach(node => node.setAttribute("aria-pressed", String(node.dataset.selectMode === current)));
}
const uncommittedTextItems = new WeakSet();
const assetDockZone = make("div", "asset-dock-zone");
assetDockZone.id = "asset-dock-zone";
const assetDockTooltip = make("div", "asset-dock-tooltip");
assetDockTooltip.id = "asset-dock-tooltip";
assetDockTooltip.setAttribute("role", "tooltip");
assetDockTooltip.hidden = true;
const assetDock = make("div", "asset-dock");
assetDock.id = "asset-dock";
assetDock.setAttribute("role", "toolbar");
assetDock.setAttribute("aria-label", "画布底部资产栏");
const assetDockHotspot = make("div", "asset-dock-hotspot");
assetDockHotspot.id = "asset-dock-hotspot";
assetDockHotspot.setAttribute("role", "button");
assetDockHotspot.tabIndex = 0;
assetDockHotspot.title = "展开资产栏（调用预设角色、场景与道具）";
assetDockHotspot.setAttribute("aria-label", "展开底部资产栏");
assetDockHotspot.setAttribute("aria-expanded", "false");
assetDockHotspot.setAttribute("aria-controls", "asset-dock");
assetDockHotspot.append(make("span", "asset-dock-pill"));
assetDockHotspot.addEventListener("keydown", event => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    event.stopPropagation();
    setAssetDockOpen(!assetDockOpen);
  }
});
assetDockZone.append(assetDockTooltip, assetDock, assetDockHotspot);
assetDockZone.addEventListener("pointerdown", event => event.stopPropagation());
assetDockZone.addEventListener("click", event => event.stopPropagation());
let assetDockOpen = false;
let assetDockFilter = "all";
let assetDockTimer = 0;
function hideAssetDockTooltip() {
  assetDockTooltip.classList.remove("visible");
  assetDockTooltip.hidden = true;
}
function showAssetDockTooltip(asset, chipNode) {
  if (!assetDockOpen || !asset || !chipNode || assetDockDrag?.active) return;
  const head = make("div", "asset-dock-tooltip-head");
  head.append(
    make("span", "asset-dock-tooltip-title", asset.name),
    make("span", "asset-dock-tooltip-cta", "点击或拖入画布")
  );
  const descText = asset.summary || asset.body || "未填简介，放入画布后可随时补充。";
  const desc = make("p", "asset-dock-tooltip-desc", descText);
  assetDockTooltip.replaceChildren();
  if (asset.image) {
    const thumb = make("img", "asset-dock-tooltip-img");
    thumb.decoding = "async";
    if (window.MediaStore?.isRef?.(asset.image)) thumb.dataset.mediaRef = asset.image;
    thumb.src = window.MediaStore ? window.MediaStore.renderableSrc(asset.image) : asset.image;
    thumb.alt = asset.name;
    assetDockTooltip.append(thumb);
  }
  assetDockTooltip.append(head, desc);
  assetDockTooltip.hidden = false;
  const zoneRect = assetDockZone.getBoundingClientRect();
  const chipRect = chipNode.getBoundingClientRect();
  const halfTip = Math.min(124, (innerWidth - 32) / 2);
  const rawLeft = chipRect.left + chipRect.width / 2 - zoneRect.left;
  const minLeft = halfTip + 16 - zoneRect.left;
  const maxLeft = innerWidth - halfTip - 16 - zoneRect.left;
  assetDockTooltip.style.left = `${clamp(rawLeft, minLeft, Math.max(minLeft, maxLeft))}px`;
  assetDockTooltip.classList.add("visible");
}
function setAssetDockOpen(open) {
  clearTimeout(assetDockTimer);
  const next = !!open && !!active && !$("editor").hidden;
  assetDockOpen = next;
  assetDockZone.classList.toggle("open", next);
  assetDockHotspot.setAttribute("aria-expanded", String(next));
  if (next) renderAssetDock();
  else hideAssetDockTooltip();
}
function scheduleAssetDockClose() {
  clearTimeout(assetDockTimer);
  assetDockTimer = setTimeout(() => {
    if (!assetDockZone.matches(":hover") && !assetDockDrag?.active) setAssetDockOpen(false);
  }, 650);
}
function spawnAssetToCanvas(asset, dropWorldPoint = null) {
  if (!active || !asset) return null;
  finishInlinePaper();
  finishTextEditing();
  checkpoint();
  const bounds = $("viewport").getBoundingClientRect();
  const { left, right } = canvasInsets();
  const centerWorld = dropWorldPoint || worldPoint(bounds.left + left + (bounds.width - left - right) / 2, bounds.top + bounds.height / 2);
  const note = {
    id: createId(),
    title: asset.name,
    paperTitle: asset.name,
    entityKind: normalizeEntityKind(asset.kind) || "character",
    linkTerms: asset.name,
    body: asset.body || "",
    ...(asset.image ? { image: asset.image } : {}),
    x: 0,
    y: 0,
    width: asset.body || asset.image ? 320 : 160,
    tilt: Number((((active.notes.length % 5) - 2) * 0.55).toFixed(2)),
  };
  normalizePaperNote(note);
  const hasImg = !!note.image;
  const estH = note.body
    ? (note.contentHeight || 100) + (hasImg ? 240 : 120)
    : (hasImg ? 260 : 112);
  let targetX = Math.round(centerWorld.x - note.width / 2);
  let targetY = Math.round(centerWorld.y - estH / 2);
  if (!dropWorldPoint) {
    const occupied = active.notes.map(n => ({ x: n.x, y: n.y, w: n.width || 300, h: (n.contentHeight || 100) + 110 }));
    const overlaps = (x, y) => occupied.some(box => x < box.x + box.w + 22 && x + note.width + 22 > box.x && y < box.y + box.h + 22 && y + estH + 22 > box.y);
    if (overlaps(targetX, targetY)) {
      let placed = false;
      for (let ring = 1; ring <= 10 && !placed; ring++) {
        const step = ring * 64;
        for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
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
  note.x = targetX;
  note.y = targetY;
  active.notes.push(note);
  updateEditor();
  window.PaperControls?.select(note.id);
  setAssetDockOpen(false);
  if (typeof showToast === "function") showToast(`已调用「${asset.name}」到画布`);
  return note;
}
let assetDockDrag = null;
let suppressAssetDockClick = false;
function isPointDroppableOnCanvas(clientX, clientY) {
  const pt = { clientX, clientY };
  if (!containsPoint($("viewport"), pt)) return false;
  if (containsPoint(assetDockZone, pt)) return false;
  if (drawerOpen && containsPoint($("drawer-content"), pt)) return false;
  return true;
}
function finishAssetDockDrag(event, cancel = false) {
  const drag = assetDockDrag;
  if (!drag) return;
  if (event && event.pointerId !== undefined && event.pointerId !== drag.id) return;
  assetDockDrag = null;
  drag.tile?.classList.remove("dragging-chip");
  drag.ghost?.remove();
  document.body.classList.remove("dragging");
  if (!drag.active) return;
  suppressAssetDockClick = true;
  setTimeout(() => { suppressAssetDockClick = false; }, 100);
  if (!cancel && event && isPointDroppableOnCanvas(event.clientX, event.clientY)) {
    spawnAssetToCanvas(drag.asset, worldPoint(event.clientX, event.clientY));
  } else {
    scheduleAssetDockClose();
  }
}
document.addEventListener("pointermove", event => {
  const drag = assetDockDrag;
  if (!drag || event.pointerId !== drag.id) return;
  const dx = event.clientX - drag.startX;
  const dy = event.clientY - drag.startY;
  if (!drag.active) {
    if (drag.pointerType === "touch") {
      if (Math.abs(dx) > 10 && Math.abs(dx) >= Math.abs(dy)) {
        assetDockDrag = null;
        return;
      }
      if (!(dy < -12 && Math.abs(dy) > Math.abs(dx))) return;
    } else if (Math.hypot(dx, dy) < 7) {
      return;
    }
    drag.active = true;
    hideAssetDockTooltip();
    clearTimeout(assetDockTimer);
    drag.tile.classList.add("dragging-chip");
    document.body.classList.add("dragging");
    const ghost = make("div", "asset-drag-ghost");
    const head = make("div", "asset-drag-ghost-head");
    const dot = make("span", "asset-dock-dot");
    dot.dataset.entityKind = drag.asset.kind;
    head.append(dot, make("span", "", drag.asset.name));
    const hint = make("span", "asset-drag-ghost-hint", "松手放入此处");
    ghost.append(head, hint);
    document.body.append(ghost);
    drag.ghost = ghost;
    drag.hint = hint;
  }
  drag.ghost.style.left = `${event.clientX}px`;
  drag.ghost.style.top = `${event.clientY}px`;
  const over = isPointDroppableOnCanvas(event.clientX, event.clientY);
  drag.ghost.classList.toggle("over-canvas", over);
  drag.hint.textContent = over ? "松手放入此处" : "移至画布空白处松手";
});
document.addEventListener("pointerup", event => finishAssetDockDrag(event, false));
document.addEventListener("pointercancel", event => finishAssetDockDrag(event, true));
function renderAssetDock() {
  if (!assetDock) return;
  hideAssetDockTooltip();
  assetDock.replaceChildren();
  const filters = make("div", "asset-dock-filters");
  for (const [key, label] of [["all", "全部"], ["character", "角色"], ["scene", "场景"], ["prop", "道具"]]) {
    const fBtn = button(label, () => { assetDockFilter = key; renderAssetDock(); });
    fBtn.dataset.dockFilter = key;
    fBtn.setAttribute("aria-pressed", String(assetDockFilter === key));
    filters.append(fBtn);
  }
  const rail = make("div", "asset-dock-rail");
  const itemsWrap = make("div", "asset-dock-items");
  const prevBtn = button("‹", () => {
    itemsWrap.scrollBy({ left: -200, behavior: "smooth" });
  }, "asset-dock-scroll-btn");
  prevBtn.id = "asset-dock-scroll-prev";
  prevBtn.setAttribute("aria-label", "向左滑动资产栏");
  prevBtn.hidden = true;
  const nextBtn = button("›", () => {
    itemsWrap.scrollBy({ left: 200, behavior: "smooth" });
  }, "asset-dock-scroll-btn");
  nextBtn.id = "asset-dock-scroll-next";
  nextBtn.setAttribute("aria-label", "向右滑动资产栏");
  nextBtn.hidden = true;
  const syncDockScrollButtons = () => {
    const maxScroll = itemsWrap.scrollWidth - itemsWrap.clientWidth;
    const overflow = maxScroll > 4;
    prevBtn.hidden = !overflow;
    nextBtn.hidden = !overflow;
    if (overflow) {
      prevBtn.disabled = itemsWrap.scrollLeft <= 2;
      nextBtn.disabled = itemsWrap.scrollLeft >= maxScroll - 2;
    }
  };
  const list = (state.assets || []).filter(item => assetDockFilter === "all" || item.kind === assetDockFilter);
  if (!list.length) {
    const empty = make("span", "", "暂无该类资产");
    empty.style.cssText = "padding:0 12px;font-size:12px;color:#7c8b73;align-self:center;white-space:nowrap";
    itemsWrap.append(empty);
  } else {
    for (const asset of list) {
      const tile = button("", () => {
        if (suppressAssetDockClick) return;
        spawnAssetToCanvas(asset);
      }, "asset-dock-item");
      tile.dataset.dockAsset = asset.id;
      tile.dataset.entityKind = asset.kind;
      tile.setAttribute("aria-label", `${entityKinds[asset.kind]?.label || "资产"}：${asset.name}，点击或拖入画布`);
      const dot = make("span", "asset-dock-dot");
      dot.dataset.entityKind = asset.kind;
      dot.setAttribute("aria-hidden", "true");
      const nameSpan = make("span", "asset-dock-item-name", asset.name);
      if (asset.image) {
        const thumb = make("img", "asset-dock-item-thumb");
        thumb.decoding = "async";
        thumb.draggable = false;
        if (window.MediaStore?.isRef?.(asset.image)) thumb.dataset.mediaRef = asset.image;
        thumb.src = window.MediaStore ? window.MediaStore.renderableSrc(asset.image) : asset.image;
        thumb.alt = "";
        tile.append(dot, thumb, nameSpan);
      } else {
        tile.append(dot, nameSpan);
      }
      tile.draggable = false;
      tile.addEventListener("dragstart", event => event.preventDefault());
      tile.addEventListener("pointerenter", () => showAssetDockTooltip(asset, tile));
      tile.addEventListener("focus", () => showAssetDockTooltip(asset, tile));
      tile.addEventListener("pointerleave", hideAssetDockTooltip);
      tile.addEventListener("blur", hideAssetDockTooltip);
      tile.addEventListener("pointerdown", event => {
        if (event.button !== 0 && event.pointerType !== "touch") return;
        assetDockDrag = { id: event.pointerId, asset, tile, pointerType: event.pointerType, startX: event.clientX, startY: event.clientY, active: false, ghost: null, hint: null };
      });
      itemsWrap.append(tile);
    }
  }
  itemsWrap.addEventListener("scroll", () => { hideAssetDockTooltip(); syncDockScrollButtons(); }, { passive: true });
  itemsWrap.addEventListener("wheel", event => {
    if (itemsWrap.scrollWidth <= itemsWrap.clientWidth + 2) return;
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    itemsWrap.scrollLeft += delta;
    syncDockScrollButtons();
  }, { passive: false });
  rail.append(prevBtn, itemsWrap, nextBtn);
  const manageBtn = button("", () => {
    setAssetDockOpen(false);
    if (typeof openAssetsPage === "function") openAssetsPage(true);
  }, "asset-dock-manage", "layers");
  manageBtn.id = "asset-dock-manage";
  manageBtn.title = "管理资产库";
  manageBtn.setAttribute("aria-label", "管理资产库");
  assetDock.append(filters, make("span", "asset-dock-div"), rail, make("span", "asset-dock-div"), manageBtn);
  requestAnimationFrame(syncDockScrollButtons);
}
assetDockHotspot.addEventListener("pointerenter", () => setAssetDockOpen(true));
assetDockHotspot.addEventListener("click", () => setAssetDockOpen(!assetDockOpen));
assetDockZone.addEventListener("pointerenter", () => clearTimeout(assetDockTimer));
assetDockZone.addEventListener("pointerleave", event => {
  if (event.pointerType === "touch") return;
  scheduleAssetDockClose();
});
$("workspace").append(penStyleBar, selectStyleBar, assetDockZone);
const canvasToolsBar = document.querySelector(".canvas-tools");
const penToolButton = canvasToolsBar?.querySelector('[data-tool="pen"]');
const selectToolButton = canvasToolsBar?.querySelector('[data-tool="select"]');
let touchToolbarTimer = 0;
function wakeTouchToolbar(ms = 2500) {
  clearTimeout(touchToolbarTimer);
  const ws = $("workspace");
  if (!ws) return;
  ws.classList.add("touch-tools-awake");
  touchToolbarTimer = setTimeout(() => {
    ws.classList.remove("touch-tools-awake");
    if (window.matchMedia?.("(hover: none), (pointer: coarse)")?.matches) {
      if (penStyleOpen) setPenStyleOpen(false, true);
      if (selectStyleOpen) setSelectStyleOpen(false, true);
    }
  }, ms);
}
function keepSubBarsOpen() {
  if (penStyleOpen || penStyleBar.classList.contains("closing")) setPenStyleOpen(true);
  else clearTimeout(penStyleCloseTimer);
  if (selectStyleOpen || selectStyleBar.classList.contains("closing")) setSelectStyleOpen(true);
  else clearTimeout(selectStyleCloseTimer);
}
function leaveToolbarGroup(event) {
  if (event.pointerType === "touch" || (!penStyleOpen && !selectStyleOpen)) return;
  if (event.relatedTarget && (penStyleBar.contains(event.relatedTarget) || selectStyleBar.contains(event.relatedTarget) || canvasToolsBar?.contains(event.relatedTarget))) return;
  schedulePenStyleFade();
  scheduleSelectStyleFade();
}
penStyleBar.addEventListener("pointerenter", keepSubBarsOpen);
penStyleBar.addEventListener("pointerleave", leaveToolbarGroup);
penStyleBar.addEventListener("pointerdown", () => wakeTouchToolbar());
penStyleBar.addEventListener("click", () => wakeTouchToolbar());
selectStyleBar.addEventListener("pointerenter", keepSubBarsOpen);
selectStyleBar.addEventListener("pointerleave", leaveToolbarGroup);
selectStyleBar.addEventListener("pointerdown", () => wakeTouchToolbar());
selectStyleBar.addEventListener("click", () => wakeTouchToolbar());
canvasToolsBar?.addEventListener("pointerenter", keepSubBarsOpen);
canvasToolsBar?.addEventListener("pointerleave", leaveToolbarGroup);
canvasToolsBar?.addEventListener("pointerdown", () => wakeTouchToolbar());
canvasToolsBar?.addEventListener("click", () => wakeTouchToolbar());
document.addEventListener("pointerdown", event => {
  if ((penStyleOpen || !penStyleBar.hidden) && !penStyleBar.contains(event.target) && !penToolButton?.contains(event.target)) setPenStyleOpen(false);
  if ((selectStyleOpen || !selectStyleBar.hidden) && !selectStyleBar.contains(event.target) && !selectToolButton?.contains(event.target)) setSelectStyleOpen(false);
  if (assetDockOpen && !assetDockZone.contains(event.target)) setAssetDockOpen(false);
}, true);
let spaceHeld = false;
let canvasGesture = null;
let selectedItems = new Set();
let editingItem = null;
let selectionRange = null;
let undoStack = [];
let redoStack = [];
const touchPoints = new Map();
let pinch = null;
let paperPaintFrame = 0;
let paperPaintPendingFull = false;
let paperPaintPendingScaleChanged = false;
let zoomRepaintTimer = 0;
let lastCameraScale = null;
let lastCameraBoard = null;
let inlineEdit = null;
let contextPaper = null;
let lassoPreview = null;
const eraserCursor = make("div", "eraser-cursor"); eraserCursor.hidden = true; eraserCursor.setAttribute("aria-hidden", "true"); document.body.append(eraserCursor);

function serializeUndoSnapshot() {
  return JSON.stringify(
    { items: active.items, notes: active.notes, order: active.order, drafts: active.drafts, activeDraftId: active.activeDraftId, connections: active.connections, linkStyle: active.linkStyle, braces: active.braces || [], braceStyle: active.braceStyle, groups: active.groups || [], groupColor: active.groupColor },
    window.MediaStore ? window.MediaStore.dehydrateReplacer : undefined
  );
}
function parseUndoSnapshot(raw) {
  return JSON.parse(raw, window.MediaStore ? window.MediaStore.rehydrateReviver : undefined);
}
function checkpoint() {
  if (!active) return;
  if (typeof syncActiveDraftOrder === "function") syncActiveDraftOrder(active);
  undoStack.push(serializeUndoSnapshot());
  if (undoStack.length > 80) undoStack.shift();
  redoStack = [];
  updateUndoButtons();
}
function updateUndoButtons() {
  if (inlineEdit?.kind === "canvas") { inlineEdit.updateUndo(); return; }
  $("undo").disabled = !undoStack.length;
  $("redo").disabled = !redoStack.length;
}
function undoCanvas(redo = false) {
  if (inlineEdit?.kind === "canvas") { inlineEdit.undoStep(redo); return; }
  if (lassoPreview) { cancelLassoPreview(); return; }
  finishTextEditing();
  window.PaperLinks?.cancel();
  const from = redo ? redoStack : undoStack;
  if (!from.length) return;
  if (typeof syncActiveDraftOrder === "function") syncActiveDraftOrder(active);
  (redo ? undoStack : redoStack).push(serializeUndoSnapshot());
  Object.assign(active, parseUndoSnapshot(from.pop()));
  if (typeof ensureBoardDrafts === "function") ensureBoardDrafts(active, true);
  selectedItems.clear();
  window.PaperControls?.clear();
  window.PaperBraces?.clear();
  window.PaperGroups?.clear();
  window.ImageRefs?.hidePopover();
  editingItem = null;
  updateEditor();
}
function resetCanvasSession() {
  cancelCameraAnimation();
  window.CanvasBookmarks?.closePopover?.();
  wakeTouchToolbar();
  finishInlinePaper();
  cancelLassoPreview();
  window.AgentPanel?.reset();
  window.VoiceTool?.cancel();
  window.PaperControls?.reset();
  window.PaperGroups?.reset();
  window.PaperLinks?.reset();
  window.ImageRefs?.hidePopover();
  canvasTool = "select";
  previousCanvasTool = "text";
  spaceHeld = false;
  selectedItems.clear();
  editingItem = selectionRange = canvasGesture = pinch = null;
  touchPoints.clear();
  undoStack = [];
  redoStack = [];
  inlineEdit = null;
  closePaperMenu(false);
  eraserCursor.hidden = true;
  penStyleOpen = false;
  cancelPenStyleTimers();
  penStyleBar.hidden = true;
  selectStyleOpen = false;
  cancelSelectStyleTimers();
  selectStyleBar.hidden = true;
  setAssetDockOpen(false);
}
function worldPoint(clientX, clientY) {
  const vp = $("viewport");
  const bounds = vp.getBoundingClientRect();
  const camera = active.camera;
  return {
    x: (clientX - bounds.left + vp.scrollLeft - camera.x) / camera.scale,
    y: (clientY - bounds.top + vp.scrollTop - camera.y) / camera.scale,
  };
}
function canvasInsets() { return {left:drawerOpen ? $("drawer").offsetWidth : 0,right:window.AgentPanel?.width() || 0}; }
const isMobileTouchDevice = typeof navigator !== "undefined" && (/iPhone|iPad|iPod|Android/i.test(navigator.userAgent || "") || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
let lastZoomText = "";
let planeMovingTimer = 0;
function markPlaneMoving() {
  // On iOS WebKit, toggling will-change: transform on a large parent plane forces huge CoreAnimation backing layers and triggers OOM reloads during zoom.
  if (isMobileTouchDevice) return;
  const plane = $("plane");
  if (!plane) return;
  if (!plane.classList.contains("is-moving")) plane.classList.add("is-moving");
  clearTimeout(planeMovingTimer);
  planeMovingTimer = setTimeout(() => {
    planeMovingTimer = 0;
    plane.classList.remove("is-moving");
  }, 140);
}
let cameraAnimFrame = 0;
function cancelCameraAnimation() {
  if (cameraAnimFrame) {
    cancelAnimationFrame(cameraAnimFrame);
    cameraAnimFrame = 0;
  }
}
const MIN_CANVAS_SCALE = 0.04;
const MAX_CANVAS_SCALE = 4;
function animateCameraTo(target, duration = 300) {
  if (!active || !target) return;
  cancelCameraAnimation();
  const tx = Number(target.x), ty = Number(target.y), ts = clamp(Number(target.scale) || 1, MIN_CANVAS_SCALE, MAX_CANVAS_SCALE);
  if (!Number.isFinite(tx) || !Number.isFinite(ty)) return;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  if (reduced || duration <= 0) {
    active.camera = { x: tx, y: ty, scale: ts };
    applyCamera(true);
    return;
  }
  const board = active;
  const sx = board.camera.x, sy = board.camera.y, ss = board.camera.scale;
  const start = performance.now();
  const step = now => {
    if (active !== board || $("editor").hidden) { cameraAnimFrame = 0; return; }
    const t = clamp((now - start) / duration, 0, 1);
    const ease = 1 - Math.pow(1 - t, 3);
    board.camera.x = sx + (tx - sx) * ease;
    board.camera.y = sy + (ty - sy) * ease;
    board.camera.scale = ss + (ts - ss) * ease;
    if (t < 1) {
      applyCamera(false);
      cameraAnimFrame = requestAnimationFrame(step);
    } else {
      cameraAnimFrame = 0;
      board.camera = { x: tx, y: ty, scale: ts };
      applyCamera(true);
    }
  };
  cameraAnimFrame = requestAnimationFrame(step);
}
window.CanvasCamera = { animateTo: animateCameraTo, cancel: cancelCameraAnimation };
function applyCamera(persist = false) {
  if (!active) return;
  const { x, y, scale } = active.camera;
  const scaleChanged = active !== lastCameraBoard || lastCameraScale === null || Math.abs(scale - lastCameraScale) > 1e-6;
  lastCameraBoard = active;
  lastCameraScale = scale;
  const dpr = window.devicePixelRatio || 1;
  const sx = Math.round(x * dpr) / dpr;
  const sy = Math.round(y * dpr) / dpr;
  if (persist || canvasGesture?.type === "pan" || pinch || cameraAnimFrame) markPlaneMoving();
  $("plane").style.transform = `translate(${sx}px, ${sy}px) scale(${scale})`;
  const nextZoomText = `${Math.round(scale * 100)}%`;
  if (nextZoomText !== lastZoomText) {
    $("zoom-value").textContent = nextZoomText;
    lastZoomText = nextZoomText;
  }
  queuePaperPaint({ cameraOnly: true, scaleChanged });
  if (window.CanvasMap?.scheduleRender) window.CanvasMap.scheduleRender();
  else window.CanvasMap?.render();
  if (window.PaperLinks?.onCameraChange) window.PaperLinks.onCameraChange(scaleChanged);
  else window.PaperLinks?.render();
  if (window.PaperControls?.syncPosition) window.PaperControls.syncPosition();
  else if (window.PaperControls?.getSelectedIds?.().length) window.PaperControls.render();
  window.PaperGroups?.onCameraChange?.();
  window.TextStyle?.render();
  inlineEdit?.position?.();
  if (persist) save({ deferred: true, nonContent: true });
}
function zoomCanvas(scale, clientX, clientY) {
  cancelCameraAnimation();
  const bounds = $("viewport").getBoundingClientRect();
  const {left,right} = canvasInsets();
  clientX ??= bounds.left + left + (bounds.width-left-right) / 2;
  clientY ??= bounds.top + bounds.height / 2;
  const point = worldPoint(clientX, clientY);
  active.camera.scale = clamp(scale, MIN_CANVAS_SCALE, MAX_CANVAS_SCALE);
  active.camera.x = clientX - bounds.left - point.x * active.camera.scale;
  active.camera.y = clientY - bounds.top - point.y * active.camera.scale;
  applyCamera(true);
}
function centerCanvas() {
  cancelCameraAnimation();
  finishTextEditing();
  const boxes = [...active.items, ...(inlineEdit?.boxes?.() || []), ...(window.PaperBraces?.bounds?.() || []), ...(window.PaperGroups?.bounds?.() || []), ...active.notes.filter(note=>note.id!==inlineEdit?.id).map(note => ({ x: note.x, y: note.y, w: note.width || 300, h: (note.contentHeight || 170) + 100 }))];
  if (!boxes.length) active.camera = { x: 0, y: 0, scale: 1 };
  else {
    const left = Math.min(...boxes.map(item => item.x));
    const top = Math.min(...boxes.map(item => item.y));
    const right = Math.max(...boxes.map(item => item.x + item.w));
    const bottom = Math.max(...boxes.map(item => item.y + item.h));
    const {left:drawerWidth,right:agentWidth} = canvasInsets();
    const width = Math.max(1,$("viewport").clientWidth - drawerWidth - agentWidth);
    const height = $("viewport").clientHeight;
    const scale = clamp(Math.min((width - 160) / Math.max(1, right - left), (height - 180) / Math.max(1, bottom - top), 1), MIN_CANVAS_SCALE, MAX_CANVAS_SCALE);
    active.camera = { x: drawerWidth + width / 2 - (left + right) / 2 * scale, y: height / 2 - (top + bottom) / 2 * scale, scale };
  }
  applyCamera(true);
}
function setCanvasTool(tool) {
  cancelLassoPreview();
  window.PaperLinks?.cancel();
  window.PaperControls?.clear();
  if (canvasGesture) finishCanvasGesture({ pointerId: canvasGesture.id }, true);
  finishTextEditing();
  if (canvasTool !== "select" && tool === "select") previousCanvasTool = canvasTool;
  canvasTool = tool;
  penStyleOpen = false;
  cancelPenStyleTimers();
  selectStyleOpen = false;
  cancelSelectStyleTimers();
  selectedItems.clear();
  selectionRange = null;
  renderCanvas();
  inlineEdit?.refresh?.();
}
function rawNode(item, inPaper = false, noteId = null) {
  let node;
  if (item.kind === "ink") {
    node = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    node.setAttribute("width", item.w);
    node.setAttribute("height", item.h);
    node.classList.add("raw-ink");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", inkPathData(item.points));
    applyInkStroke(path, item);
    node.append(path);
  } else {
    node = make("div", "raw-text");
    if (inPaper) {
      const text = make("div", "paper-text"); text.dataset.rawText = item.text; applyTextStyle(text, item); text.classList.toggle("narrow-align-left", isNarrowTextWidth(item.w, item)); renderPaperTextContent(text, item.text, null, "", noteId, true); node.append(text);
      Object.assign(node.style, { left: `${item.x}px`, top: `${item.y}px`, width: `${item.w}px`, height: `${item.h}px`, transform: `rotate(${item.rotation || 0}deg)`, transformOrigin: "0 0" });
      return node;
    }
    const textarea = make("textarea");
    textarea.setAttribute("aria-label", inPaper ? "纸片文字" : "画布文字");
    textarea.placeholder = "写下你的想法…";
    textarea.value = item.text;
    textarea.spellcheck = false;
    textarea.readOnly = inPaper || canvasTool !== "text";
    textarea.tabIndex = inPaper ? -1 : 0;
    if (!inPaper) {
      let captured = false;
      const ensureCheckpoint = () => {
        if (captured) return;
        captured = true;
        if (uncommittedTextItems.has(item)) {
          uncommittedTextItems.delete(item);
          const idx = active.items.indexOf(item);
          if (idx >= 0) active.items.splice(idx, 1);
          checkpoint();
          if (idx >= 0) active.items.splice(idx, 0, item);
          else active.items.push(item);
        } else {
          checkpoint();
        }
      };
      window.TextStyle.bind(textarea, () => item, value => {
        ensureCheckpoint();
        Object.assign(item, value); applyTextStyle(textarea, item);
        if (item._autoWidth) {
          item.w = computeCanvasTextWidth(item.text, item);
          node.style.width = `${item.w}px`;
        }
        item.h = textHeight(item.text, item.w, item); node.style.height = `${item.h}px`;
        active.updated = Date.now(); save(); window.CanvasMap?.render();
      });
      textarea.addEventListener("focus", () => {
        captured = false;
        editingItem = item.id;
        node.classList.add("editing");
      });
      attachSmartIndent(textarea);
      textarea.addEventListener("input", () => {
        ensureCheckpoint();
        item.text = textarea.value;
        if (item._autoWidth) {
          const nextW = computeCanvasTextWidth(item.text, item);
          if (nextW !== item.w) {
            item.w = nextW;
            node.style.width = `${item.w}px`;
          }
        }
        textarea.style.height = "1px";
        item.h = Math.max(40, textarea.scrollHeight);
        node.style.height = `${item.h}px`;
        textarea.style.height = "100%";
        active.updated = Date.now();
        $("canvas-empty").hidden = true;
        save({ deferred: true });
        window.CanvasMap?.render();
        updateSelectionActions();
      });
      const rememberRange = () => {
        selectionRange = textarea.selectionStart !== textarea.selectionEnd ? { id: item.id, start: textarea.selectionStart, end: textarea.selectionEnd } : null;
        updateSelectionActions();
      };
      textarea.addEventListener("select", rememberRange);
      textarea.addEventListener("keyup", rememberRange);
      textarea.addEventListener("pointerup", rememberRange);
      textarea.addEventListener("keydown", event => {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter" && event.shiftKey) { event.preventDefault(); insertIndentedNewline(textarea); return; }
        if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); finishTextEditing(); $("viewport").focus(); }
        if (event.key === "Escape") { event.stopPropagation(); finishTextEditing(); $("viewport").focus(); }
      });
      textarea.addEventListener("blur", () => {
        if (window.TextStyle.contains(document.activeElement) || window.TextStyle.isInteracting()) return;
        node.classList.remove("editing");
        editingItem = null;
        const wasUncommitted = uncommittedTextItems.delete(item);
        const hasText = Boolean(item.text.trim());
        if (!hasText) { active.items = active.items.filter(value => value.id !== item.id); node.remove(); }
        $("canvas-empty").hidden = active.notes.length + active.items.length > 0;
        if (!wasUncommitted || hasText) save();
        window.CanvasMap?.render();
      });
    }
    node.append(textarea);
  }
  node.classList.add("raw-item");
  if (item.id) node.dataset.item = item.id;
  node.style.left = `${item.x}px`;
  node.style.top = `${item.y}px`;
  node.style.width = `${item.w}px`;
  node.style.height = `${item.h}px`;
  node.style.transform = `rotate(${item.rotation || 0}deg)`; node.style.transformOrigin = "0 0";
  node.classList.toggle("selected", selectedItems.has(item.id));
  return node;
}
function finishTextEditing() {
  if (inlineEdit?.kind !== "canvas") finishInlinePaper();
  const textarea = $("raw-content").querySelector("textarea:focus") || $("raw-content").querySelector(".editing textarea");
  textarea?.blur();
  if (textarea) {
    textarea.parentElement.classList.remove("editing");
    const item = active?.items.find(value => value.id === textarea.parentElement.dataset.item);
    if (item && !item.text.trim()) {
      uncommittedTextItems.delete(item);
      active.items = active.items.filter(value => value !== item);
      textarea.parentElement.remove();
    }
  }
  editingItem = null;
}
function renderPaperContents(note) {
  const node = make("div", "paper-contents");
  node.style.height = `${note.contentHeight}px`;
  for (const item of note.contents) node.append(rawNode(item, true, note.id));
  return node;
}
function isTitleOnlyPaper(note) {
  return !!note?.paperTitle?.trim() && !note?.image && !(note.contents || []).some(item => item.kind === "ink" || (item.kind === "text" && item.text.trim()));
}
function appendManuscriptContents(node, note) {
  if (isTitleOnlyPaper(note)) {
    node.append(make("h3", "", note.paperTitle.trim()));
    return;
  }
  if (!note.contents.some(item => item.kind === "ink")) {
    const parts = note.contents.filter(item => item.kind === "text");
    const style = parts[0];
    const uniform = parts.every(item => JSON.stringify(textStyle(item)) === JSON.stringify(textStyle(style)));
    const lines = paperText(note).split("\n");
    for (let i = 0; i < lines.length; i++) {
      const paragraph = lines[i];
      const p = make("p", isNonBodyParagraphLine(paragraph, lines[i + 1]) ? "no-indent" : "", paragraph || "\u00a0");
      if (uniform && style?.fontFamily && textFonts[style.fontFamily]) {
        p.style.fontFamily = textFonts[style.fontFamily].family;
      }
      node.append(p);
    }
    return;
  }
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const width = Math.max(1, ...note.contents.map(item => item.x + item.w));
  svg.setAttribute("viewBox", `0 0 ${width} ${note.contentHeight}`);
  svg.setAttribute("width", width); svg.setAttribute("height", note.contentHeight); svg.classList.add("manuscript-ink");
  svg.setAttribute("role", "img"); svg.setAttribute("aria-label", "保留原始笔迹的手写段落");
  for (const item of note.contents) {
    if (item.kind === "ink") {
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", inkPathData(item.points, item.x, item.y));
      applyInkStroke(path, item);
      svg.append(path);
    } else {
      const foreign = document.createElementNS(ns, "foreignObject");
      for (const [key, value] of Object.entries({ x: item.x, y: item.y, width: item.w, height: item.h })) foreign.setAttribute(key, value);
      const text = document.createElementNS("http://www.w3.org/1999/xhtml", "div"); text.classList.add("paper-text"); applyTextStyle(text, item); renderPaperTextContent(text, item.text);
      foreign.append(text); svg.append(foreign);
    }
  }
  node.append(svg);
}
function paperText(note) {
  if (typeof note.text === "string") return note.text;
  return note.contents.filter(item => item.kind === "text").slice().sort((a, b) => a.y - b.y || a.x - b.x).map(item => item.text).join("\n");
}
let textMeasureCtx = null;
function textWidth(text, value, scale = 1, weight = "") {
  if (!textMeasureCtx) textMeasureCtx = document.createElement("canvas").getContext("2d");
  const context = textMeasureCtx;
  const style = textStyle(value); context.font = `${weight || value?.fontWeight ? (weight || value.fontWeight) + " " : ""}${style.fontSize * scale * (value?.fontScale || 1)}px ${textFonts[style.fontFamily].family}`;
  return Math.ceil(context.measureText(text).width);
}
function coalescePureTextContents(note) {
  const items = note?.contents;
  if (!Array.isArray(items) || items.length <= 1) return;
  if (items.some(item => item.kind !== "text" || Math.abs(item.rotation || 0) > 0.01)) return;
  const nonEmpty = items.filter(item => String(item.text || "").trim());
  if (!nonEmpty.length) { note.contents = []; return; }
  if (nonEmpty.length === 1) {
    const only = nonEmpty[0];
    only.x = 0; only.y = 0;
    note.contents = [only];
    return;
  }
  const baseStyle = textStyle(nonEmpty[0]);
  const baseScale = nonEmpty[0].fontScale || 1;
  const baseWeight = nonEmpty[0].fontWeight || "";
  const sameStyle = nonEmpty.every(item => {
    const s = textStyle(item);
    return s.fontSize === baseStyle.fontSize && s.fontFamily === baseStyle.fontFamily && (item.fontScale || 1) === baseScale && (item.fontWeight || "") === baseWeight;
  });
  if (!sameStyle) return;
  const xs = nonEmpty.map(item => Number(item.x) || 0);
  if (Math.max(...xs) - Math.min(...xs) > 24) return;
  const sorted = nonEmpty.slice().sort((a, b) => (a.y - b.y) || (a.x - b.x));
  const maxW = Math.max(120, ...sorted.map(item => Number(item.w) || 0));
  const fs = baseStyle.fontSize * baseScale;
  let merged = sorted[0].text;
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1], cur = sorted[i];
    const gapY = cur.y - (prev.y + (prev.h || fs * 1.8));
    const softWrapped = !prev.text.includes("\n") && !/^[\u3000 \t]/.test(cur.text) && (Number(prev.w) || 0) >= maxW - fs * 1.35 && gapY >= -fs * 0.45 && gapY <= fs * 0.65;
    merged += (softWrapped ? "" : "\n") + cur.text;
  }
  const next = {
    ...sorted[0],
    kind: "text",
    ...baseStyle,
    ...(baseScale !== 1 ? { fontScale: baseScale } : {}),
    ...(baseWeight ? { fontWeight: baseWeight } : {}),
    x: 0,
    y: 0,
    w: maxW,
    h: textHeight(merged, maxW, sorted[0], true),
    text: merged,
  };
  note.contents = [next];
}
function normalizePaperNote(note) {
  if (!note.contents) {
    const width = Math.max(1, (note.width || 300) - 40);
    note.contents = note.body?.trim() ? [{ kind: "text", x: 0, y: 0, w: width, h: textHeight(note.body, width, null, true), text: note.body }] : [];
    if (note.paperTitle === undefined) note.paperTitle = note.title;
  }
  note.paperTitle ??= "";
  // Recover untouched ink-only cards made by the former automatic OCR flow.
  if (note.recognition && note.sourceInk?.length && !note.contents.some(item => item.kind === "ink") && note.text === note.recognition.text && note.contents.filter(item => item.kind === "text").map(item => item.text).join("").replace(/\s/g, "") === note.recognition.text.replace(/\s/g, "")) {
    const left = Math.min(...note.sourceInk.map(item => item.x));
    const top = Math.min(...note.sourceInk.map(item => item.y));
    note.previousRecognition = { ...note.recognition, contents: structuredClone(note.contents), text: note.text };
    note.contents = note.sourceInk.map(item => ({ ...structuredClone(item), x: item.x - left, y: item.y - top }));
    note.text = "";
    delete note.recognition;
  }
  coalescePureTextContents(note);
  if (!note.indentReady) {
    // Preserve built-in showcase sample indentation; all newly created notes default to flush-left
    if (/^s[1-4]-/.test(String(note.id || ""))) {
      for (const item of note.contents) {
        if (item.kind === "text" && item.text?.trim()) {
          item.text = applyDefaultParagraphIndent(item.text);
        }
      }
    }
    note.indentReady = true;
  }
  for (const item of note.contents) {
    if (item.kind === "text" && item.text?.trim()) {
      const hKey = `${item.w}|${item.fontSize || ""}|${item.fontFamily || ""}|${item.fontScale || ""}|${item.fontWeight || ""}|${item.text}`;
      const canReuseSaved = note._fastOpen && Number(item.h) >= 34 && Number(item.w) > 0 && Number(note.width) > 0;
      if (!canReuseSaved && item._hMeasuredKey !== hKey) {
        item.h = Math.max(item.h || 0, textHeight(item.text, item.w, item, true));
        item._hMeasuredKey = hKey;
      } else if (canReuseSaved) {
        item._hMeasuredKey = hKey;
      }
    }
  }
  const titleOnly = isTitleOnlyPaper(note);
  const imageOnly = !!note.image && !note.contents.some(item => item.kind === "ink" || (item.kind === "text" && item.text.trim()));
  const bodyWidth = note.contents.length ? Math.max(1, ...note.contents.map(item => item.x + item.w)) : 1;
  note.contentHeight = (titleOnly || imageOnly) ? 0 : Math.max(34.2, ...note.contents.map(item => item.y + item.h));
  const titleWidth = note.paperTitle ? Math.min(520, textWidth(note.paperTitle, paperBodyStyle(note), 1.25, 600) + 2) : 1;
  const imgContentWidth = note.image ? clamp(Number(note.imageWidth) || 240, 80, 1600) : 0;
  note.width = titleOnly ? Math.max(132, titleWidth + 48) : Math.max(bodyWidth, titleWidth, imgContentWidth) + 40;
  const text = paperText(note);
  note.title = note.paperTitle || text.split("\n")[0] || (note.image ? "图片纸片" : (note.contents.some(item => item.kind === "ink") ? "手写纸片" : "未命名纸片"));
  note.body = text;
}
let lastPaintedAppearanceSig = "";
function queuePaperPaint(options = {}) {
  const cameraOnly = !!options?.cameraOnly;
  const scaleChanged = !!options?.scaleChanged;
  if (!cameraOnly) paperPaintPendingFull = true;
  if (scaleChanged) paperPaintPendingScaleChanged = true;
  if (paperPaintFrame) return;
  paperPaintFrame = requestAnimationFrame(() => {
    paperPaintFrame = 0;
    let isFull = paperPaintPendingFull;
    const hadScaleChange = paperPaintPendingScaleChanged;
    paperPaintPendingFull = false;
    paperPaintPendingScaleChanged = false;
    if (!active || $("editor").hidden) return;
    const viewport = $("viewport");
    const cam = active.camera;
    const scale = cam.scale || 1;
    const normApp = PaperSurface.normalizeAppearance(active.paper, active.appearance);
    const appSig = `${active.id}:${active.paper}:${normApp.color}:${normApp.texture}:${normApp.marks}:${normApp.highlight}:${normApp.paperOpacity}:${normApp.noteFollowCanvas}:${normApp.noteColor || ""}`;
    if (appSig !== lastPaintedAppearanceSig) {
      lastPaintedAppearanceSig = appSig;
      isFull = true;
    }
    PaperSurface.renderViewport(viewport, { paper: active.paper, camera: cam, appearance: active.appearance });

    const vw = viewport.clientWidth || 1200;
    const vh = viewport.clientHeight || 800;
    const margin = 220 / scale;
    const viewL = -cam.x / scale - margin;
    const viewT = -cam.y / scale - margin;
    const viewR = (vw - cam.x) / scale + margin;
    const viewB = (vh - cam.y) / scale + margin;
    const viewCx = (viewL + viewR) / 2;
    const viewCy = (viewT + viewB) / 2;
    const reclaimFactor = isMobileTouchDevice ? 0.35 : 1.25;
    const reclaimPadX = (vw * reclaimFactor) / scale + margin;
    const reclaimPadY = (vh * reclaimFactor) / scale + margin;
    const recL = viewL - reclaimPadX;
    const recT = viewT - reclaimPadY;
    const recR = viewR + reclaimPadX;
    const recB = viewB + reclaimPadY;

    const noteMap = new Map();
    for (const n of active.notes) noteMap.set(n.id, n);

    const deferScaleRepaint = !isFull && hadScaleChange;
    let deferredAny = false;
    const toPaint = [];

    // Pass 1: Classify visible notes & reclaim VRAM for notes far outside viewport (zero layout reads)
    for (const article of $("notes").children) {
      const note = noteMap.get(article.dataset.note);
      if (!note) continue;
      const nw = note._renderedWidth || note.width || 300;
      const nh = note._renderedHeight || (note.contentHeight || 0) + 120;
      const visible = note.x + nw >= viewL && note.x <= viewR && note.y + nh >= viewT && note.y <= viewB;
      if (!visible) {
        if (isFull || hadScaleChange) article._paperDirty = true;
        const farOffscreen = note.x + nw < recL || note.x > recR || note.y + nh < recT || note.y > recB;
        if (farOffscreen && PaperSurface.releaseNote?.(article)) {
          article._paperDirty = true;
          article._paperPaintedScale = 0;
        }
        continue;
      }
      if (deferScaleRepaint && !article._paperDirty && article._paperPaintedScale && !article._paperCropped) {
        deferredAny = true;
        continue;
      }
      if (!isFull && !hadScaleChange && !article._paperDirty && article._paperPaintedScale === scale && !article._paperCropped) {
        continue;
      }
      const dx = (note.x + nw / 2) - viewCx;
      const dy = (note.y + nh / 2) - viewCy;
      toPaint.push({ article, note, dist2: dx * dx + dy * dy, w: 0, h: 0 });
    }

    // Prioritize notes closest to viewport center first
    if (toPaint.length > 2) toPaint.sort((a, b) => a.dist2 - b.dist2);

    // Pass 2: Single batched layout read pass (eliminates N interleaved reflows!)
    for (const entry of toPaint) {
      entry.w = entry.article.offsetWidth;
      entry.h = entry.article.offsetHeight;
      if (entry.w) entry.note._renderedWidth = entry.w;
      if (entry.h) entry.note._renderedHeight = entry.h;
    }

    // Pass 3: Progressive time-sliced canvas painting (8ms frame budget; paused mid-iris after initial visible batch so iris stays 60fps)
    // On iOS/mobile Safari, enforce a strict total canvas pixel budget (~14M px ≈ 56MB) across all visible notes so zooming out never triggers WebKit OOM reload.
    let mobileDensityCap = 0;
    if (isMobileTouchDevice && toPaint.length > 0) {
      let totalBoxArea = 0;
      for (const entry of toPaint) {
        const bw = (entry.w || entry.note.width || 300) + 76;
        const bh = (entry.h || (entry.note.contentHeight || 0) + 120) + 76;
        totalBoxArea += bw * bh;
      }
      if (totalBoxArea > 0) {
        mobileDensityCap = Math.min(2, Math.sqrt(14000000 / totalBoxArea));
      }
    }
    const irisActive = Boolean(window.__boardIrisActive);
    const budgetMs = irisActive ? 14 : 8;
    const sliceStart = performance.now();
    let paintedCount = 0;
    let remaining = false;
    for (let i = 0; i < toPaint.length; i++) {
      if (paintedCount >= 2 && (performance.now() - sliceStart) >= budgetMs) {
        remaining = true;
        break;
      }
      const { article, note, w, h } = toPaint[i];
      PaperSurface.renderNote(article, { paper: active.paper, id: note.id, x: note.x, y: note.y, width: w, height: h, scale, tilt: note.tilt || 0, appearance: active.appearance, noteColor: note.paperColor || "", densityCap: mobileDensityCap });
      article._paperPaintedScale = scale;
      article._paperDirty = false;
      paintedCount++;
    }

    if (remaining) {
      // Mark unpainted visible entries dirty; if iris is running, wait until iris finishes so zero frame contention occurs!
      for (let i = paintedCount; i < toPaint.length; i++) toPaint[i].article._paperDirty = true;
      if (!irisActive) queuePaperPaint({ cameraOnly: true, scaleChanged: false });
    }

    if (deferredAny) {
      clearTimeout(zoomRepaintTimer);
      zoomRepaintTimer = setTimeout(() => {
        zoomRepaintTimer = 0;
        if (!active || $("editor").hidden) return;
        for (const article of $("notes").children) article._paperDirty = true;
        queuePaperPaint({ cameraOnly: true, scaleChanged: false });
      }, 130);
    }

    if (isFull && !noteDrag?.ghost && !window.PaperLinks?.isConnecting()) window.PaperLinks?.render();
  });
}
function isNarrowTextWidth(width, value) {
  const baseFs = typeof textStyle === "function" ? textStyle(value).fontSize : 19;
  const fs = baseFs * (value?.fontScale || 1);
  return Number.isFinite(Number(width)) && Number(width) > 0 && Number(width) < fs * 6.5;
}
let paperTextMeasureEl = null;
let rawTextMeasureEl = null;
function textHeight(text, width, value, indent = false) {
  const narrow = isNarrowTextWidth(width, value);
  if (indent) {
    if (!paperTextMeasureEl || !paperTextMeasureEl.isConnected) {
      paperTextMeasureEl = make("div", "paper-text text-measure-paper");
      paperTextMeasureEl.setAttribute("aria-hidden", "true");
      document.body.append(paperTextMeasureEl);
    }
    paperTextMeasureEl.style.fontWeight = "";
    applyTextStyle(paperTextMeasureEl, value);
    paperTextMeasureEl.classList.toggle("narrow-align-left", narrow);
    paperTextMeasureEl.style.width = `${width}px`;
    renderPaperTextContent(paperTextMeasureEl, text);
    const height = Math.max(40, Math.ceil(paperTextMeasureEl.getBoundingClientRect().height));
    paperTextMeasureEl.replaceChildren();
    return height;
  }
  if (!rawTextMeasureEl || !rawTextMeasureEl.isConnected) {
    rawTextMeasureEl = make("textarea", "text-measure");
    rawTextMeasureEl.tabIndex = -1;
    rawTextMeasureEl.readOnly = true;
    rawTextMeasureEl.setAttribute("aria-hidden", "true");
    document.body.append(rawTextMeasureEl);
  }
  rawTextMeasureEl.style.fontWeight = "";
  applyTextStyle(rawTextMeasureEl, value);
  rawTextMeasureEl.classList.toggle("narrow-align-left", narrow);
  rawTextMeasureEl.style.width = `${width}px`;
  rawTextMeasureEl.value = text;
  const height = Math.max(40, rawTextMeasureEl.scrollHeight);
  rawTextMeasureEl.value = "";
  return height;
}
async function editPaperContents(note, focusTitle = false) {
  if (inlineEdit?.id === note.id) { inlineEdit.focus(focusTitle); return; }
  finishInlinePaper(); finishTextEditing(); closePaperMenu(false);
  window.PaperControls?.clear();
  window.CanvasPaperEditor.start(note, focusTitle);
}
function finishInlinePaper(commit = true, repaint = true) {
  if (!inlineEdit || !active) return;
  const edit = inlineEdit; inlineEdit = null;
  edit.cleanup?.(commit);
  const index = active.notes.findIndex(note => note.id === edit.id);
  if (index < 0) return;
  if (!commit) { active.notes[index] = edit.original; undoStack = edit.undo; redoStack = edit.redo; }
  if (repaint && edit.kind === "canvas") {
    $("notes").querySelector(`[data-note="${edit.id}"]`)?.replaceWith(makePaperArticle(active.notes[index]));
  } else if (repaint && edit.article.isConnected) edit.article.replaceWith(makePaperArticle(active.notes[index]));
  if (repaint) { if (edit.kind === "canvas") renderCanvas(); save(); if (!commit) renderDraft(); queuePaperPaint(); window.CanvasMap?.render(); window.PaperLinks?.render(); window.PaperControls?.render(); updateUndoButtons(); }
  window.TextStyle?.render();
}
function focusPaper(note) {
  cancelCameraAnimation();
  if (drawerOpen && $("viewport").clientWidth - $("drawer").offsetWidth < 300) setDrawer(false);
  const {left,right} = canvasInsets();
  const width = Math.max(1,$("viewport").clientWidth - left - right);
  if (active.camera.scale < .7) active.camera.scale = 1;
  active.camera.x = left + width / 2 - (note.x + note.width / 2) * active.camera.scale;
  active.camera.y = $("viewport").clientHeight / 2 - (note.y + note.contentHeight / 2 + 18) * active.camera.scale;
  applyCamera(true);
}
function deletePapers(ids, extraBraceIds = []) {
  finishInlinePaper();
  const requested = (Array.isArray(ids) ? ids : [ids]).filter(id => active?.notes.some(note => note.id === id));
  const lockedSkipped = requested.filter(id => active.notes.find(n => n.id === id)?.locked);
  const remove = new Set(requested.filter(id => !active.notes.find(n => n.id === id)?.locked));
  const removeBraces = new Set((Array.isArray(extraBraceIds) ? extraBraceIds : []).filter(id => (active?.braces || []).some(b => b.id === id)));
  if (lockedSkipped.length && !remove.size && !removeBraces.size) {
    if (typeof showToast === "function") showToast("已锁定的纸片不可直接删除，请先右键解锁");
    return;
  }
  if (lockedSkipped.length && typeof showToast === "function") {
    showToast(`已跳过 ${lockedSkipped.length} 张锁定纸片（右键可解锁）`);
  }
  if (!remove.size && !removeBraces.size) return;
  checkpoint();
  if (removeBraces.size) {
    for (const brace of active.braces || []) {
      if (!removeBraces.has(brace.id) || !brace.targetNoteId) continue;
      const note = active.notes.find(n => n.id === brace.targetNoteId);
      if (!note) continue;
      const isEmpty = !paperText(note).trim() && !String(note.paperTitle || "").trim() && !note.image && !(note.contents || []).some(c => c.kind === "ink");
      if (isEmpty) remove.add(note.id);
      else delete note.braceId;
    }
    active.braces = (active.braces || []).filter(b => !removeBraces.has(b.id));
  }
  if (remove.size) {
    active.notes = active.notes.filter(note => !remove.has(note.id));
    if (typeof removeNoteFromAllDrafts === "function") removeNoteFromAllDrafts(active, [...remove]);
    else active.order = active.order.filter(value => !remove.has(value));
    active.connections = (active.connections || []).filter(link => !remove.has(link.from) && !remove.has(link.to));
    for (const brace of active.braces || []) { if (brace.targetNoteId && remove.has(brace.targetNoteId)) brace.targetNoteId = null; }
  }
  window.PaperControls?.clear();
  if (removeBraces.size) window.PaperBraces?.clear();
  closePaperMenu(false); updateEditor(); $("viewport").focus({ preventScroll: true });
}
function deletePaper(id) {
  deletePapers([id]);
}
function closePaperMenu(restore = false) {
  const menu = $("paper-context-menu");
  if (!menu || (menu.hidden && !contextPaper)) return;
  const id = contextPaper; contextPaper = null;
  menu.hidden = true;
  window.TextStyle?.close();
  if (restore && id) $("notes").querySelector(`[data-note="${id}"]`)?.focus({ preventScroll: true });
}
function showPaperMenu(id, clientX, clientY, fromDraft = false, part = "body", field = null) {
  if (inlineEdit && inlineEdit.id !== id) finishInlinePaper();
  const note = active.notes.find(note => note.id === id);
  if (!note) return;
  contextPaper = id;
  window.TextStyle?.close();
  const menu = $("paper-context-menu"); menu.replaceChildren(); menu.classList.remove("format-only");
  if (!fromDraft && inlineEdit?.id === id) {
    field ||= inlineEdit.article.querySelector(part === "title" ? ".inline-title" : "textarea") || inlineEdit.article.querySelector(".inline-title");
    menu.classList.add("format-only"); menu.hidden = false;
    window.TextStyle.attach(menu, field, note, part);
    placePaperMenu(clientX, clientY);
    menu.querySelector("select").focus({preventScroll:true});
    return;
  }
  const action = (name, label, run, glyph) => {
    const node = button(label, () => { closePaperMenu(false); run(); }, name === "delete" ? "danger" : "", glyph);
    node.dataset.action = name; node.setAttribute("role", "menuitem"); menu.append(node);
  };
  if (fromDraft) {
    action("locate", "在画布中定位", () => focusPaper(note), "maximize-2");
    const draft = typeof currentDraft === "function" ? currentDraft(active) : null;
    const unit = draft?.chapterUnit || "章";
    const ordIdx = active.order.indexOf(id);
    if (ordIdx >= 0 && typeof addDraftChapter === "function") {
      action("insert-chapter", `在此上方插入新${unit}`, () => addDraftChapter(ordIdx), "plus");
    }
  }
  action("edit", "编辑文字", () => {
    if (fromDraft && drawerOpen && (innerWidth <= 960 || $("viewport").clientWidth - $("drawer").offsetWidth < 360)) setDrawer(false);
    editPaperContents(note);
  }, "pen-line");
  if (!fromDraft) action("title", note.paperTitle ? "编辑标题" : "添加标题", () => editPaperContents(note, true), "type");
  const included = active.order.includes(id);
  action("draft", included ? "移出文稿" : "加入文稿", () => {
    if (included) { checkpoint(); active.order = active.order.filter(value => value !== id); if (typeof syncActiveDraftOrder === "function") syncActiveDraftOrder(active); updateEditor(); }
    else { setDrawer(true); placeDraftNote(id, active.order.length); }
  }, "file-text");
  action("autolink", "自动链接", () => autoLinkPaper(note), "link-2");
  if (!fromDraft) {
    const selIds = window.PaperControls?.getSelectedIds?.() || [];
    const targetIds = selIds.includes(id) && selIds.length > 1 ? selIds : [id];
    const targetNotes = targetIds.map(tid => active.notes.find(n => n.id === tid)).filter(Boolean);
    const allLocked = targetNotes.length > 0 && targetNotes.every(n => n.locked);

    // Inline per-note paper color swatches
    const colorBar = make("div", "paper-menu-colors");
    colorBar.setAttribute("role", "group");
    colorBar.setAttribute("aria-label", "纸片独立颜色");
    const resetDot = make("button", "paper-menu-color-dot is-reset");
    resetDot.type = "button";
    resetDot.title = "跟随画布纸片颜色";
    resetDot.textContent = "默";
    resetDot.setAttribute("aria-pressed", String(!note.paperColor));
    resetDot.addEventListener("click", () => {
      closePaperMenu(false);
      if (typeof setNotesPaperColor === "function") setNotesPaperColor(targetIds, "");
    });
    colorBar.append(resetDot);
    const pal = window.PaperAppearance?.getPalette?.() || [
      ["#faf7f0", "奶油"], ["#f9f6ec", "象牙"], ["#f7f8f4", "雾白"],
      ["#f1f6e9", "浅绿"], ["#faf7ef", "棉白"], ["#f2e5cf", "浅麦"], ["#f4f5f0", "灰白"],
    ];
    for (const [hex, label] of pal) {
      const dot = make("button", "paper-menu-color-dot");
      dot.type = "button";
      dot.style.background = hex;
      dot.title = `纸片底色：${label} (${hex})`;
      dot.dataset.noteSwatch = hex;
      dot.setAttribute("aria-pressed", String((note.paperColor || "").toLowerCase() === hex.toLowerCase()));
      dot.addEventListener("click", () => {
        closePaperMenu(false);
        if (typeof setNotesPaperColor === "function") setNotesPaperColor(targetIds, hex);
      });
      colorBar.append(dot);
    }
    const customDot = make("input", "paper-menu-color-custom");
    customDot.type = "color";
    customDot.value = note.paperColor || active.appearance?.noteColor || active.appearance?.color || "#faf7f0";
    customDot.title = "自定此纸片颜色";
    customDot.addEventListener("change", () => {
      closePaperMenu(false);
      if (typeof setNotesPaperColor === "function") setNotesPaperColor(targetIds, customDot.value);
    });
    colorBar.append(customDot);
    menu.append(colorBar);

    action("lock", allLocked ? "解锁位置" : "锁定位置", () => {
      if (typeof setNotesLocked === "function") setNotesLocked(targetIds, !allLocked);
    }, allLocked ? "unlock" : "lock");
    action("entity", "实体链接与配图…", () => editPaperEntityLink(note), "sliders-horizontal");
    action("group", "打组 (C)", () => {
      const sel = window.PaperControls?.getSelectedIds?.() || [];
      if (!sel.includes(id)) window.PaperControls?.select(id);
      window.PaperGroups?.createFromSelection();
    }, "layers");
    action("duplicate", "创建副本", () => {
      const sel = window.PaperControls?.getSelectedIds?.() || [];
      if (!sel.includes(id)) window.PaperControls?.select(id);
      if (typeof duplicateSelectedPapers === "function") duplicateSelectedPapers();
    }, "plus");
    action("unpack", "解包到画布", () => window.CanvasPaperEditor.unpack(note), "layers");
    action("delete", "删除纸片", () => deletePaper(id), "trash-2");
  }
  menu.hidden = false;
  placePaperMenu(clientX,clientY);
  menu.querySelector("button").focus({preventScroll:true});
}
function placePaperMenu(clientX,clientY) {
  const menu=$("paper-context-menu"),box=menu.getBoundingClientRect();
  const vv = window.visualViewport;
  const minX = (vv?.offsetLeft || 0) + 8, maxX = (vv ? vv.offsetLeft + vv.width : innerWidth) - box.width - 8;
  const minY = (vv?.offsetTop || 0) + 8, maxY = (vv ? vv.offsetTop + vv.height : innerHeight) - box.height - 8;
  menu.style.left=`${clamp(clientX,minX,Math.max(minX,maxX))}px`;
  menu.style.top=`${clamp(clientY,minY,Math.max(minY,maxY))}px`;
}
function renderCanvas() {
  $("raw-content").replaceChildren(...active.items.map(item => rawNode(item)));
  $("viewport").dataset.tool = canvasTool;
  document.querySelectorAll("[data-tool]").forEach(node => node.setAttribute("aria-pressed", String(node.dataset.tool === canvasTool)));
  const selectHint = { lasso: "自由套索 · 圈住纸片多选，圈住文字成片", rect: "矩形框选 · 框住纸片多选，框住文字成片", circle: "圆形选区 · 圈住纸片多选，圈住文字成片" }[selectMode()];
  $("tool-hint").textContent = { text: "回车确认 · Shift + 回车换行", pen: "直接书写 · 用选择工具圈住内容", brace: "拖拽画大括号 · 竖拖出左右括号，横拖出上下括号", select: selectHint, eraser: "擦除整笔笔迹 · Ctrl + Z 撤销" }[canvasTool];
  if (canvasTool !== "eraser") eraserCursor.hidden = true;
  renderPenStyleBar();
  renderSelectStyleBar();
  applyCamera();
  renderPaperHistory();
  window.PaperAppearance?.render();
  updateSelectionActions();
  updateUndoButtons();
}
function updateSelectionActions() {
  // Native text selection remains an editing action; only a closed lasso creates paper.
}
function choosePaper(index) {
  active.paper = state.lastPaper = index;
  active.paperHistory = [index, ...active.paperHistory.filter(value => value !== index)].slice(0, 7);
  active.appearance = {...PaperSurface.defaultAppearance(index),paperOpacity:active.appearance?.paperOpacity ?? 1};
  state.lastAppearance = structuredClone(active.appearance);
  active.appearanceHistory = [structuredClone(active.appearance), ...(active.appearanceHistory || []).filter(value => JSON.stringify(value) !== JSON.stringify(active.appearance))].slice(0, 7);
  $("paper").value = index;
  updateEditor();
}
function renderPaperHistory() {
  const history = $("paper-history");
  history.replaceChildren(make("span", "", "最近外观"));
  for (const [index, appearance] of active.appearanceHistory.slice(0, 4).entries()) {
    const node = button("", () => window.PaperAppearance.choose(appearance));
    node.dataset.appearanceHistory = index;
    node.setAttribute("aria-label", `使用最近纸面 ${index + 1}`);
    node.setAttribute("aria-pressed", String(JSON.stringify(appearance) === JSON.stringify(active.appearance)));
    node.title = "使用这个纸面组合";
    applyPaper(node, active.paper, appearance);
    history.append(node);
  }
}
function computeCanvasTextWidth(text, style, minW = 0) {
  const resolved = textStyle(style);
  const fs = resolved.fontSize * (style?.fontScale || 1);
  const floorW = Math.max(Number(minW) || 0, Math.round(fs * 18), 310);
  const maxAutoW = clamp(Math.round(fs * 34), 560, 860);
  const lines = String(text || "").split("\n");
  const widest = Math.max(0, ...lines.map(line => textWidth(line, style) + 12));
  return clamp(Math.max(floorW, widest), floorW, maxAutoW);
}
function createText(point) {
  finishTextEditing();
  const style = window.TextStyle.defaults();
  const w = computeCanvasTextWidth("", style);
  const item = { id: createId(), kind: "text", ...style, x: point.x, y: point.y, w, h: 40, text: "", _autoWidth: true };
  uncommittedTextItems.add(item);
  active.items.push(item);
  renderCanvas();
  const textarea = $("raw-content").lastElementChild.querySelector("textarea");
  editingItem = item.id;
  textarea.focus({ preventScroll: true });
  textarea.parentElement.classList.add("editing");
  $("canvas-empty").hidden = true;
}
function appendVoiceText(text, board, point) {
  if (!board || active !== board || !text?.trim()) return false;
  finishTextEditing(); checkpoint();
  const style = window.TextStyle.defaults();
  const clean = text.trim();
  const w = computeCanvasTextWidth(clean, style);
  const item = { id: createId(), kind: "text", ...style, text: clean, x: point.x, y: point.y, w, h: textHeight(clean, w, style), _autoWidth: true };
  board.items.push(item); canvasTool = "text"; updateEditor();
  const field = $("raw-content").querySelector(`[data-item="${item.id}"] textarea`);
  field?.focus({ preventScroll: true });
  field?.setSelectionRange(field.value.length, field.value.length);
  return true;
}
function pointSegmentDistanceSquared(point, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = dx || dy ? clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy), 0, 1) : 0;
  return (point.x - a.x - t * dx) ** 2 + (point.y - a.y - t * dy) ** 2;
}
function strokeTouchesEraser(item, from, to, radius) {
  if (Math.max(from.x, to.x) + radius < item.x || Math.min(from.x, to.x) - radius > item.x + item.w || Math.max(from.y, to.y) + radius < item.y || Math.min(from.y, to.y) - radius > item.y + item.h) return false;
  const points = item.points.map(point => ({ x: item.x + point.x, y: item.y + point.y }));
  const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  if (points.length === 1) return pointSegmentDistanceSquared(points[0], from, to) <= radius * radius;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (cross(from, to, a) * cross(from, to, b) < 0 && cross(a, b, from) * cross(a, b, to) < 0) return true;
    if (Math.min(pointSegmentDistanceSquared(from, a, b), pointSegmentDistanceSquared(to, a, b), pointSegmentDistanceSquared(a, from, to), pointSegmentDistanceSquared(b, from, to)) <= radius * radius) return true;
  }
  return false;
}
function eraseBetween(gesture, point) {
  const radius = 10 / active.camera.scale + 1.3;
  const ids = new Set(active.items.filter(item => item.kind === "ink" && strokeTouchesEraser(item, gesture.last, point, radius)).map(item => item.id));
  gesture.last = point;
  if (!ids.size) return;
  if (!gesture.before) { gesture.before = structuredClone(active.items); gesture.undo = undoStack.slice(); gesture.redo = redoStack.slice(); checkpoint(); }
  active.items = active.items.filter(item => !ids.has(item.id));
  for (const id of ids) $("raw-content").querySelector(`[data-item="${id}"]`)?.remove();
  active.updated = Date.now(); save(); window.CanvasMap?.render();
}
function glyphsFor(item) {
  const mirror = make("div", "text-layout-measure");
  const style = textStyle(item), lineHeight = style.fontSize * (item.fontScale || 1) * 1.8; applyTextStyle(mirror, item);
  mirror.style.width = `${item.w}px`;
  const text = document.createTextNode(item.text);
  mirror.append(text); document.body.append(mirror);
  const origin = mirror.getBoundingClientRect();
  const glyphs = [];
  const segmenter = new Intl.Segmenter("zh-CN", { granularity: "grapheme" });
  for (const segment of segmenter.segment(item.text)) {
    if (segment.segment === "\n" || segment.segment === "\r") continue;
    const range = document.createRange();
    range.setStart(text, segment.index); range.setEnd(text, segment.index + segment.segment.length);
    const box = range.getBoundingClientRect();
    if (!box.width) continue;
    glyphs.push({ text: segment.segment, start: segment.index, end: segment.index + segment.segment.length,
      ...style, ...(item.fontScale ? {fontScale:item.fontScale,fontWeight:item.fontWeight} : {}), x: item.x + box.left - origin.left, y: item.y + Math.round((box.top - origin.top) / lineHeight) * lineHeight, w: box.width, h: lineHeight });
  }
  mirror.remove();
  return glyphs;
}
function createLassoMask(polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of polygon) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const spanX = maxX - minX, spanY = maxY - minY;
  if (spanX < 1 || spanY < 1) return null;
  const GRID = 128;
  const W = GRID + 2, H = GRID + 2;
  const grid = new Uint8Array(W * H); // 0 = interior, 1 = boundary, 2 = outside
  const toGX = x => 1 + Math.max(0, Math.min(GRID - 1, Math.round(((x - minX) / spanX) * (GRID - 1))));
  const toGY = y => 1 + Math.max(0, Math.min(GRID - 1, Math.round(((y - minY) / spanY) * (GRID - 1))));
  const drawEdge = (x0, y0, x1, y1) => {
    let dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
    let sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    while (true) {
      grid[y0 * W + x0] = 1;
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
    }
  };
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    drawEdge(toGX(a.x), toGY(a.y), toGX(b.x), toGY(b.y));
  }
  // BFS flood-fill from outside border (0, 0). Anything unreachable is inside the
  // outermost enclosed silhouette — so nested loops, spirals, and re-drawn larger loops
  // never cancel each other out regardless of clockwise/counter-clockwise direction!
  const queue = new Int32Array(W * H);
  let head = 0, tail = 0;
  grid[0] = 2;
  queue[tail++] = 0;
  while (head < tail) {
    const idx = queue[head++];
    const x = idx % W, y = (idx / W) | 0;
    if (x > 0 && grid[idx - 1] === 0) { grid[idx - 1] = 2; queue[tail++] = idx - 1; }
    if (x < W - 1 && grid[idx + 1] === 0) { grid[idx + 1] = 2; queue[tail++] = idx + 1; }
    if (y > 0 && grid[idx - W] === 0) { grid[idx - W] = 2; queue[tail++] = idx - W; }
    if (y < H - 1 && grid[idx + W] === 0) { grid[idx + W] = 2; queue[tail++] = idx + W; }
  }
  let enclosedCells = 0;
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] !== 2) enclosedCells += 1;
  }
  const worldArea = (enclosedCells / (GRID * GRID)) * spanX * spanY;
  return {
    minX, minY, maxX, maxY, worldArea,
    contains(pt) {
      if (pt.x < minX || pt.x > maxX || pt.y < minY || pt.y > maxY) return false;
      const gx = toGX(pt.x), gy = toGY(pt.y);
      return grid[gy * W + gx] !== 2;
    },
  };
}
function insideLoop(point, polygon, mask = null) {
  if (mask) return mask.contains(point);
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
function noteCoverageInLasso(note, node, polygon, mask) {
  const width = node.offsetWidth || note.width || 1;
  const height = node.offsetHeight || (note.contentHeight || 0) + 40 || 1;
  const angle = (note.tilt || 0) * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const cx = note.x + width / 2, cy = note.y + height / 2;
  const samples = 7;
  let insideCount = 0;
  const total = samples * samples;
  for (let r = 0; r < samples; r++) {
    const ly = ((r + 0.5) / samples - 0.5) * height;
    for (let c = 0; c < samples; c++) {
      const lx = ((c + 0.5) / samples - 0.5) * width;
      const pt = { x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos };
      if (insideLoop(pt, polygon, mask)) insideCount += 1;
    }
  }
  return insideCount / total;
}
function glyphRuns(glyphs) {
  const runs = [];
  for (const glyph of glyphs) {
    const previous = runs.at(-1);
    if (previous && Math.abs(previous.y - glyph.y) < 1 && previous.end === glyph.start && previous.fontSize === glyph.fontSize && previous.fontFamily === glyph.fontFamily && previous.fontScale === glyph.fontScale && previous.fontWeight === glyph.fontWeight) {
      previous.text += glyph.text;
      previous.w = glyph.x + glyph.w - previous.x + 1;
      previous.end = glyph.end;
    } else runs.push({ id: createId(), kind: "text", ...textStyle(glyph), ...(glyph.fontScale ? {fontScale:glyph.fontScale,fontWeight:glyph.fontWeight} : {}), text: glyph.text, x: glyph.x, y: glyph.y, w: glyph.w + 1, h: glyph.h, end: glyph.end });
  }
  return runs.filter(run => run.text.trim()).map(({ end, ...run }) => run);
}
async function createPaperFromLasso(polygon, mask = null) {
  finishTextEditing();
  const lassoMask = mask || createLassoMask(polygon);
  const board = active;
  const fragments = [];
  const textParts = [];
  const replacements = new Map();
  const ink = [];
  for (const item of board.items) {
    if (item.kind === "ink") {
      const hits = item.points.filter(point => insideLoop({ x: item.x + point.x, y: item.y + point.y }, polygon, lassoMask)).length;
      if (item.points.length && hits / item.points.length >= 0.6) { ink.push(item); replacements.set(item.id, []); }
    } else if (item.rotation) {
      const angle = item.rotation * Math.PI / 180;
      const corners = [[0,0],[item.w,0],[item.w,item.h],[0,item.h],[item.w/2,item.h/2]];
      const hits = corners.filter(([x,y]) => insideLoop({x:item.x+x*Math.cos(angle)-y*Math.sin(angle),y:item.y+x*Math.sin(angle)+y*Math.cos(angle)},polygon,lassoMask)).length;
      if (hits / corners.length >= 0.6) {
        fragments.push(structuredClone(item)); textParts.push({text:item.text,x:item.x,y:item.y}); replacements.set(item.id,[]);
      }
    } else {
      const glyphs = glyphsFor(item);
      const selected = glyphs.filter(glyph => insideLoop({ x: glyph.x + glyph.w / 2, y: glyph.y + glyph.h / 2 }, polygon, lassoMask));
      if (!selected.some(glyph => glyph.text.trim())) continue;
      let text = "", end = null;
      for (const glyph of selected) {
        const gap = end === null ? "" : item.text.slice(end, glyph.start);
        text += end === null || /^\s*$/.test(gap) ? gap + glyph.text : "\n" + glyph.text;
        end = glyph.end;
      }
      textParts.push({ text, x: selected[0].x, y: selected[0].y });
      const minX = Math.min(...selected.map(glyph => glyph.x));
      const minY = Math.min(...selected.map(glyph => glyph.y));
      const maxX = Math.max(...selected.map(glyph => glyph.x + glyph.w));
      const maxY = Math.max(...selected.map(glyph => glyph.y + glyph.h));
      const style = textStyle(item);
      const extra = item.fontScale ? { fontScale: item.fontScale, fontWeight: item.fontWeight } : {};
      const lineH = style.fontSize * (item.fontScale || 1) * 1.8;
      const multiLine = (maxY - minY) > lineH * 1.15;
      const spanW = Math.ceil(maxX - minX) + 4;
      const fullBlock = selected.length === glyphs.length;
      const usesCanvasWidth = multiLine && (fullBlock || spanW >= (Number(item.w) || 0) * 0.65);
      const canvasRefW = usesCanvasWidth && Number(item.w) > 0 ? Math.max(spanW, Math.ceil(item.w)) : spanW;
      const blockW = Math.max(48, canvasRefW);
      const blockH = textHeight(text, blockW, { ...style, ...extra }, true);
      fragments.push({ id: createId(), kind: "text", ...style, ...extra, text, x: minX, y: minY, w: blockW, h: blockH });
      const indices = new Set(selected.map(glyph => glyph.start));
      replacements.set(item.id, glyphRuns(glyphs.filter(glyph => !indices.has(glyph.start))));
    }
  }
  if (!fragments.length && !ink.length) { $("tool-hint").textContent = "圈内没有文字，试着围住内容再松手。"; return; }
  fragments.push(...ink.map(item => structuredClone(item)));
  if (active !== board || [...replacements.keys()].some(id => !board.items.some(item => item.id === id))) return;
  checkpoint();
  const left = Math.min(...fragments.map(item => item.x));
  const top = Math.min(...fragments.map(item => item.y));
  const bottom = Math.max(...fragments.map(item => item.y + item.h));
  const note = { id: createId(), title: "", paperTitle: "", body: "", indentReady: true, text: textParts.sort((a, b) => a.y - b.y || a.x - b.x).map(part => part.text).join("\n"), x: left - 20, y: top - 18, tilt: 0, contentHeight: bottom - top,
    contents: fragments.map(item => ({ ...item, x: item.x - left, y: item.y - top })) };
  normalizePaperNote(note);
  const remaining = board.items.flatMap(item => replacements.has(item.id) ? replacements.get(item.id) : [item]);
  leaveRoomForPaper(note, remaining);
  board.notes.push(note);
  board.items = remaining;
  selectedItems.clear(); selectionRange = null;
  $("announce").textContent = "已按圈内文字生成纸片，双击可以编辑。";
  updateEditor();
}
function closedLasso(points) {
  if (points.length < 3) return false;
  const scale = active.camera.scale;
  const mask = createLassoMask(points);
  if (mask && mask.worldArea * scale * scale >= 100) return true;
  let area = 0;
  for (let i = 0; i < points.length; i++) { const next = points[(i + 1) % points.length]; area += points[i].x * next.y - next.x * points[i].y; }
  return Math.abs(area) / 2 * scale * scale >= 100;
}
function paintLasso(points, closed = false) {
  const path = $("selection-box").querySelector("path");
  path.setAttribute("d", points.map((point, index) => `${index ? "L" : "M"}${point.x},${point.y}`).join(" ") + (closed ? " Z" : ""));
  path.style.strokeWidth = `${1.5 / active.camera.scale}`;
  path.style.fill = closed ? "#00000012" : "none";
  $("selection-box").hidden = false;
}
function cancelLassoPreview() {
  if (!lassoPreview) return;
  clearTimeout(lassoPreview.timer);
  lassoPreview = null;
  $("selection-box").hidden = true;
}
function showReleasedLasso(polygon, additive = false) {
  cancelLassoPreview();
  const preview = { board: active, timer: null };
  lassoPreview = preview;
  paintLasso(polygon, true);
  preview.timer = setTimeout(() => {
    if (lassoPreview !== preview) return;
    lassoPreview = null;
    $("selection-box").hidden = true;
    if (active !== preview.board) { $("selection-box").hidden = true; return; }
    const mask = createLassoMask(polygon);
    const lassoThreshold = Number(window.WorkspacePrefs?.get?.("lassoThreshold")) || 0.6;
    const papers = active.notes.filter(note => {
      const node = $("notes").querySelector(`[data-note="${note.id}"]`);
      if (!node) return false;
      return noteCoverageInLasso(note, node, polygon, mask) >= lassoThreshold;
    });
    const braceHits = window.PaperBraces?.hitBracesInLasso?.(polygon, mask) || [];
    if (papers.length || braceHits.length) {
      if (papers.length) {
        const ids = papers.map(note => note.id);
        if (additive) window.PaperControls?.addMany(ids);
        else window.PaperControls?.selectMany(ids);
      } else if (!additive) {
        window.PaperControls?.clear();
      }
      if (braceHits.length) {
        window.PaperBraces?.selectMany(braceHits, { additive, keepNotes: true });
      } else if (!additive) {
        window.PaperBraces?.clear();
      }
    } else if (!additive) {
      createPaperFromLasso(polygon, mask).finally(() => { if (!canvasGesture && !lassoPreview) $("selection-box").hidden = true; });
    }
  }, 100);
}
function leaveRoomForPaper(note, remaining) {
  const obstacles = remaining.map(item => {
    if (item.kind === "ink") return item;
    const glyphs = glyphsFor(item);
    if (!glyphs.length) return item;
    const x = Math.min(...glyphs.map(glyph => glyph.x));
    const y = Math.min(...glyphs.map(glyph => glyph.y));
    return { x, y, w: Math.max(...glyphs.map(glyph => glyph.x + glyph.w)) - x, h: Math.max(...glyphs.map(glyph => glyph.y + glyph.h)) - y };
  });
  const height = note.contentHeight + 36;
  const clear = point => obstacles.every(box => point.x + note.width + 5 <= box.x || point.x >= box.x + box.w + 5 || point.y + height + 5 <= box.y || point.y >= box.y + box.h + 5);
  if (clear(note)) return;
  const candidates = [];
  for (const distance of [16, 32, 48, 64, 96, 144, 216, 324, 486, 729, 1094, Math.max(note.width, height) + 24]) {
    for (const [x, y] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) candidates.push({ x: note.x + x * distance, y: note.y + y * distance });
  }
  candidates.sort((a, b) => Math.hypot(a.x - note.x, a.y - note.y) - Math.hypot(b.x - note.x, b.y - note.y));
  const position = candidates.find(clear) || { x: Math.max(...obstacles.map(box => box.x + box.w)) + 24, y: note.y };
  note.x = position.x; note.y = position.y;
}
function updateSelectionStyles() {
  $("raw-content").querySelectorAll("[data-item]").forEach(node => node.classList.toggle("selected", selectedItems.has(node.dataset.item)));
  updateSelectionActions();
}
function startPinch() {
  const points = [...touchPoints.values()];
  if (points.length !== 2) return;
  if (typeof cancelTouchHold === "function") cancelTouchHold();
  finishTextEditing();
  if (noteDrag) finishNoteDrag({ pointerId: noteDrag.id }, true);
  if (canvasGesture?.type === "ink") {
    active.items = active.items.filter(item => item.id !== canvasGesture.item.id);
    if (canvasGesture.undo) { undoStack = canvasGesture.undo; redoStack = canvasGesture.redo; }
  }
  if (canvasGesture?.type === "erase" && canvasGesture.before) { active.items = canvasGesture.before; undoStack = canvasGesture.undo; redoStack = canvasGesture.redo; }
  canvasGesture = null;
  $("selection-box").hidden = true;
  const center = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
  pinch = { distance: Math.max(1, Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y)), scale: active.camera.scale, world: worldPoint(center.x, center.y) };
  renderCanvas();
}
$("viewport").addEventListener("pointerdown", event => {
  cancelCameraAnimation();
  if (event.target.closest("#paper-selection-ui,#pen-style-bar,#select-style-bar,#asset-dock-zone,.paper-links,.paper-link-editor,#paper-brace-handles,#paper-brace-editor,.paper-brace-hit,.paper-group-header,.paper-group-edge,.paper-group-zoom-bubble")) return;
  cancelLassoPreview();
  if (event.pointerType === "touch") {
    touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touchPoints.size >= 2) { startPinch(); event.preventDefault(); return; }
  }
  if (event.button !== 0 && event.button !== 1) return;
  const pan = spaceHeld || event.button === 1;
  if (event.target.closest(".paper-note") && !pan && canvasTool !== "brace") return;
  if (event.target.closest(".paper-unpacked-editor textarea") && !pan) return;
  if (event.target.closest("textarea") && canvasTool === "text" && !pan) return;
  event.preventDefault();
  const point = worldPoint(event.clientX, event.clientY);
  if (pan) {
    finishTextEditing();
    canvasGesture = { type: "pan", id: event.pointerId, x: event.clientX, y: event.clientY, camera: { ...active.camera } };
    $("viewport").classList.add("panning");
  } else if (canvasTool === "text") createText(point);
  else if (canvasTool === "brace") {
    window.PaperBraces?.startDraw(event);
    return;
  }
  else if (canvasTool === "eraser") {
    finishTextEditing();
    canvasGesture = { type: "erase", id: event.pointerId, last: point, before: null };
    eraseBetween(canvasGesture, point);
  }
  else if (canvasTool === "pen") {
    finishTextEditing();
    const undo = undoStack.slice(), redo = redoStack.slice();
    checkpoint();
    const item = { id: createId(), kind: "ink", ...penStyle(), x: point.x, y: point.y, w: 1, h: 1, points: [{ x: 0, y: 0 }] };
    active.items.push(item);
    const node = rawNode(item);
    canvasGesture = { type: "ink", id: event.pointerId, item, node, undo, redo };
    $("raw-content").append(node);
    $("canvas-empty").hidden = true;
  } else {
    finishTextEditing(); selectionRange = null;
    selectedItems.clear();
    const mode = selectMode();
    canvasGesture = { type: "select", id: event.pointerId, mode, start: point, current: point, shift: event.shiftKey, additive: event.shiftKey, points: [point] };
    paintLasso(mode === "lasso" ? canvasGesture.points : selectionPolygon(mode, point, point, canvasGesture.points, event.shiftKey), mode !== "lasso");
  }
  if (canvasGesture) $("viewport").setPointerCapture(event.pointerId);
});
$("viewport").addEventListener("contextmenu", event => {
  if (event.target.closest(".paper-note,.paper-unpacked-editor input,.paper-unpacked-editor textarea,.raw-item,#paper-selection-ui,#pen-style-bar,#select-style-bar,#asset-dock-zone,#paper-links-layer,#paper-link-labels,#paper-link-editor,#paper-braces-layer,#paper-brace-handles,#paper-brace-editor,.paper-group-header,.paper-group-edge,.paper-group-zoom-bubble")) return;
  event.preventDefault(); closePaperMenu(false);
  setCanvasTool(canvasTool === "select" ? previousCanvasTool : "select");
});
$("viewport").addEventListener("click", event => {
  if (drawerOpen && !skipPaperClick && !event.target.closest("#paper-selection-ui,#pen-style-bar,#select-style-bar,#asset-dock-zone,#paper-links-layer,#paper-link-labels,#paper-link-editor,#paper-braces-layer,#paper-brace-handles,#paper-brace-editor,.paper-group-header,.paper-group-edge,.paper-group-zoom-bubble")) setDrawer(false);
});
document.addEventListener("pointermove", event => {
  if (active && canvasTool === "eraser") {
    eraserCursor.hidden = !containsPoint($("viewport"), event) || !!event.target.closest("#drawer,.canvas-tools,#pen-style-bar,#select-style-bar,#asset-dock-zone,.editor-header,#canvas-minimap,#appearance-panel");
    eraserCursor.style.left = `${event.clientX}px`; eraserCursor.style.top = `${event.clientY}px`;
  }
  if (touchPoints.has(event.pointerId)) touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pinch && touchPoints.size === 2) {
    const points = [...touchPoints.values()];
    const bounds = $("viewport").getBoundingClientRect();
    const scale = clamp(pinch.scale * Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) / pinch.distance, MIN_CANVAS_SCALE, MAX_CANVAS_SCALE);
    active.camera = { x: (points[0].x + points[1].x) / 2 - bounds.left - pinch.world.x * scale, y: (points[0].y + points[1].y) / 2 - bounds.top - pinch.world.y * scale, scale };
    applyCamera(); return;
  }
  const gesture = canvasGesture;
  if (event.pointerId !== gesture?.id) return;
  const point = worldPoint(event.clientX, event.clientY);
  if (gesture.type === "pan") {
    active.camera.x = gesture.camera.x + event.clientX - gesture.x;
    active.camera.y = gesture.camera.y + event.clientY - gesture.y;
    applyCamera();
  } else if (gesture.type === "ink") {
    const item = gesture.item;
    item.points.push({ x: point.x - item.x, y: point.y - item.y });
    if (!updateInkPath(gesture.node, item)) {
      const node = $("raw-content").querySelector(`[data-item="${item.id}"]`);
      if (node) updateInkPath(node, item);
    }
  } else if (gesture.type === "erase") {
    if (!drawerOpen || !containsPoint($("drawer-content"), event)) eraseBetween(gesture, point);
    else gesture.last = point;
  } else {
    if (gesture.mode === "lasso") {
      const last = gesture.points.at(-1);
      if (Math.hypot(point.x - last.x, point.y - last.y) * active.camera.scale > 2) gesture.points.push(point);
      paintLasso(gesture.points);
    } else {
      gesture.current = point;
      gesture.shift = event.shiftKey;
      paintLasso(selectionPolygon(gesture.mode, gesture.start, gesture.current, gesture.points, gesture.shift), true);
    }
  }
});
function finishCanvasGesture(event, cancel = false) {
  touchPoints.delete(event.pointerId);
  if (pinch) { if (touchPoints.size < 2) { pinch = null; applyCamera(true); } return; }
  const gesture = canvasGesture;
  if (event.pointerId !== gesture?.id) return;
  canvasGesture = null;
  $("viewport").classList.remove("panning");
  $("selection-box").hidden = true;
  if (gesture.type === "erase") {
    if (cancel && gesture.before) { active.items = gesture.before; undoStack = gesture.undo; redoStack = gesture.redo; }
    if (gesture.before) updateEditor();
  } else if (gesture.type === "ink") {
    const item = gesture.item;
    if (cancel) {
      active.items = active.items.filter(value => value.id !== item.id);
      if (gesture.undo) { undoStack = gesture.undo; redoStack = gesture.redo; }
    } else {
      const pad = Math.max(3, (item.width || 2.6) / 2 + 1.5);
      const minX = Math.min(...item.points.map(point => point.x)) - pad;
      const minY = Math.min(...item.points.map(point => point.y)) - pad;
      item.w = Math.max(...item.points.map(point => point.x)) - minX + pad;
      item.h = Math.max(...item.points.map(point => point.y)) - minY + pad;
      item.x += minX; item.y += minY;
      item.points = item.points.map(point => ({ x: point.x - minX, y: point.y - minY }));
    }
    updateEditor();
  } else {
    if (cancel && gesture.type === "pan") active.camera = gesture.camera;
    if (gesture.type === "select") {
      if (!cancel) {
        const endPoint = worldPoint(event.clientX, event.clientY);
        const shape = gesture.mode === "lasso"
          ? [...gesture.points, endPoint]
          : selectionPolygon(gesture.mode, gesture.start, endPoint, gesture.points, event.shiftKey);
        if (closedLasso(shape)) {
          const polygon = [...shape, shape[0]];
          const additive = Boolean(gesture.additive || event.shiftKey);
          if (!additive) window.PaperControls?.clear();
          showReleasedLasso(polygon, additive);
          return;
        }
        $("tool-hint").textContent = { lasso: "围出一块区域，松手会自动连接首尾。", rect: "按住拖出一个矩形选框。", circle: "按住拖出一个圆形选区。" }[gesture.mode || "lasso"];
      }
      return;
    }
    save(); renderCanvas();
  }
}
document.addEventListener("pointerup", event => finishCanvasGesture(event));
document.addEventListener("pointercancel", event => finishCanvasGesture(event, true));
let wheelCoalesceFrame = 0;
let wheelPendingApply = false;
$("viewport").addEventListener("wheel", event => {
  if (!active) return;
  cancelCameraAnimation();
  event.preventDefault();
  if (event.ctrlKey || event.metaKey) {
    const bounds = $("viewport").getBoundingClientRect();
    const { left, right } = canvasInsets();
    const cx = event.clientX ?? (bounds.left + left + (bounds.width - left - right) / 2);
    const cy = event.clientY ?? (bounds.top + bounds.height / 2);
    const point = worldPoint(cx, cy);
    active.camera.scale = clamp(active.camera.scale * Math.exp(-event.deltaY * .002), MIN_CANVAS_SCALE, MAX_CANVAS_SCALE);
    active.camera.x = cx - bounds.left - point.x * active.camera.scale;
    active.camera.y = cy - bounds.top - point.y * active.camera.scale;
  } else {
    active.camera.x -= event.deltaX;
    active.camera.y -= event.deltaY;
  }
  if (!wheelCoalesceFrame) {
    applyCamera(true);
    wheelPendingApply = false;
    wheelCoalesceFrame = requestAnimationFrame(() => {
      wheelCoalesceFrame = 0;
      if (wheelPendingApply) {
        wheelPendingApply = false;
        applyCamera(true);
      }
    });
  } else {
    wheelPendingApply = true;
  }
}, { passive: false });
document.querySelectorAll(".canvas-tools [data-tool]").forEach(node => node.addEventListener("click", () => {
  const tool = node.dataset.tool;
  if (tool === "pen") {
    const nextOpen = canvasTool !== "pen" || !penStyleOpen;
    if (canvasTool !== "pen") setCanvasTool("pen");
    setPenStyleOpen(nextOpen);
    return;
  }
  if (tool === "select") {
    const nextOpen = canvasTool !== "select" || !selectStyleOpen;
    if (canvasTool !== "select") setCanvasTool("select");
    setSelectStyleOpen(nextOpen);
    return;
  }
  setCanvasTool(tool);
}));
$("zoom-in").addEventListener("click", () => zoomCanvas(active.camera.scale * 1.25));
$("zoom-out").addEventListener("click", () => zoomCanvas(active.camera.scale / 1.25));
$("fit-canvas").addEventListener("click", centerCanvas);
$("undo").addEventListener("click", () => undoCanvas());
$("redo").addEventListener("click", () => undoCanvas(true));
document.addEventListener("keydown", event => {
  if (!active || $("editor").hidden || $("dialog").open || event.target?.closest?.("input, textarea, select, [contenteditable]")) return;
  if (!$("paper-context-menu").hidden) return;
  if (event.key === "Escape" && $("bookmarks-popover") && !$("bookmarks-popover").hidden) { event.preventDefault(); window.CanvasBookmarks?.closePopover?.(); return; }
  if (event.key === "Escape" && assetDockDrag) { event.preventDefault(); finishAssetDockDrag({ pointerId: assetDockDrag.id }, true); return; }
  if (event.key === "Escape" && (penStyleOpen || selectStyleOpen || assetDockOpen)) { event.preventDefault(); setPenStyleOpen(false); setSelectStyleOpen(false); setAssetDockOpen(false); return; }
  if (event.key === "Escape" && lassoPreview) { event.preventDefault(); cancelLassoPreview(); return; }
  if (event.key === "Escape" && noteDrag) { event.preventDefault(); finishNoteDrag({ pointerId: noteDrag.id }, true); return; }
  if (event.key === "Delete" || event.key === "Backspace") {
    const selectedIds = window.PaperControls?.getSelectedIds() || [];
    const selectedBraceIds = window.PaperBraces?.getSelectedIds?.() || [];
    if (selectedIds.length || selectedBraceIds.length) { event.preventDefault(); deletePapers(selectedIds, selectedBraceIds); return; }
    if (document.activeElement.matches(".paper-note")) { event.preventDefault(); deletePaper(document.activeElement.dataset.note); return; }
  }
  if (event.code === "Space" && event.target.closest("button,#drawer")) return;
  if (event.code === "Space") { event.preventDefault(); spaceHeld = true; $("viewport").classList.add("panning"); }

  const prefs = window.WorkspacePrefs;
  const mod = event.ctrlKey || event.metaKey;
  const k = event.key.toLowerCase();

  // Canvas Bookmarks 1~9 (save with Ctrl/⌘ + 1~9 or Alt + 1~9; jump with bare 1~9)
  if ((prefs?.get?.("bookmarksEnabled") ?? true) && /^Digit([1-9])$/.test(event.code)) {
    const slot = event.code.slice(5);
    const saveMod = prefs?.get?.("bookmarkSaveMod") || "mod";
    const isSaveCombo = saveMod === "alt"
      ? (event.altKey && !mod && !event.shiftKey)
      : (mod && !event.altKey && !event.shiftKey);
    if (isSaveCombo) {
      event.preventDefault();
      window.CanvasBookmarks?.save?.(slot);
      return;
    }
    if (!mod && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      window.CanvasBookmarks?.jump?.(slot);
      return;
    }
  }

  // Customizable alignment shortcuts
  const alignBindings = [
    ["align.left", "left"],
    ["align.right", "right"],
    ["align.centerX", "center-x"],
    ["align.top", "top"],
    ["align.bottom", "bottom"],
    ["align.centerY", "center-y"],
    ["align.distX", "distribute-x"],
    ["align.distY", "distribute-y"],
  ];
  for (const [id, mode] of alignBindings) {
    if (prefs?.matchesShortcut?.(event, id)) {
      if (typeof alignSelectedPapers === "function") {
        event.preventDefault();
        alignSelectedPapers(mode);
        return;
      }
    }
  }

  // Customizable group action
  if (prefs ? prefs.matchesShortcut(event, "action.group") : (!mod && !event.altKey && !event.shiftKey && event.code === "KeyC")) {
    if (window.PaperGroups?.createFromSelection) {
      event.preventDefault();
      window.PaperGroups.createFromSelection();
      return;
    }
  }

  // Customizable tool shortcuts
  const toolBindings = [
    ["tool.select", "select"],
    ["tool.text", "text"],
    ["tool.pen", "pen"],
    ["tool.brace", "brace"],
    ["tool.eraser", "eraser"],
  ];
  for (const [id, toolName] of toolBindings) {
    if (prefs ? prefs.matchesShortcut(event, id) : (!mod && !event.altKey && !event.shiftKey && k === id.split(".")[1][0])) {
      event.preventDefault();
      setCanvasTool(toolName);
      return;
    }
  }

  // Customizable search / fit / shortcuts cheat sheet
  if (prefs ? prefs.matchesShortcut(event, "action.search") : (mod && !event.shiftKey && !event.altKey && k === "f")) {
    if (typeof openCanvasSearch === "function") {
      event.preventDefault();
      openCanvasSearch();
      return;
    }
  }
  if (prefs ? prefs.matchesShortcut(event, "action.shortcuts") : ((!mod && !event.altKey && event.key === "?") || (mod && !event.altKey && event.key === "/"))) {
    if (typeof openShortcutsDialog === "function") {
      event.preventDefault();
      openShortcutsDialog();
      return;
    }
  }
  if (prefs ? prefs.matchesShortcut(event, "action.fit") : (mod && !event.altKey && k === "0")) {
    event.preventDefault();
    centerCanvas();
    return;
  }

  if (mod && k === "z") { event.preventDefault(); undoCanvas(event.shiftKey); return; }
  if (mod && !event.shiftKey && k === "y") { event.preventDefault(); undoCanvas(true); return; }
  if (mod && !event.shiftKey && !event.altKey && k === "a") {
    event.preventDefault();
    window.PaperControls?.selectAll();
    window.PaperBraces?.selectAll?.(true);
    return;
  }
  if (mod && !event.shiftKey && !event.altKey && k === "d") {
    if (typeof duplicateSelectedPapers === "function" && duplicateSelectedPapers()) {
      event.preventDefault();
      return;
    }
  }
  if (mod && !event.shiftKey && !event.altKey && k === "c") {
    const hasSelText = typeof hasVisibleTextSelection === "function"
      ? hasVisibleTextSelection()
      : Boolean(window.getSelection?.()?.toString());
    if (!hasSelText && typeof copySelectedPapers === "function" && copySelectedPapers()) {
      lastPaperCopyAt = Date.now();
      // In desktop app, OS clipboard is already overwritten synchronously; on plain web, let native `copy` event write clipboardData!
      if (window.ShiyeDesktop?.writeClipboardText) event.preventDefault();
      return;
    }
  }
  if (mod && !event.shiftKey && !event.altKey && k === "v") {
    const firedAt = Date.now();
    setTimeout(() => {
      if (lastNativePasteAt >= firedAt - 10) return;
      if (!active || $("editor").hidden || $("dialog").open) return;
      if (typeof pasteCopiedPapers === "function") pasteCopiedPapers();
    }, 35);
  }
  if (mod && !event.altKey && (event.key === "=" || event.key === "+")) { event.preventDefault(); zoomCanvas(active.camera.scale * 1.25); return; }
  if (mod && !event.altKey && event.key === "-") { event.preventDefault(); zoomCanvas(active.camera.scale / 1.25); return; }
  if (!mod && !event.altKey && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) {
    const baseStep = Number(prefs?.get?.("nudgeStep")) || 8;
    const step = event.shiftKey ? baseStep * 4 : baseStep;
    const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
    const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
    if (typeof nudgeSelectedPapers === "function" && nudgeSelectedPapers(dx, dy)) {
      event.preventDefault();
      return;
    }
  }
  if (event.key === "Escape") { selectedItems.clear(); selectionRange = null; if (canvasGesture?.type === "erase") finishCanvasGesture({ pointerId: canvasGesture.id }, true); if (canvasGesture?.type === "select") { canvasGesture = null; $("selection-box").hidden = true; } updateSelectionStyles(); }
});
let lastNativePasteAt = 0;
let lastPaperCopyAt = 0;
document.addEventListener("copy", event => {
  if (!active || $("editor").hidden || $("dialog").open || event.target?.closest?.("input, textarea, select, [contenteditable]")) return;
  const hasSelText = typeof hasVisibleTextSelection === "function"
    ? hasVisibleTextSelection()
    : Boolean(window.getSelection?.()?.toString());
  if (hasSelText) return;
  if (Date.now() - lastPaperCopyAt < 150 && noteClipboard?.token && event.clipboardData) {
    try {
      event.clipboardData.setData("application/x-shiyebiji-paper", noteClipboard.token);
      event.clipboardData.setData("text/plain", noteClipboard.systemText || "[拾页笔记纸片]");
      event.preventDefault();
    } catch {}
    return;
  }
  if (typeof copySelectedPapers === "function" && copySelectedPapers(event)) {
    lastPaperCopyAt = Date.now();
  }
});
document.addEventListener("paste", event => {
  if (!active || $("editor").hidden || $("dialog").open || event.target?.closest?.("input, textarea, select, [contenteditable]")) return;
  lastNativePasteAt = Date.now();
  const paperToken = event.clipboardData?.getData?.("application/x-shiyebiji-paper") || "";
  if (paperToken && noteClipboard?.token === paperToken && typeof pasteCopiedPapers === "function" && pasteCopiedPapers()) {
    event.preventDefault();
    event.stopImmediatePropagation();
    return;
  }
  const items = [...(event.clipboardData?.items || [])];
  if (items.some(i => i.kind === "file" && (i.type || "").startsWith("image/"))) return;
  const rawClipText = event.clipboardData?.getData?.("text/plain") || "";
  const clipText = rawClipText.replace(/\r\n?/g, "\n");
  const sysText = (noteClipboard?.systemText || "").replace(/\r\n?/g, "\n");
  if (!clipText || clipText === sysText) {
    if (typeof pasteCopiedPapers === "function" && pasteCopiedPapers()) {
      event.preventDefault();
    }
    return;
  }
  const cleanText = clipText.replace(/^\n+|\n+$/g, "");
  if (!cleanText.trim()) return;
  finishInlinePaper();
  finishTextEditing();
  checkpoint();
  const style = window.TextStyle?.defaults?.() || { fontSize: 19, fontFamily: "serif" };
  const longestLine = Math.max(0, ...cleanText.split("\n").map(line => textWidth(line, style) + 12));
  const innerW = clamp(Math.ceil(longestLine), 200, 440);
  const noteW = innerW + 40;
  const textH = textHeight(cleanText, innerW, style, true);
  let targetPt;
  if (typeof isLastPointerInViewport === "function" && isLastPointerInViewport() && typeof lastCanvasPointer === "object" && lastCanvasPointer) {
    targetPt = worldPoint(lastCanvasPointer.clientX, lastCanvasPointer.clientY);
  } else {
    const bounds = $("viewport").getBoundingClientRect();
    const { left, right } = typeof canvasInsets === "function" ? canvasInsets() : { left: 0, right: 0 };
    targetPt = worldPoint(bounds.left + left + (bounds.width - left - right) / 2, bounds.top + bounds.height / 2);
  }
  const note = {
    id: createId(),
    title: "",
    paperTitle: "",
    body: cleanText,
    textStyle: typeof textStyle === "function" ? textStyle(style) : style,
    x: Math.round(targetPt.x - noteW / 2),
    y: Math.round(targetPt.y - (textH + 36) / 2),
    width: noteW,
    tilt: 0,
    contents: [{ id: createId(), kind: "text", ...style, x: 0, y: 0, w: innerW, h: textH, text: cleanText }],
  };
  normalizePaperNote(note);
  active.notes.push(note);
  active.updated = Date.now();
  $("canvas-empty").hidden = true;
  updateEditor();
  window.PaperControls?.select(note.id);
  event.preventDefault();
});
document.addEventListener("keyup", event => { if (event.code === "Space") { spaceHeld = false; $("viewport").classList.remove("panning"); } });
window.addEventListener("blur", () => { spaceHeld = false; $("viewport").classList.remove("panning"); });
new ResizeObserver(() => {
  if (!active || window.__boardIrisActive) return;
  if (drawerOpen) $("workspace").style.setProperty("--manuscript-inset", `${$("drawer").offsetWidth}px`);
  queuePaperPaint(); window.CanvasMap?.render();
}).observe($("viewport"));
document.addEventListener("pointerdown", event => {
  if (inlineEdit && inlineEdit.kind !== "canvas" && !inlineEdit.article.contains(event.target) && !event.target.closest("#text-style-controls")) finishInlinePaper();
  if (!$("paper-context-menu").hidden && !$("paper-context-menu").contains(event.target)) closePaperMenu(false);
}, true);
$("paper-context-menu").addEventListener("keydown", event => {
  if (event.target?.closest?.("#text-style-controls")) return;
  const buttons = [...$("paper-context-menu").querySelectorAll("button")];
  let index = buttons.indexOf(document.activeElement);
  if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closePaperMenu(true); return; }
  if (event.key === "ArrowDown") index = (index + 1) % buttons.length;
  else if (event.key === "ArrowUp") index = (index - 1 + buttons.length) % buttons.length;
  else if (event.key === "Home") index = 0;
  else if (event.key === "End") index = buttons.length - 1;
  else return;
  event.preventDefault(); event.stopPropagation(); buttons[index]?.focus();
});
window.addEventListener("resize", () => closePaperMenu(false));
document.addEventListener("wheel", () => closePaperMenu(false), { passive: true });
