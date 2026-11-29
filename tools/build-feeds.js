// 從 tools/feeds-found.json 挑出能用的 RSS（有像活動的項目、最近有更新），決定每個 feed 的縣市、行政區，
// 寫成 scraper/site-feeds.json（給 siteFeeds 來源用）。已經有專門爬蟲的 RSS 不重複收。
// 用法：node tools/build-feeds.js
import { readFile, writeFile } from 'node:fs/promises';
import { supportedCity, findDistrict } from '../scraper/util.js';
import { TYCG_FEEDS, TAIPEI_FEEDS, KEELUNG_FEEDS, HSINCHU_FEEDS, MID_FEEDS } from '../scraper/sources/tycgnews.js';

const found = JSON.parse(await readFile('tools/feeds-found.json', 'utf8')).feeds;
const known = new Set([...TYCG_FEEDS, ...TAIPEI_FEEDS, ...KEELUNG_FEEDS, ...HSINCHU_FEEDS, ...MID_FEEDS].map((f) => f[1].replace(/^https?:\/\//, '').replace(/^www\./, '')));
const REGION_CITY = { 桃園: '桃園市', 台北: '臺北市', 基隆: '基隆市', 新竹: '新竹市', 宜蘭: '宜蘭縣', 苗栗: '苗栗縣', 台中: '臺中市', 彰化: '彰化縣', 南投: '南投縣', 雲林: '雲林縣' };
const cutoff = new Date(Date.now() - 150 * 86400000).toISOString().slice(0, 10);

const out = [];
for (const f of found) {
  const norm = f.url.replace(/^https?:\/\//, '').replace(/^www\./, '');
  if (known.has(norm) || out.some((o) => o.url.replace(/[,\s]+$/, '') === f.url.replace(/[,\s]+$/, ''))) continue;
  // 已有專門爬蟲的（南投、新竹縣文化局）、各縣市家庭教育中心共用的全國消息（uid=1059）、警察局新聞
  if (/nthcc\.gov\.tw\/rss\/2|hchcc\.gov\.tw\/Tw\/Common\/Rss|uid=1059&pid=1057|typd\.gov\.tw/i.test(f.url)) continue;
  // 有像活動的項目、而且半年內有更新
  if (f.events < 1 || (f.latest && f.latest < cutoff)) continue;
  const host = new URL(f.url).host;
  // 台北區的網站分台北市、新北市；新竹分市、縣：看網址和名稱
  let city = REGION_CITY[f.region] ?? null;
  if (f.region === '台北' && /ntpc|newtaipei/.test(host)) city = '新北市';
  if (f.region === '新竹' && /hsinchu\.gov|hchcc|zhubei|hukou|beipu|hchfe|hccst/.test(host)) city = '新竹縣';
  const named = supportedCity(f.site);
  if (named && (named === city || (f.region === '台北' && named === '新北市') || (f.region === '新竹' && named === '新竹縣'))) city = named;
  if (!city) continue;
  const district = findDistrict({ city }, f.site.replace(/（[^）]*）/g, ''));
  out.push({ site: f.site, region: f.region, url: f.url, city, district });
}
out.sort((a, b) => a.region.localeCompare(b.region) || a.site.localeCompare(b.site));
await writeFile('scraper/site-feeds.json', JSON.stringify(out, null, 1));
const by = {};
for (const o of out) by[o.region] = (by[o.region] ?? 0) + 1;
console.log(`可用 ${out.length} 個 RSS`, by);
