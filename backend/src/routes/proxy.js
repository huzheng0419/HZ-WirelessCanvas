/**
 * Upstream API proxy routes
 * 1. Hide API Keys, frontend only calls via /api/proxy/*
 * 2. Auto-inject corresponding Key
 * 3. Auto-save generation results to /output and return local URL
 */
const express = require("express");
const fs = require("fs"); const fsp = fs.promises;
const path = require("path");
const multer = require("multer");
const config = require("../config");
const { tryDecodeDuckPayload } = require("../utils/duckPayload");
const { normalizeLlmMessageMedia, serializeCinematicLlmRequest } = require("../providers/llmMedia");
const { normalizeAgentMessageMedia } = require("../providers/agentMedia");
const { resolveMediaRef } = require("../providers/mediaResolver");
const { privatizeVolcengineMedia, shouldUseVolcenginePrivateMedia } = require("../providers/volcenginePrivateMedia");

const router = express.Router();

// ====== Base URL Helpers ======
function _validHttpUrl(v) {
  if (typeof v !== "string") return false;
  return /^https?:\/\/.+/i.test(v.trim());
}

function _normalizeBaseUrl(raw) {
  if (typeof raw !== "string") return raw;
  let s = raw.trim();
  const strip = ["/v1/chat/completions","/v1/images/generations","/v1/images","/v1/videos/generations","/v1/videos","/v1","/"];
  let changed = true;
  while (changed) {
    changed = false;
    for (const sfx of strip) { if (s.length > sfx.length && s.endsWith(sfx)) { s = s.slice(0, -sfx.length); changed = true; break; } }
    if (!changed && s.endsWith("/")) { s = s.slice(0, -1); changed = true; }
  }
  return s;
}

function getBaseUrls(settings) {
  const zz = _validHttpUrl(settings?.zhenzhenBaseUrl) ? _normalizeBaseUrl(settings.zhenzhenBaseUrl) : '';
  const llm = _validHttpUrl(settings?.llmBaseUrl) ? _normalizeBaseUrl(settings.llmBaseUrl) : '';
  const agent = _validHttpUrl(settings?.agentBaseUrl) ? _normalizeBaseUrl(settings.agentBaseUrl) : '';
  const rh = _validHttpUrl(settings?.rhBaseUrl) ? _normalizeBaseUrl(settings.rhBaseUrl) : '';
  return { zhenzhen: zz, llm, agent, rh };
}

function pickKeyForBaseUrl(settings, catKey, actualUrl, defaultUrl) {
  if (!settings) return "";
  if (actualUrl && actualUrl !== defaultUrl) return settings[catKey] || "";
  return settings[catKey] || settings.zhenzhenApiKey || "";
}

function withBaseUrls(settings) { return getBaseUrls(settings); }

const audioUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

let _settingsCache = null;
let _settingsCacheAt = 0;
const SETTINGS_CACHE_TTL = 5000;

async function loadRawSettings() {
  const now = Date.now();
  if (_settingsCache && (now - _settingsCacheAt) < SETTINGS_CACHE_TTL) {
    return { ..._settingsCache };
  }
  try {
    const f = path.join(config.DATA_DIR, "settings.json");
    const raw = await fsp.readFile(f, "utf-8");
    _settingsCache = JSON.parse(raw.replace(/^\uFEFF/, ""));
    _settingsCacheAt = now;
  } catch {
    _settingsCache = {};
    _settingsCacheAt = now;
  }
  return { ..._settingsCache };
}

function pickApiKey(settings, hint) {
  if (!settings) return "";
  const h = String(hint||"").toLowerCase();
  if ((h.includes("gpt-image") || h.includes("imagegpt")) && settings.gptImageApiKey) return settings.gptImageApiKey;
  if ((h.includes("nano-banana") || h.includes("banana")) && settings.nanoBananaApiKey) return settings.nanoBananaApiKey;
  if ((h.includes("suno")||h.includes("music")||h.includes("chirp")) && settings.sunoApiKey) return settings.sunoApiKey;
  if (h.includes("kling") && settings.klingApiKey) return settings.klingApiKey;
  if ((h.includes("jimeng")||h.includes("doubao")||h.includes("seedance")) && settings.jimengApiKey) return settings.jimengApiKey;
  if (h.includes("veo") && settings.veoApiKey) return settings.veoApiKey;
  if (h.includes("sora") && settings.soraApiKey) return settings.soraApiKey;
  return settings.zhenzhenApiKey || "";
}

function applyClassifiedKey(settings, hint) { if (!settings) return; const k = pickApiKey(settings, hint); if (k) settings.zhenzhenApiKey = k; }

function ensureKey(settings, res, hint, label) {
  if (!settings) { res.status(400).json({success:false,error:"No settings. Please configure API Key first."}); return false; }
  applyClassifiedKey(settings, hint||"");
  if (!settings.zhenzhenApiKey) { res.status(400).json({success:false,error:"Missing "+(label||"API")+" Key. Please configure in Settings."}); return false; }
  return true;
}

const taskKeyMap = new Map();
function rememberTaskKey(tid, key, meta) { if (!tid||!key) return; taskKeyMap.set(String(tid),{apiKey:key,...(meta||{})}); setTimeout(()=>taskKeyMap.delete(String(tid)),2*60*60*1000); }
function recallTaskMeta(tid) { if (!tid) return null; const i = taskKeyMap.get(String(tid)); return i ? (typeof i==="string"?{apiKey:i}:i) : null; }
function recallTaskKey(tid) { const m = recallTaskMeta(tid); return m?.apiKey||null; }
function rememberCompletedVideoUrl(tid, url) {
  const meta = recallTaskMeta(tid);
  if (meta && url) meta.completedUrl = url;
}

async function saveRemoteImage(url) {
  try { const r = await fetch(url); if (!r.ok) throw new Error("DL fail "+r.status); const b = Buffer.from(await r.arrayBuffer()); const ext = (url.match(/\.(png|jpe?g|webp|gif)/i)?.[1]||"png").toLowerCase(); const fn = "img_"+Date.now()+"_"+Math.random().toString(36).slice(2,6)+"."+ext; const fp = path.join(config.OUTPUT_DIR,fn); await fsp.writeFile(fp,b); return "/files/output/"+fn; } catch(e) { console.error("saveRemoteImage:",e.message); return url; }
}

async function saveRemoteAudio(url) {
  try { const r = await fetch(url); if (!r.ok) throw new Error("DL fail "+r.status); const b = Buffer.from(await r.arrayBuffer()); const ext = (url.match(/\.(mp3|wav|m4a|ogg|flac|aac)/i)?.[1]||"mp3").toLowerCase(); const fn = "audio_"+Date.now()+"_"+Math.random().toString(36).slice(2,6)+"."+ext; const fp = path.join(config.OUTPUT_DIR,fn); await fsp.writeFile(fp,b); return "/files/output/"+fn; } catch(e) { console.error("saveRemoteAudio:",e.message); return url; }
}



// ========== Image Generation ==========
const GPT_SIZE_MAP = {
  "1:1_1k":"1024x1024","1:1_2k":"2048x2048","1:1_4k":"2880x2880",
  "3:2_1k":"1248x832","3:2_2k":"2496x1664","3:2_4k":"3504x2336",
  "2:3_1k":"832x1248","2:3_2k":"1664x2496","2:3_4k":"2336x3504",
  "4:3_1k":"1152x864","4:3_2k":"2304x1728","4:3_4k":"3264x2448",
  "3:4_1k":"864x1152","3:4_2k":"1728x2304","3:4_4k":"2448x3264",
  "5:4_1k":"1120x896","5:4_2k":"2240x1792","5:4_4k":"3200x2560",
  "4:5_1k":"896x1120","4:5_2k":"1792x2240","4:5_4k":"2560x3200",
  "16:9_1k":"1280x720","16:9_2k":"2560x1440","16:9_4k":"3840x2160",
  "9:16_1k":"720x1280","9:16_2k":"1440x2560","9:16_4k":"2160x3840",
  "2:1_1k":"2048x1024","2:1_2k":"2688x1344","2:1_4k":"3840x1920",
  "1:2_1k":"1024x2048","1:2_2k":"1344x2688","1:2_4k":"1920x3840",
  "21:9_1k":"1456x624","21:9_2k":"3024x1296","21:9_4k":"3696x1584",
  "9:21_1k":"624x1456","9:21_2k":"1296x3024","9:21_4k":"1584x3696",
};

function aspectToGptSize(ar, lvl) {
  const a = String(ar||"").trim();
  const l = String(lvl||"1K").toLowerCase();
  if (!a||a==="Auto"||a==="AUTO"||a==="empty") return "auto";
  return GPT_SIZE_MAP[a+"_"+l]||"1024x1024";
}

function imageRefValue(ref) {
  if (typeof ref === "string") return ref;
  return ref?.source || ref?.xixiReferenceSource || ref?.url || ref?.imageUrl || ref?.value || "";
}

async function refToBuffer(ref) {
  ref = imageRefValue(ref);
  if (typeof ref!=="string"||!ref) return null;
  if (ref.startsWith("data:")) { const m=ref.match(/^data:([^;,]+);base64,(.+)$/); if(!m) return null; const mime=m[1]||"image/png"; return {buf:Buffer.from(m[2],"base64"),mime,ext:(mime.split("/")[1]||"png").replace("jpeg","jpg")}; }
  if (ref.startsWith("http://")||ref.startsWith("https://")||ref.startsWith("/files/")) {
    const url = ref.startsWith("/")?"http://127.0.0.1:"+config.PORT+ref:ref;
    const r=await fetch(url); if(!r.ok) return null;
    const ct=r.headers.get("content-type")||"image/png";
    return {buf:Buffer.from(await r.arrayBuffer()),mime:ct,ext:(ct.split("/")[1]||"png").replace("jpeg","jpg")};
  }
  return null;
}

async function refToBananaImage(ref) {
  ref = imageRefValue(ref);
  if (typeof ref!=="string"||!ref) return null;
  if (ref.startsWith("data:")) return ref;
  if (ref.startsWith("http://")||ref.startsWith("https://")) return ref;
  if (ref.startsWith("/files/")) { try { const r = await fetch("http://127.0.0.1:"+config.PORT+ref); if(!r.ok) return null; const ct=r.headers.get("content-type")||"image/png"; const b=Buffer.from(await r.arrayBuffer()); return "data:"+ct+";base64,"+b.toString("base64"); } catch { return null; } }
  return null;
}

async function refToGrokImage(ref) {
  ref = imageRefValue(ref);
  if (typeof ref!=="string"||!ref) return null;
  if (ref.startsWith("data:")) return ref.startsWith("data:image")?ref:null;
  if (ref.startsWith("http://")||ref.startsWith("https://")||ref.startsWith("/files/")) {
    try { const url=ref.startsWith("/")?"http://127.0.0.1:"+config.PORT+ref:ref; const r=await fetch(url); if(!r.ok) return ref.startsWith("http")?ref:null; const ct=r.headers.get("content-type")||"image/png"; const b=Buffer.from(await r.arrayBuffer()); if(!String(ct).toLowerCase().startsWith("image/")) return null; return "data:"+ct+";base64,"+b.toString("base64"); } catch { return ref.startsWith("http")?ref:null; }
  }
  return null;
}

function imageError(r) {
  if (!r) return null;
  const code = String(r?.code || "").toLowerCase();
  const status = String(r?.status || r?.state || "").toLowerCase();
  if (code === "success" || status === "success" || status === "succeeded" || status === "completed") return null;
  const msg = r?.error?.message || r?.fail_reason || r?.message || null;
  if (msg && String(msg).toLowerCase() !== "success") return msg;
  if (r?.data && typeof r.data === "object" && !Array.isArray(r.data)) return imageError(r.data);
  return null;
}

function imageUrlsFromText(text) {
  const out = [];
  const value = String(text || "");
  if (!value) return out;
  const dataUrlRe = /data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+/ig;
  for (const match of value.matchAll(dataUrlRe)) if (match[0]) out.push(match[0]);
  const markdownRe = /!\[[^\]]*]\((https?:\/\/[^)\s]+)\)/ig;
  for (const match of value.matchAll(markdownRe)) if (match[1]) out.push(match[1]);
  return out;
}

function inlineImageDataUrl(it) {
  const inline = it?.inlineData || it?.inline_data || null;
  if (!inline?.data) return null;
  const data = String(inline.data);
  if (data.startsWith("data:image/")) return data;
  const mime = inline.mimeType || inline.mime_type || "image/png";
  return "data:" + mime + ";base64," + data;
}

function imageItems(r) {
  if (!r) return [];
  if (Array.isArray(r)) return r.flatMap(imageItems);
  if (Array.isArray(r?.data)) return r.data;
  if (Array.isArray(r?.images)) return r.images;
  if (Array.isArray(r?.results)) return r.results;
  if (Array.isArray(r?.candidates)) return imageItems(r.candidates);
  if (Array.isArray(r?.content?.parts)) return imageItems(r.content.parts);
  if (Array.isArray(r?.parts)) return imageItems(r.parts);
  if (r?.url || r?.image_url || r?.imageUrl || r?.result_url || r?.resultUrl || r?.output_url || r?.outputUrl || r?.file_url || r?.fileUrl || r?.download_url || r?.downloadUrl || r?.b64_json || r?.base64 || r?.image_base64 || r?.inlineData || r?.inline_data || r?.text) return [r];
  if (r?.data && typeof r.data === "object") return imageItems(r.data);
  return [];
}
function imageTaskId(r) {
  if (!r) return null;
  return r?.task_id || r?.id || r?.taskId || (r?.data && typeof r.data === "object" && !Array.isArray(r.data) ? imageTaskId(r.data) : null);
}
function imageStatus(r) {
  if (!r) return null;
  const raw = r?.status || r?.state || r?.task_status || (r?.data && typeof r.data === "object" && !Array.isArray(r.data) ? imageStatus(r.data) : null);
  const s = String(raw || "").toLowerCase();
  if (s === "success" || s === "succeeded" || s === "completed" || s === "done") return "succeeded";
  if (s === "failed" || s === "failure" || s === "error" || s === "cancelled" || s === "canceled") return "failed";
  if (s === "processing" || s === "running" || s === "in_progress") return "processing";
  if (s === "pending" || s === "queued" || s === "in_queue") return "pending";
  return s || null;
}
function imageProgress(r) {
  if (!r) return null;
  const raw = r?.progress ?? (r?.data && typeof r.data === "object" && !Array.isArray(r.data) ? imageProgress(r.data) : null);
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.max(0, Math.min(100, raw));
  const match = String(raw || "").match(/\d+(?:\.\d+)?/);
  if (!match) return null;
  return Math.max(0, Math.min(100, Number(match[0])));
}
function normalizeImageItems(r) {
  const items = imageItems(r);
  return items.flatMap(function(it) {
    if (typeof it==="string") {
      if (/^(https?:\/\/|data:image\/)/i.test(it.trim())) return [it.trim()];
      return imageUrlsFromText(it);
    }
    const direct = it?.url||it?.image_url||it?.imageUrl||it?.image||it?.src||it?.result_url||it?.resultUrl||it?.result||it?.output_url||it?.outputUrl||it?.file_url||it?.fileUrl||it?.download_url||it?.downloadUrl||null;
    if (direct) return [direct];
    const b64 = it?.b64_json||it?.base64||it?.image_base64||null;
    if (typeof b64==="string"&&b64) return [b64.startsWith("data:image/") ? b64 : "data:image/png;base64,"+b64];
    const inline = inlineImageDataUrl(it);
    if (inline) return [inline];
    if (typeof it?.text === "string") return imageUrlsFromText(it.text);
    return [];
  }).filter(Boolean);
}

async function saveImageItemsFromResult(r) {
  const urls = normalizeImageItems(r);
  const local = [];
  for (const u of urls) { const saved = await saveRemoteImage(u); local.push(saved); }
  return local.length ? local : urls;
}

async function callImageUpstreamAsync(opts) {
  const {apiKey, baseUrl, finalApiModel, paramKind, prompt, n, aspect_ratio, image_size, refs, size, quality} = opts;
  const pk = paramKind || "gpt-size";
  const asyncParam = opts?.asyncMode === false ? "" : "?async=true";
  
  if (pk === "grok-image") {
    const body = { model: finalApiModel, prompt, n: n||1, aspect_ratio: aspect_ratio||"1:1" };
    if (refs&&refs.length) {
      const base64s = [];
      for (const r of refs.slice(0,4)) { const b64 = await refToGrokImage(r); if (b64) base64s.push(b64); }
      if (base64s.length) body.image = base64s;
    }
    return fetch(baseUrl+"/v1/images/generations"+asyncParam, { method:"POST", headers:{"Authorization":"Bearer "+apiKey,"Content-Type":"application/json"}, body:JSON.stringify(body) });
  }
  
  if (pk === "banana-ratio") {
    if (refs&&refs.length) {
      const fd = new FormData();
      fd.append("model", finalApiModel); fd.append("prompt", prompt);
      fd.append("n", String(n||1)); fd.append("aspect_ratio", aspect_ratio||"1:1"); fd.append("image_size", image_size||"1K");
      for (const r of refs) { const b64 = await refToBananaImage(r); if (b64) fd.append("image", b64); }
      return fetch(baseUrl+"/v1/images/edits"+asyncParam, { method:"POST", headers:{"Authorization":"Bearer "+apiKey}, body:fd });
    }
    const body = { model: finalApiModel, prompt, n: n||1, aspect_ratio: aspect_ratio||"1:1", image_size: image_size||"1K" };
    return fetch(baseUrl+"/v1/images/generations"+asyncParam, { method:"POST", headers:{"Authorization":"Bearer "+apiKey,"Content-Type":"application/json"}, body:JSON.stringify(body) });
  }
  
  // gpt-size
  const gptSize = size||aspectToGptSize(aspect_ratio, image_size);
  if (refs&&refs.length) {
    const fd = new FormData();
    fd.append("model", finalApiModel); fd.append("prompt", prompt); fd.append("n", String(n||1)); fd.append("size", gptSize);
    if (quality) fd.append("quality", quality);
    for (const r of refs) { const ref = await refToBuffer(r); if (ref) fd.append("image", new Blob([ref.buf],{type:ref.mime}), "ref."+ref.ext); }
    return fetch(baseUrl+"/v1/images/edits"+asyncParam, { method:"POST", headers:{"Authorization":"Bearer "+apiKey}, body:fd });
  }
  const body = { model: finalApiModel, prompt, n: n||1, size: gptSize };
  if (quality) body.quality = quality;
  return fetch(baseUrl+"/v1/images/generations"+asyncParam, { method:"POST", headers:{"Authorization":"Bearer "+apiKey,"Content-Type":"application/json"}, body:JSON.stringify(body) });
}

function maskKeyTail(key) {
  const s = String(key || "");
  if (!s) return "";
  return s.length > 8 ? s.slice(0, 5) + "..." + s.slice(-4) : "***";
}

function imageErrorText(data, status) {
  return data?.error?.message || data?.message || data?.error || (status ? "Upstream HTTP " + status : "");
}

function isBalanceLikeError(message) {
  const s = String(message || "").toLowerCase();
  return /余额|额度|欠费|insufficient|balance|quota|credit|billing|payment/.test(s);
}

function withImageUpstreamHint(message, opts) {
  const parts = [];
  if (opts?.baseUrl) parts.push("上游: " + opts.baseUrl);
  if (opts?.model) parts.push("模型: " + opts.model);
  if (opts?.apiKey) parts.push("Key: " + maskKeyTail(opts.apiKey));
  return parts.length ? `${message}（${parts.join("，")}）` : message;
}

async function normalizeImageResponse(data) {
  if (!data) return {kind:"failed",error:"Empty response"};
  if (imageError(data)) return {kind:"failed",error:imageError(data)};
  const urls = normalizeImageItems(data);
  if (urls.length) return {kind:"sync",urls};
  const tid = imageTaskId(data);
  if (tid) return {kind:"async",taskId:tid};
  if (Array.isArray(data?.data)&&data.data.length&&typeof data.data[0]==="object") {
    const tid2 = imageTaskId(data.data[0]);
    if (tid2) return {kind:"async",taskId:tid2};
  }
  return {kind:"failed",error:"No images or task_id in response"};
}

async function pollImageTask(taskId, apiKey, baseUrl, maxRetries, interval) {
  maxRetries = maxRetries||1800; interval = interval||2000;
  const paths = ["/v1/images/tasks/", "/v1/images/generations/"];
  for (let i=0; i<maxRetries; i++) {
    await new Promise(function(r){setTimeout(r,interval)});
    try {
      let data = null;
      let ok = false;
      for (const pathPrefix of paths) {
        const r = await fetch(baseUrl+pathPrefix+taskId, { headers:{"Authorization":"Bearer "+apiKey} });
        if (!r.ok) continue;
        data = await r.json();
        ok = true;
        break;
      }
      if (!ok) { if (i>5) return null; continue; }
      const urls = normalizeImageItems(data);
      if (urls.length) return urls[0];
      const status = imageStatus(data);
      if (status==="succeeded"||status==="completed"||status==="success") {
        return null;
      }
      if (status==="failed"||status==="error"||status==="cancelled") return null;
    } catch { if (i>5) return null; }
  }
  return null;
}


// ========== Image Routes ==========
router.post("/image", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  try {
    const {model, apiModel, paramKind:pkIn, prompt, n, aspect_ratio, image_size, images, image, size, quality, useCommonApi} = req.body||{};
    const keyHint = useCommonApi ? "" : (apiModel||model||"");
    if (!ensureKey(settings, res, keyHint,"Image")) return;
    if (!prompt) return res.status(400).json({success:false,error:"prompt required"});
    const m = String(apiModel||model||""); const ml = m.toLowerCase();
    const paramKind = pkIn||(ml.includes("grok")&&ml.includes("image")?"grok-image":(ml.includes("nano-banana")?"banana-ratio":"gpt-size"));
    const finalApiModel = apiModel||model;
    if (!finalApiModel) return res.status(400).json({success:false,error:"model required"});
    const refs = Array.isArray(images)?images.filter(Boolean):[];
    if (typeof image==="string"&&image&&!refs.includes(image)) refs.unshift(image);
    const r = await callImageUpstreamAsync({apiKey:settings.zhenzhenApiKey,baseUrl:bu.zhenzhen,finalApiModel,paramKind,prompt,n,aspect_ratio,image_size,refs,size,quality});
    const text = await r.text();
    let data; try { data=JSON.parse(text); } catch { return res.status(500).json({success:false,error:"Upstream non-JSON: "+text.slice(0,300)}); }
    if (!r.ok) return res.status(r.status).json({success:false,error:data?.error?.message||data?.message||"Upstream HTTP "+r.status});
    const norm = await normalizeImageResponse(data);
    if (norm.kind==="failed") return res.status(500).json({success:false,error:norm.error||"Image task failed",raw:data});
    if (norm.kind==="sync") return res.json({success:true,data:{urls:norm.urls,raw:data,model:finalApiModel,prompt}});
    if (norm.kind==="async") {
      const url = await pollImageTask(norm.taskId,settings.zhenzhenApiKey,bu.zhenzhen);
      if (!url) return res.status(500).json({success:false,error:"Async poll timeout/failed",taskId:norm.taskId});
      return res.json({success:true,data:{urls:[url],raw:data,taskId:norm.taskId,model:finalApiModel,prompt}});
    }
    return res.status(500).json({success:false,error:"No image or task_id: "+JSON.stringify(data).slice(0,300)});
  } catch(e) { console.error("proxy/image error:",e); res.status(500).json({success:false,error:e.message||"Request failed"}); }
});

router.post("/image/submit", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  try {
    const {model, apiModel, paramKind:pkIn, prompt, n, aspect_ratio, image_size, images, image, size, quality, useCommonApi} = req.body||{};
    const keyHint = useCommonApi ? "" : (apiModel||model||"");
    if (!ensureKey(settings, res, keyHint,"Image")) return;
    if (!bu.zhenzhen) return res.status(400).json({success:false,error:"请在 API 设置中配置贞贞工坊 Base URL"});
    if (!prompt) return res.status(400).json({success:false,error:"prompt required"});
    const m = String(apiModel||model||"");
    const paramKind = pkIn||(m.toLowerCase().includes("grok")&&m.toLowerCase().includes("image")?"grok-image":(m.toLowerCase().includes("nano-banana")?"banana-ratio":"gpt-size"));
    const finalApiModel = apiModel||model;
    if (!finalApiModel) return res.status(400).json({success:false,error:"model required"});
    const refs = Array.isArray(images)?images.filter(Boolean):[];
    if (typeof image==="string"&&image&&!refs.includes(image)) refs.unshift(image);
    const requestOpts = {apiKey:settings.zhenzhenApiKey,baseUrl:bu.zhenzhen,finalApiModel,paramKind,prompt,n,aspect_ratio,image_size,refs,size,quality};
    let r = await callImageUpstreamAsync(requestOpts);
    let text = await r.text();
    let data; try { data=JSON.parse(text); } catch { data={_raw:text}; }
    let upstreamError = imageErrorText(data, r.status);
    if (!r.ok && isBalanceLikeError(upstreamError)) {
      const retry = await callImageUpstreamAsync({...requestOpts, asyncMode:false});
      const retryText = await retry.text();
      let retryData; try { retryData=JSON.parse(retryText); } catch { retryData={_raw:retryText}; }
      if (retry.ok) {
        r = retry;
        data = retryData;
        upstreamError = "";
      } else {
        const retryError = imageErrorText(retryData, retry.status);
        const finalError = retryError || upstreamError;
        return res.status(retry.status).json({
          success:false,
          error:withImageUpstreamHint(finalError, {baseUrl:bu.zhenzhen,model:finalApiModel,apiKey:settings.zhenzhenApiKey}),
          raw:retryData,
          firstRaw:data,
        });
      }
    }
    if (!r.ok) return res.status(r.status).json({
      success:false,
      error:withImageUpstreamHint(upstreamError, {baseUrl:bu.zhenzhen,model:finalApiModel,apiKey:settings.zhenzhenApiKey}),
      raw:data
    });
    const norm = await normalizeImageResponse(data);
    if (norm.kind==="failed") return res.status(500).json({
      success:false,
      error:withImageUpstreamHint(norm.error||"Image task failed", {baseUrl:bu.zhenzhen,model:finalApiModel,apiKey:settings.zhenzhenApiKey}),
      raw:data
    });
    if (norm.kind==="async") { rememberTaskKey(norm.taskId,settings.zhenzhenApiKey,{model:finalApiModel}); return res.json({success:true,data:{taskId:norm.taskId,raw:data,model:finalApiModel}}); }
    if (norm.kind==="sync") { const local = await saveImageItemsFromResult(data); return res.json({success:true,data:{sync:true,urls:local,raw:data,model:finalApiModel,status:"completed",progress:"100%"}}); }
    return res.status(500).json({success:false,error:"No task_id in response"});
  } catch(e) { console.error("proxy/image/submit error:",e); res.status(500).json({success:false,error:e.message||"Request failed"}); }
});

router.get("/image/status/:tid", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  const taskId = req.params.tid;
  if (!taskId) return res.status(400).json({success:false,error:"taskId required"});
  const apiKey = recallTaskKey(taskId)||settings.zhenzhenApiKey;
  try {
    const r = await fetch(bu.zhenzhen+"/v1/images/tasks/"+taskId, {headers:{"Authorization":"Bearer "+apiKey}});
    const data = await r.json();
    if (!r.ok) return res.status(r.status).json({success:false,error:data?.error?.message||"Upstream HTTP "+r.status});
    const status = imageStatus(data);
    if (status==="succeeded") { const local = await saveImageItemsFromResult(data); return res.json({success:true,data:{status:"completed",urls:local,progress:"100%",raw:data}}); }
    const parsedProgress = imageProgress(data);
    const progress = parsedProgress != null ? `${Math.round(parsedProgress)}%` : (status==="processing" ? "50%" : (status==="pending" ? "10%" : "0%"));
    return res.json({success:true,data:{status:status||"pending",progress,raw:data}});
  } catch(e) { console.error("image/status error:",e); res.status(500).json({success:false,error:e.message}); }
});

router.post("/image/fal/submit", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  try {
    const {model, apiModel, paramKind, prompt, n, aspect_ratio, image_size, images, image, size, quality, useCommonApi} = req.body||{};
    const keyHint = useCommonApi ? "" : (apiModel||model||"");
    if (!ensureKey(settings, res, keyHint,"Image")) return;
    if (!prompt) return res.status(400).json({success:false,error:"prompt required"});
    const finalApiModel = apiModel||model;
    if (!finalApiModel) return res.status(400).json({success:false,error:"model required"});
    const refs = Array.isArray(images)?images.filter(Boolean):[];
    if (typeof image==="string"&&image&&!refs.includes(image)) refs.unshift(image);
    const r = await callImageUpstreamAsync({apiKey:settings.zhenzhenApiKey,baseUrl:bu.zhenzhen,finalApiModel,paramKind:paramKind||"gpt-size",prompt,n,aspect_ratio,image_size,refs,size,quality});
    const text = await r.text();
    let data; try { data=JSON.parse(text); } catch { return res.status(500).json({success:false,error:"non-JSON: "+text.slice(0,200)}); }
    if (!r.ok) return res.status(r.status).json({success:false,error:data?.error?.message||"Upstream HTTP "+r.status});
    const tid = imageTaskId(data);
    if (!tid) return res.status(500).json({success:false,error:"No task_id"});
    rememberTaskKey(tid, settings.zhenzhenApiKey, {model:finalApiModel});
    return res.json({success:true,data:{taskId:tid,raw:data,model:finalApiModel}});
  } catch(e) { console.error("image/fal/submit error:",e); res.status(500).json({success:false,error:e.message}); }
});

router.post("/image/fal/query", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  try {
    const {taskId, requestId} = req.body||{};
    if (!taskId) return res.status(400).json({success:false,error:"taskId required"});
    const taskMeta = recallTaskMeta(taskId);
    const apiKey = taskMeta?.apiKey||settings.zhenzhenApiKey;
    const r = await fetch(bu.zhenzhen+"/v1/images/tasks/"+taskId, {headers:{"Authorization":"Bearer "+apiKey}});
    const data = await r.json();
    if (!r.ok) return res.status(r.status).json({success:false,error:data?.error?.message});
    const status = imageStatus(data);
    if (status==="succeeded"||status==="completed"||status==="success") { const local = await saveImageItemsFromResult(data); return res.json({success:true,data:{status:"succeeded",urls:local,progress:100,raw:data}}); }
    return res.json({success:true,data:{status:status||"pending",progress:0,raw:data}});
  } catch(e) { console.error("image/fal/query error:",e); res.status(500).json({success:false,error:e.message}); }
});

// ========== Midjourney Routes ==========
router.post("/mj/imagine", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  try {
    if (!ensureKey(settings, res, "midjourney","Midjourney")) return;
    const {prompt, speed} = req.body||{};
    if (!prompt) return res.status(400).json({success:false,error:"prompt required"});
    const seg = mjSpeedSeg(speed);
    const full = seg ? prompt+" "+seg : prompt;
    const base = bu.zhenzhen;
    if (!base) return res.status(400).json({success:false,error:"请在 API 设置中配置 Base URL"});
    const r = await fetch(base+"/v1/images/generations", {
      method:"POST", headers:{"Authorization":"Bearer "+settings.zhenzhenApiKey,"Content-Type":"application/json"},
      body:JSON.stringify({model:"midjourney",prompt:full})
    });
    const data = await r.json();
    if (!r.ok) return res.status(r.status).json({success:false,error:data?.error?.message||"Upstream HTTP "+r.status});
    const tid = imageTaskId(data);
    if (tid) { rememberTaskKey(tid,settings.zhenzhenApiKey,{model:"midjourney"}); return res.json({success:true,data:{taskId:tid}}); }
    return res.json({success:true,data});
  } catch(e) { console.error("mj/imagine error:",e); res.status(500).json({success:false,error:e.message}); }
});

router.get("/mj/task/:id", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  const taskId = req.params.id;
  try {
    const apiKey = recallTaskKey(taskId)||settings.zhenzhenApiKey;
    const base = bu.zhenzhen;
    if (!base) return res.status(400).json({success:false,error:"请在 API 设置中配置 Base URL"});
    const r = await fetch(base+"/v1/images/tasks/"+taskId, {headers:{"Authorization":"Bearer "+apiKey}});
    const data = await r.json();
    if (!r.ok) return res.status(r.status).json({success:false,error:data?.error?.message});
    res.json({success:true,data});
  } catch(e) { console.error("mj/task error:",e); res.status(500).json({success:false,error:e.message}); }
});

router.post("/mj/upload", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  try {
    if (!ensureKey(settings, res, "midjourney","Midjourney")) return;
    const {imageUrl} = req.body||{};
    if (!imageUrl) return res.status(400).json({success:false,error:"imageUrl required"});
    const base = bu.zhenzhen;
    if (!base) return res.status(400).json({success:false,error:"请在 API 设置中配置 Base URL"});
    const r = await fetch(base+"/v1/images/upload", {
      method:"POST", headers:{"Authorization":"Bearer "+settings.zhenzhenApiKey,"Content-Type":"application/json"},
      body:JSON.stringify({image_url:imageUrl})
    });
    const data = await r.json();
    if (!r.ok) return res.status(r.status).json({success:false,error:data?.error?.message});
    res.json({success:true,data});
  } catch(e) { console.error("mj/upload error:",e); res.status(500).json({success:false,error:e.message}); }
});


// ========== LLM Routes ==========
function hasLlmVideoParts(messages) {
  if (!Array.isArray(messages)) return false;
  return messages.some(function(msg) { return Array.isArray(msg?.content) && msg.content.some(function(part) { return part?.type==="video_url"||part?.type==="input_video"||!!part?.video_url||!!part?.input_video; }); });
}

// 把浏览器端的「终止生成 / 关闭页面」联动到上游请求：
// 客户端断开时（fetch abort / 关闭标签页），立即 abort 上游 fetch，让 LLM 真正停止生成，
// 避免代理在客户端已离开后仍等待上游生成完毕、继续消耗额度/占住连接。
function upstreamRequestAbort(res) {
  const controller = new AbortController();
  let finished = false;
  const onClose = () => {
    if (finished) return;
    finished = true;
    if (!controller.signal.aborted) controller.abort();
  };
  // res 'close' 在连接关闭（客户端断开）时触发；'finish' 在正常发送完响应时触发。
  res.on("close", onClose);
  res.on("finish", onClose);
  return {
    signal: controller.signal,
    // 结束监听：请求正常/异常处理完毕后调用，避免后续误 abort。
    done: () => {
      finished = true;
      res.off("close", onClose);
      res.off("finish", onClose);
    },
  };
}

// POST /api/proxy/llm/test
router.post("/llm/test", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  const {model} = req.body||{};
  const modelName = model||"gemini-3.1-pro-preview";
  const upstreamBase = bu?.llm || '';
  const apiKey = pickKeyForBaseUrl(settings, "llmApiKey", upstreamBase, '');
  const upstream = upstreamBase+"/v1/chat/completions";
  try {
    const r = await fetch(upstream, {
      method:"POST",
      headers:{"Authorization":"Bearer "+apiKey,"Content-Type":"application/json"},
      body:JSON.stringify({model:modelName,messages:[{role:"user",content:"Hi"}],max_tokens:10})
    });
    const text = await r.text();
    let data; try { data=JSON.parse(text); } catch { data={_raw:text}; }
    res.json({success:r.ok,url:upstream,status:r.status,model:modelName,data});
  } catch(e) { res.status(500).json({success:false,error:e.message}); }
});

// POST /api/proxy/agent
router.post("/agent", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  const upstreamReq = upstreamRequestAbort(res);
  try {
    let {model, messages, temperature, max_tokens, stream} = req.body||{};
    if (!Array.isArray(messages)||!messages.length) return res.status(400).json({success:false,error:"messages required"});
    if (!model) return res.status(400).json({success:false,error:"model required"});
    const upstreamBase = bu?.agent || '';
    const apiKey = pickKeyForBaseUrl(settings, "agentApiKey", upstreamBase, '');
    if (!apiKey) return res.status(400).json({success:false,error:"No Agent API Key configured"});
    try {
      messages = await normalizeAgentMessageMedia(messages, { signal: upstreamReq.signal });
      upstreamReq.signal.throwIfAborted();
    } catch (e) {
      if (upstreamReq.signal.aborted) { upstreamReq.done(); return; }
      upstreamReq.done();
      return res.status(400).json({ success: false, error: e?.message || '智能体素材处理失败' });
    }
    const isStream = stream===true;
    const upstream = upstreamBase+"/v1/chat/completions";
    const body = {model,messages,temperature:temperature||0.2};
    if (max_tokens) body.max_tokens = max_tokens;
    if (isStream) body.stream = true;
    const r = await fetch(upstream, {
      method:"POST",
      headers:{"Authorization":"Bearer "+apiKey,"Content-Type":"application/json"},
      body:JSON.stringify(body),
      signal: upstreamReq.signal
    });
    if (isStream && !r.ok) {
      const text = await r.text();
      let data;
      try { data = JSON.parse(text); } catch { data = { _raw: text }; }
      upstreamReq.done();
      return res.status(r.status).json({
        success: false,
        error: data?.error?.message || data?.error || data?.message || `LLM upstream error HTTP ${r.status}`,
        details: data,
      });
    }
    if (isStream) {
      res.setHeader("Content-Type","text/event-stream");
      res.setHeader("Cache-Control","no-cache");
      res.setHeader("Connection","keep-alive");
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      try {
        while (true) {
          const {done,value} = await reader.read();
          if (done) break;
          res.write(decoder.decode(value,{stream:true}));
        }
      } finally { reader.releaseLock(); res.end(); }
      upstreamReq.done();
      return;
    }
    const text = await r.text();
    let data; try { data=JSON.parse(text); } catch { data={_raw:text}; }
    upstreamReq.done();
    if (!r.ok) return res.status(r.status).json({success:false,error:data?.error?.message||data?.message||"Agent upstream error",details:data});
    res.json(data);
  } catch(e) {
    if (e?.name === "AbortError" || upstreamReq.signal.aborted) { upstreamReq.done(); return; } // 客户端已中止，静默退出
    upstreamReq.done();
    console.error("agent error:",e);
    if (!res.headersSent) res.status(500).json({success:false,error:e.message});
  }
});

// POST /api/proxy/llm
router.post("/llm", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  const upstreamReq = upstreamRequestAbort(res);
  const isCinematic = req.body?.llmImageProfile === 'cinematic-reference';
  try {
    let {model, messages, temperature, max_tokens, stream, llmVideoMode, top_p, presence_penalty, frequency_penalty, repetition_penalty, top_k} = req.body||{};
    if (!Array.isArray(messages)||!messages.length) return res.status(400).json({success:false,error:"messages required"});
    if (!model) return res.status(400).json({success:false,error:"model required"});
    const upstreamBase = bu?.llm || '';
    const apiKey = pickKeyForBaseUrl(settings, "llmApiKey", upstreamBase, '');
    if (!apiKey) return res.status(400).json({success:false,error:"No LLM API Key configured"});
    if (!upstreamBase) return res.status(400).json({success:false,error:"请在 API 设置中配置 LLM Base URL"});
    try {
      messages = await normalizeLlmMessageMedia(messages, req.body || {}, {
        baseUrl: `http://127.0.0.1:${config.PORT}`,
      });
    } catch (e) {
      upstreamReq.done();
      return res.status(400).json({
        success: false,
        error: e?.message || "LLM 多模态素材预处理失败。",
      });
    }
    const hasVideo = hasLlmVideoParts(messages);
    const isStream = stream===true && !hasVideo;
    const upstream = upstreamBase+"/v1/chat/completions";
    const body = {model,messages,temperature:temperature||0.7};
    if (max_tokens) body.max_tokens = max_tokens;
    if (top_p != null) body.top_p = Number(top_p);
    if (presence_penalty != null) body.presence_penalty = Number(presence_penalty);
    if (frequency_penalty != null) body.frequency_penalty = Number(frequency_penalty);
    if (repetition_penalty != null) body.repetition_penalty = Number(repetition_penalty);
    if (top_k != null && Number(top_k) > 0) body.top_k = Number(top_k);
    if (isStream) body.stream = true;
    let requestBody;
    try {
      requestBody = isCinematic && /^https:\/\/api\.deepseek\.com(?::443)?(?:\/|$)/i.test(upstreamBase)
        ? await serializeCinematicLlmRequest(body, upstreamReq.signal)
        : JSON.stringify(body);
    } catch (e) {
      if (upstreamReq.signal.aborted) { upstreamReq.done(); return; }
      upstreamReq.done();
      return res.status(400).json({ success: false, error: `电影感参考图处理失败：${e.message}` });
    }
    const r = await fetch(upstream, {
      method:"POST",
      headers:{"Authorization":"Bearer "+apiKey,"Content-Type":"application/json"},
      body:requestBody,
      signal: upstreamReq.signal
    });
    if (isStream) {
      res.setHeader("Content-Type","text/event-stream");
      res.setHeader("Cache-Control","no-cache");
      res.setHeader("Connection","keep-alive");
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      try {
        while (true) {
          const {done,value} = await reader.read();
          if (done) break;
          res.write(decoder.decode(value,{stream:true}));
        }
      } finally { reader.releaseLock(); res.end(); }
      upstreamReq.done();
      return;
    }
    const text = await r.text();
    let data; try { data=JSON.parse(text); } catch { upstreamReq.done(); return res.status(500).json({success:false,error:"non-JSON: "+text.slice(0,200)}); }
    upstreamReq.done();
    res.status(r.status).json(data);
  } catch(e) {
    if (e?.name === "AbortError" || upstreamReq.signal.aborted) { upstreamReq.done(); return; } // 客户端已中止，静默退出
    upstreamReq.done();
    console.error("proxy/llm error:",e);
    if (!res.headersSent) {
      const transportError = isCinematic && e?.message === 'fetch failed';
      const code = e?.cause?.code;
      const message = transportError
        ? `电影感编导连接中断${code ? `（${code}）` : ''}，请检查 LLM 网关或网络代理。`
        : e.message;
      res.status(transportError ? 502 : 500).json({ success: false, error: message });
    }
  }
});

// ========== Video Routes ==========
const VIDEO_RESULT_URL_KEYS = new Set([
  "video_url", "videoUrl", "url", "result_url", "resultUrl", "content_url", "contentUrl",
  "download_url", "downloadUrl", "output_url", "outputUrl", "file_url", "fileUrl",
  "stable_video_url", "stableVideoUrl", "final_video_url", "finalVideoUrl",
  "local_preview_url", "localPreviewUrl", "preview_url", "previewUrl",
  "output", "result", "content",
]);
const VIDEO_RESULT_ARRAY_KEYS = new Set([
  "video_urls", "videoUrls", "result_urls", "resultUrls", "urls", "outputs", "results",
]);

function normalizeVideoResultUrl(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (/^https?:\/\//i.test(text)) return text;
  if (text.startsWith("/files/output/") || text.startsWith("/output/")) return text;
  if (/^data:video\//i.test(text)) return text;
  return "";
}

function getFalVideoUrl(data, depth = 0) {
  if (!data || depth > 8) return null;
  if (typeof data === "string") return normalizeVideoResultUrl(data) || null;
  if (Array.isArray(data)) {
    for (const item of data) {
      const found = getFalVideoUrl(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof data !== "object") return null;

  for (const key of VIDEO_RESULT_URL_KEYS) {
    const found = normalizeVideoResultUrl(data[key]);
    if (found) return found;
  }
  for (const key of VIDEO_RESULT_ARRAY_KEYS) {
    const found = getFalVideoUrl(data[key], depth + 1);
    if (found) return found;
  }
  if (data.video && typeof data.video === "object") {
    const found = getFalVideoUrl(data.video, depth + 1);
    if (found) return found;
  }
  for (const value of Object.values(data)) {
    const found = getFalVideoUrl(value, depth + 1);
    if (found) return found;
  }
  return null;
}

function isVeoOmniModel(model) {
  const m = String(model||"").toLowerCase();
  return m.includes("veo")&&m.includes("omni");
}

function veoOmniSizeFromAspect(aspectRatio) {
  const map = {"16:9":"1920x1080","9:16":"1080x1920","1:1":"1080x1080","4:3":"1440x1080","3:4":"1080x1440"};
  return map[aspectRatio]||"1920x1080";
}

function normalizeVideoTaskStatus(status) {
  const s = String(status||"").toLowerCase();
  if (s==="completed"||s==="succeeded"||s==="success"||s==="done") return "succeeded";
  if (s==="failed"||s==="failure"||s==="error"||s==="cancelled"||s==="canceled"||s==="rejected") return "failed";
  if (s==="processing"||s==="running"||s==="in_progress") return "processing";
  if (s==="queued"||s==="submitted"||s==="pending"||s==="in_queue"||s==="unknown") return "pending";
  return "pending";
}

function getUpstreamErrorMessage(data, text, status) {
  if (data?.error?.message) return data.error.message;
  if (data?.message) return data.message;
  return "Upstream HTTP "+status+": "+(text||"").slice(0,200);
}

async function saveRemoteVideo(url) {
  try {
    const dataMatch = String(url || "").match(/^data:([^;,]+);base64,(.+)$/i);
    if (dataMatch) {
      const mime = String(dataMatch[1] || "").toLowerCase();
      const ext = mime.includes("webm") ? "webm" : mime.includes("quicktime") ? "mov" : "mp4";
      const fn = "video_"+Date.now()+"_"+Math.random().toString(36).slice(2,6)+"."+ext;
      const fp = path.join(config.OUTPUT_DIR,fn); await fsp.writeFile(fp,Buffer.from(dataMatch[2], "base64"));
      return "/files/output/"+fn;
    }
    if (String(url || "").startsWith("/files/output/")) return url;
    const r = await fetch(url);
    if (!r.ok) throw new Error("DL fail "+r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    const ext = (url.match(/\.(mp4|webm|mov)/i)?.[1]||"mp4").toLowerCase();
    const fn = "video_"+Date.now()+"_"+Math.random().toString(36).slice(2,6)+"."+ext;
    const fp = path.join(config.OUTPUT_DIR,fn); await fsp.writeFile(fp,buf);
    return "/files/output/"+fn;
  } catch(e) { console.error("saveRemoteVideo:",e.message); return url; }
}

async function mediaRefToDataUrl(ref, fallbackMime) {
  if (typeof ref !== "string" || !ref.trim()) return "";
  if (ref.startsWith("asset://")) return ref;
  if (ref.startsWith("data:")) return ref;
  const url = ref.startsWith("/") ? "http://127.0.0.1:" + config.PORT + ref : ref;
  const r = await fetch(url);
  if (!r.ok) throw new Error("media read failed " + r.status);
  const ct = r.headers.get("content-type") || fallbackMime || "application/octet-stream";
  const b = Buffer.from(await r.arrayBuffer());
  return "data:" + ct + ";base64," + b.toString("base64");
}

async function prepareVideoImageRefs(refs) {
  const images = [];
  for (const ref of refs) {
    if (typeof ref !== "string" || !ref.trim()) continue;
    const image = ref.trim();
    const isLibraryImage = /^\/api\/resources\/file\/[^/?#]+$/.test(image);
    if (!isLibraryImage) {
      images.push(image);
      continue;
    }
    const { dataUrl } = await resolveMediaRef(image, { target: "data-url" });
    if (!dataUrl?.startsWith("data:image/")) throw new Error("无法读取资源库参考图，请重新选择");
    images.push(dataUrl);
  }
  return images;
}

async function mediaRefToFilePart(ref, fallbackMime) {
  if (typeof ref !== "string" || !ref.trim()) return null;
  if (ref.startsWith("data:")) {
    const m = ref.match(/^data:([^;,]+);base64,(.+)$/);
    if (!m) return null;
    const mime = m[1] || fallbackMime || "application/octet-stream";
    const ext = (mime.split("/")[1] || "bin").replace("jpeg", "jpg");
    return { buf: Buffer.from(m[2], "base64"), mime, filename: "upload." + ext };
  }
  const url = ref.startsWith("/") ? "http://127.0.0.1:" + config.PORT + ref : ref;
  const r = await fetch(url);
  if (!r.ok) throw new Error("media read failed " + r.status);
  const mime = r.headers.get("content-type") || fallbackMime || "application/octet-stream";
  const fromUrl = String(url).split("?")[0].split("/").pop() || "upload";
  const fallbackExt = (mime.split("/")[1] || "bin").replace("jpeg", "jpg");
  const filename = /\.[a-z0-9]+$/i.test(fromUrl) ? fromUrl : fromUrl + "." + fallbackExt;
  return { buf: Buffer.from(await r.arrayBuffer()), mime, filename };
}

function configuredVolcengineSeedanceProvider(settings) {
  const providers = Array.isArray(settings?.advancedProviders) ? settings.advancedProviders : [];
  const provider = providers.find((item) => item && item.protocol === "volcengine" && String(item.apiKey || "").trim());
  if (!provider) return null;
  const baseUrl = String(provider.baseUrl || "https://ark.cn-beijing.volces.com/api/v3").trim().replace(/\/+$/, "");
  const apiKey = String(provider.apiKey || "").trim().replace(/^Bearer\s+/i, "");
  if (!apiKey) return null;
  return {
    ...provider,
    baseUrl,
    apiKey,
    videoModels: Array.isArray(provider.videoModels) ? provider.videoModels : [],
    defaults: provider.defaults || {},
  };
}

function volcengineEndpoint(provider, pathPart) {
  const base = String(provider?.baseUrl || "https://ark.cn-beijing.volces.com/api/v3").replace(/\/+$/, "");
  const part = String(pathPart || "").startsWith("/") ? String(pathPart || "") : "/" + String(pathPart || "");
  if (base.endsWith("/api/v3")) return base + part;
  if (part.startsWith("/api/v3/")) return base + part;
  return base + "/api/v3" + part;
}

function volcengineHeaders(provider) {
  return {
    "Accept": "application/json",
    "Authorization": "Bearer " + String(provider.apiKey || "").replace(/^Bearer\s+/i, "").trim(),
    "Content-Type": "application/json",
  };
}

function volcengineTaskId(raw) {
  if (!raw || typeof raw !== "object") return "";
  return String(raw.id || raw.task_id || raw.taskId || raw.data?.id || raw.data?.task_id || raw.data?.taskId || "").trim();
}

function volcengineTaskStatus(raw) {
  const v = raw?.status || raw?.state || raw?.data?.status || raw?.data?.state || raw?.task_status || raw?.data?.task_status || "";
  const s = String(v || "").toLowerCase();
  if (["succeeded", "success", "completed", "done", "finished"].includes(s)) return "succeeded";
  if (["failed", "failure", "error", "cancelled", "canceled", "expired"].includes(s)) return "failed";
  if (["running", "processing", "in_progress"].includes(s)) return "processing";
  return "pending";
}

function collectVolcengineVideoUrls(value, out = []) {
  if (!value) return out;
  if (typeof value === "string") {
    if (/^https?:\/\//i.test(value)) out.push(value);
    const embedded = value.match(/https?:\/\/[^\s"'<>\\]+/gi) || [];
    for (const url of embedded) out.push(url.replace(/[),.;\]}]+$/g, ""));
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectVolcengineVideoUrls(item, out);
    return out;
  }
  if (typeof value !== "object") return out;
  const direct = value.video_url?.url || value.videoUrl || value.video_url || value.url || value.output_url || value.result;
  if (typeof direct === "string") collectVolcengineVideoUrls(direct, out);
  for (const key of ["data", "content", "output", "outputs", "result", "results", "video", "videos"]) {
    if (value[key]) collectVolcengineVideoUrls(value[key], out);
  }
  return out;
}

function volcengineErrorText(data, fallback) {
  const message = data?.error?.message || data?.message || data?.ResponseMetadata?.Error?.Message || "";
  if (/api key status is not active/i.test(String(message))) {
    return "火山方舟 Ark API Key 未启用或已失效。请在火山方舟控制台启用/重新创建 Ark API Key，并填到“方舟 Ark API Key（生成用）”；截图里的 AK/SK 只用于私域素材库 asset://，不能替代生成 Key。";
  }
  return message || fallback || "火山方舟请求失败";
}

function summarizeVolcengineSeedanceContent(content) {
  return (Array.isArray(content) ? content : []).map((item) => {
    const type = String(item?.type || "");
    const role = String(item?.role || "");
    const url = item?.image_url?.url || item?.video_url?.url || item?.audio_url?.url || "";
    const source = /^data:/i.test(String(url)) ? "data" : /^asset:\/\//i.test(String(url)) ? "asset" : /^https?:\/\//i.test(String(url)) ? "http" : url ? "other" : "";
    return [type, role, source].filter(Boolean).join(":");
  }).join(",");
}

function countVolcengineSeedanceAudioDataUrls(content) {
  return (Array.isArray(content) ? content : [])
    .filter((item) => item?.type === "audio_url" && /^data:audio\//i.test(String(item?.audio_url?.url || "")))
    .length;
}

function countVolcengineSeedanceAudioHttpUrls(content) {
  return (Array.isArray(content) ? content : [])
    .filter((item) => item?.type === "audio_url" && /^https?:\/\//i.test(String(item?.audio_url?.url || "")))
    .length;
}

function seedanceMediaInputValue(item) {
  if (typeof item === "string") return item.trim();
  if (!item || typeof item !== "object") return "";
  const direct = item.url || item.audioUrl || item.imageUrl || item.videoUrl || item.src || item.path || item.value;
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  for (const key of ["audioUrls", "videoUrls", "imageUrls", "urls"]) {
    const value = item[key];
    if (!Array.isArray(value)) continue;
    const found = value.find((entry) => typeof entry === "string" && entry.trim());
    if (found) return found.trim();
  }
  return "";
}

function seedancePushAudioRef(out, value) {
  const ref = seedanceMediaInputValue(value);
  if (ref && !out.includes(ref)) out.push(ref);
}

function seedanceAudioRefsFromNodeData(data) {
  const out = [];
  const isAudioNode = String(data?.uploadType || "").toLowerCase() === "audio" || /^audio\//i.test(String(data?.mime || ""));
  if (isAudioNode) seedancePushAudioRef(out, data);
  seedancePushAudioRef(out, data?.audioUrl);
  seedancePushAudioRef(out, data?.audioUrl_1);
  seedancePushAudioRef(out, data?.audio);
  seedancePushAudioRef(out, data?.reference_audio);
  for (const key of ["audioUrls", "audios", "referenceAudios", "reference_audios"]) {
    const value = data?.[key];
    if (Array.isArray(value)) for (const item of value) seedancePushAudioRef(out, item);
  }
  return out;
}

async function seedanceFindCanvasAudioRefsForNode(nodeId) {
  const targetId = String(nodeId || "").trim();
  if (!targetId) return [];
  let files = [];
  try {
    files = (await fsp.readdir(config.DATA_DIR))
      .filter((name) => /^canvas_.*\.json$/i.test(name))
      .map((name) => path.join(config.DATA_DIR, name));
    const stats = await Promise.all(files.map(async (file) => ({ file, stat: await fsp.stat(file).catch(() => null) })));
    files = stats.filter((item) => item.stat).sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs).map((item) => item.file);
  } catch {
    return [];
  }
  for (const file of files.slice(0, 20)) {
    try {
      const canvas = JSON.parse(await fsp.readFile(file, "utf8"));
      const nodes = Array.isArray(canvas.nodes) ? canvas.nodes : Array.isArray(canvas?.data?.nodes) ? canvas.data.nodes : [];
      const edges = Array.isArray(canvas.edges) ? canvas.edges : Array.isArray(canvas?.data?.edges) ? canvas.data.edges : [];
      if (!nodes.some((node) => node?.id === targetId)) continue;
      const byId = new Map(nodes.map((node) => [node.id, node]));
      const refs = [];
      for (const edge of edges.filter((edge) => edge?.target === targetId)) {
        const source = byId.get(edge.source);
        for (const ref of seedanceAudioRefsFromNodeData(source?.data || {})) seedancePushAudioRef(refs, ref);
      }
      if (refs.length) return refs.slice(0, 3);
    } catch {
      // Ignore corrupt or concurrently-written canvas files.
    }
  }
  return [];
}

async function seedanceHydrateAudioRefsFromCanvas(payload) {
  if (seedanceAudioInputCount(payload) > 0) return payload;
  const nodeId = payload?.nodeId || payload?.node_id || payload?.id;
  const refs = await seedanceFindCanvasAudioRefsForNode(nodeId);
  if (!refs.length) return payload;
  console.log("[seedance/ark] hydrated audio refs from canvas node=%s count=%d", nodeId, refs.length);
  return { ...payload, audios: refs };
}

function seedanceAssetInputValues(value) {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[\s,;，；]+/)
      : [];
  return raw
    .map((item) => seedanceMediaInputValue(item) || String(item || "").trim())
    .filter(Boolean)
    .map((item) => item.startsWith("asset://") ? item : `asset://${item}`);
}

function normalizeVolcengineAudioDataUrl(value) {
  const text = String(value || "").trim();
  if (!/^data:audio\//i.test(text)) return text;
  return text
    .replace(/^data:audio\/mpeg;base64,/i, "data:audio/mp3;base64,")
    .replace(/^data:audio\/x-wav;base64,/i, "data:audio/wav;base64,")
    .replace(/^data:audio\/wave;base64,/i, "data:audio/wav;base64,");
}

function seedanceMediaInputList(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string" && value.trim()) return [value];
  if (value && typeof value === "object") return [value];
  return [];
}

function seedanceAudioRefsFromPayload(input) {
  const audioInputs = input?.audios || input?.audioUrls || input?.audio_urls || input?.audio || input?.referenceAudios || input?.reference_audios;
  const refs = [];
  const limit = /^doubao-seedance-2-5-/i.test(String(input?.apiModel || input?.model || "")) ? 10 : 3;
  for (const item of seedanceMediaInputList(audioInputs).slice(0, limit)) {
    const value = seedanceMediaInputValue(item);
    if (value && !refs.includes(value)) refs.push(value);
  }
  return refs;
}

function seedanceAudioMimeForRef(value) {
  const text = String(value || "").split("?")[0].toLowerCase();
  if (text.endsWith(".wav")) return "audio/wav";
  return "audio/mp3";
}

async function seedanceAudioRefToPublicUrl(value) {
  const text = String(value || "").trim();
  if (!text || /^asset:\/\//i.test(text)) return text;
  if (/^https?:\/\//i.test(text)) return text;
  if (/^data:audio\//i.test(text)) return normalizeVolcengineAudioDataUrl(text);
  const dataUrl = await mediaRefToDataUrl(text, seedanceAudioMimeForRef(text));
  return normalizeVolcengineAudioDataUrl(dataUrl);
}

function seedanceAudioInputCount(input) {
  const audioInputs = input?.audios || input?.audioUrls || input?.audio_urls || input?.audio || input?.referenceAudios || input?.reference_audios;
  return seedanceMediaInputList(audioInputs).length;
}

async function buildVolcengineSeedanceContent(input, provider) {
  const content = [];
  const isSeedance25 = /^doubao-seedance-2-5-/i.test(String(input?.apiModel || input?.model || ""));
  const imageLimit = isSeedance25 ? 30 : 9;
  const videoLimit = isSeedance25 ? 10 : 3;
  const hasReferenceAudio = seedanceAudioInputCount(input) > 0;
  const prompt = String(input.prompt || "").replace(/@(audio|image|video)\d+\b/gi, "").replace(/\s{2,}/g, " ").trim();
  const audioPrompt = hasReferenceAudio
    ? "请只参考输入 reference_audio 的音色、声线、发声质感和说话风格；不要照搬参考音频中的台词内容，最终台词和语义必须以文本提示词为准。"
    : "";
  const textPrompt = [prompt, audioPrompt].filter(Boolean).join("\n");
  if (textPrompt) content.push({ type: "text", text: textPrompt });
  const imageItems = [];
  const seenImages = new Set();
  const addImageItem = (item, role) => {
    const url = seedanceMediaInputValue(item);
    if (!url || seenImages.has(url)) return;
    seenImages.add(url);
    imageItems.push({
      url,
      role: url.startsWith("asset://") ? "reference_image" : role,
    });
  };
  for (const url of seedanceAssetInputValues(input.assetImages || input.assetImageUrls || input.virtualAssetImages || input.virtualAssetIds)) addImageItem(url, "reference_image");
  if (input.firstFrame) addImageItem(input.firstFrame, "first_frame");
  if (input.lastFrame) addImageItem(input.lastFrame, "last_frame");
  for (const item of Array.isArray(input.refImages) ? input.refImages : []) addImageItem(item, "reference_image");
  for (const item of Array.isArray(input.images) ? input.images : []) addImageItem(item, "reference_image");
  const usePrivateMedia = shouldUseVolcenginePrivateMedia(provider);
  let resolvedImages;
  if (usePrivateMedia) {
    resolvedImages = await privatizeVolcengineMedia(provider, imageItems.slice(0, imageLimit).map((item) => ({ ...item, kind: "image" })));
  } else {
    resolvedImages = [];
    for (const item of imageItems.slice(0, imageLimit)) {
      try {
        resolvedImages.push({ ...item, url: await mediaRefToDataUrl(item.url, "image/png") });
      } catch (e) {
        console.warn("[seedance] skip unreadable reference image:", String(item.url || "").slice(0, 160), e?.message || e);
      }
    }
  }
  for (const item of resolvedImages) {
    const part = { type: "image_url", image_url: { url: item.url } };
    if (item.role) part.role = item.role;
    content.push(part);
  }
  const videoItems = seedanceMediaInputList(input.videos).slice(0, videoLimit).map((item) => ({
    url: seedanceMediaInputValue(item),
    role: "reference_video",
    kind: "video",
  })).filter((item) => item.url);
  const resolvedVideos = usePrivateMedia ? await privatizeVolcengineMedia(provider, videoItems) : videoItems;
  for (const item of resolvedVideos) {
    content.push({ type: "video_url", video_url: { url: item.url }, role: item.role || "reference_video" });
  }
  const audioRefs = seedanceAudioRefsFromPayload(input);
  if (usePrivateMedia) {
    const privateAudios = await privatizeVolcengineMedia(provider, audioRefs.map((url) => ({ url, role: "reference_audio", kind: "audio" })));
    for (const item of privateAudios) {
      content.push({ type: "audio_url", audio_url: { url: item.url }, role: item.role || "reference_audio" });
    }
  } else {
    for (const value of audioRefs) {
      if (!value) continue;
      const audioUrl = await seedanceAudioRefToPublicUrl(value);
      content.push({ type: "audio_url", audio_url: { url: audioUrl }, role: "reference_audio" });
    }
  }
  return content;
}

async function submitVolcengineSeedance(settings, payload) {
  const provider = configuredVolcengineSeedanceProvider(settings);
  if (!provider) return null;
  const model = String(payload.apiModel || payload.model || provider.defaults?.videoModel || provider.videoModels?.[0] || "doubao-seedance-2-0-fast-260128").trim();
  if (!/^doubao-seedance-/i.test(model)) return null;
  const body = {
    model,
    content: await buildVolcengineSeedanceContent(payload, provider),
  };
  if (payload.duration != null) body.duration = Number(payload.duration);
  if (payload.ratio || payload.aspect_ratio) body.ratio = String(payload.ratio || payload.aspect_ratio);
  if (payload.resolution) body.resolution = String(payload.resolution);
  if (payload.generate_audio != null) body.generate_audio = payload.generate_audio !== false;
  if (payload.return_last_frame === true) body.return_last_frame = true;
  if (payload.watermark === true) body.watermark = true;
  const outputFormat = String(payload.output_format || "").trim().toLowerCase();
  if (/^doubao-seedance-2-5-/i.test(model) && ["mp4", "mov"].includes(outputFormat)) body.output_format = outputFormat;
  if (payload.seed != null && Number(payload.seed) >= 0) body.seed = Number(payload.seed);
  if (payload.web_search === true) body.tools = [{ type: "web_search" }];
  if (["auto", "edit", "extend"].includes(String(payload.omni_reference_task_type || "").toLowerCase())) {
    body.omni_reference_task_type = String(payload.omni_reference_task_type).toLowerCase();
  }
  const contentSummary = summarizeVolcengineSeedanceContent(body.content);
  console.log("[seedance/ark] submit model=%s payloadAudios=%d audioPublicUrl=%d audioBase64=%d content=%s", model, seedanceAudioInputCount(payload), countVolcengineSeedanceAudioHttpUrls(body.content), countVolcengineSeedanceAudioDataUrls(body.content), contentSummary);
  const r = await fetch(volcengineEndpoint(provider, "/contents/generations/tasks"), {
    method: "POST",
    headers: volcengineHeaders(provider),
    body: JSON.stringify(body),
  });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = { _raw: text }; }
  if (!r.ok) {
    const err = new Error(volcengineErrorText(data, "火山方舟提交失败 HTTP " + r.status));
    err.statusCode = r.status;
    err.raw = data;
    throw err;
  }
  const taskId = volcengineTaskId(data);
  if (!taskId) {
    const err = new Error("火山方舟提交后未返回 task id");
    err.raw = data;
    throw err;
  }
  const audioRefs = seedanceAudioRefsFromPayload(payload);
  console.log("[seedance/ark] taskId=%s model=%s content=%s", taskId, model, contentSummary);
  rememberTaskKey(taskId, provider.apiKey, { model, provider: "volcengine", baseUrl: provider.baseUrl, audioRefs });
  return { taskId, raw: data, model };
}

async function queryVolcengineSeedance(meta, taskId) {
  const provider = { apiKey: meta.apiKey, baseUrl: meta.baseUrl || "https://ark.cn-beijing.volces.com/api/v3" };
  const r = await fetch(volcengineEndpoint(provider, "/contents/generations/tasks/" + encodeURIComponent(taskId)), {
    method: "GET",
    headers: volcengineHeaders(provider),
  });
  const data = await r.json();
  if (!r.ok) {
    const err = new Error(volcengineErrorText(data, "火山方舟查询失败 HTTP " + r.status));
    err.statusCode = r.status;
    throw err;
  }
  const status = volcengineTaskStatus(data);
  if (status === "succeeded") {
    const videoUrl = [...new Set(collectVolcengineVideoUrls(data))][0] || "";
    if (videoUrl) {
      if (meta.completedUrl) return { status: "succeeded", videoUrl: meta.completedUrl, url: meta.completedUrl, raw: data };
      const local = await saveRemoteVideo(videoUrl);
      meta.completedUrl = local;
      return { status: "succeeded", videoUrl: local, url: local, raw: data };
    }
  }
  if (status === "failed") return { status: "failed", failReason: volcengineErrorText(data, "火山方舟任务失败"), raw: data };
  return { status, raw: data };
}

// POST /api/proxy/video/fal/submit
router.post("/video/fal/submit", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  try {
    const {model, apiModel, prompt, aspect_ratio, duration, images} = req.body||{};
    if (!ensureKey(settings, res, apiModel||model||"","Video")) return;
    const finalModel = apiModel||model;
    if (!finalModel) return res.status(400).json({success:false,error:"model required"});
    const body = {model:finalModel};
    if (prompt) body.prompt = prompt;
    if (aspect_ratio) body.aspect_ratio = aspect_ratio;
    if (duration) body.duration = duration;
    const imageRefs = await prepareVideoImageRefs(Array.isArray(images) ? images.slice(0, 7) : []);
    if (imageRefs.length) body.images = imageRefs;
    const r = await fetch(bu.zhenzhen+"/v1/videos/generations?async=true", {
      method:"POST", headers:{"Authorization":"Bearer "+settings.zhenzhenApiKey,"Content-Type":"application/json"},
      body:JSON.stringify(body)
    });
    const text = await r.text();
    let data; try { data=JSON.parse(text); } catch { return res.status(500).json({success:false,error:"non-JSON: "+text.slice(0,200)}); }
    if (!r.ok) return res.status(r.status).json({success:false,error:getUpstreamErrorMessage(data,text,r.status)});
    const tid = imageTaskId(data);
    if (!tid) return res.status(500).json({success:false,error:"No task_id"});
    rememberTaskKey(tid, settings.zhenzhenApiKey, {model:finalModel});
    return res.json({success:true,data:{taskId:tid,raw:data,model:finalModel}});
  } catch(e) { console.error("video/fal/submit error:",e); res.status(500).json({success:false,error:e.message}); }
});

// POST /api/proxy/video/fal/query
router.post("/video/fal/query", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  try {
    const {taskId, requestId} = req.body||{};
    if (!taskId) return res.status(400).json({success:false,error:"taskId required"});
    const taskMeta = recallTaskMeta(taskId);
    const apiKey = taskMeta?.apiKey||settings.zhenzhenApiKey;
    const r = await fetch(bu.zhenzhen+"/v1/videos/tasks/"+taskId, {headers:{"Authorization":"Bearer "+apiKey}});
    const data = await r.json();
    if (!r.ok) return res.status(r.status).json({success:false,error:data?.error?.message});
    const status = normalizeVideoTaskStatus(imageStatus(data));
    if (status==="succeeded") {
      const videoUrl = getFalVideoUrl(data);
      if (videoUrl) {
        if (taskMeta?.completedUrl) return res.json({success:true,data:{status:"succeeded",url:taskMeta.completedUrl,raw:data}});
        const local = await saveRemoteVideo(videoUrl);
        rememberCompletedVideoUrl(taskId, local);
        return res.json({success:true,data:{status:"succeeded",url:local,raw:data}});
      }
    }
    return res.json({success:true,data:{status,raw:data}});
  } catch(e) { console.error("video/fal/query error:",e); res.status(500).json({success:false,error:e.message}); }
});

// POST /api/proxy/video/submit
router.post("/video/submit", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  try {
    const {model, apiModel, prompt, aspect_ratio, duration, images, inputVideoUrl, inputVideoDuration, mode} = req.body||{};
    if (!ensureKey(settings, res, apiModel||model||"","Video")) return;
    if (!bu.zhenzhen) return res.status(400).json({success:false,error:"请在 API 设置中配置贞贞工坊 Base URL"});
    const finalModel = apiModel||model;
    if (!finalModel) return res.status(400).json({success:false,error:"model required"});
    const body = {model:finalModel};
    if (prompt) body.prompt = prompt;
    if (aspect_ratio) body.aspect_ratio = aspect_ratio;
    if (duration) body.duration = duration;
    if (inputVideoUrl) body.inputVideoUrl = inputVideoUrl;
    if (inputVideoDuration) body.inputVideoDuration = inputVideoDuration;
    if (mode) body.mode = mode;
    if (isVeoOmniModel(finalModel)) body.size = veoOmniSizeFromAspect(aspect_ratio||"16:9");
    const imageRefs = await prepareVideoImageRefs(Array.isArray(images) ? images.slice(0, 7) : []);
    if (imageRefs.length) body.images = imageRefs;
    const r = await fetch(bu.zhenzhen+"/v1/videos/generations?async=true", {
      method:"POST", headers:{"Authorization":"Bearer "+settings.zhenzhenApiKey,"Content-Type":"application/json"},
      body:JSON.stringify(body)
    });
    const text = await r.text();
    let data; try { data=JSON.parse(text); } catch { return res.status(500).json({success:false,error:"non-JSON: "+text.slice(0,200)}); }
    if (!r.ok) return res.status(r.status).json({success:false,error:getUpstreamErrorMessage(data,text,r.status)});
    const tid = imageTaskId(data);
    if (!tid) return res.status(500).json({success:false,error:"No task_id"});
    rememberTaskKey(tid, settings.zhenzhenApiKey, {model:finalModel});
    return res.json({success:true,data:{taskId:tid,raw:data,model:finalModel}});
  } catch(e) { console.error("video/submit error:",e); res.status(500).json({success:false,error:e.message}); }
});

// GET /api/proxy/video/query
router.get("/video/query", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  const taskId = req.query.taskId;
  if (!taskId) return res.status(400).json({success:false,error:"taskId required"});
  const taskMeta = recallTaskMeta(taskId);
  const apiKey = taskMeta?.apiKey||settings.zhenzhenApiKey;
  try {
    const r = await fetch(bu.zhenzhen+"/v1/videos/tasks/"+taskId, {headers:{"Authorization":"Bearer "+apiKey}});
    const data = await r.json();
    if (!r.ok) return res.status(r.status).json({success:false,error:data?.error?.message});
    const status = normalizeVideoTaskStatus(imageStatus(data));
    if (status==="succeeded") {
      const videoUrl = getFalVideoUrl(data);
      if (videoUrl) {
        if (taskMeta?.completedUrl) return res.json({success:true,data:{status:"SUCCESS",videoUrl:taskMeta.completedUrl,url:taskMeta.completedUrl,raw:data}});
        const local = await saveRemoteVideo(videoUrl);
        rememberCompletedVideoUrl(taskId, local);
        return res.json({success:true,data:{status:"SUCCESS",videoUrl:local,url:local,raw:data}});
      }
    }
    return res.json({success:true,data:{status:status==="failed"?"FAILURE":status==="processing"?"RUNNING":"PENDING",raw:data}});
  } catch(e) { console.error("video/query error:",e); res.status(500).json({success:false,error:e.message}); }
});

// ========== Seedance Routes ==========
router.post("/seedance/submit", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  try {
    const payload = await seedanceHydrateAudioRefsFromCanvas(req.body||{});
    const arkResult = await submitVolcengineSeedance(settings, payload);
    if (arkResult) return res.json({success:true,data:arkResult});
    const {
      model,
      apiModel,
      prompt,
      aspect_ratio,
      ratio,
      duration,
      resolution,
      images,
      firstFrame,
      lastFrame,
      refImages,
      videos,
      audios,
      generate_audio,
      return_last_frame,
      watermark,
      web_search,
      output_format,
      seed,
      omni_reference_task_type,
    } = payload;
    if (!ensureKey(settings, res, apiModel||model||"jimeng","Seedance")) return;
    const finalModel = apiModel||model||"doubao-seedance-1.0-pro";
    const body = {model:finalModel};
    if (prompt) body.prompt = prompt;
    if (aspect_ratio || ratio) body.aspect_ratio = aspect_ratio || ratio;
    if (duration) body.duration = duration;
    if (resolution) body.resolution = resolution;
    if (generate_audio != null) body.generate_audio = generate_audio !== false;
    if (return_last_frame != null) body.return_last_frame = return_last_frame === true;
    if (watermark != null) body.watermark = watermark === true;
    if (web_search === true) body.web_search = true;
    if (["mp4", "mov"].includes(String(output_format || "").toLowerCase())) body.output_format = String(output_format).toLowerCase();
    if (seed != null && Number(seed) !== -1) body.seed = Number(seed);
    if (["auto", "edit", "extend"].includes(String(omni_reference_task_type || "").toLowerCase())) {
      body.omni_reference_task_type = String(omni_reference_task_type).toLowerCase();
    }
    const isSeedance25 = /^doubao-seedance-2-5-/i.test(String(finalModel));
    const imageRefs = await prepareVideoImageRefs([
      firstFrame,
      lastFrame,
      ...(Array.isArray(refImages) ? refImages : []),
      ...(Array.isArray(images) ? images : []),
    ].filter(Boolean).slice(0, isSeedance25 ? 30 : 9));
    if (imageRefs.length) body.image = imageRefs;
    if (Array.isArray(videos) && videos.length) {
      const videoRefs = videos.filter(Boolean).slice(0, isSeedance25 ? 10 : 3);
      if (videoRefs.length) {
        body.video = videoRefs;
        body.videos = videoRefs;
      }
    }
    if (Array.isArray(audios) && audios.length) {
      const audioRefs = [];
      const audioLimit = isSeedance25 ? 10 : 3;
      for (const audioRef of audios.filter(Boolean).slice(0, audioLimit)) {
        const value = String(audioRef);
        audioRefs.push(value.startsWith("/files/") ? await mediaRefToDataUrl(value, "audio/mpeg") : value);
      }
      if (audioRefs.length) {
        body.audio = audioRefs;
        body.audios = audioRefs;
        body.reference_audio = audioRefs;
        body.referenceAudios = audioRefs;
      }
    }
    console.log("[seedance/zhenzhen] submit refs image=%d video=%d audio=%d keys=%s", imageRefs.length, Array.isArray(body.video) ? body.video.length : 0, Array.isArray(body.audio) ? body.audio.length : 0, Object.keys(body).join(","));
    const r = await fetch(bu.zhenzhen+"/v1/videos/generations?async=true", {
      method:"POST", headers:{"Authorization":"Bearer "+settings.zhenzhenApiKey,"Content-Type":"application/json"},
      body:JSON.stringify(body)
    });
    const text = await r.text();
    let data; try { data=JSON.parse(text); } catch { return res.status(500).json({success:false,error:"non-JSON: "+text.slice(0,200)}); }
    if (!r.ok) return res.status(r.status).json({success:false,error:getUpstreamErrorMessage(data,text,r.status)});
    const tid = imageTaskId(data);
    if (!tid) return res.status(500).json({success:false,error:"No task_id"});
    rememberTaskKey(tid, settings.zhenzhenApiKey, {model:finalModel});
    return res.json({success:true,data:{taskId:tid,raw:data,model:finalModel}});
  } catch(e) { console.error("seedance/submit error:",e); res.status(500).json({success:false,error:e.message}); }
});

router.get("/seedance/query", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  const taskId = req.query.taskId;
  if (!taskId) return res.status(400).json({success:false,error:"taskId required"});
  let taskMeta = recallTaskMeta(taskId);
  try {
    if (!taskMeta && /^cgt-/i.test(String(taskId))) {
      const provider = configuredVolcengineSeedanceProvider(settings);
      if (provider) taskMeta = { apiKey: provider.apiKey, provider: "volcengine", baseUrl: provider.baseUrl };
    }
    if (taskMeta?.provider === "volcengine") {
      const data = await queryVolcengineSeedance(taskMeta, taskId);
      return res.json({success:true,data});
    }
    const apiKey = taskMeta?.apiKey||settings.zhenzhenApiKey;
    const r = await fetch(bu.zhenzhen+"/v1/videos/tasks/"+taskId, {headers:{"Authorization":"Bearer "+apiKey}});
    const data = await r.json();
    if (!r.ok) return res.status(r.status).json({success:false,error:data?.error?.message});
    const status = normalizeVideoTaskStatus(imageStatus(data));
    if (status==="succeeded") {
      const videoUrl = getFalVideoUrl(data);
      if (videoUrl) {
        if (taskMeta?.completedUrl) return res.json({success:true,data:{status:"succeeded",url:taskMeta.completedUrl,raw:data}});
        const local = await saveRemoteVideo(videoUrl);
        rememberCompletedVideoUrl(taskId, local);
        return res.json({success:true,data:{status:"succeeded",url:local,raw:data}});
      }
    }
    return res.json({success:true,data:{status,raw:data}});
  } catch(e) { console.error("seedance/query error:",e); res.status(500).json({success:false,error:e.message}); }
});

// ========== Audio Routes ==========
router.post("/audio/submit", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  try {
    const {model, apiModel, prompt, duration, lyrics, style, mv} = req.body||{};
    if (!ensureKey(settings, res, "suno","Suno")) return;
    const finalModel = apiModel||model||"suno-v4";
    const body = {model:finalModel};
    if (prompt) body.prompt = prompt;
    if (duration) body.duration = duration;
    if (lyrics) body.lyrics = lyrics;
    if (style) body.style = style;
    if (mv) body.mv = mv;
    const r = await fetch(bu.zhenzhen+"/v1/audio/generations?async=true", {
      method:"POST", headers:{"Authorization":"Bearer "+settings.zhenzhenApiKey,"Content-Type":"application/json"},
      body:JSON.stringify(body)
    });
    const text = await r.text();
    let data; try { data=JSON.parse(text); } catch { return res.status(500).json({success:false,error:"non-JSON: "+text.slice(0,200)}); }
    if (!r.ok) return res.status(r.status).json({success:false,error:getUpstreamErrorMessage(data,text,r.status)});
    const tid = imageTaskId(data)||data?.task_id;
    if (!tid) return res.status(500).json({success:false,error:"No task_id"});
    rememberTaskKey(tid, settings.zhenzhenApiKey, {model:finalModel});
    return res.json({success:true,data:{taskId:tid,raw:data,model:finalModel}});
  } catch(e) { console.error("audio/submit error:",e); res.status(500).json({success:false,error:e.message}); }
});

router.get("/audio/query", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  const taskId = req.query.taskId;
  if (!taskId) return res.status(400).json({success:false,error:"taskId required"});
  const apiKey = recallTaskKey(taskId)||settings.zhenzhenApiKey;
  try {
    const r = await fetch(bu.zhenzhen+"/v1/audio/tasks/"+taskId, {headers:{"Authorization":"Bearer "+apiKey}});
    const data = await r.json();
    if (!r.ok) return res.status(r.status).json({success:false,error:data?.error?.message});
    const status = normalizeVideoTaskStatus(imageStatus(data));
    if (status==="succeeded") {
      const audioUrl = data?.audio_url||data?.url||data?.output||null;
      if (audioUrl) { const local = await saveRemoteAudio(audioUrl); return res.json({success:true,data:{status:"succeeded",url:local,raw:data}}); }
    }
    return res.json({success:true,data:{status,raw:data}});
  } catch(e) { console.error("audio/query error:",e); res.status(500).json({success:false,error:e.message}); }
});

router.post("/audio/upload", audioUpload.single("file"), async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  try {
    if (!ensureKey(settings, res, "suno","Suno")) return;
    if (!req.file) return res.status(400).json({success:false,error:"No file uploaded"});
    const fd = new FormData();
    fd.append("file", new Blob([req.file.buffer],{type:req.file.mimetype||"audio/mpeg"}), req.file.originalname||"audio.mp3");
    const r = await fetch(bu.zhenzhen+"/v1/audio/upload", {
      method:"POST", headers:{"Authorization":"Bearer "+settings.zhenzhenApiKey}, body:fd
    });
    const data = await r.json();
    if (!r.ok) return res.status(r.status).json({success:false,error:data?.error?.message});
    res.json({success:true,data});
  } catch(e) { console.error("audio/upload error:",e); res.status(500).json({success:false,error:e.message}); }
});

// ========== RunningHub Routes ==========
function pickRhApiKey(settings) { return settings?.rhApiKey||settings?.zhenzhenApiKey||""; }
function missingRhKeyError() { return "Missing RunningHub API Key"; }
async function readJsonSafe(r) {
  const text = await r.text();
  if (!text || !text.trim()) return {};
  try { return JSON.parse(text); }
  catch { return { message: text.slice(0, 500) }; }
}
function rhTaskId(data) { return data?.taskId||data?.task_id||data?.id||data?.data?.taskId||data?.data?.task_id||data?.data?.id||""; }
function rhFileName(data) { return data?.fileName||data?.filename||data?.data?.fileName||data?.data?.filename||data?.name||data?.data?.name||""; }
function rhStatus(data) {
  const code = data?.code ?? data?.data?.code;
  if (code === 0) return "SUCCESS";
  if (code === 804) return "RUNNING";
  if (code === 813) return "QUEUED";
  if (code === 805) return "FAILED";
  return String(data?.status||data?.state||data?.data?.status||"").toUpperCase();
}
function rhOutputUrls(data) {
  const list = Array.isArray(data?.data) ? data.data : Array.isArray(data?.outputs) ? data.outputs : Array.isArray(data?.data?.outputs) ? data.data.outputs : [];
  return list.map((item) => typeof item === "string" ? item : item?.fileUrl||item?.file_url||item?.url||item?.imageUrl).filter(Boolean);
}
function rhErrorMessage(data, fallback) {
  return data?.message||data?.msg||data?.error||data?.data?.message||data?.data?.msg||fallback;
}

router.post("/runninghub/submit", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  try {
    const apiKey = pickRhApiKey(settings);
    if (!apiKey) return res.status(400).json({success:false,error:missingRhKeyError()});
    const {webappId, inputs, webhook, model, nodeInfoList, customNodeInfoList, instanceType} = req.body||{};
    if (!webappId) return res.status(400).json({success:false,error:"webappId required"});
    const body = {apiKey, webappId, taskType:"ASYNC"};
    if (inputs) body.inputs = inputs;
    if (nodeInfoList) body.nodeInfoList = nodeInfoList;
    if (!body.nodeInfoList && customNodeInfoList) body.nodeInfoList = customNodeInfoList;
    if (instanceType) body.instanceType = instanceType;
    if (webhook) body.webhookUrl = webhook;
    if (model) body.model = model;
    const r = await fetch(bu.rh+"/task/openapi/ai-app/run", {
      method:"POST", headers:{"Host":"www.runninghub.cn","Content-Type":"application/json"},
      body:JSON.stringify(body)
    });
    const data = await readJsonSafe(r);
    if (!r.ok) return res.status(r.status).json({success:false,error:rhErrorMessage(data, "RunningHub HTTP "+r.status),raw:data});
    const tid = rhTaskId(data);
    if (!tid) return res.status(502).json({success:false,error:rhErrorMessage(data, "RunningHub submit did not return taskId"),raw:data});
    if (tid) rememberTaskKey(tid, apiKey, {provider:"runninghub"});
    return res.json({success:true,data:{...data,taskId:tid}});
  } catch(e) { console.error("runninghub/submit error:",e); res.status(500).json({success:false,error:e.message}); }
});

router.get("/runninghub/query", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  const taskId = req.query.taskId;
  if (!taskId) return res.status(400).json({success:false,error:"taskId required"});
  const apiKey = recallTaskKey(taskId)||pickRhApiKey(settings);
  try {
    const r = await fetch(bu.rh+"/task/openapi/outputs", {
      method:"POST", headers:{"Host":"www.runninghub.cn","Content-Type":"application/json"},
      body:JSON.stringify({apiKey, taskId})
    });
    const data = await readJsonSafe(r);
    if (!r.ok) return res.status(r.status).json({success:false,error:rhErrorMessage(data, "RunningHub HTTP "+r.status),raw:data});
    const status = rhStatus(data);
    const urls = rhOutputUrls(data);
    return res.json({success:true,data:{...data,status,urls,imageUrls:urls}});
  } catch(e) { console.error("runninghub/query error:",e); res.status(500).json({success:false,error:e.message}); }
});

router.post("/runninghub/upload-asset", express.json({limit:"50mb"}), async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  try {
    const apiKey = pickRhApiKey(settings);
    if (!apiKey) return res.status(400).json({success:false,error:missingRhKeyError()});
    const {webappId, file, url} = req.body||{};
    const part = file ? await mediaRefToFilePart(file, "image/png") : (url ? await mediaRefToFilePart(url, "image/png") : null);
    if (!part) return res.status(400).json({success:false,error:"file/url required"});
    const fd = new FormData();
    fd.append("apiKey", apiKey);
    fd.append("fileType", "input");
    fd.append("file", new Blob([part.buf], { type: part.mime }), part.filename);
    const r = await fetch(bu.rh+"/task/openapi/upload", {
      method:"POST", headers:{"Host":"www.runninghub.cn"},
      body:fd
    });
    const data = await readJsonSafe(r);
    if (!r.ok) return res.status(r.status).json({success:false,error:rhErrorMessage(data, "RunningHub HTTP "+r.status),raw:data});
    const fileName = rhFileName(data);
    if (!fileName) return res.status(502).json({success:false,error:rhErrorMessage(data, "RunningHub upload did not return fileName"),raw:data});
    return res.json({success:true,data:{...data,fileName,fileType:data?.fileType||data?.type||"image"}});
  } catch(e) { console.error("runninghub/upload-asset error:",e); res.status(500).json({success:false,error:e.message}); }
});

router.get("/runninghub/app-info", async function(req, res) {
  const settings = await loadRawSettings(); const bu = withBaseUrls(settings);
  const webappId = req.query.webappId;
  if (!webappId) return res.status(400).json({success:false,error:"webappId required"});
  const apiKey = pickRhApiKey(settings);
  try {
    const r = await fetch(bu.rh+"/api/runninghub/app-info?webappId="+encodeURIComponent(webappId), {
      headers:{"Authorization":"Bearer "+apiKey}
    });
    const data = await readJsonSafe(r);
    if (!r.ok) return res.status(r.status).json({success:false,error:rhErrorMessage(data, "RunningHub HTTP "+r.status),raw:data});
    if (data?.code && data.code !== 0) return res.status(502).json({success:false,error:rhErrorMessage(data, "RunningHub app-info failed"),raw:data});
    return res.json({success:true,data});
  } catch(e) { console.error("runninghub/app-info error:",e); res.status(500).json({success:false,error:e.message}); }
});

module.exports = router;
