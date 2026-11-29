// 台中市府系統（Umbraco）的網站：從首頁找「活動」相關的頁面編號，試匯出介面有沒有活動（有活動起訖日）。
// 找到的寫進 scraper/umbraco-lists.json（給 taichungSites 來源用）。
// 用法：node tools/discover-umbraco.js
import { readFile, writeFile } from 'node:fs/promises';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
const get = async (u) => {
  try {
    const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
    return r.ok ? await r.text() : null;
  } catch { return null; }
};
const ymd = (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10).replace(/-/g, '/');

const sites = JSON.parse(await readFile('public/sites.json', 'utf8')).sites.filter((s) => /taichung\.gov\.tw/.test(s.url));
const origins = new Map();
for (const s of sites) { const o = new URL(s.url).origin; if (!origins.has(o)) origins.set(o, s); }
// 市府本身已經有專門來源
origins.delete('https://www.taichung.gov.tw');

const found = [];
await Promise.all([...origins].map(async ([origin, s]) => {
  const home = await get(origin + '/');
  if (!home) return;
  const ids = new Set();
  for (const m of home.matchAll(/<a[^>]+href="(?:https?:\/\/[^"/]+)?\/(?:[\d/]+\/)?(\d{4,8})\/(?:Lpsimplelist|calendarList|Nodelist)?"[^>]*>([\s\S]{0,60}?)<\/a>/gi)) {
    const text = m[2].replace(/<[^>]+>/g, '').trim();
    if (/活動|行事曆|藝文|講座|課程|展覽|演出/.test(text) && !/相簿|花絮|成果|補助/.test(text)) ids.add(m[1]);
  }
  for (const id of [...ids].slice(0, 6)) {
    const json = await get(`${origin}/umbraco/Export/ExportDataApi/GetData?contentId=${id}&startDate=${ymd(Date.now())}&endDate=${ymd(Date.now() + 180 * 86400000)}&rows=500&dateAlias=activitycloseOnly`);
    if (!json) continue;
    let j;
    try { j = JSON.parse(json); } catch { continue; }
    const kids = (j.Children ?? []).filter((c) => (c.Properties ?? []).some((p) => p.alias === 'activitystart' && p.value));
    if (!kids.length) continue;
    found.push({ site: s.name, url: origin, contentId: Number(id), node: j.Name, count: kids.length });
    console.log(`✓ ${s.name}｜${j.Name}｜${kids.length} 筆｜${origin} ${id}`);
  }
}));
await writeFile('scraper/umbraco-lists.json', JSON.stringify(found, null, 1));
console.log(`\n找到 ${found.length} 個活動頁`);
