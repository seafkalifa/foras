#!/usr/bin/env node
/**
 * فرص — فحص الـfeed.
 *
 * بيقرا feed.json (من ملف أو من الرابط الحقيقي) ويتأكد من:
 *   1. الحقول المطلوبة موجودة لكل نوع (كورس/تدريب/منحة/وظيفة/إيفنت).
 *   2. التواريخ كلها YYYY-MM-DD وصالحة، و«آخر تحقق» مش في المستقبل.
 *   3. مفيش فرصة خلص ميعادها ولسه منشورة.
 *   4. كل رابط بيرد. 404 = خطأ. 403/429 = «مش قادرين نتأكد» (تحذير، مش خطأ).
 *
 * بيخرج تقرير ماركداون على stdout + ملف summary لو موجود GITHUB_STEP_SUMMARY،
 * وبيرجع كود 1 لو فيه خطأ واحد على الأقل. مفيش «نجاح صامت».
 */
import fs from "node:fs";
import path from "node:path";

const FEED_URL = process.env.FEED_URL || "https://seafkalifa.github.io/opportunities/feed.json";
const FEED_FILE = process.env.FEED_FILE || "";
const CHECK_URLS = process.env.CHECK_URLS !== "0";
const STALE_DAYS = Number(process.env.STALE_DAYS || 14);
const MAX_AGE_HOURS = Number(process.env.MAX_AGE_HOURS || 48);
const CONCURRENCY = Number(process.env.URL_CONCURRENCY || 6);
const IGNORE_FILE = process.env.LINK_IGNORE || new URL("../link-check-ignore.json", import.meta.url).pathname;

let IGNORE_HOSTS = new Map();
try {
  const j = JSON.parse(fs.readFileSync(IGNORE_FILE, "utf8"));
  for (const h of j.hosts || []) IGNORE_HOSTS.set(h.host, h.reason || "");
} catch (e) { /* الملف اختياري */ }
const hostOf = (u) => { try { return new URL(u).host.replace(/^www\./, ""); } catch { return ""; } };
const ignored = (u) => { const h = hostOf(u); return IGNORE_HOSTS.has(h) ? IGNORE_HOSTS.get(h) : null; };

const errors = [];
const warnings = [];
const err = (where, msg) => errors.push({ where, msg });
const warn = (where, msg) => warnings.push({ where, msg });

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = ["كورس", "تدريب", "منحة", "وظيفة", "سفر"];

function todayCairo() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}
function isRealDate(s) {
  if (!ISO_DATE.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  if (isNaN(d)) return false;
  return d.toISOString().slice(0, 10) === s;
}
function isHttpUrl(u) {
  try { const p = new URL(u); return p.protocol === "http:" || p.protocol === "https:"; }
  catch { return false; }
}

async function loadFeed() {
  if (FEED_FILE) {
    return { raw: JSON.parse(fs.readFileSync(FEED_FILE, "utf8")), source: FEED_FILE };
  }
  const res = await fetch(FEED_URL, { headers: { Accept: "application/json", "Cache-Control": "no-cache" } });
  if (!res.ok) throw new Error(`feed fetch failed: HTTP ${res.status} ${FEED_URL}`);
  return { raw: await res.json(), source: FEED_URL };
}

function checkItem(it, i, today) {
  const w = `items[${i}] «${it.title || "?"}»`;
  for (const f of ["title", "kind", "url", "tracks", "added", "summary"]) {
    if (it[f] === undefined || it[f] === null || it[f] === "" || (Array.isArray(it[f]) && !it[f].length))
      err(w, `حقل مطلوب فاضي أو ناقص: ${f}`);
  }
  if (it.kind && !KINDS.includes(it.kind)) err(w, `نوع غير معروف: ${it.kind}`);
  if (it.kind === "وظيفة" && !it.level) err(w, "وظيفة من غير level");
  if (it.level && !["للطلبة", "حديث تخرج", "خبرة"].includes(it.level))
    warn(w, `level بقيمة غير متوقعة: ${it.level}`);
  if (it.url && !isHttpUrl(it.url)) err(w, `رابط مش صالح: ${it.url}`);
  if (it.added && !isRealDate(it.added)) err(w, `added مش تاريخ صالح: ${it.added}`);
  if (it.deadline_iso !== null && it.deadline_iso !== undefined && it.deadline_iso !== "") {
    if (!isRealDate(it.deadline_iso)) err(w, `deadline_iso مش تاريخ صالح: ${it.deadline_iso}`);
    else if (it.deadline_iso < today) err(w, `ميعادها خلص (${it.deadline_iso}) ولسه منشورة`);
  }
  if (it.checked !== undefined) {
    if (!isRealDate(it.checked)) err(w, `checked مش تاريخ صالح: ${it.checked}`);
    else if (it.checked > today) err(w, `checked في المستقبل: ${it.checked}`);
    else {
      const age = (Date.parse(today) - Date.parse(it.checked)) / 86400000;
      if (age > STALE_DAYS) warn(w, `آخر تحقق بقاله ${age} يوم (${it.checked})`);
    }
  }
  if (it.costKind && !["free", "paid", "unknown"].includes(it.costKind))
    err(w, `costKind غير معروف: ${it.costKind}`);
  if (!Array.isArray(it.tracks) && it.tracks !== undefined) err(w, "tracks لازم تكون array");
}

function checkEvent(ev, i, today) {
  const w = `events[${i}] «${ev.title || "?"}»`;
  for (const f of ["title", "date", "url", "city", "tracks", "added"]) {
    if (ev[f] === undefined || ev[f] === null || ev[f] === "" || (Array.isArray(ev[f]) && !ev[f].length))
      err(w, `حقل مطلوب فاضي أو ناقص: ${f}`);
  }
  if (ev.date && !isRealDate(ev.date)) err(w, `date مش تاريخ صالح: ${ev.date}`);
  else if (ev.date && ev.date < today) err(w, `إيفنت فات (${ev.date}) ولسه في الـfeed`);
  if (ev.url && !isHttpUrl(ev.url)) err(w, `رابط مش صالح: ${ev.url}`);
  if (ev.applyUrl && !isHttpUrl(ev.applyUrl)) err(w, `applyUrl مش صالح: ${ev.applyUrl}`);
  if (ev.added && !isRealDate(ev.added)) err(w, `added مش تاريخ صالح: ${ev.added}`);
  if (ev.deadline_iso && !isRealDate(ev.deadline_iso)) err(w, `deadline_iso مش تاريخ صالح: ${ev.deadline_iso}`);
  if (ev.checked !== undefined) {
    if (!isRealDate(ev.checked)) err(w, `checked مش تاريخ صالح: ${ev.checked}`);
    else if (ev.checked > today) err(w, `checked في المستقبل: ${ev.checked}`);
  }
}

const BROWSER_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

async function once(url, headers) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch(url, { method: "GET", redirect: "follow", headers, signal: ctrl.signal });
    return { status: r.status, ok: r.ok };
  } catch (e) {
    return { error: e.name === "AbortError" ? "timeout" : String(e.message || e) };
  } finally {
    clearTimeout(t);
  }
}

// 404 من سيرفر بيفلتر البوتات مش دليل إن الرابط ميت: Siemens بترد 404 لطلبات
// فيها Range header وترد 200 عادي في المتصفح. عشان كده بنعيد المحاولة بهيدرز
// متصفح حقيقي قبل ما نعلن إن الرابط ميت.
async function probeUrl(url) {
  const attempts = [
    { "User-Agent": BROWSER_UA, Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8", "Accept-Language": "ar,en;q=0.8" },
    { "User-Agent": "foras-health/1.0 (+link check)", Range: "bytes=0-1023" },
  ];
  let last = {};
  for (const h of attempts) {
    const r = await once(url, h);
    last = r;
    if (r.error) continue;
    if (r.ok) return { state: "ok", status: r.status };
    if (r.status === 404 || r.status === 410) continue; // جرّب تاني بهيدرز تانية
    if ([401, 403, 405, 418, 429, 451, 999].includes(r.status)) return { state: "blocked", status: r.status };
    if (r.status >= 500) return { state: "unreachable", detail: `HTTP ${r.status}` };
    return { state: "dead", status: r.status };
  }
  if (last.error) return { state: "unreachable", detail: last.error };
  return { state: "dead", status: last.status };
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let idx = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

function md(summary) {
  const L = [];
  L.push("## فحص فرص");
  L.push("");
  L.push(`المصدر: \`${summary.source}\``);
  L.push(`آخر تحديث للـfeed: \`${summary.updated || "?"}\``);
  L.push(`العدد: ${summary.items} فرصة، ${summary.events} إيفنت`);
  L.push("");
  L.push(summary.errors.length ? `### ❌ ${summary.errors.length} خطأ` : "### ✅ مفيش أخطاء");
  for (const e of summary.errors) L.push(`- **${e.where}** — ${e.msg}`);
  if (summary.warnings.length) {
    L.push("");
    L.push(`### ⚠️ ${summary.warnings.length} تحذير`);
    for (const e of summary.warnings) L.push(`- ${e.where} — ${e.msg}`);
  }
  if (summary.links) {
    L.push("");
    L.push("### الروابط");
    L.push(`- شغالة: ${summary.links.ok}`);
    L.push(`- ميتة (404/410): ${summary.links.dead}`);
    L.push(`- مش قادرين نتأكد (403/429): ${summary.links.blocked}`);
    L.push(`- مش راضية ترد: ${summary.links.unreachable}`);
  }
  return L.join("\n");
}

(async () => {
  let raw, source;
  try { ({ raw, source } = await loadFeed()); }
  catch (e) { console.error(`❌ ${e.message}`); process.exit(1); }

  const today = todayCairo();
  if (!raw || typeof raw !== "object") err("feed", "الملف مش object");
  const items = Array.isArray(raw?.items) ? raw.items : (err("feed", "items مش array"), []);
  const events = Array.isArray(raw?.events) ? raw.events : (err("feed", "events مش array"), []);

  if (!raw?.updated) err("feed", "updated ناقص");
  else {
    const ageH = (Date.now() - Date.parse(raw.updated)) / 3600000;
    if (isNaN(ageH)) err("feed", `updated مش تاريخ صالح: ${raw.updated}`);
    else if (ageH > MAX_AGE_HOURS) err("feed", `الـfeed بقاله ${ageH.toFixed(1)} ساعة من غير تحديث (الحد ${MAX_AGE_HOURS})`);
  }
  if (!items.length) err("feed", "مفيش فرص خالص");

  items.forEach((it, i) => checkItem(it || {}, i, today));
  events.forEach((ev, i) => checkEvent(ev || {}, i, today));

  // روابط مكررة أو عناوين مكررة = غالبًا إدخال بالغلط
  const seenUrl = new Map();
  for (const it of items) {
    if (!it?.url) continue;
    if (seenUrl.has(it.url)) warn(`«${it.title}»`, `نفس رابط «${seenUrl.get(it.url)}»`);
    else seenUrl.set(it.url, it.title);
  }

  let links = null;
  if (CHECK_URLS) {
    const urls = [...new Set([...items, ...events].flatMap(x => [x?.url, x?.applyUrl]).filter(u => u && isHttpUrl(u)))];
    const res = await pool(urls, CONCURRENCY, probeUrl);
    links = { ok: 0, dead: 0, blocked: 0, unreachable: 0 };
    urls.forEach((u, i) => {
      const r = res[i];
      links[r.state]++;
      const where = `الرابط ${u}`;
      const why = ignored(u);
      if (r.state === "dead" && why) warn(where, `رد ${r.status} — الموقع ده بيرفض مراكز البيانات (${why})، اتأكد بإيدك في المتصفح`);
      else if (r.state === "dead") err(where, `ميت (HTTP ${r.status})`);
      else if (r.state === "unreachable") warn(where, `مش راضي يرد (${r.detail})`);
      else if (r.state === "blocked") warn(where, `بيرفض البوت (HTTP ${r.status}) — اتأكد بإيدك`);
    });
  }

  const summary = { source, updated: raw?.updated, items: items.length, events: events.length, errors, warnings, links };
  const report = md(summary);
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n");
  if (process.env.REPORT_OUT) fs.writeFileSync(process.env.REPORT_OUT, JSON.stringify(summary, null, 2));
  process.exit(errors.length ? 1 : 0);
})();
