#!/usr/bin/env node
/**
 * بيضيف حقل «آخر تحقق» (checked) لكل فرصة وإيفنت في feed.json.
 *
 * القيمة = تاريخ آخر مرة اتأكدنا فيها إن المصدر لسه فيه الفرصة.
 * مين بيحدّثها: (أ) الزاحف لما يقرا صفحة المصدر ويلاقي الفرصة موجودة،
 *              (ب) إنت بإيدك لما تفتح الرابط وتتأكد.
 * الفحص الدوري بينبّه لو الحقل بقاله أكتر من ١٤ يوم.
 *
 * التشغيل:
 *   node add-checked.mjs feed.json             # يكتب feed.checked.json
 *   node add-checked.mjs feed.json --in-place  # يعدّل الملف نفسه
 *   CHECKED_DATE=2027-01-01 ...                # تاريخ مختلف
 */
import fs from "node:fs";

const file = process.argv[2];
const inPlace = process.argv.includes("--in-place");
if (!file) { console.error("usage: node add-checked.mjs <feed.json> [--in-place]"); process.exit(2); }

const today = process.env.CHECKED_DATE || new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());

const feed = JSON.parse(fs.readFileSync(file, "utf8"));
let added = 0, kept = 0;
for (const key of ["items", "events"]) {
  for (const x of feed[key] || []) {
    if (x.checked) { kept++; continue; }
    x.checked = x.added || today;
    added++;
  }
}
feed.checked_at = today;
const out = inPlace ? file : file.replace(/\.json$/, "") + ".checked.json";
fs.writeFileSync(out, JSON.stringify(feed, null, 1) + "\n");
console.log(`${out}: ${added} اتضاف لهم checked، ${kept} كان عندهم بالفعل، checked_at=${today}`);
