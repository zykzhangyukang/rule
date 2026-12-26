// Quantumult X YouTube subtitle-only adaptation of TG@ZenMoFiShi's yt-auto-response.js (upstream 281ddda).

/*
Third-party components bundled below use the MIT License.

fflate
Copyright (c) 2023 Arjun Barrett

@noble/ciphers
Copyright (c) 2022 Paul Miller (https://paulmillr.com)
Copyright (c) 2016 Thomas Pornin <pornin@bolet.org>

@noble/hashes
Copyright (c) 2022 Paul Miller (https://paulmillr.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
(() => {
  const textEncoder = new TextEncoder();
  const utf8 = new TextDecoder("utf-8", { fatal: true });

  // QX exposes binary response bodies as ArrayBuffer; accept Uint8Array
  // too so the script remains safe across QX runtime variants.
  function qxToBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    return null;
  }
  function qxResponseBytes() {
    return qxToBytes($response.bodyBytes);
  }
  function qxBodyBytes(bytes) {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }

  // Only caption downloads: never intercept player/get_watch.
  function captionLanguage(url) {
    const query = url.slice(url.indexOf("?") + 1).split("#")[0];
    const values = {};
    for (const entry of query.split("&")) {
      const eq = entry.indexOf("=");
      if (eq < 0) continue;
      const name = decodeURIComponent(entry.slice(0, eq));
      if (name !== "lang" && name !== "tlang") continue;
      if (Object.prototype.hasOwnProperty.call(values, name)) return "";
      values[name] = decodeURIComponent(entry.slice(eq + 1)).trim().toLowerCase().replace(/_/g, "-");
    }
    return values.tlang || values.lang || "";
  }
  function shouldTranslate(url) {
    if (!/^https?:\/\/(?:(?:www|m)\.)?youtube\.com\/api\/timedtext\?/.test(url)) return false;
    const language = captionLanguage(url);
    // Existing Chinese-language captions are passed through unchanged.
    return /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/.test(language) &&
      !/^(?:zh|zho|chi|cmn|yue|nan|wuu|hak|gan|hsn)(?:-|$)/.test(language);
  }

  function handleCaptionTranslationResponse() {
    let finished = false,
      progress = null, timer;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      $done(result);
    };
    const output = (body) => body ? { bodyBytes: qxBodyBytes(textEncoder.encode(body)) } : {};
    try {
      if (!shouldTranslate($request.url) || Number($response.statusCode ?? $response.status) !== 200)
        return finish({});
      const bytes = qxResponseBytes();
      const body = typeof $response.body === "string" ? $response.body : bytes?.length ? utf8.decode(bytes) : "";
      if (!body) return finish({});
      timer = setTimeout(() => {
        if (finished) return;
        let partial = null;
        try { partial = progress ? progress(true) : null; } catch {}
        console.log("YouTube AI captions: deadline, cached progress retained");
        finish(output(partial));
      }, 18000);
      ytCaptionTranslateBody(body, $request.url, () => !finished, (handler) => { progress = handler; }).then((translated) => {
        if (!finished) finish(output(translated));
      }, (error) => {
        if (finished) return;
        const code = error.code || "translation_error";
        ytCaptionAIStatus({ stage: "failed", code });
        ytCaptionAINotify(code, 0, 0);
        console.log("YouTube AI captions: " + code);
        let partial = null;
        try { partial = progress ? progress() : null; } catch {}
        finish(output(partial));
      });
    } catch {
      finish({});
    }
  }

  function readConfig(key) {
    try {
      return JSON.parse($prefs.valueForKey(key) || "{}");
    } catch {
      return {};
    }
  }

  const YT_CAPTION_TRANSLATE_KEY = "YouTubeCaptionAITranslationCacheV2";
  function ytCaptionXMLDecode(value) {
    return value.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos);/gi, (full, entity) => {
      const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
      if (entity[0] !== "#") return named[entity.toLowerCase()] ?? full;
      const number = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return number >= 0 && number <= 0x10ffff && !(number >= 0xd800 && number <= 0xdfff) ? String.fromCodePoint(number) : full;
    });
  }
  function ytCaptionXMLEncode(value) {
    return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function ytCaptionPlainText(value) {
    return value.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").replace(/\s+/g, " ").trim();
  }
  function ytCaptionDocument(body) {
    const texts = [],
      ids = new Map();
    const record = (value) => {
      const text = ytCaptionPlainText(value);
      if (!text) return -1;
      if (ids.has(text)) return ids.get(text);
      const index = texts.length;
      texts.push(text);
      ids.set(text, index);
      return index;
    };
    if (/^\s*\{/.test(body)) {
      const document = JSON.parse(body);
      if (!Array.isArray(document.events)) return null;
      const entries = [];
      for (const event of document.events) {
        if (!Array.isArray(event.segs)) continue;
        const index = record(event.segs.map((segment) => segment.utf8 || "").join(""));
        if (index >= 0) entries.push({ event, index });
      }
      return { texts, render: (translated) => {
        for (const { event, index } of entries) {
          const segment = { ...event.segs[0], utf8: translated[index] };
          if (segment.tOffsetMs !== undefined) segment.tOffsetMs = 0;
          event.segs = [segment];
        }
        return JSON.stringify(document);
      } };
    }
    if (!/<(?:timedtext|transcript)(?:\s|>)/.test(body)) return null;
    const entries = [];
    const pattern = /<(p|text)\b[^>]*>([\s\S]*?)<\/\1>/g;
    let match;
    while ((match = pattern.exec(body))) {
      if (/<[^>]*<!\[CDATA\[/.test(match[2])) return null;
      const content = match[2].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, text) => ytCaptionXMLEncode(text));
      const index = record(ytCaptionXMLDecode(content.replace(/<[^>]+>/g, "")));
      if (index < 0) continue;
      entries.push({ start: match.index, end: pattern.lastIndex, open: match[0].slice(0, match[0].indexOf(">") + 1), close: "</" + match[1] + ">", index });
    }
    return { texts, render: (translated) => {
      const chunks = [];
      let offset = 0;
      for (const entry of entries) {
        chunks.push(body.slice(offset, entry.start), entry.open, ytCaptionXMLEncode(translated[entry.index]), entry.close);
        offset = entry.end;
      }
      chunks.push(body.slice(offset));
      return chunks.join("");
    } };
  }
  function ytCaptionCacheId(body, url) {
    let a = 2166136261,
      b = 5381;
    for (let i = 0; i < body.length; i++) {
      const code = body.charCodeAt(i);
      a = Math.imul(a ^ code, 16777619);
      b = Math.imul(b, 33) ^ code;
    }
    const video = /[?&]v=([A-Za-z0-9_-]{11})(?:&|$)/.exec(url)?.[1] || "caption";
    return video + ":" + (a >>> 0).toString(16) + ":" + (b >>> 0).toString(16) + ":" + body.length;
  }
  const YT_CAPTION_AI_CONFIG_KEY = "YouTubeCaptionAIConfig";
  const YT_CAPTION_AI_STATUS_KEY = "YouTubeCaptionAIStatus";
  const YT_STAY_SYS = "Translate the original field of each texts item into Simplified Chinese. Return only a JSON object with texts items containing the unchanged string id and a translation field. Omit the original field from your output.";

  function ytCaptionAIError(code, fatal = false) {
    const error = new Error(code);
    error.code = code;
    error.fatal = fatal;
    return error;
  }

  function ytCaptionAIConfig() {
    const value = readConfig(YT_CAPTION_AI_CONFIG_KEY);
    const base = typeof value?.base === "string" ? value.base.trim().replace(/\/+$/, "") : "";
    const key = typeof value?.key === "string" ? value.key.trim() : "";
    const model = typeof value?.model === "string" && value.model.trim() ? value.model.trim() : "GLM-4-Flash-250414";
    if (!/^https?:\/\/[^/\s?#]+(?:\/[^\s?#]*)?$/i.test(base) || !key || /\s/.test(key))
      throw ytCaptionAIError("custom_config_missing", true);
    const api = /\/chat\/completions$/.test(base) ? base : base + "/chat/completions";
    const provider = { id: "custom", api, key, model, batchSize: 20, maxChars: 1800 };
    return { providers: [provider], model, concurrency: 4, batchSize: provider.batchSize, maxChars: provider.maxChars };
  }

  function ytCaptionAIStatus(status) {
    try { $prefs.setValueForKey(JSON.stringify({ ...status, at: Date.now() }), YT_CAPTION_AI_STATUS_KEY); } catch {}
  }
  function ytCaptionAINotify(code, done, total) {
    const previous = readConfig("YouTubeCaptionAINotice");
    if (previous?.code === code && Date.now() - previous.at < 300000) return;
    try {
      $prefs.setValueForKey(JSON.stringify({ code, at: Date.now() }), "YouTubeCaptionAINotice");
      const detail = code === "custom_config_missing" ? "请在 BoxJS 配置 AI 接口地址和 API Key。" : /^(?:[a-z]+_)?(?:http_40[123]|quota)/.test(code) ? "请检查翻译 API Key 或额度。"
        : /429/.test(code) ? "翻译接口限流；已保留成功译文，其余字幕下次从缓存继续。"
        : "已保留成功译文和原时间轴，未完成部分暂用原文；重新播放可从缓存继续。";
      $notify("YouTube 字幕翻译", total ? "已翻译 " + done + "/" + total + " 条" : "翻译未启动", detail);
    } catch {}
  }
  function ytCaptionStayParse(content, items) {
    let s = String(content || "").trim();
    const fence = s.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fence) s = fence[1].trim();
    const obj = JSON.parse(s);
    const arr = Array.isArray(obj) ? obj : obj && (obj.texts || obj.data || obj.translations);
    if (!Array.isArray(arr)) throw ytCaptionAIError("stay_rows_invalid");
    const values = new Map();
    const seen = new Set();
    for (const x of arr) {
      if (!x || typeof x !== "object" || Array.isArray(x)) continue;
      const rawId = x.id != null ? x.id : (x.i != null ? x.i : "");
      const idStr = String(rawId);
      if (!/^[1-9]\d*$/.test(idStr)) continue;
      const pos = Number(idStr) - 1;
      if (pos < 0 || pos >= items.length || seen.has(pos)) continue;
      seen.add(pos);
      const rawText = x.translation != null ? x.translation : (x.t != null ? x.t : x.translatedText);
      if (typeof rawText !== "string") continue;
      const cleaned = ytCaptionPlainText(rawText);
      if (!cleaned) continue;
      const orig = items[pos][1];
      const hasLatin = /[A-Za-z]{2,}/.test(orig);
      if (hasLatin && cleaned.trim() === orig.trim() && !/[\u3400-\u9fff]/.test(cleaned)) continue;
      values.set(items[pos][0], cleaned);
    }
    if (!values.size) throw ytCaptionAIError("stay_empty");
    return values;
  }
  async function ytCaptionStayRequest(items, provider) {
    const body = {
      model: provider.model,
      messages: [
        { role: "system", content: YT_STAY_SYS },
        { role: "user", content: JSON.stringify({ texts: items.map((it, i) => ({ id: String(i + 1), original: it[1] })) }) }
      ],
      response_format: { type: "json_object" },
      max_tokens: 4096,
      temperature: 0.2,
      stream: false
    };
    const response = await $task.fetch({
      url: provider.api,
      method: "POST",
      headers: {
        Authorization: "Bearer " + provider.key,
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0"
      },
      body: JSON.stringify(body),
      opts: { redirection: false, "auto-cookie": false }
    });
    const status = Number(response?.statusCode ?? response?.status);
    const raw = typeof response?.body === "string" ? response.body : "";
    if (status !== 200) {
      throw ytCaptionAIError(provider.id + "_http_" + (Number.isFinite(status) ? status : "err"), status === 401 || status === 403);
    }
    let parsed;
    try { parsed = JSON.parse(raw); }
    catch { throw ytCaptionAIError(provider.id + "_json_invalid"); }
    if (parsed?.error) throw ytCaptionAIError(provider.id + "_api_error");
    const content = parsed?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) throw ytCaptionAIError(provider.id + "_empty");
    return ytCaptionStayParse(content, items);
  }
  async function ytCaptionTranslateBatch(items, config, alive) {
    const values = new Map();
    let lastError = null;
    for (let pIdx = 0; pIdx < config.providers.length && alive(); pIdx++) {
      const provider = config.providers[pIdx];
      const missing = items.filter((item) => !values.has(item[0]));
      if (!missing.length) break;
      const chunkMax = pIdx === 0 ? missing.length : Math.min(provider.batchSize || 10, missing.length);
      for (let off = 0; off < missing.length && alive(); off += chunkMax) {
        const slice = missing.slice(off, off + chunkMax);
        try {
          const res = await ytCaptionStayRequest(slice, provider);
          for (const [idx, txt] of res) values.set(idx, txt);
        } catch (error) {
          lastError = error?.code || (provider.id + "_failed");
          if (pIdx === 0) break;
        }
      }
      if (values.size === items.length) break;
    }
    if (!values.size && lastError) throw ytCaptionAIError(lastError);
    return values;
  }
  async function ytCaptionTranslateBody(body, url, alive, onProgress) {
    const startedAt = Date.now();
    const document = ytCaptionDocument(body);
    if (!document?.texts.length) return null;
    if (document.texts.length > 2000 || body.length > 1500000) throw ytCaptionAIError("caption_size_limit", true);
    const config = ytCaptionAIConfig();
    const key = "custom-only-v1:" + config.providers[0].api + ":" + config.model + ":" + ytCaptionCacheId(body, url);
    const cache = readConfig(YT_CAPTION_TRANSLATE_KEY);
    const entries = Array.isArray(cache?.entries) ? cache.entries : [];
    const saved = entries.find((entry) => entry?.key === key && typeof entry.at === "number" && entry.at <= Date.now() && Date.now() - entry.at < 86400000);
    const translated = document.texts.map((_, i) => typeof saved?.translations?.[i] === "string" && saved.translations[i] ? saved.translations[i] : null);
    const count = () => translated.filter((value) => typeof value === "string" && value.length).length;
    let cachedCount = -1,
      stopped = false,
      lastError = null;
    const persist = () => {
      const done = count();
      if (!alive() || done === cachedCount || !done) return;
      cachedCount = done;
      try {
        const recent = entries.filter((entry) => entry?.key !== key && typeof entry?.at === "number" && entry.at <= Date.now() && Date.now() - entry.at < 86400000).slice(-2);
        recent.push({ key, at: Date.now(), translations: translated.slice() });
        let value = JSON.stringify({ entries: recent });
        if (value.length > 220000) value = JSON.stringify({ entries: recent.slice(-1) });
        if (value.length <= 220000) $prefs.setValueForKey(value, YT_CAPTION_TRANSLATE_KEY);
      } catch {}
    };
    const render = () => document.render(translated.map((value, index) => value || document.texts[index]));
    const status = (stage, code = null) => ytCaptionAIStatus({ stage, code, model: "custom/" + config.model, done: count(), total: document.texts.length });
    const progress = (timeout = false) => {
      persist();
      const done = count();
      if (timeout && done < document.texts.length) {
        status(done ? "partial" : "failed", "deadline");
        ytCaptionAINotify("deadline", done, document.texts.length);
      }
      return done ? render() : null;
    };
    if (onProgress) onProgress(progress);
    if (count() === document.texts.length) {
      status("cached");
      console.log("YouTube custom AI captions: cached " + document.texts.length + "/" + document.texts.length);
      return render();
    }
    status("translating");
    const batches = [];
    let batch = [], chars = 0;
    for (let i = 0; i < document.texts.length; i++) {
      if (translated[i]) continue;
      const text = document.texts[i];
      if (text.length > 4000) throw ytCaptionAIError("caption_segment_size_limit", true);
      if (batch.length && (batch.length >= config.batchSize || chars + text.length > config.maxChars)) {
        batches.push(batch);
        batch = [];
        chars = 0;
      }
      batch.push([i, text]);
      chars += text.length;
    }
    if (batch.length) batches.push(batch);
    if (batches.length > 80) throw ytCaptionAIError("caption_batch_limit", true);
    let cursor = 0;
    const accept = (values) => {
      if (!alive()) return;
      for (const [index, text] of values) translated[index] = text;
      persist();
      status("translating");
    };
    const worker = async () => {
      while (alive() && !stopped && cursor < batches.length) {
        const items = batches[cursor++];
        try {
          const values = await ytCaptionTranslateBatch(items, config, alive);
          accept(values);
        } catch (error) {
          lastError = error?.code || "network_error";
          if (error?.fatal) stopped = true;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(config.concurrency, batches.length) }, worker));
    if (!alive()) return null;
    const done = count();
    const elapsed = Date.now() - startedAt;
    console.log("YouTube custom AI captions: done=" + done + "/" + document.texts.length + " err=" + (lastError || "none") + " ms=" + elapsed);
    status(done === document.texts.length ? "complete" : done ? "partial" : "failed", done === document.texts.length ? null : lastError || "stay_rows_missing");
    if (done < document.texts.length) ytCaptionAINotify(lastError || "stay_rows_missing", done, document.texts.length);
    return progress();
  }
  handleCaptionTranslationResponse();
})();
