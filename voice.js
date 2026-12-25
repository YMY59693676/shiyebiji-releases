"use strict";

(() => {
  const control = document.getElementById("voice-tool");
  if (!control) return;
  let session = null;
  let dismissTimer = 0;
  const status = document.createElement("div");
  status.id = "voice-status";
  status.className = "voice-status";
  status.hidden = true;
  status.setAttribute("role", "status");
  const label = document.createElement("span"); label.id = "voice-message";
  const done = document.createElement("button"); done.id = "voice-stop"; done.type = "button"; done.title = "完成录音"; done.setAttribute("aria-label", "完成录音并转成文字"); done.append(icon("check"));
  const cancelButton = document.createElement("button"); cancelButton.id = "voice-cancel"; cancelButton.type = "button"; cancelButton.title = "取消录音"; cancelButton.setAttribute("aria-label", "取消语音输入"); cancelButton.append(icon("x"));
  status.append(label, done, cancelButton);
  document.getElementById("workspace").append(status);

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  const isLocalHost = () => ["localhost", "127.0.0.1", "::1"].includes(location.hostname);
  const isIOS = () => /iP(hone|ad|od)/i.test(navigator.userAgent || "") || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isWeChat = () => /MicroMessenger/i.test(navigator.userAgent || "");

  function show(state, message) {
    clearTimeout(dismissTimer);
    control.dataset.state = state;
    control.setAttribute("aria-pressed", String(state === "recording" || state === "requesting"));
    control.title = state === "recording" ? "完成语音输入" : "语音输入";
    status.hidden = state === "idle";
    label.textContent = message || "";
    done.hidden = state !== "recording";
    cancelButton.setAttribute("aria-label", state === "error" ? "关闭语音提示" : "取消语音输入");
  }

  function release(item) {
    if (!item) return;
    clearInterval(item.timer);
    clearTimeout(item.limit);
    clearTimeout(item.stopGuard);
    for (const track of item.stream?.getTracks() || []) track.stop();
    item.source?.disconnect(); item.processor?.disconnect(); item.silence?.disconnect();
    if (item.context && item.context.state !== "closed") item.context.close().catch(() => {});
    if (item.workletUrl) URL.revokeObjectURL(item.workletUrl);
  }

  function cancel() {
    const current = session;
    session = null;
    if (current) {
      current.cancelled = true;
      current.abort?.abort();
      if (current.recognition) {
        try { current.recognition.abort(); } catch {}
      }
      release(current);
    }
    show("idle");
  }

  function showError(message, duration = 9000) {
    show("error", message);
    dismissTimer = setTimeout(() => { if (!session) show("idle"); }, duration);
  }

  function fail(item, error) {
    if (session !== item) return;
    release(item);
    session = null;
    const isRemoteHost = !!location.hostname && !isLocalHost();
    const isCoarseTouch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
    const message = error.name === "NotAllowedError" || error.name === "PermissionDeniedError"
      ? "麦克风权限未开启，可以在浏览器中允许后重试。"
      : error.name === "NotFoundError" || error.name === "DevicesNotFoundError"
        ? "没有找到麦克风，请连接后重试。"
        : error.name === "NotReadableError"
          ? "麦克风暂时不可用，请检查设备是否被其他软件占用。"
          : error instanceof TypeError || error.name === "TimeoutError"
            ? (isRemoteHost || isCoarseTouch
                ? "当前环境暂不支持离线语音服务，请在 Safari / Edge 中通过 HTTPS 打开，或直接用输入法语音。"
                : "本机语音服务未连接，可改用 Edge/Safari 内置语音，或运行「启动识别服务.cmd」。")
            : error.message || "语音输入未完成，请重试。";
    showError(message);
  }

  function resampleTo16kFloat32(chunks, rate) {
    const count = chunks.reduce((total, chunk) => total + chunk.length, 0);
    const samples = new Float32Array(count);
    let offset = 0;
    for (const chunk of chunks) { samples.set(chunk, offset); offset += chunk.length; }
    const targetRate = 16000;
    if (Math.abs(rate - targetRate) < 1) {
      return samples.length > targetRate * 120 ? samples.subarray(0, targetRate * 120) : samples;
    }
    const length = Math.min(targetRate * 120, Math.floor(count * targetRate / rate));
    const out = new Float32Array(length);
    const ratio = rate / targetRate;
    for (let i = 0; i < length; i++) {
      const from = Math.floor(i * ratio);
      const to = Math.max(from + 1, Math.floor((i + 1) * ratio));
      let sum = 0;
      const end = Math.min(to, samples.length);
      for (let j = from; j < end; j++) sum += samples[j];
      out[i] = Math.max(-1, Math.min(1, sum / Math.max(1, end - from)));
    }
    return out;
  }

  function encodeWav(chunks, rate) {
    const count = chunks.reduce((total, chunk) => total + chunk.length, 0);
    const samples = new Float32Array(count);
    let offset = 0;
    for (const chunk of chunks) { samples.set(chunk, offset); offset += chunk.length; }
    const length = Math.min(720000, Math.floor(count * 16000 / rate));
    const buffer = new ArrayBuffer(44 + length * 2), view = new DataView(buffer);
    const write = (at, value) => { for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i)); };
    write(0, "RIFF"); view.setUint32(4, buffer.byteLength - 8, true); write(8, "WAVEfmt ");
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, 16000, true); view.setUint32(28, 32000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); write(36, "data"); view.setUint32(40, length * 2, true);
    const ratio = rate / 16000;
    for (let i = 0; i < length; i++) {
      const from = Math.floor(i * ratio), to = Math.max(from + 1, Math.floor((i + 1) * ratio));
      let value = 0;
      for (let j = from; j < Math.min(to, samples.length); j++) value += samples[j];
      value = Math.max(-1, Math.min(1, value / (to - from)));
      view.setInt16(44 + i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
    }
    let binary = "";
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
    return btoa(binary);
  }

  function formatPreview(text) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean) return "";
    return clean.length > 34 ? `…${clean.slice(-34)}` : clean;
  }

  function finishSpeechSession(item) {
    if (session !== item || item.finished) return;
    item.finished = true;
    release(item);
    session = null;
    if (item.cancelled) { show("idle"); return; }
    const text = `${item.finalText || ""}${item.interimText || ""}`.trim();
    if (text && active === item.board && !document.getElementById("editor").hidden) {
      show("idle");
      appendVoiceText(text, item.board, item.point);
      return;
    }
    if (!item.hadError) {
      showError("没有听清文字，请靠近麦克风说话后再试一次。", 6000);
    }
  }

  function startBrowserSpeech(item) {
    const rec = new SpeechRec();
    item.engine = "browser";
    item.recognition = rec;
    item.finalText = "";
    item.interimText = "";
    item.hadError = false;
    item.finished = false;

    const ios = isIOS();
    rec.lang = "zh-CN";
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.continuous = !ios;

    const renderListening = () => {
      if (session !== item || item.phase !== "recording") return;
      const preview = formatPreview(`${item.finalText}${item.interimText}`);
      const sec = String(Math.floor((performance.now() - item.started) / 1000)).padStart(2, "0");
      show("recording", preview ? `听写中：「${preview}」` : `正在听写 ${sec} 秒 · 请说话`);
    };

    rec.onstart = () => {
      if (session !== item || item.cancelled) return;
      item.phase = "recording";
      item.started = performance.now();
      renderListening();
      item.timer = setInterval(renderListening, 1000);
      item.limit = setTimeout(() => stop(), 55000);
    };

    rec.onresult = event => {
      if (session !== item || item.cancelled) return;
      let finalText = "";
      let interimText = "";
      for (let i = 0; i < event.results.length; i++) {
        const piece = event.results[i][0]?.transcript || "";
        if (event.results[i].isFinal) finalText += piece;
        else interimText += piece;
      }
      item.finalText = finalText;
      item.interimText = interimText;
      if (item.phase !== "recording") {
        item.phase = "recording";
        item.started = item.started || performance.now();
      }
      renderListening();
    };

    rec.onerror = event => {
      if (session !== item || item.cancelled) return;
      const code = event?.error || "";
      if (code === "aborted") return;
      // On desktop localhost Chrome, fall back seamlessly to local voice service if Google speech is unreachable
      if (code === "network" && isLocalHost()) {
        item.hadError = true;
        release(item);
        item.recognition = null;
        startLocalServer(item);
        return;
      }
      item.hadError = true;
      release(item);
      session = null;
      const msg = code === "not-allowed" || code === "service-not-allowed"
        ? (ios
            ? "未获得麦克风或听写权限：请允许 Safari 访问麦克风，并在 iPhone「设置 → 通用 → 键盘」中打开「启用听写」。"
            : "麦克风权限未开启，请在浏览器地址栏允许麦克风权限后重试。")
        : code === "no-speech"
          ? "没有听到说话声，请靠近麦克风再试一次。"
          : code === "audio-capture"
            ? "没有找到可用麦克风，请检查设备权限或外接麦克风。"
            : code === "network"
              ? "当前浏览器无法连接自带语音服务（国内 Chrome 常见），请改用 Edge 或 iPhone/Mac Safari 打开。"
              : "语音识别未完成，请重试。";
      showError(msg);
    };

    rec.onend = () => {
      if (session !== item) return;
      if (item.hadError && item.engine !== "browser") return;
      finishSpeechSession(item);
    };

    show("requesting", "正在开启语音听写…");
    try {
      rec.start();
    } catch (err) {
      item.hadError = true;
      fail(item, err);
    }
  }

  async function openSpeechModelDialog(autoStartAfter = true) {
    const speech = window.ShiyeDesktop?.speech;
    if (!speech) return;
    const statusInfo = await speech.getStatus();
    const dlg = document.getElementById("dialog");
    const titleEl = document.getElementById("dialog-title");
    const bodyEl = document.getElementById("dialog-body");
    if (!dlg || !titleEl || !bodyEl) return;

    titleEl.textContent = "离线语音模型（SenseVoice-Small）";
    bodyEl.replaceChildren();

    const wrap = document.createElement("div");
    wrap.className = "desktop-settings-wrap";
    const card = document.createElement("section");
    card.className = "desktop-settings-card";

    const desc = document.createElement("p");
    desc.className = "desktop-settings-meta";
    desc.textContent = "首次在桌面端使用离线语音需下载一次 SenseVoice-Small 中文识别模型（约 228 MB，支持中英混说与自动标点）。下载完成后永久断网可用、零费用、音频全程不离开你的电脑。";

    const progressWrap = document.createElement("div");
    progressWrap.className = "speech-progress-wrap";
    progressWrap.hidden = !statusInfo.downloading;
    const barTrack = document.createElement("div");
    barTrack.className = "speech-progress-track";
    const barFill = document.createElement("div");
    barFill.className = "speech-progress-fill";
    barFill.style.width = `${statusInfo.progress?.percent || 0}%`;
    barTrack.append(barFill);
    const barText = document.createElement("p");
    barText.className = "desktop-settings-meta";
    barText.textContent = statusInfo.progress?.message || "准备下载…";
    progressWrap.append(barTrack, barText);

    const actions = document.createElement("div");
    actions.className = "desktop-settings-actions";
    const startBtn = document.createElement("button");
    startBtn.type = "button";
    startBtn.className = "primary";
    startBtn.textContent = statusInfo.downloading ? "下载中…" : "立即下载（约 228 MB）";
    startBtn.disabled = Boolean(statusInfo.downloading);

    const cancelDlBtn = document.createElement("button");
    cancelDlBtn.type = "button";
    cancelDlBtn.textContent = statusInfo.downloading ? "取消下载" : "暂不下载";

    let unsub = null;
    const cleanupSub = () => { if (unsub) { unsub(); unsub = null; } };
    dlg.addEventListener("close", cleanupSub, { once: true });

    unsub = speech.onProgress(p => {
      if (!p) return;
      progressWrap.hidden = false;
      barFill.style.width = `${Math.max(0, Math.min(100, Number(p.percent) || 0))}%`;
      barText.textContent = p.message || "";
      if (p.stage === "done") {
        startBtn.disabled = false;
        startBtn.textContent = "已完成";
      } else if (p.stage === "error" || p.stage === "canceled") {
        startBtn.disabled = false;
        startBtn.textContent = "重新下载";
        cancelDlBtn.textContent = "关闭";
      }
    });

    startBtn.addEventListener("click", async () => {
      startBtn.disabled = true;
      startBtn.textContent = "下载中…";
      cancelDlBtn.textContent = "取消下载";
      progressWrap.hidden = false;
      barText.textContent = "正在连接国内镜像下载模型…";
      const res = await speech.downloadModel();
      if (res?.ok) {
        cleanupSub();
        dlg.close();
        if (typeof showToast === "function") showToast("离线语音模型已就绪，永久断网可用！");
        if (autoStartAfter && active && !document.getElementById("editor").hidden) {
          start();
        }
      } else if (!res?.canceled) {
        startBtn.disabled = false;
        startBtn.textContent = "重新下载";
        cancelDlBtn.textContent = "关闭";
        barText.textContent = res?.error || "下载失败，请检查网络后重试。";
      }
    });

    cancelDlBtn.addEventListener("click", async () => {
      const cur = await speech.getStatus();
      if (cur?.downloading) {
        await speech.cancelDownload();
      } else {
        cleanupSub();
        dlg.close();
      }
    });

    actions.append(startBtn, cancelDlBtn);
    card.append(desc, progressWrap, actions);
    wrap.append(card);
    bodyEl.append(wrap);
    dlg.showModal();
  }

  async function startDesktopSenseVoice(item) {
    const speech = window.ShiyeDesktop?.speech;
    item.engine = "desktop-sensevoice";
    item.chunks = [];
    show("requesting", "正在检查离线语音模型…");
    try {
      const st = await speech.getStatus();
      if (session !== item || item.cancelled) return;
      if (!st?.supported) {
        throw new Error(st?.loadError || "当前桌面包未包含离线语音内核，请更新至最新桌面版。");
      }
      if (!st.installed) {
        session = null;
        show("idle");
        openSpeechModelDialog(true);
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia || !(window.AudioContext || window.webkitAudioContext)) {
        throw new Error("当前环境无法打开麦克风录音接口。");
      }
      show("requesting", "正在开启麦克风…");
      item.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false });
      if (session !== item || item.cancelled || active !== item.board) { release(item); return; }
      const Context = window.AudioContext || window.webkitAudioContext;
      item.context = new Context({ sampleRate: 16000 });
      item.source = item.context.createMediaStreamSource(item.stream);
      const collect = chunk => { if (session === item && item.phase === "recording") item.chunks.push(new Float32Array(chunk)); };
      if (item.context.audioWorklet && window.AudioWorkletNode) {
        const source = "class VoicePCM extends AudioWorkletProcessor { process(inputs) { const data=inputs[0]?.[0]; if(data)this.port.postMessage(data.slice()); return true; } } registerProcessor('voice-pcm',VoicePCM);";
        item.workletUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
        try {
          await item.context.audioWorklet.addModule(item.workletUrl);
          item.processor = new AudioWorkletNode(item.context, "voice-pcm");
          item.processor.port.onmessage = event => collect(event.data);
        } catch {}
      }
      if (session !== item || item.cancelled || active !== item.board) { release(item); return; }
      if (!item.processor) {
        item.processor = item.context.createScriptProcessor(2048, 1, 1);
        item.processor.onaudioprocess = event => collect(event.inputBuffer.getChannelData(0));
      }
      item.silence = item.context.createGain(); item.silence.gain.value = 0;
      item.source.connect(item.processor); item.processor.connect(item.silence); item.silence.connect(item.context.destination);
      await item.context.resume();
      if (session !== item || item.cancelled || active !== item.board) { release(item); return; }
      item.phase = "recording";
      item.started = performance.now();
      const tick = () => show("recording", `离线录音 ${String(Math.floor((performance.now() - item.started) / 1000)).padStart(2, "0")} 秒 · 说完点 ✓`);
      tick();
      item.timer = setInterval(tick, 1000);
      item.limit = setTimeout(stop, 90000);
      for (const track of item.stream.getAudioTracks()) {
        track.addEventListener("ended", () => { if (session === item && item.phase === "recording") stop(); });
      }
    } catch (error) {
      fail(item, error);
    }
  }

  async function startLocalServer(item) {
    item.engine = "local";
    item.chunks = [];
    item.abort = new AbortController();
    show("requesting", "正在连接本机语音服务…");
    try {
      if (!navigator.mediaDevices?.getUserMedia || !(window.AudioContext || window.webkitAudioContext)) {
        throw new Error("当前浏览器不支持录音接口，请改用 Safari 或 Edge 打开。");
      }
      const healthResponse = await fetch("http://127.0.0.1:8766/health", { signal: AbortSignal.timeout(2500) });
      const health = await healthResponse.json();
      if (!healthResponse.ok || !health.voiceReady) throw new Error("本机语音服务未就绪，请运行「启动识别服务.cmd」后重试。");
      if (session !== item || item.cancelled) return;
      if (active !== item.board) { cancel(); return; }
      item.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false });
      if (session !== item || item.cancelled || active !== item.board) { release(item); return; }
      const Context = window.AudioContext || window.webkitAudioContext;
      item.context = new Context({ sampleRate: 16000 });
      item.source = item.context.createMediaStreamSource(item.stream);
      const collect = chunk => { if (session === item && item.phase === "recording") item.chunks.push(new Float32Array(chunk)); };
      if (item.context.audioWorklet && window.AudioWorkletNode) {
        const source = "class VoicePCM extends AudioWorkletProcessor { process(inputs) { const data=inputs[0]?.[0]; if(data)this.port.postMessage(data.slice()); return true; } } registerProcessor('voice-pcm',VoicePCM);";
        item.workletUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
        try {
          await item.context.audioWorklet.addModule(item.workletUrl);
          item.processor = new AudioWorkletNode(item.context, "voice-pcm");
          item.processor.port.onmessage = event => collect(event.data);
        } catch {}
      }
      if (session !== item || item.cancelled || active !== item.board) { release(item); return; }
      if (!item.processor) {
        item.processor = item.context.createScriptProcessor(2048, 1, 1);
        item.processor.onaudioprocess = event => collect(event.inputBuffer.getChannelData(0));
      }
      item.silence = item.context.createGain(); item.silence.gain.value = 0;
      item.source.connect(item.processor); item.processor.connect(item.silence); item.silence.connect(item.context.destination);
      await item.context.resume();
      if (session !== item || item.cancelled || active !== item.board) { release(item); return; }
      item.phase = "recording"; item.started = performance.now();
      const tick = () => show("recording", `正在录音 ${String(Math.floor((performance.now() - item.started) / 1000)).padStart(2, "0")} 秒`);
      tick(); item.timer = setInterval(tick, 1000); item.limit = setTimeout(stop, 45000);
      for (const track of item.stream.getAudioTracks()) track.addEventListener("ended", () => { if (session === item && item.phase === "recording") stop(); });
    } catch (error) { fail(item, error); }
  }

  function start() {
    if (!active || document.getElementById("editor").hidden) return;
    if (session) {
      if (session.phase === "recording") stop();
      else if (session.phase === "requesting") cancel();
      return;
    }

    if (isWeChat()) {
      showError("微信内置浏览器暂不支持网页语音听写，请点右上角「在默认浏览器打开」，或直接点文字工具用键盘语音。", 9000);
      return;
    }

    const secureOk = window.isSecureContext || location.protocol === "https:" || isLocalHost();
    if (!secureOk && location.protocol === "http:") {
      showError("手机/平板网页语音需要 HTTPS 加密地址才能调用麦克风，请通过 HTTPS 链接在 Safari / Edge 中打开。", 9000);
      return;
    }

    finishTextEditing();
    const bounds = document.getElementById("viewport").getBoundingClientRect();
    const inset = document.getElementById("drawer-toggle").getAttribute("aria-expanded") === "true" ? document.getElementById("drawer").offsetWidth : 0;
    const item = {
      board: active,
      point: worldPoint(bounds.left + inset + (bounds.width - inset) / 2, bounds.top + bounds.height / 2),
      phase: "requesting",
      cancelled: false,
      engine: "browser",
    };
    session = item;

    // Desktop Electron app: prefer built-in offline SenseVoice-Small speech engine!
    if (window.ShiyeDesktop?.isDesktop && window.ShiyeDesktop?.speech) {
      startDesktopSenseVoice(item);
      return;
    }

    // Must call SpeechRecognition.start() synchronously within click user gesture for iOS Safari!
    if (SpeechRec && secureOk) {
      startBrowserSpeech(item);
      return;
    }

    if (isLocalHost()) {
      startLocalServer(item);
      return;
    }

    session = null;
    showError(
      location.protocol === "file:"
        ? "本地双击文件模式受浏览器安全限制，语音听写请在 HTTPS 网页（如 iVX 发布页）或 Safari/Edge 本地服务中体验。"
        : "当前浏览器暂不支持内置语音听写，请改用 iPhone/Mac Safari 或 Edge，或点文字工具用输入法语音。"
    );
  }

  async function stop() {
    const item = session;
    if (!item || item.phase !== "recording") return;

    if (item.engine === "browser" && item.recognition) {
      item.phase = "transcribing";
      show("transcribing", "正在整理文字…");
      item.stopGuard = setTimeout(() => finishSpeechSession(item), 1200);
      try { item.recognition.stop(); } catch { finishSpeechSession(item); }
      return;
    }

    if (item.engine === "desktop-sensevoice") {
      item.phase = "transcribing";
      const rate = item.context?.sampleRate || 16000;
      const chunks = item.chunks || [];
      item.chunks = [];
      release(item);
      show("transcribing", "正在离线识别文字（带标点）…");
      try {
        const count = chunks.reduce((total, chunk) => total + chunk.length, 0);
        if (count < rate * 0.2) throw new Error("录音太短，请说一句话后再点击完成。");
        const pcm16k = resampleTo16kFloat32(chunks, rate);
        const result = await window.ShiyeDesktop.speech.recognize(pcm16k, 16000);
        if (session !== item || item.cancelled) return;
        if (!result?.ok) throw new Error(result?.error || "离线语音识别未完成，请重试。");
        const text = String(result.text || "").trim();
        if (!text) throw new Error("没有听清文字，请靠近麦克风后再试一次。");
        if (active !== item.board || document.getElementById("editor").hidden) { cancel(); return; }
        appendVoiceText(text, item.board, item.point);
        session = null;
        show("idle");
      } catch (error) {
        fail(item, error);
      }
      return;
    }

    item.phase = "transcribing";
    const rate = item.context.sampleRate;
    release(item); show("transcribing", "正在本机转成文字…");
    try {
      const count = item.chunks.reduce((total, chunk) => total + chunk.length, 0);
      if (count < rate * .2) throw new Error("录音太短，请按住想法说一句后再完成。");
      const audio = encodeWav(item.chunks, rate);
      item.chunks = [];
      const timeout = setTimeout(() => item.abort.abort(), 45000);
      let response;
      try {
        response = await fetch("http://127.0.0.1:8766/transcribe", { method: "POST", headers: { "Content-Type": "application/json" }, signal: item.abort.signal, body: JSON.stringify({ audio, language: "zh-CN" }) });
      } finally { clearTimeout(timeout); }
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || "本机语音识别未完成，请重试。");
      if (!result.text?.trim()) throw new Error("没有听清文字，请靠近麦克风后重试。");
      if (session !== item) return;
      if (active !== item.board || document.getElementById("editor").hidden) { cancel(); return; }
      appendVoiceText(result.text, item.board, item.point);
      session = null; show("idle");
    } catch (error) { fail(item, error); }
  }

  control.dataset.state = "idle"; control.setAttribute("aria-pressed", "false");
  control.addEventListener("click", start);
  done.addEventListener("click", stop); cancelButton.addEventListener("click", cancel);
  document.addEventListener("keydown", event => { if (!event.isComposing && event.keyCode !== 229 && event.key === "Escape" && session) { event.preventDefault(); event.stopPropagation(); cancel(); } }, true);
  document.addEventListener("visibilitychange", () => { if (document.hidden) cancel(); });
  window.addEventListener("pagehide", cancel);
  window.VoiceTool = { start, stop, cancel, openSpeechModelDialog };
})();
