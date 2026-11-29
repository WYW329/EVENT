// 中部：臺中市政府活動訊息（開放資料）、南投縣文化局藝文活動。
// 縣府 RSS（宜蘭、苗栗、彰化）和科博館、國美館在 tycgnews.js 的 midNews；彰化、宜蘭文化局在 keelung.js。
import * as cheerio from 'cheerio';
import { fetchText, fetchJson, makeEvent, makeTime, cleanText, findDistrict, supportedCity, todayTaipei, decodeEntities } from '../util.js';
import { SKIP_RE } from './tycgnews.js';
import UMBRACO_LISTS from '../umbraco-lists.json' with { type: 'json' };

// 20261208T020000（UTC）→ 台北時間
const fromStamp = (s) => {
  const m = String(s ?? '').match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/);
  if (!m) return null;
  const t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) + 8 * 3600000);
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}T${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:00+08:00`;
};

// ---------- 臺中市府系統（Umbraco）的活動行事曆：網站的 JSON 匯出（市府含各局處、區公所的活動；文化局、社會局、勞工局各自也有） ----------
const ymdSlash = (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10).replace(/-/g, '/');
const umbracoUrl = (origin, id) => `${origin}/umbraco/Export/ExportDataApi/GetData?contentId=${id}&startDate=${ymdSlash(Date.now())}&endDate=${ymdSlash(Date.now() + 180 * 86400000)}&rows=500&dateAlias=activitycloseOnly`;
const stampDay = (v) => (v ? String(v).replace(/^(\d{4})(\d{2})(\d{2}).*/, '$1-$2-$3') : null);

/** lists：[{ site, url（網站 origin）, contentId }]，同一個來源讀好幾個網站。 */
function makeUmbracoSource({ id, name, lists }) {
  return {
    id,
    name,
    city: '臺中市',
    async fetch() {
      const today = todayTaipei();
      const out = [];
      const errors = [];
      for (const l of lists) {
        let data;
        try {
          data = await fetchJson(umbracoUrl(l.url, l.contentId));
        } catch (err) {
          errors.push(`${l.site}: ${err.message}`);
          continue;
        }
        for (const c of data?.Children ?? []) {
          const P = {};
          for (const p of c.Properties ?? []) P[p.alias] = p.value;
          const title = cleanText(P.title || c.Name, 120);
          // 時間欄位有的是 UTC、有的是本地時間，不一致，所以只用日期
          const start = stampDay(P.activitystart);
          let end = stampDay(P.activityclose);
          if (!title || !start || SKIP_RE.test(title) || /徵才|篩檢|租稅|宣導/.test(title)) continue;
          if (end && end < start) end = start;
          if ((end ?? start) < today) continue;
          const text = cleanText(decodeEntities(String(P.content ?? '').replace(/<[^>]+>/g, ' ')), 1500);
          out.push(makeEvent(this, c.Id, {
            title,
            start,
            end,
            city: '臺中市',
            district: findDistrict({ city: '臺中市' }, String(P.area ?? ''), title, text.slice(0, 500)),
            url: c.Url?.replace(/^http:/, 'https:') || P.relatedLink || null,
            image: P.mainImage || null,
            summary: text,
            extra: { organizer: cleanText(P.mainunit, 40) || l.site },
          }));
        }
      }
      if (errors.length && !out.length && errors.length === lists.length) throw new Error(errors.join('; '));
      if (errors.length) out.warnings = errors;
      return out;
    },
  };
}

export const taichungGov = makeUmbracoSource({ id: 'tcgov', name: '臺中市政府', lists: [{ site: '臺中市政府', url: 'https://www.taichung.gov.tw', contentId: 12026 }] });
// 各局處自己的活動行事曆（tools/discover-umbraco.js 找的；徵才活動不收）
export const taichungSites = makeUmbracoSource({ id: 'tcsites', name: '臺中市府各局處', lists: UMBRACO_LISTS.filter((l) => !/徵才/.test(l.node)) });

// ---------- 南投縣政府文化局：藝文活動（RSS＋內頁的活動日期、地點） ----------
const NTHCC_RSS = 'https://www.nthcc.gov.tw/rss/2';

export const nthcc = {
  id: 'nthcc',
  name: '南投縣政府文化局',
  city: '南投縣',
  async fetch() {
    const xml = await fetchText(NTHCC_RSS);
    const links = [...new Set([...xml.matchAll(/<link>(https:\/\/www\.nthcc\.gov\.tw\/A4_1\/content\/\d+)<\/link>/g)].map((m) => m[1]))];
    const today = todayTaipei();
    const out = [];
    for (const url of links.slice(0, 20)) {
      const html = await fetchText(url).catch(() => '');
      if (!html) continue;
      const $ = cheerio.load(html);
      $('script,style,header,nav,footer').remove();
      const text = $('body').text().replace(/\s+/g, ' ');
      const field = (k, next) => text.match(new RegExp(`${k}\\s+(.+?)\\s+(?:${next})`))?.[1]?.trim() ?? null;
      const r = text.match(/活動日期\s+(\d{4})\/(\d{1,2})\/(\d{1,2})(?:\s*~\s*(\d{4})\/(\d{1,2})\/(\d{1,2}))?/);
      if (!r) continue;
      const start = makeTime(+r[1], +r[2], +r[3]);
      const end = r[4] ? makeTime(+r[4], +r[5], +r[6]) : start;
      if (end < today) continue;
      const title = text.match(/view_list列表\s+(.+?)\s+‹/)?.[1]?.trim() ?? $('title').text().split(/[|｜-]/)[0].trim();
      const venue = field('活動地點', '入場方式|票價|售票');
      const time = field('活動時間', '活動地點')?.match(/(\d{1,2}):(\d{2})/);
      const city = supportedCity(venue) ?? '南投縣';
      if (city !== '南投縣' && !/南投/.test(venue ?? '')) continue;
      out.push(makeEvent(this, url.split('/').pop(), {
        title,
        start: time ? `${start}T${time[1].padStart(2, '0')}:${time[2]}:00+08:00` : start,
        end,
        venue,
        city: '南投縣',
        district: findDistrict({ city: '南投縣' }, venue, title) ?? '南投市',
        free: /自由入場|免費/.test(field('入場方式', '票價') ?? '') ? true : null,
        url,
        summary: cleanText(text.split(/活動簡述/)[1] ?? '', 700),
        extra: { organizer: field('主辦單位', '發佈日期') ?? '南投縣政府文化局' },
      }));
    }
    return out;
  },
};
