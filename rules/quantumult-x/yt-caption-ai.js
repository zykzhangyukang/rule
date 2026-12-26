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

  function main() {
    if (/^https?:\/\/(?:(?:www|m)\.)?youtube\.com\/api\/timedtext\?/.test($request.url)) return handleCaptionTranslationResponse();
    try {
      const endpoint = $request.url.split("?")[0].split("/youtubei/v1/")[1];
      const path = endpoint === "player" ? [10] : endpoint === "get_watch" ? [1, 2, 10] : null;
      const bytes = qxResponseBytes();
      if (!path || !bytes?.length) return $done({});
      const output = rewriteBinaryPath(bytes, path, ytPreferChineseCaptions);
      return $done(sameBytes(output, bytes) ? {} : { bodyBytes: qxBodyBytes(output) });
    } catch (error) {
      console.log("YouTube captions: " + error);
      $done({});
    }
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
      if (!/[?&]ytqx_translate=zh-Hans(?:&|$)/.test($request.url) || Number($response.statusCode ?? $response.status) !== 200)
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

  function ytHomeFieldPath(bytes, path) {
    try {
      for (const no of path) {
        if (!bytes?.length) return null;
        const fields = wireFields(bytes).filter((field) => field.no === no && field.wire === 2);
        if (fields.length !== 1) return null;
        bytes = fields[0].data;
      }
      return bytes;
    } catch {
      return null;
    }
  }

  function ytCaptionIndexFields(bytes, no) {
    const indexes = [];
    for (const field of wireFields(bytes)) {
      if (field.no !== no) continue;
      if (field.wire === 0) indexes.push(numberValue(field.data));
      else if (field.wire === 2) {
        let start = 0;
        for (let i = 0; i < field.data.length; i++) {
          if (field.data[i] & 128) continue;
          indexes.push(numberValue(field.data.subarray(start, i + 1)));
          start = i + 1;
        }
        if (start !== field.data.length) throw new Error("Invalid packed caption index");
      } else throw new Error("Unsupported caption index field");
    }
    return indexes;
  }
  function ytCaptionSetIndex(bytes, no, index) {
    const fields = wireFields(bytes);
    const current = fields.filter((field) => field.no === no);
    if (current.length > 1 || (current.length && current[0].wire !== 0)) return bytes;
    if (current.length && numberValue(current[0].data) === index) return bytes;
    const encoded = encodeField([no, "", "uint"], index);
    if (!current.length) return concatBytes([bytes, encoded]);
    return concatBytes(fields.map((field) => field === current[0] ? encoded : field.raw));
  }
  const YT_CAPTION_TRANSLATE_KEY = "YouTubeCaptionAITranslationCacheV2";
  function ytCaptionTranslateURL(url) {
    if (!/^https?:\/\/(?:(?:www|m)\.)?youtube\.com\/api\/timedtext\?/.test(url)) return null;
    const hash = url.indexOf("#");
    if (hash !== -1) return null;
    const query = url.slice(url.indexOf("?") + 1).split("&");
    for (const entry of query) {
      const pair = entry.split("=");
      const key = decodeURIComponent(pair[0] || "");
      if (key === "tlang" || key === "ytqx_translate") return null;
      if (key === "sparams" && decodeURIComponent(pair.slice(1).join("=")).split(",").some((name) =>
        name === "tlang" || name === "ytqx_translate")) return null;
    }
    return url + "&ytqx_translate=zh-Hans";
  }
  function ytCaptionTranslationTrack(track, index) {
    const fields = wireFields(track);
    const get = (no) => {
      const values = fields.filter((field) => field.no === no);
      return values.length === 1 && values[0].wire === 2 ? values[0].data : null;
    };
    const originalURL = get(1);
    const originalID = get(3);
    const originalLanguage = get(4);
    if (!originalURL?.length || !originalID?.length || !originalLanguage?.length) return null;
    const url = ytCaptionTranslateURL(utf8.decode(originalURL));
    if (!url) return null;
    const fieldsToChange = new Map([
      [1, textEncoder.encode(url)],
      [3, textEncoder.encode(".ytqx-zh-Hans-" + index)],
      [4, textEncoder.encode("zh-Hans")]
    ]);
    let result = concatBytes(fields.map((field) => {
      if (fieldsToChange.has(field.no)) return encodeField([field.no, "", "bytes"], fieldsToChange.get(field.no));
      if (field.no === 6 && field.wire === 0) return encodeField([6, "", "uint"], 0);
      return field.raw;
    }));
    for (const [no, value] of fieldsToChange)
      if (!fields.some((field) => field.no === no)) result = concatBytes([result, encodeField([no, "", "bytes"], value)]);
    const title = textEncoder.encode("中文（简体，自动翻译）");
    const names = get(2);
    if (!names || !ytHomeFieldPath(names, [1, 1])) return null;
    return rewriteBinaryPath(result, [2, 1, 1], () => title);
  }
  function ytCaptionAddTranslation(renderer, tracks, audioTracks, activeAudio, allowed) {
    if (!tracks.length) return renderer;
    const fields = wireFields(renderer);
    const candidates = allowed === null ? tracks.map((_, index) => index) : allowed.filter((i) => i >= 0 && i < tracks.length);
    if (!candidates.length) return renderer;
    let source = -1, bestEnRank = Infinity;
    for (const i of candidates) {
      const tr = wireFields(tracks[i].data);
      const langs = tr.filter((f) => f.no === 4 && f.wire === 2);
      const urls = tr.filter((f) => f.no === 1 && f.wire === 2);
      if (langs.length !== 1 || urls.length !== 1 || !urls[0].data.length) continue;
      const lang = utf8.decode(langs[0].data).toLowerCase().replace(/_/g, "-");
      if (lang === "en" || lang.startsWith("en-")) {
        const kind = tr.find((f) => f.no === 5 && f.wire === 2);
        const isAsr = kind && utf8.decode(kind.data) === "asr";
        const rank = (lang === "en" ? 0 : 1) + (isAsr ? 10 : 0);
        if (rank < bestEnRank) {
          bestEnRank = rank;
          source = i;
        }
      }
    }
    if (source < 0) {
      const defaultIndex = fields.find((field) => field.no === 6 && field.wire === 0);
      const idx = defaultIndex ? numberValue(defaultIndex.data) : -1;
      if (candidates.includes(idx)) source = idx;
    }
    if (source < 0 && audioTracks.length) {
      const audioDefault = wireFields(audioTracks[activeAudio].data).find((field) => field.no === 3 && field.wire === 0);
      const idx = audioDefault ? numberValue(audioDefault.data) : -1;
      if (candidates.includes(idx)) source = idx;
    }
    if (source < 0) source = candidates[0];
    const translated = ytCaptionTranslationTrack(tracks[source].data, source);
    if (!translated) return renderer;
    let trackIndex = 0,
      replaced = false;
    const result = concatBytes(fields.map((field) => {
      if (field.no !== 1 || field.wire !== 2 || trackIndex++ !== source) return field.raw;
      replaced = true;
      return encodeField([1, "", "bytes"], translated);
    }));
    if (!replaced) return renderer;
    const updated = ytCaptionSetIndex(result, 6, source);
    return rewriteBinaryPath(updated, [2], (audio) =>
      ytCaptionIndexFields(audio, 2).includes(source) ? ytCaptionSetIndex(audio, 3, source) : audio
    );
  }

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
  function ytPreferChineseCaptions(bytes) {
    if (!bytes?.length) return bytes;
    try {
      const renderers = wireFields(bytes).filter((field) => field.no === 51621377);
      if (renderers.length !== 1 || renderers[0].wire !== 2) return bytes;
      return rewriteBinaryPath(bytes, [51621377], (renderer) => {
        const fields = wireFields(renderer);
        if (fields.some((field) => (field.no === 1 || field.no === 2) && field.wire !== 2)) return renderer;
        const tracks = fields.filter((field) => field.no === 1);
        const audioTracks = fields.filter((field) => field.no === 2);
        const audioDefault = fields.filter((field) => field.no === 4);
        const captionDefault = fields.filter((field) => field.no === 6);
        if (captionDefault.length > 1 || (captionDefault.length && captionDefault[0].wire !== 0)) return renderer;
        if (audioDefault.length > 1 || (audioDefault.length && audioDefault[0].wire !== 0)) return renderer;
        const activeAudio = audioDefault.length ? numberValue(audioDefault[0].data) : 0;
        if (audioTracks.length && activeAudio >= audioTracks.length) return renderer;
        const allowed = audioTracks.length ? ytCaptionIndexFields(audioTracks[activeAudio].data, 2) : null;
        let selected = -1,
          bestRank = Infinity;
        for (let i = 0; i < tracks.length; i++) {
          if (allowed && !allowed.includes(i)) continue;
          const track = wireFields(tracks[i].data);
          const languages = track.filter((field) => field.no === 4 && field.wire === 2);
          const urls = track.filter((field) => field.no === 1 && field.wire === 2);
          if (languages.length !== 1 || urls.length !== 1 || !urls[0].data.length) continue;
          const language = utf8.decode(languages[0].data).toLowerCase().replace(/_/g, "-");
          let rank = ["zh-hans", "zh-cn", "zh-sg"].indexOf(language);
          if (rank < 0) continue;
          const kind = track.find((field) => field.no === 5 && field.wire === 2);
          if (kind && utf8.decode(kind.data) === "asr") rank += 10;
          if (rank >= bestRank) continue;
          selected = i;
          bestRank = rank;
        }
        if (selected < 0) return ytCaptionAddTranslation(renderer, tracks, audioTracks, activeAudio, allowed);
        const updated = ytCaptionSetIndex(renderer, 6, selected);
        return rewriteBinaryPath(updated, [2], (audio) =>
          ytCaptionIndexFields(audio, 2).includes(selected) ? ytCaptionSetIndex(audio, 3, selected) : audio
        );
      });
    } catch (error) {
      console.log("YouTube caption preference: " + error);
      return bytes;
    }
  }

  function concatBytes(chunks) {
    const result = new Uint8Array(chunks.reduce((n, b) => n + b.length, 0));
    let offset = 0;
    for (const bytes of chunks) {
      result.set(bytes, offset);
      offset += bytes.length;
    }
    return result;
  }
  function sameBytes(a, b) {
    return a === b || (a.length === b.length && a.every((value, i) => value === b[i]));
  }
  function varint(value) {
    const bytes = [];
    do {
      bytes.push(value % 128 | (value > 127 ? 128 : 0));
      value = Math.floor(value / 128);
    } while (value);
    return new Uint8Array(bytes);
  }
  function wireFields(bytes) {
    const fields = [];
    let offset = 0;
    function read() {
      let value = 0,
        scale = 1;
      for (let i = 0; i < 5; i++) {
        if (offset >= bytes.length) throw new Error("Truncated protobuf varint");
        const byte = bytes[offset++];
        value += (byte & 127) * scale;
        if (!(byte & 128)) {
          if (value > 0xffffffff) throw new Error("Protobuf length/tag overflow");
          return value;
        }
        scale *= 128;
      }
      throw new Error("Invalid protobuf varint");
    }
    while (offset < bytes.length) {
      const start = offset,
        tag = read(),
        no = Math.floor(tag / 8),
        wire = tag % 8;
      if (!no) throw new Error("Invalid protobuf field");
      let payloadStart = offset;
      if (wire === 2) {
        const length = read();
        payloadStart = offset;
        offset += length;
      } else if (wire === 1) offset += 8;
      else if (wire === 5) offset += 4;
      else if (wire === 0) {
        let count = 0,
          byte;
        do {
          if (offset >= bytes.length || count++ === 10) throw new Error("Invalid protobuf integer");
          byte = bytes[offset++];
          if (count === 10 && byte > 1) throw new Error("Protobuf integer overflow");
        } while (byte & 128);
      } else throw new Error("Unsupported protobuf wire type " + wire);
      if (offset > bytes.length) throw new Error("Truncated protobuf field");
      fields.push({
        no,
        wire,
        data: bytes.subarray(payloadStart, offset),
        raw: bytes.subarray(start, offset)
      });
    }
    return fields;
  }
  function numberValue(bytes) {
    let value = 0,
      scale = 1;
    for (const byte of bytes) {
      value += (byte & 127) * scale;
      scale *= 128;
    }
    if (!Number.isSafeInteger(value)) throw new Error("Unsafe decoded integer");
    return value;
  }

  function encodeField(spec, value) {
    const [no, , kind] = spec,
      wire = kind === "bool" || kind === "uint" ? 0 : 2;
    const data =
      kind === "bytes"
        ? value
        : kind === "string"
        ? textEncoder.encode(value)
        : kind === "bool"
        ? varint(value ? 1 : 0)
        : kind === "uint"
        ? varint(value)
        : (() => { throw new Error("Unsupported field"); })();
    return concatBytes(wire === 2 ? [varint(no * 8 + wire), varint(data.length), data] : [varint(no * 8), data]);
  }

  function rewriteBinaryPath(bytes, path, transform) {
    if (!path.length) return transform(bytes);
    let changed = false;
    const chunks = wireFields(bytes).map((field) => {
      if (field.no !== path[0] || field.wire !== 2) return field.raw;
      const data = rewriteBinaryPath(field.data, path.slice(1), transform);
      if (sameBytes(data, field.data)) return field.raw;
      changed = true;
      return encodeField([field.no, "", "bytes"], data);
    });
    return changed ? concatBytes(chunks) : bytes;
  }

  main();
})();
