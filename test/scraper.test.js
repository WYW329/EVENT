import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDateTime, makeTime, isTaoyuan, findDistrict } from '../scraper/util.js';
import { babycareTitle, regFromTitle, parseCcmsRegDates } from '../scraper/sources/taoyuan.js';
import { dedupe, keepCurrent } from '../scraper/run.js';

test('日期工具', () => {
  assert.equal(parseDateTime('115.11.28 (六) 14:30'), '2026-11-28T14:30:00+08:00');
  assert.equal(parseDateTime('2026/11/01 14:00(+0800)'), '2026-11-01T14:00:00+08:00');
  assert.equal(parseDateTime('2026.11.29 (Sun) 14:00'), '2026-11-29T14:00:00+08:00');
  assert.equal(makeTime(115, 1, 5), '2026-01-05');
  assert.equal(isTaoyuan('臺北市中正區'), false);
  assert.equal(isTaoyuan('龍潭區（桃園市）='), true);
  assert.equal(findDistrict('桃園市中壢區中美路16號'), '中壢區');
  assert.equal(findDistrict('桃園市桃園區縣府路1號'), '桃園區');
});

test('類別、免費、縣市判斷', async () => {
  const { guessCategories, detectFree, findCity } = await import('../scraper/util.js');
  assert.deepEqual(guessCategories('畢業舞展《UNFOLD》'), ['表演']);
  assert.deepEqual(guessCategories('親子音樂劇場《聖誕危機》'), ['親子', '表演']);
  assert.equal(detectFree('索票入場'), true);
  assert.equal(detectFree('全票 300 元'), false);
  assert.equal(detectFree('現場提供免費停車'), null);
  assert.equal(findCity('台北市中正區'), '臺北市');
  assert.equal(findCity('桃園市中壢區'), '桃園市');
});

test('KKTIX 票種：開賣時間、免費', async () => {
  const { parseKktixTickets } = await import('../scraper/sources/platforms.js');
  const html = '<body>售價 11/01 放映 2026/10/25 09:00(+0800) ~ 2026/11/01 13:00(+0800) 結束販售 免費 11/07 放映 2026/10/26 09:00(+0800) ~ 2026/11/07 13:00(+0800) 販售中 免費</body>';
  assert.deepEqual(parseKktixTickets(html), { regStart: '2026-10-25T09:00:00+08:00', regEnd: '2026-11-07T13:00:00+08:00', free: true, prices: ['免費'] });
});

test('藝文中心內頁：索票＝免費、開放索票日', async () => {
  const { parseAfmcDetail } = await import('../scraper/sources/taoyuan.js');
  const d = parseAfmcDetail('<body>入場說明 入場方式 報名或索票 入場說明 1.索票進場 演出介紹 好聽的音樂。預計10/29開放索票連結 回列表</body>', '2026-11-26T19:30:00+08:00');
  assert.equal(d.free, true);
  assert.equal(d.regStart, '2026-10-29');
  const p = parseAfmcDetail('<body>入場方式 售票 入場說明 售票入場 OPENTIX $300、$500 入場相關連結 https://www.opentix.life/event/1 演出介紹 介紹 回列表</body>');
  assert.equal(p.free, false);
  assert.equal(p.ticketUrl, 'https://www.opentix.life/event/1');
});

test('親子館標題整理', () => {
  assert.equal(babycareTitle('【親職講座】擁抱情緒小怪獸- 給幼兒的情緒教育'), '擁抱情緒小怪獸- 給幼兒的情緒教育');
  assert.equal(babycareTitle('【2歲~學齡前 11月迷你劇場-阿嬤的笑咪咪餅】※請於活動前15分鐘入場※'), '2歲~學齡前 11月迷你劇場-阿嬤的笑咪咪餅');
  assert.equal(babycareTitle('親子共讀1-2歲【請於活動開始前15分鐘報到】'), '親子共讀1-2歲');
});

test('市府線上報名：標題讀開放日、內頁讀報名日期', () => {
  assert.deepEqual(regFromTitle('116年1月初級四縣開班 (12月5日開放報名)', '2027-01-06T19:00:00+08:00'), { regStart: '2026-12-05', regEnd: null });
  assert.deepEqual(parseCcmsRegDates('<body><p>報名日期：115-11-05~115-11-30</p></body>'), { regStart: '2026-11-05', regEnd: '2026-11-30' });
});

test('去重複：不同來源同名同日合併，同來源不同場次保留', () => {
  const a = { id: 'a:1', source: 'a', sourceName: 'A', title: '2026 桃園燈會', start: '2026-02-25' };
  const b = { id: 'b:1', source: 'b', sourceName: 'B', title: '桃園燈會', start: '2026-02-25T18:00:00+08:00', image: 'x.jpg' };
  const c1 = { id: 'c:1', source: 'c', sourceName: 'C', title: '故事', start: '2026-02-25T10:00:00+08:00' };
  const c2 = { id: 'c:2', source: 'c', sourceName: 'C', title: '故事', start: '2026-02-25T14:00:00+08:00' };
  const out = dedupe([a, b, c1, c2]);
  assert.equal(out.length, 3);
  assert.equal(out[0].image, 'x.jpg');
  assert.deepEqual(out[0].alsoIn, ['B']);
});

test('過濾已結束活動', () => {
  const now = Date.parse('2026-11-23T12:00:00+08:00');
  const list = keepCurrent([
    { title: '昨天', start: '2026-11-22' },
    { title: '今天', start: '2026-11-23T09:00:00+08:00' },
    { title: '進行中', start: '2026-10-01', end: '2026-12-31' },
  ], now);
  assert.deepEqual(list.map((e) => e.title), ['今天', '進行中']);
});

test('雙北：行政區、縣市判斷', async () => {
  const { findDistrict, supportedCity, isTaipeiArea, cityOfDistrict } = await import('../scraper/util.js');
  assert.equal(findDistrict('新北市板橋區文化路一段'), '板橋區');
  assert.equal(findDistrict('臺中市大安區'), '大安區'); // 台中也有大安區（現在台中也收）
  assert.equal((await import('../scraper/util.js')).supportedCity('臺中市大安區'), '臺中市');
  assert.equal(findDistrict({ city: '臺北市' }, '大安區'), '大安區');
  assert.equal(findDistrict('桃園市中壢區'), '中壢區');
  assert.equal(supportedCity('台北市信義區松高路'), '臺北市');
  assert.equal(supportedCity('永和區中正路'), '新北市');
  assert.equal(supportedCity('台中市西屯區'), '臺中市');
  assert.equal(supportedCity('高雄市前鎮區'), null);
  assert.equal(isTaipeiArea('桃園市中壢區'), false);
  assert.equal(cityOfDistrict('淡水區'), '新北市');
});

test('台北新來源的解析', async () => {
  const { parseArtemperor } = await import('../scraper/sources/taipei-venues.js');
  const { cityFromEn, toTaipeiIso, districtFromEn } = await import('../scraper/sources/community.js');
  const html = `<div class="list_box"><a href="https://artemperor.tw/tidbits/1"><div class="pic" style="background-image:url(https://x/a.jpg);"></div></a>
    <div class="list_text"><figure class="tag"><a href="https://artemperor.tw/tidbits/1"><h3>若木藝廊</h3></a></figure>
    <a href="https://artemperor.tw/tidbits/1"><h2>【燦燦－曾霆羽個展】</h2></a><p>日期：2026-10-17 ~ 2026-11-29｜台灣，台北市</p></div></div>`;
  const [it] = parseArtemperor(html);
  assert.equal(it.title, '燦燦－曾霆羽個展');
  assert.equal(it.venue, '若木藝廊');
  assert.deepEqual(it.dates, { start: '2026-10-17', end: '2026-11-29' });
  assert.equal(it.place, '台北市');
  assert.equal(cityFromEn('Banqiao District, New Taipei City'), '新北市');
  assert.equal(cityFromEn('Taipei City'), '臺北市');
  assert.equal(toTaipeiIso('2026-11-27T11:30:00.000Z'), '2026-11-27T19:30:00+08:00');
  assert.equal(districtFromEn('No. 30, Leli Rd, Da’an District, Taipei City'), '大安區');
});

test('基隆：區名不和台北搞混', async () => {
  const { findDistrict, supportedCity } = await import('../scraper/util.js');
  assert.equal(supportedCity('基隆市仁愛區愛三路'), '基隆市');
  assert.equal(supportedCity('暖暖區'), '基隆市');
  assert.equal(supportedCity('中正區'), '臺北市'); // 沒寫縣市的中正區當台北
  assert.equal(supportedCity('臺北市信義區基隆路一段'), '臺北市'); // 基隆路在台北
  assert.equal(findDistrict('基隆市中正區中正路'), '中正區');
  assert.equal(findDistrict('台北市信義區基隆路一段'), '信義區');
});

test('國家場館當期活動卡片', async () => {
  const { parseActives } = await import('../scraper/sources/taipei-venues.js');
  const html = `<a href="https://event.culture.tw/x?actId=60487"><div class="img"><img src="/a.jpg"></div><div class="essay"><div class="caption"><span>動島嘉年華</span></div>
    <div class="p"><p>說明</p></div><div class="label"><p class="activity-time">日期：2026-11-28 ~ 2026-11-29</p><p class="activity-season">地點：中軸廣場</p></div></div></a>`;
  const [it] = parseActives(html, 'https://www.yatsen.gov.tw/');
  assert.equal(it.title, '動島嘉年華');
  assert.equal(it.start, '2026-11-28');
  assert.equal(it.end, '2026-11-29');
  assert.equal(it.place, '中軸廣場');
});

test('新竹：縣市、鄉鎮判斷', async () => {
  const { supportedCity, findDistrict: fd, cityOfDistrict } = await import('../scraper/util.js');
  assert.equal(supportedCity('新竹市東區東大路一段'), '新竹市');
  assert.equal(supportedCity('新竹縣竹北市光明六路'), '新竹縣');
  assert.equal(supportedCity('竹北市文化中心'), '新竹縣');
  assert.equal(supportedCity('新竹巨城'), '新竹市');
  // 別縣市的東區、北區不算新竹
  assert.equal(supportedCity('台南市東區'), null);
  assert.equal(fd('台南市北區'), null);
  assert.equal(fd('台中市北區'), '北區');
  assert.equal(fd('新竹市北區'), '北區');
  assert.equal(fd('新竹縣關西鎮六福村'), '關西鎮');
  assert.equal(cityOfDistrict('竹東鎮'), '新竹縣');
  assert.equal(cityOfDistrict('東區'), null);
  assert.equal(cityOfDistrict('香山區'), '新竹市');
  // 原本的判斷不受影響
  assert.equal(supportedCity('臺北市中山區'), '臺北市');
  assert.equal(supportedCity('基隆市中正區'), '基隆市');
});

test('東北角年度活動頁拆成多個活動', async () => {
  const { parseNecoastBlocks } = await import('../scraper/sources/ntpc-coast.js');
  const text = '搜尋 關閉 2026草嶺古道芒花季 活動日期：順延2026/11/14~2026/12/13 活動地點：草嶺古道 活動資訊：主題網站 活動簡介： 自2002年開始舉辦。 2026福隆國際沙雕藝術季 活動日期：2026/05/29~2026/10/26(已結束) 活動地點：福隆海水浴場（新北市貢寮區福隆街42號） 活動簡介： 每年夏季舉辦。';
  const b = parseNecoastBlocks(text);
  assert.equal(b.length, 1);
  assert.equal(b[0].title, '2026草嶺古道芒花季');
  assert.equal(b[0].start, '2026-11-14');
  assert.equal(b[0].end, '2026-12-13');
  assert.equal(b[0].place, '草嶺古道');
});

test('中部、宜蘭：縣市、鄉鎮判斷', async () => {
  const { supportedCity, findDistrict: fd, cityOfDistrict } = await import('../scraper/util.js');
  assert.equal(supportedCity('臺中市西屯區台灣大道三段'), '臺中市');
  assert.equal(supportedCity('臺中國家歌劇院'), '臺中市');
  assert.equal(fd('台中北屯區崇德路'), '北屯區');
  assert.equal(supportedCity('宜蘭縣礁溪鄉'), '宜蘭縣');
  assert.equal(supportedCity('羅東鎮中正路'), '宜蘭縣');
  assert.equal(supportedCity('鹿港鎮天后宮'), '彰化縣');
  assert.equal(supportedCity('日月潭 魚池鄉'), '南投縣');
  assert.equal(supportedCity('西螺鎮'), '雲林縣');
  assert.equal(supportedCity('頭份市'), '苗栗縣');
  // 南投信義鄉不是台北信義區，高雄信義區不收
  assert.equal(supportedCity('南投信義鄉'), '南投縣');
  assert.equal(supportedCity('高雄市信義區'), null);
  assert.equal(supportedCity('台中路'), null);
  assert.equal(cityOfDistrict('北屯區'), '臺中市');
  assert.equal(cityOfDistrict('中正區'), '臺北市');
  assert.equal(cityOfDistrict('東區'), null);
  assert.equal(cityOfDistrict('礁溪鄉'), '宜蘭縣');
});

test('平台的英文縣市名', async () => {
  const { cityFromEn } = await import('../scraper/sources/community.js');
  assert.equal(cityFromEn('Taichung City'), '臺中市');
  assert.equal(cityFromEn('Yunlin County'), '雲林縣');
  assert.equal(cityFromEn('New Taipei City'), '新北市');
  assert.equal(cityFromEn('Kaohsiung City'), null);
});

test('標題寫了去年的民國年就是舊活動', async () => {
  const { isStale } = await import('../scraper/sources/tycgnews.js');
  const roc = new Date(Date.now() + 8 * 3600000).getUTCFullYear() - 1911;
  assert.equal(isStale(`${roc - 1}年度市定古蹟踏查小旅行`), true);
  assert.equal(isStale(`${roc}年度客家文化主題公園遊園活動`), false);
  assert.equal(isStale(`${roc + 1}年春節活動`), false);
  assert.equal(isStale('(已結束報名)古蹟踏查'), true);
  assert.equal(isStale(`${roc + 1911}臺中購物節`), false);
});

test('通用列表抓取：挑活動連結、讀內頁日期', async () => {
  const { pickEventLinks, readDetail } = await import('../scraper/sources/pagewatch.js');
  const list = `<nav><a href="/a?id=1">最新消息</a></nav><ul>
    <li><a href="/news?id=11" title="新北市瑞芳區龍興里自然生態公益研習">瑞芳區公所 2026-11-26 新北市瑞芳區龍興里自然生態公益研習</a></li>
    <li><a href="/news?id=12" title="停水公告">停水公告</a></li>
    <li><a href="https://other.example.com/x" title="別的網站的市集活動">別的網站的市集活動</a></li>
    <li><a href="/file.pdf" title="市集活動簡章">市集活動簡章</a></li></ul>`;
  const links = pickEventLinks(list, 'https://www.ruifang.ntpc.gov.tw/home.jsp?id=1');
  assert.equal(links.length, 1);
  assert.equal(links[0].title, '新北市瑞芳區龍興里自然生態公益研習');
  const detail = `<body><div>選單</div><h2>新北市瑞芳區龍興里自然生態公益研習</h2> 發佈日期 2026-11-26 截止日期 2026-12-01
    公告內容 活動日期115年12月1日(星期二) 集合時間：07:45-08:00 集合地點：瑞芳區民廣場 回列表頁 更新日期：2026-11-26</body>`;
  const d = readDetail(detail, '新北市瑞芳區龍興里自然生態公益研習');
  assert.equal(d.start.slice(0, 10), '2026-12-01');
  assert.equal(d.end, null);
});
