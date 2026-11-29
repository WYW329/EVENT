// 沒有 RSS 的網站：讀它的「最新消息／活動」列表頁，挑出像活動的標題，進內頁找活動日期。
// 列表頁清單在 scraper/page-lists.json（tools/discover-lists.js 自動找、tools/build-lists.js 篩選）。
// 內頁的結果存在 data/page-cache.json，每次只抓新出現的連結，不會每小時把幾百個網站的內頁全部重抓。
import * as cheerio from 'cheerio';
import { readFile, writeFile } from 'node:fs/promises';
import { fetchText, makeEvent, cleanText, findDistrict, supportedCity, todayTaipei } from '../util.js';
import { extractEventDates, EVENT_RE, SKIP_RE, isStale } from './tycgnews.js';
import PAGE_LISTS from '../page-lists.json' with { type: 'json' };

const CACHE_FILE = new URL('../../data/page-cache.json', import.meta.url);
const NAV_RE = /^(首頁|回首頁|網站導覽|更多|more|詳全文|下一頁|上一頁|列印|分享|English|活動訊息|最新消息|活動專區|藝文活動|活動花絮|活動剪影|相簿|影音)$/i;
// 公告類：條例、清運、房價、敬老金（「三節」的節不是節慶）
const NOT_EVENT_RE = /得獎|名單|租借|招標|徵才|停水|停電|^【?公告|自治條例|條例|清運|房價|敬老|公告、令|修正|辦法|要點|須知|規定|收費|標售|拍賣|遷葬|補助款/;
// 已經有專門爬蟲的平台，不用再當一般網站讀
export const PLATFORM_HOST_RE = /opentix|kktix|accupass|wekengo|eventbrite|meetup|lu\.ma|artemperor|indievox|cultural?\.tw|taiwan\.net\.tw|facebook|instagram/i;
const clean = (html) => html.replace(/\u0000/g, '');
const baseDomain = (host) => host.replace(/^www\d?\./, '').split('.').slice(-3).join('.');

/** 從列表頁挑出像活動的連結（同網域、標題夠長、有活動字眼、不是公告類）。 */
export function pickEventLinks(html, pageUrl, max = 15) {
  const $ = cheerio.load(clean(html));
  $('header, nav, footer, script, style, .menu, #menu, .nav, .breadcrumb, .footer, .header').remove();
  const host = baseDomain(new URL(pageUrl).host);
  const out = new Map();
  $('a[href]').each((_, a) => {
    const href = $(a).attr('href');
    if (!href || /^(#|javascript:|mailto:|tel:)/i.test(href) || /\.(pdf|docx?|xlsx?|odt|ods|zip|jpg|png)(\?|$)/i.test(href)) return;
    let url;
    try { url = new URL(href.replace(/&amp;/g, '&'), pageUrl); } catch { return; }
    if (!/^https?:$/.test(url.protocol) || baseDomain(url.host) !== host || url.href === pageUrl) return;
    const title = ($(a).attr('title') || $(a).text()).replace(/\s+/g, ' ').replace(/^.{0,12}?\d{2,4}[-/.]\d{1,2}[-/.]\d{1,2}\s*/, '').replace(/\(另開新視窗\)|（另開新視窗）/g, '').trim();
    if (title.length < 6 || title.length > 120 || NAV_RE.test(title)) return;
    if (!EVENT_RE.test(title) || SKIP_RE.test(title) || isStale(title) || NOT_EVENT_RE.test(title)) return;
    if (!out.has(url.href)) out.set(url.href, title);
  });
  return [...out].slice(0, max).map(([url, title]) => ({ url, title }));
}

/** 內頁：從標題後面開始讀正文，找活動日期、地點。 */
export function readDetail(html, title) {
  const $ = cheerio.load(clean(html));
  $('script, style, header, nav, footer, noscript, .menu, #menu, .breadcrumb').remove();
  const full = $('main, article, .content, #content, body').first().text().replace(/\s+/g, ' ');
  const at = full.lastIndexOf(title.slice(0, 12));
  let text = at > 0 ? full.slice(at + title.length) : full;
  // 正文後面接的是選單、頁尾
  text = text.split(/回列表頁|回上一頁|回上頁|更新日期|點選收合|瀏覽人次|友善列印|相關連結\s*$/)[0];
  // 發佈、截止、公告日期不是活動日期；「活動日期115年…」補上冒號讓日期判斷找得到
  text = cleanText(text, 2000)
    .replace(/(發[佈布]|截止|公告|上架|張貼|下架|建檔|修改|更新|最後更新)(日期|時間)\s*[:：]?\s*[\d/.\-年月日 ]{6,20}/g, ' ')
    .replace(/(活動|辦理|舉辦|展覽|演出|課程|講座|展出|表演)(日期|時間|期間)\s*(?=[\d一-十])/g, '$1$2：');
  const dates = extractEventDates(`${title} ${text}`);
  // 「07:45-08:00」這種時間會被當成結束日；不是展覽、季、節這類長期活動的，結束日超過一個月就不採用
  if (dates?.end && Date.parse(dates.end) - Date.parse(dates.start) > 31 * 86400000 && !/展|季|節|期間|系列|常設/.test(title)) dates.end = null;
  const venue = text.match(/(?:活動)?(?:地點|地址|場地)\s*[:：]\s*([^\s，。；;]{2,40})/)?.[1] ?? null;
  return { start: dates?.start ?? null, end: dates?.end ?? null, venue, summary: text.slice(0, 600), image: $('meta[property="og:image"]').attr('content') ?? null };
}

export const pageWatch = {
  id: 'pagewatch',
  name: '各單位網站',
  async fetch() {
    const cache = JSON.parse(await readFile(CACHE_FILE, 'utf8').catch(() => '{}'));
    const today = todayTaipei();
    const budget = { left: Number(process.env.PAGEWATCH_DETAIL_LIMIT ?? 2500) };
    const out = [];
    const errors = [];
    const seen = new Set();
    const queue = PAGE_LISTS.filter((s) => !PLATFORM_HOST_RE.test(s.url));
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (queue.length) {
        const site = queue.shift();
        try {
          const html = await fetchText(site.url, {}, { timeoutMs: 30000, retries: 1 });
          for (const link of pickEventLinks(html, site.url)) {
            seen.add(link.url);
            let d = cache[link.url];
            if (!d && budget.left > 0) {
              budget.left--;
              const page = await fetchText(link.url, {}, { timeoutMs: 30000, retries: 1 }).catch(() => '');
              d = page ? readDetail(page, link.title) : { start: null };
              d.at = today;
              cache[link.url] = d;
            }
            if (!d?.start || (d.end ?? d.start).slice(0, 10) < today) continue;
            // 內文寫了別的本站縣市（例如轉貼鄰近縣市的活動）就用那個
            const named = supportedCity(d.venue, link.title);
            const city = named && /[市縣]/.test(`${d.venue ?? ''}${link.title}`) ? named : site.city;
            out.push(makeEvent(this, link.url.replace(/^https?:\/\/(www\.)?/, ''), {
              title: link.title,
              start: d.start,
              end: d.end,
              venue: d.venue,
              city,
              district: findDistrict({ city }, d.venue, link.title, d.summary?.slice(0, 300)) ?? (city === site.city ? site.district : null),
              url: link.url,
              image: d.image,
              summary: d.summary,
              extra: { organizer: site.site.replace(/（[^）]*）$/, '') },
            }));
          }
        } catch (err) {
          errors.push(`${site.site}: ${err.message}`);
        }
      }
    }));
    // 快取：列表上已經沒有、而且超過 45 天的刪掉
    const cutoff = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10);
    for (const [u, v] of Object.entries(cache)) if (!seen.has(u) && (v.at ?? '') < cutoff) delete cache[u];
    await writeFile(CACHE_FILE, JSON.stringify(cache));
    if (errors.length && !out.length && errors.length === PAGE_LISTS.length) throw new Error(errors.slice(0, 5).join('; '));
    if (errors.length) out.warnings = [`${errors.length} 個網站讀取失敗`, ...errors.slice(0, 5)];
    return out;
  },
};
