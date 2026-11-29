// 產生「網站」頁的清單 public/sites.json：桃園（原本的清單）＋台北・新北（tools/sites-taipei*.tsv）＋全台平台。
// auto：有專門的爬蟲直接抓。via：沒有專門爬蟲，但它的活動已經透過別的來源（文化部、非池中、iNDIEVOX…）收進來了，看 data/events.json 判斷。
// 用法：node tools/merge-sites.js
import { readFile, writeFile } from 'node:fs/promises';

const cur = JSON.parse(await readFile('public/sites.json', 'utf8'));
const events = JSON.parse(await readFile('data/events.json', 'utf8')).events;
const NATIONAL = new Set(['售票平台', '彙整網站']);

// 台北・新北有專門爬蟲的網站（名稱要和 tsv 一樣）
const TAIPEI_AUTO = new Set([
  '臺北旅遊網', '臺北市政府文化局', '臺北市政府社會局', '臺北市原住民族事務委員會', '臺北市政府產業發展局', '臺北市政府體育局',
  '臺北市政府民政局', '臺北市政府環境保護局', '臺北市政府勞動局', '臺北市動物保護處', '臺北市公園路燈工程管理處', '臺北市大地工程處（親山步道）',
  '中正區公所', '大同區公所', '中山區公所', '松山區公所', '大安區公所', '萬華區公所', '信義區公所', '士林區公所', '北投區公所', '內湖區公所', '南港區公所', '文山區公所',
  '新北市政府', '新北市立圖書館', '臺北市立天文科學教育館', '臺北市立動物園', '臺北市中山堂', '臺北市藝文推廣處（城市舞台、大稻埕戲苑）',
  '華山1914文化創意產業園區', '松山文創園區', '臺北市立美術館', '臺北流行音樂中心', '空總臺灣當代文化實驗場 C-LAB', '臺北市立圖書館',
  '臺北市客家事務委員會', '臺北市立兒童新樂園', '臺北自來水園區', '新北市立十三行博物館', '新北市立黃金博物館', '新北市立淡水古蹟博物館',
  '林本源園邸', '新北市坪林茶業博物館', '新北市政府文化局', '台北世貿中心・南港展覽館', '臺北當代藝術館', '國立國父紀念館', '國立臺灣博物館',
  '新北市觀光旅遊網', '新北市觀光旅遊網（活動行事曆）', '東北角管理處（活動專區）', 'KKTIX 台北', 'OPENTIX（台北）', 'Accupass 活動通（台北）', 'WeKenGo 週末去哪玩（台北）', '非池中藝術網（展覽，含小畫廊）', 'iNDIEVOX（Live House 演出）', 'Eventbrite 台北', 'Meetup 台北', 'Luma 台北',
]);

const KEELUNG_AUTO = new Set([
  '基隆市政府（活動訊息）', '基隆市文化觀光局', '中正區公所（基隆）', '信義區公所（基隆）', '仁愛區公所', '中山區公所（基隆）', '安樂區公所', '暖暖區公所', '七堵區公所',
  '國立海洋科技博物館', 'WeKenGo 週末去哪玩（基隆）', 'Accupass 活動通（基隆）', 'Eventbrite 基隆',
]);

const HSINCHU_AUTO = new Set([
  '新竹市政府', '新竹市文化局', '新竹縣政府', '新竹縣政府文化局',
  'Accupass 活動通（新竹）', 'WeKenGo 週末去哪玩（新竹）', 'KKTIX 新竹', 'Eventbrite 新竹',
]);
KEELUNG_AUTO.add('KKTIX 基隆');
// 中部、宜蘭：有專門爬蟲的（全國平台 Accupass、WeKenGo、KKTIX、Eventbrite 也算）
const platformAuto = (r) => new Set([`Accupass 活動通（${r}）`, `WeKenGo 週末去哪玩（${r}）`, `KKTIX ${r}`, `Eventbrite ${r}`]);
const MID = [
  ['宜蘭', ['宜蘭縣政府（最新活動）', '宜蘭縣政府文化局', '外澳・東北角宜蘭段'], ['宜蘭縣']],
  ['苗栗', ['苗栗縣政府（活動訊息）'], ['苗栗縣']],
  ['台中', ['臺中市政府（活動訊息）', '臺中觀光旅遊網', '國立臺灣美術館', '國立自然科學博物館'], ['臺中市']],
  ['彰化', ['彰化縣政府（活動快訊）', '彰化縣文化局'], ['彰化縣']],
  ['南投', ['南投縣政府文化局'], ['南投縣']],
  ['雲林', [], ['雲林縣']],
];
const FILE_OF = { 宜蘭: 'yilan', 苗栗: 'miaoli', 台中: 'taichung', 彰化: 'changhua', 南投: 'nantou', 雲林: 'yunlin' };

// 自動找到 RSS 的網站（scraper/site-feeds.json）也算自動收錄
const FEED_SITES = new Set([
  ...JSON.parse(await readFile('scraper/site-feeds.json', 'utf8').catch(() => '[]')),
  // 沒有 RSS、但讀得到消息列表的網站（scraper/page-lists.json）
  ...JSON.parse(await readFile('scraper/page-lists.json', 'utf8').catch(() => '[]')),
  // 台中市府系統的活動行事曆（scraper/umbraco-lists.json）
  ...JSON.parse(await readFile('scraper/umbraco-lists.json', 'utf8').catch(() => '[]')).filter((f) => !/徵才/.test(f.node)).map((f) => ({ ...f, region: '台中' })),
].map((f) => `${f.region}|${f.site}`));

const readTsv = async (file, region = '台北', auto = TAIPEI_AUTO) => (await readFile(file, 'utf8')).split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).map((l) => {
  const [category, name, url, match] = l.split('\t');
  return { category, name, url, region, ...(match ? { match } : {}), ...(auto.has(name) || FEED_SITES.has(`${region}|${name}`) ? { auto: true } : {}) };
});
const taipeiRows = [];
for (const r of [...(await readTsv('tools/sites-taipei.tsv')), ...(await readTsv('tools/sites-taipei-more.tsv')), ...(await readTsv('tools/sites-ntpc-coast.tsv')), ...(await readTsv('tools/sites-taipei-extra.tsv'))]) {
  if (!taipeiRows.some((x) => x.name === r.name)) taipeiRows.push(r);
}
const keelungRows = [];
for (const r of [...(await readTsv('tools/sites-keelung.tsv', '基隆', KEELUNG_AUTO)), ...(await readTsv('tools/sites-keelung-more.tsv', '基隆', KEELUNG_AUTO))]) if (!keelungRows.some((x) => x.name === r.name)) keelungRows.push(r);
const hsinchuRows = [];
for (const r of await readTsv('tools/sites-hsinchu.tsv', '新竹', HSINCHU_AUTO)) if (!hsinchuRows.some((x) => x.name === r.name)) hsinchuRows.push(r);
const midRows = [];
for (const [r, autos] of MID) {
  const auto = new Set([...autos, ...platformAuto(r)]);
  for (const row of await readTsv(`tools/sites-${FILE_OF[r]}.tsv`, r, auto)) if (!midRows.some((x) => x.region === r && x.name === row.name)) midRows.push(row);
}
const taipeiUrls = new Set(taipeiRows.map((s) => s.url));
const taipeiNames = new Set(taipeiRows.map((s) => s.name));

const base = cur.sites
  .filter((s) => !['台北', '基隆', '新竹', ...MID.map(([r]) => r)].includes(s.region))
  .filter((s) => !taipeiUrls.has(s.url) && !taipeiNames.has(s.name))
  .map(({ via, ...s }) => ({ ...s, region: NATIONAL.has(s.category) ? '全台' : '桃園' }))
  .map((s) => (FEED_SITES.has(`${s.region}|${s.name}`) ? { ...s, auto: true } : s));

const sites = [...base.filter((s) => s.region === '桃園'), ...taipeiRows, ...keelungRows, ...hsinchuRows, ...midRows, ...base.filter((s) => s.region === '全台')];

// 沒有專門爬蟲的網站：活動的場地、主辦、標題裡有它的名字（或指定的關鍵字），就記下是透過哪個來源收進來的
const hay = events.map((e) => ({ text: `${e.venue ?? ''} ${e.extra?.organizer ?? ''} ${e.title}`.replace(/臺/g, '台'), src: e.sourceName, city: e.city }));
for (const s of sites) {
  if (s.auto || s.region === '全台') continue;
  const key = (s.match ?? s.name.replace(/[（(].*$/, '').trim()).replace(/臺/g, '台');
  if (key.length < 2) continue;
  const city = { 桃園: ['桃園市'], 台北: ['臺北市', '新北市'], 基隆: ['基隆市'], 新竹: ['新竹市', '新竹縣'], ...Object.fromEntries(MID.map(([r, , cs]) => [r, cs])) }[s.region];
  // 名稱寫了新北／臺北的，只比對那個縣市的活動（「民政局」這種名字兩邊都有）
  const only = /新北/.test(s.name) ? ['新北市'] : /臺北|台北/.test(s.name) ? ['臺北市'] : city;
  const hits = hay.filter((h) => h.text.includes(key) && (!only || only.includes(h.city)) && (!/新北/.test(s.name) || !/臺北|台北/.test(h.text) || /新北/.test(h.text)));
  if (!hits.length) continue;
  const count = new Map();
  for (const h of hits) count.set(h.src, (count.get(h.src) ?? 0) + 1);
  s.via = [...count].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([src]) => src);
}
// 景點、節慶這類條目常連到縣市觀光網、縣府網站：那個網站已經自動抓的話，也算間接收錄（經由那個網站）
const hostOf = (u) => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return null; } };
const autoHost = new Map();
for (const s of sites) if (s.auto && hostOf(s.url) && !autoHost.has(`${s.region}|${hostOf(s.url)}`)) autoHost.set(`${s.region}|${hostOf(s.url)}`, s.name);
for (const s of sites) {
  if (s.auto || s.via || s.region === '全台') continue;
  const by = autoHost.get(`${s.region}|${hostOf(s.url)}`);
  if (by && by !== s.name) s.via = [by];
}
for (const s of sites) delete s.match;

await writeFile('public/sites.json', JSON.stringify({ updatedAt: new Date().toISOString().slice(0, 10), sites }, null, 1));
const by = (r) => sites.filter((s) => s.region === r);
for (const r of ['桃園', '台北', '基隆', '新竹', ...MID.map(([r]) => r), '全台']) console.log(r, by(r).length, '個，專門爬蟲', by(r).filter((s) => s.auto).length, '，透過其他來源', by(r).filter((s) => s.via).length);
console.log('合計', sites.length);
