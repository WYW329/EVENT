// 幫沒有 RSS 的網站找「最新消息／活動」列表頁：首頁和首頁上的消息、活動連結都試，
// 用 pagewatch 的規則挑活動標題、抽幾則內頁看能不能找到日期，能用的寫進 tools/lists-found.json，
// 再寫成 scraper/page-lists.json（縣市、行政區也一起決定）。
// 用法：node tools/discover-lists.js
import { readFile, writeFile } from 'node:fs/promises';
import { pickEventLinks, readDetail, PLATFORM_HOST_RE } from '../scraper/sources/pagewatch.js';
import { supportedCity, findDistrict, todayTaipei } from '../scraper/util.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
const get = async (u) => {
  try {
    const r = await fetch(u, { headers: { 'User-Agent': UA, 'Accept-Language': 'zh-TW' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
    return r.ok ? { url: r.url, text: (await r.text()).replace(/\u0000/g, '') } : null;
  } catch { return null; }
};
const LIST_RE = /最新消息|活動|藝文|展覽|展演|演出|節目|講座|課程|消息|公告|新聞|news|event|exhibition|program/i;
const REGION_CITY = { 桃園: '桃園市', 台北: '臺北市', 基隆: '基隆市', 新竹: '新竹市', 宜蘭: '宜蘭縣', 苗栗: '苗栗縣', 台中: '臺中市', 彰化: '彰化縣', 南投: '南投縣', 雲林: '雲林縣' };
const today = todayTaipei();

const sites = JSON.parse(await readFile('public/sites.json', 'utf8')).sites.filter((s) => !s.auto && s.region !== '全台');
const byUrl = new Map();
for (const s of sites) if (!byUrl.has(s.url) && !PLATFORM_HOST_RE.test(s.url)) byUrl.set(s.url, s);
const found = [];
const queue = [...byUrl.values()];
let done = 0;

async function scan(s) {
  const home = await get(s.url);
  if (!home) return;
  const cands = new Map([[home.url, home]]);
  const host = new URL(home.url).host.replace(/^www\./, '');
  const m = [...home.text.matchAll(/<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]{0,120}?)<\/a>/gi)];
  for (const [, h, t] of m) {
    const text = t.replace(/<[^>]+>/g, '').trim() || '';
    if (!LIST_RE.test(text) || text.length > 12) continue;
    let u;
    try { u = new URL(h.replace(/&amp;/g, '&'), home.url); } catch { continue; }
    if (u.host.replace(/^www\./, '') !== host || cands.has(u.href) || cands.size >= 7) continue;
    cands.set(u.href, null);
  }
  let best = null;
  for (const [u, pre] of cands) {
    const pg = pre ?? (await get(u));
    if (!pg) continue;
    const links = pickEventLinks(pg.text, pg.url);
    if (links.length < 2) continue;
    let dated = 0, future = 0;
    for (const l of links.slice(0, 3)) {
      const d = await get(l.url);
      if (!d) continue;
      const r = readDetail(d.text, l.title);
      if (r.start) { dated++; if ((r.end ?? r.start).slice(0, 10) >= today) future++; }
    }
    const score = future * 3 + dated + links.length / 10;
    if (dated >= 1 && (!best || score > best.score)) best = { url: pg.url, links: links.length, dated, future, score, sample: links.slice(0, 3).map((l) => l.title.slice(0, 30)) };
  }
  if (!best) return;
  let city = REGION_CITY[s.region];
  if (s.region === '台北' && /ntpc|newtaipei/.test(best.url)) city = '新北市';
  const named = supportedCity(s.name);
  if (named && (s.region === '台北' ? ['臺北市', '新北市'].includes(named) : s.region === '新竹' ? ['新竹市', '新竹縣'].includes(named) : named === city)) city = named;
  found.push({ site: s.name, region: s.region, city, district: findDistrict({ city }, s.name.replace(/（[^）]*）/g, '')), ...best });
  console.log(`✓ ${s.region}｜${s.name}｜${best.links} 則、有日期 ${best.dated}、未結束 ${best.future}｜${best.url}`);
}

await Promise.all(Array.from({ length: 8 }, async () => {
  while (queue.length) {
    await scan(queue.shift());
    if (++done % 50 === 0) console.log(`… ${done}/${byUrl.size}`);
  }
}));
await writeFile('tools/lists-found.json', JSON.stringify(found, null, 1));
// 有找到日期的就收（未結束的活動會隨時間出現）
const lists = found.filter((f) => f.dated >= 1).map(({ site, region, city, district, url }) => ({ site, region, city, district, url }));
await writeFile('scraper/page-lists.json', JSON.stringify(lists, null, 1));
const by = {};
for (const l of lists) by[l.region] = (by[l.region] ?? 0) + 1;
console.log(`\n掃了 ${byUrl.size} 個網站，可以自動抓的列表頁 ${lists.length} 個`, by);
