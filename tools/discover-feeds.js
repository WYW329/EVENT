// 找網站的 RSS：掃「網站」頁上還沒自動收錄的網站，找首頁上的 RSS／OpenData 連結（CCMS 系統也會看列表頁），
// 抓下來看有沒有活動，可用的寫進 tools/feeds-found.json（再由 tools/build-feeds.js 篩選成 scraper/site-feeds.json）。
// 用法：node tools/discover-feeds.js [tsv 或 sites.json，預設 public/sites.json]
import { readFile, writeFile } from 'node:fs/promises';
import { parseFeedItems, EVENT_RE, SKIP_RE } from '../scraper/sources/tycgnews.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
const get = async (u, ms = 15000) => {
  try {
    const r = await fetch(u, { headers: { 'User-Agent': UA, 'Accept-Language': 'zh-TW' }, redirect: 'follow', signal: AbortSignal.timeout(ms) });
    return r.ok ? { url: r.url, text: (await r.text()).replace(/\u0000/g, '') } : null;
  } catch { return null; }
};

const input = process.argv[2] ?? 'public/sites.json';
let sites;
if (input.endsWith('.json')) {
  sites = JSON.parse(await readFile(input, 'utf8')).sites.filter((s) => !s.auto && s.region !== '全台');
} else {
  sites = (await readFile(input, 'utf8')).split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).map((l) => {
    const [category, name, url, , region] = l.split('\t');
    return { category, name, url, region: region ?? '' };
  });
}
// 同一個網址只掃一次（很多景點連到同一個觀光網）
const byHost = new Map();
for (const s of sites) {
  let key;
  try { key = new URL(s.url).origin + new URL(s.url).pathname.replace(/\/+$/, ''); } catch { continue; }
  if (!byHost.has(key)) byHost.set(key, s);
}
const prev = JSON.parse(await readFile('tools/feeds-found.json', 'utf8').catch(() => '{"feeds":[],"scanned":[]}'));
const scanned = new Set(prev.scanned);
const todo = [...byHost.entries()].filter(([k]) => !scanned.has(k));
console.log(`要掃 ${todo.length} 個網站（之前掃過 ${scanned.size} 個）`);

const isFeedLink = (h) => /rss|OpenData\.aspx\?SN=|\.xml(\?|$)|atom|feed/i.test(h) && !/rssreader|feedly|facebook|twitter|line\.me|google/i.test(h);
const found = [...prev.feeds];

async function scan([key, s]) {
  const home = await get(s.url);
  scanned.add(key);
  if (!home) return;
  const cands = new Set();
  const add = (h, base) => { try { const u = new URL(h.replace(/&amp;/g, '&'), base).href; if (/^https?:/.test(u)) cands.add(u); } catch {} };
  for (const m of home.text.matchAll(/<(?:a|link)[^>]+href=["']([^"']+)["'][^>]*>/gi)) if (isFeedLink(m[1])) add(m[1], home.url);
  // RSS 說明頁（裡面才列出各分類的 RSS）
  const rssPages = [...cands].filter((u) => !/OpenData|\.xml|atom/i.test(u)).slice(0, 2);
  for (const p of rssPages) {
    const pg = await get(p);
    if (pg) for (const m of pg.text.matchAll(/href=["']([^"']+)["']/gi)) if (isFeedLink(m[1])) add(m[1], pg.url);
  }
  // CCMS：首頁上的活動、消息列表頁裡有 OpenData.aspx?SN=
  const lists = [...home.text.matchAll(/<a[^>]+href="([^"]*News\.aspx\?n=[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)]
    .filter((m) => /活動|消息|新聞|藝文|訊息|快訊|講座|課程|展覽|公告/.test(m[2].replace(/<[^>]+>/g, '') + (m[0].match(/title="([^"]*)"/)?.[1] ?? '')))
    .slice(0, 5);
  for (const m of lists) {
    const pg = await get(new URL(m[1].replace(/&amp;/g, '&'), home.url).href);
    const sn = pg?.text.match(/OpenData\.aspx\?SN=([A-F0-9]+)/)?.[1];
    if (sn) add(`/OpenData.aspx?SN=${sn}`, home.url);
  }
  for (const u of [...cands].slice(0, 10)) {
    if (found.some((f) => f.url === u)) continue;
    const r = await get(u);
    if (!r || !/<(rss|feed|rdf)/i.test(r.text.slice(0, 2000))) continue;
    const items = parseFeedItems(r.text);
    if (items.length < 2) continue;
    const ev = items.filter((it) => EVENT_RE.test(it.title) && !SKIP_RE.test(it.title)).length;
    const latest = items.map((it) => Date.parse(it.pubDate) || 0).sort((a, b) => b - a)[0];
    found.push({ site: s.name, region: s.region, url: u, items: items.length, events: ev, latest: latest ? new Date(latest).toISOString().slice(0, 10) : null, sample: items.slice(0, 3).map((it) => it.title.slice(0, 40)) });
    console.log(`✓ ${s.region}｜${s.name}｜${items.length} 則、像活動的 ${ev} 則｜${u}`);
  }
}

const queue = [...todo];
let done = 0;
await Promise.all(Array.from({ length: 8 }, async () => {
  while (queue.length) {
    await scan(queue.shift());
    if (++done % 25 === 0) {
      console.log(`… ${done}/${todo.length}`);
      await writeFile('tools/feeds-found.json', JSON.stringify({ feeds: found, scanned: [...scanned] }, null, 1));
    }
  }
}));
await writeFile('tools/feeds-found.json', JSON.stringify({ feeds: found, scanned: [...scanned] }, null, 1));
console.log(`\n找到 ${found.length} 個 RSS（掃了 ${scanned.size} 個網站）`);
