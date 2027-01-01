#!/usr/bin/env node
/**
 * فرص — فحص الموقع الحقيقي في متصفح حقيقي.
 *
 * بيحمّل الصفحة المنشورة، بيقرا feed.json بنفسه، وبعدين بيدوس على الفلاتر
 * والتابات زي المستخدم بالظبط، ويقارن اللي ظاهر باللي المفروض يظهر.
 *
 * السبب: في ١ يناير ٢٠٢٧ حقلين اتسقطوا من normalize() والفلاتر بقت ميتة
 * والموقع شكله سليم. أي فحص بيقرا الـJSON بس مش هيشوف ده. الفحص ده بيدوس.
 *
 * متغيرات: SITE_URL (مطلوب)، FEED_URL، CHROME_PATH، SHOTS_DIR
 */
import fs from "node:fs";
import { chromium } from "playwright-core";

const SITE = process.env.SITE_URL || "https://seafkalifa.github.io/foras/";
const FEED = process.env.FEED_URL || "https://seafkalifa.github.io/opportunities/feed.json";
const SHOTS = process.env.SHOTS_DIR || "";

const errors = [];
const warnings = [];
const err = (m) => errors.push(m);
const warn = (m) => warnings.push(m);

const AR = "٠١٢٣٤٥٦٧٨٩";
const toLatin = (s) => String(s).replace(/[٠-٩]/g, (d) => String(AR.indexOf(d)));
const numIn = (s) => {
  const m = toLatin(s).match(/\d+/);
  return m ? Number(m[0]) : null;
};

function todayCairo() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

const feed = await (await fetch(FEED, { headers: { "Cache-Control": "no-cache" } })).json();
const today = todayCairo();
const isOpen = (x) => !x.deadline_iso || String(x.deadline_iso) >= today;
const openItems = (feed.items || []).filter(isOpen);
const remoteItems = openItems.filter((i) => i.remote === true);
const upcomingEvents = (feed.events || []).filter((e) => !e.date || e.date >= today);
const remoteEvents = upcomingEvents.filter((e) => e.remote === true);

const launchOpts = { headless: true, args: ["--no-sandbox"] };
if (process.env.CHROME_PATH) launchOpts.executablePath = process.env.CHROME_PATH;
let browser;
try {
  browser = await chromium.launch(launchOpts);
} catch (e) {
  // في الـCI بنستخدم كروميوم بلاي رايت المنزّل
  browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
}

const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, locale: "ar-EG", timezoneId: "Africa/Cairo" });
// بنختار «كل التخصصات» قبل أي حاجة، عشان الفحص يشوف الـfeed كله مش تخصص واحد.
await ctx.addInitScript(() => {
  try { localStorage.setItem("foras.track.v1", "all"); localStorage.removeItem("foras.subtrack.v1"); } catch (e) {}
});
const page = await ctx.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));
page.on("console", (m) => {
  const t = m.text();
  if (m.type() !== "error") return;
  if (/sw\.js|service.?worker|favicon/i.test(t)) return; // ضوضاء مش بتخص الصفحة
  pageErrors.push("console: " + t);
});

let shotIdx = 0;
async function shot(name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${String(++shotIdx).padStart(2, "0")}-${name}.png`, fullPage: false });
}

try {
  await page.goto(SITE, { waitUntil: "domcontentloaded", timeout: 45000 });
  // أول زيارة ممكن تفتح شاشة اختيار التخصص
  await page.waitForSelector("#list .card, #list .empty", { timeout: 30000 });
  await page.waitForTimeout(1200);

  const cards = () => page.locator("#list .card");
  const resCount = async () => (await page.locator("#res-count").innerText().catch(() => "")) || "";

  // 1) العدد اللي فوق لازم يساوي عدد الكروت الظاهرة
  let n = await cards().count();
  let label = await resCount();
  if (n === 0) err(`الصفحة فتحت بـ0 كارت (الـfeed فيه ${openItems.length} فرصة مفتوحة)`);
  else if (numIn(label) !== null && numIn(label) !== n) err(`«${label}» مش مطابق لعدد الكروت (${n})`);

  // 2) لو الـfeed فيه عن بعد، لازم زرار «عن بعد» يرجّع نفس العدد بالظبط
  const remoteChip = page.locator("#chip-remote");
  if (await remoteChip.count() === 0) {
    err("زرار «عن بعد» مش موجود في الصفحة");
  } else if (remoteItems.length > 0) {
    await remoteChip.click();
    await page.waitForTimeout(700);
    const rn = await cards().count();
    const rl = await resCount();
    await shot("remote");
    if (rn === 0) err(`«عن بعد» رجّع 0 نتيجة والـfeed فيه ${remoteItems.length} فرصة عن بعد — الفلتر ميت`);
    else if (rn !== remoteItems.length) err(`«عن بعد» رجّع ${rn} والـfeed فيه ${remoteItems.length}`);
    if (numIn(rl) !== null && numIn(rl) !== rn) err(`عدد «${rl}» مش مطابق لكروت «عن بعد» (${rn})`);
    await remoteChip.click();
    await page.waitForTimeout(500);
  }

  // 3) شيبس الأنواع: كل نوع في الـfeed لازم يظهر، والدوس عليه يفلتر
  const kindChips = page.locator("#kind-chips .kchip[data-kind]");
  const kindsInFeed = [...new Set(openItems.map((i) => i.kind).filter(Boolean))];
  const kindsInDom = (await kindChips.allInnerTexts()).map((s) => s.trim());
  for (const k of kindsInFeed) {
    if (!kindsInDom.includes(k)) err(`نوع «${k}» موجود في الـfeed ومش موجود في الشيبس`);
  }
  for (const k of kindsInFeed.slice(0, 4)) {
    const chip = page.locator(`#kind-chips .kchip[data-kind="${k}"]`);
    await chip.click();
    await page.waitForTimeout(500);
    const kn = await cards().count();
    const expect = openItems.filter((i) => i.kind === k).length;
    if (kn === 0) err(`فلتر النوع «${k}» رجّع 0 والـfeed فيه ${expect}`);
    else if (kn > expect) err(`فلتر «${k}» رجّع ${kn} أكتر من ${expect} في الـfeed`);
    await page.locator('#kind-chips .kchip[data-kind=""]').click();
    await page.waitForTimeout(300);
  }

  // 4) تاب الإيفنتات
  await page.locator('.tab[data-tab="events"]').click();
  await page.waitForTimeout(900);
  const evCards = await cards().count();
  await shot("events");
  if (upcomingEvents.length > 0 && evCards === 0) err(`تاب الإيفنتات فاضي والـfeed فيه ${upcomingEvents.length} إيفنت قادم`);
  else if (evCards > upcomingEvents.length) err(`تاب الإيفنتات عرض ${evCards} والـfeed فيه ${upcomingEvents.length}`);
  // ملاحظة: فلتر «عن بعد» مش ظاهر في تاب الإيفنتات أصلاً (شريط الفلاتر بيتشال)،
  // فبنفحص إن الإيفنتات اللي عن بعد ظاهرة ضمن القايمة.
  if (remoteEvents.length > 0 && evCards > 0) {
    const titles = await page.locator("#list .card h3").allInnerTexts();
    const shown = remoteEvents.filter((e) => titles.some((t) => t.replace(/\s*جديد\s*$/, "").trim() === String(e.title).trim())).length;
    if (shown === 0) err(`مفيش ولا إيفنت «عن بعد» ظاهر رغم إن الـfeed فيه ${remoteEvents.length}`);
  }
  await page.locator('.tab[data-tab="opps"]').click();
  await page.waitForTimeout(600);

  // 5) شارة «جديد» مش أكتر من ٣
  const newBadges = await page.locator("#list .badge-new").count();
  if (newBadges > 3) err(`شارة «جديد» ظاهرة ${newBadges} مرة (المفروض ٣ كحد أقصى)`);

  // 6) لينك المشاركة بيفتح الفرصة نفسها
  const firstCard = cards().first();
  const firstTitle = (await firstCard.locator("h3").innerText()).replace(/\s*جديد\s*$/, "").trim();
  await firstCard.click();
  await page.waitForTimeout(700);
  const sheetOpen = await page.locator("#sheet-wrap.open").count();
  if (!sheetOpen) err("الدوس على كارت مش بيفتح شيت التفاصيل");
  const sheetTitle = (await page.locator("#sheet h2").innerText().catch(() => "")).trim();
  if (sheetOpen && sheetTitle !== firstTitle) err(`الشيت فتح بعنوان مختلف: «${sheetTitle}» بدل «${firstTitle}»`);
  const hasPrimary = await page.locator("#sheet .btn.primary").count();
  if (!hasPrimary) warn("شيت التفاصيل مفيش فيه زرار أساسي (افتح الفرصة)");
  await shot("sheet");
  const shareHref = await page.evaluate(() => location.hash);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);

  // 7) نفس اللينك لما يفتح من جديد لازم يفتح نفس الفرصة (ده اللي كان مكسور)
  if (shareHref && shareHref.length > 1) {
    await page.goto(SITE.replace(/\/?$/, "/") + shareHref, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#list .card", { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const reopened = (await page.locator("#sheet h2").innerText().catch(() => "")).trim();
    if (!reopened) err(`لينك المشاركة ${shareHref} مش بيفتح الشيت`);
    else if (reopened !== firstTitle) err(`لينك المشاركة فتح «${reopened}» بدل «${firstTitle}»`);
  }

  // 8) أخطاء جافاسكريبت في الصفحة
  if (pageErrors.length) err("أخطاء في الكونسول: " + pageErrors.slice(0, 3).join(" | "));
} catch (e) {
  err(`الفحص نفسه وقع: ${e.message}`);
} finally {
  await browser.close();
}

const L = [];
L.push("## فحص الموقع");
L.push("");
L.push(`الموقع: ${SITE}`);
L.push(`الـfeed: ${openItems.length} فرصة مفتوحة (${remoteItems.length} عن بعد)، ${upcomingEvents.length} إيفنت قادم`);
L.push("");
L.push(errors.length ? `### ❌ ${errors.length} خطأ` : "### ✅ الموقع سليم");
for (const e of errors) L.push(`- ${e}`);
if (warnings.length) { L.push(""); L.push(`### ⚠️ ${warnings.length} تحذير`); for (const w of warnings) L.push(`- ${w}`); }
const report = L.join("\n");
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n");
process.exit(errors.length ? 1 : 0);
