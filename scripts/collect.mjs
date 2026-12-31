// Thu thập dữ liệu thị trường mỗi ngày -> docs/data.json (dashboard đọc file này)
// Chạy: node scripts/collect.mjs   (Node 18+; không cần cài thư viện)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HIST_DIR = path.join(ROOT, 'data', 'history');
const OUT = path.join(ROOT, 'docs', 'data.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';

const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
const LIMIT = Math.min(config.so_san_pham_moi_tu_khoa || 30, 40);

// Ngày theo giờ Việt Nam (UTC+7)
const vnDate = (d = new Date()) => new Date(d.getTime() + 7 * 3600e3).toISOString().slice(0, 10);
const today = vnDate();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400e3);

async function getJSON(url, tries = 3, extraHeaders = {}) {
  for (let i = 1; i <= tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...extraHeaders } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const txt = await r.text();
      if (txt.trim().startsWith('<')) throw new Error('WAF chặn tạm (HTML)');
      return JSON.parse(txt);
    } catch (e) {
      if (i === tries) throw e;
      await sleep((/WAF|429/.test(e.message) ? 4000 : 1500) * i);
    }
  }
}

// ---------- Lọc sản phẩm đúng từ khóa (Tiki hay trả kèm hàng không liên quan) ----------
const fold = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
function relevant(name, keyword) {
  const n = ' ' + fold(name).replace(/[^a-z0-9]+/g, ' ') + ' ';
  const toks = fold(keyword).split(/\s+/).filter(Boolean);
  const hit = toks.filter((t) => n.includes(' ' + t + ' ')).length;
  return n.includes(' ' + toks[0] + ' ') && hit / toks.length >= 0.75;
}

// ---------- Từ khóa tìm kiếm đang hot trên Shopee (API gợi ý công khai) ----------
async function shopeeHints(keyword) {
  const url = `https://shopee.vn/api/v4/search/search_hint?keyword=${encodeURIComponent(keyword)}&search_type=0&version=1`;
  const j = await getJSON(url, 2, { Referer: 'https://shopee.vn/' });
  const seen = new Set([fold(keyword)]);
  const out = [];
  for (const k of j?.keywords || []) {
    const t = String(k?.keyword || '').trim();
    const f = fold(t);
    if (!t || seen.has(f)) continue;
    seen.add(f);
    out.push(t);
    if (out.length >= 8) break;
  }
  return out;
}

// ---------- Websosanh: giá bán lẻ thị trường VN theo từ khóa (thay Tiki) ----------
async function websosanh(keyword) {
  const q = encodeURIComponent(keyword.trim()).replace(/%20/g, '+');
  const html = await getHTML(`https://websosanh.vn/s/${q}.htm`);
  const parts = html.split('class="product-single-name"');
  const seen = new Set();
  const out = [];
  for (let i = 1; i < parts.length && out.length < LIMIT; i++) {
    const before = parts[i - 1].slice(-1200);
    const b = parts[i].slice(0, 2200);
    const a = b.match(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!a) continue;
    const name = xmlDec(a[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
    if (!name || !relevant(name, keyword)) continue;
    const pm = b.match(/class="product-single-price"[^>]*>[^<\d]*([\d.,]+)/i);
    const price = pm ? Number(pm[1].replace(/[^\d]/g, '')) : null;
    if (!(price > 0)) continue;
    const key = 'vn:' + fold(name).slice(0, 50) + ':' + price;
    if (seen.has(key)) continue;
    seen.add(key);
    const imgs = [...before.matchAll(/<img[^>]+(?:data-src|src)="([^"]+)"/gi)];
    const imgUrl = imgs.length ? imgs[imgs.length - 1][1] : null;
    const mn = b.match(/class="merchant-name"[^>]*>([\s\S]*?)<\/div>/i);
    const mc = b.match(/class="merchant-number"[^>]*>(\d+)/i);
    const merchants = mc ? Number(mc[1]) : 1;
    const seller = mn ? xmlDec(mn[1].replace(/<[^>]+>/g, '').trim()) : (merchants > 1 ? `${merchants} nơi bán` : 'Shop VN');
    const href = a[1].startsWith('http') ? a[1] : 'https://websosanh.vn' + a[1];
    out.push({
      key,
      platform: 'VN (Websosanh)',
      name,
      price,
      original_price: null,
      discount: 0,
      sold: 0,
      merchants,
      rating: 0,
      reviews: 0,
      brand: '',
      seller,
      category: '',
      image: imgUrl ? fixUrl(imgUrl.replace(/&amp;/g, '&')) : null,
      url: href,
    });
  }
  return out;
}

// ---------- Nguồn hàng Trung Quốc ----------
async function getHTML(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Accept: 'text/html' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const html = await r.text();
  if (/captcha|punish|_____tmd_____/i.test(html.slice(0, 4000))) throw new Error('bị chặn (captcha)');
  return html;
}
// Lấy một khối JSON (mảng/đối tượng) bắt đầu ngay sau `marker` trong chuỗi HTML
function sliceJSON(s, marker) {
  const start = s.indexOf(marker);
  if (start < 0) return null;
  let i = start + marker.length, d = 0;
  const begin = i;
  for (; i < s.length; i++) {
    const c = s[i];
    if (c === '"') { i++; while (i < s.length && s[i] !== '"') { if (s[i] === '\\') i++; i++; } continue; }
    if (c === '[' || c === '{') d++;
    else if (c === ']' || c === '}') { d--; if (d === 0) break; }
  }
  return JSON.parse(s.slice(begin, i + 1));
}
const soldNum = (t) => { const m = String(t || '').replace(/,/g, '').match(/([\d.]+)\s*(k|万)?/i); if (!m) return 0;
  return Math.round(parseFloat(m[1]) * (m[2] ? (m[2] === '万' ? 10000 : 1000) : 1)); };
const fixUrl = (u) => (u && u.startsWith('//') ? 'https:' + u : u);
// Ảnh ae01.alicdn.com bị chặn (403) khi xem từ VN -> đổi sang máy chủ ảnh aliexpress-media (cùng đường dẫn)
const aliImg = (u) => fixUrl(u)?.replace(/^https?:\/\/ae\d*\.alicdn\.com\/kf\//, 'https://ae-pic-a1.aliexpress-media.com/kf/');

// AliExpress: hàng bán lẻ từ TQ, sắp theo số đơn
async function aliexpress(en) {
  // AliExpress chặn khi tìm dồn dập: giãn cách và thử lại tối đa 3 lần
  let html;
  for (let t = 0; ; t++) {
    try { await sleep(3000 + Math.random() * 2000); html = await aliexpressPage(en); break; }
    catch (e) { if (t >= 2 || !/captcha/.test(e.message)) throw e; console.log(`  … AliExpress chặn tạm, chờ ${20 * (t + 1)}s rồi thử lại`); await sleep(20000 * (t + 1)); }
  }
  return html;
}
async function aliexpressPage(en) {
  const html = await getHTML(`https://www.aliexpress.com/w/wholesale-${encodeURIComponent(en.trim().replace(/\s+/g, '-'))}.html?SortType=total_tranpro_desc`);
  const items = sliceJSON(html, '"itemList":{"content":') || [];
  return items.filter((x) => x.productId && x.title).map((x) => ({
    id: x.productId,
    name: x.title.displayTitle,
    price: x.prices?.salePrice?.minPrice ?? null,
    currency: x.prices?.salePrice?.currencyCode || '',
    price_text: x.prices?.salePrice?.formattedPrice || '',
    sold: soldNum(x.trade?.tradeDesc),
    sold_text: x.trade?.tradeDesc || '',
    rating: x.evaluation?.starRating || 0,
    image: aliImg(x.image?.imgUrl),
    url: `https://www.aliexpress.com/item/${x.productId}.html`,
  })).sort((a, b) => b.sold - a.sold).slice(0, 20);
}

// Made-in-China: giá sỉ từ xưởng + số lượng đặt tối thiểu (MOQ)
async function madeInChina(en) {
  const slug = en.trim().split(/\s+/).map((w) => w[0].toUpperCase() + w.slice(1)).join('_');
  const html = await getHTML(`https://www.made-in-china.com/products-search/hot-china-products/${encodeURIComponent(slug)}.html`);
  const parts = html.split('class="product-name"');
  const out = [];
  for (let i = 1; i < parts.length && out.length < 20; i++) {
    const before = parts[i - 1].slice(-6000), b = parts[i].slice(0, 6000);
    const a = b.match(/<a title="([^"]*)" href="([^"]+)"/);
    if (!a) continue;
    const price = b.match(/class="price">\s*US\$<span>([\d.,]+)<\/span>(?:-<span>([\d.,]+)<\/span>)?/);
    const moq = b.match(/moq-new"><span class="attribute"><span>([^<]+)<\/span>/);
    const company = b.match(/class="compnay-name"><span>([^<]+)<\/span>/);
    const imgs = [...before.matchAll(/(?:data-original|src)="((?:https?:)?\/\/image\.made-in-china\.com\/[^"]+)"/g)];
    const dec = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    out.push({
      name: dec(a[1]),
      url: a[2],
      price_min: price ? parseFloat(price[1].replace(/,/g, '')) : null,
      price_max: price?.[2] ? parseFloat(price[2].replace(/,/g, '')) : null,
      currency: 'USD',
      moq: moq ? moq[1].trim() : '',
      supplier: company ? dec(company[1]) : '',
      image: imgs.length ? fixUrl(imgs[imgs.length - 1][1]) : null,
    });
  }
  return out;
}

// ---------- Bộ giải mã XML dùng chung (Google Trends & Google News RSS) ----------
const xmlTag = (s, t) => (s.match(new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)</${t}>`)) || [])[1]?.trim() || '';
const xmlDec1 = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;/gi, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const xmlDec = (s) => xmlDec1(xmlDec1(s));

// ---------- Google Trends: tìm kiếm đang nổi ở VN ----------
async function googleTrends() {
  const r = await fetch('https://trends.google.com/trending/rss?geo=VN', { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const xml = await r.text();
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => ({
    term: xmlDec(xmlTag(m[1], 'title')),
    traffic: xmlTag(m[1], 'ht:approx_traffic'),
    news: xmlDec(xmlTag(m[1], 'ht:news_item_title')),
    news_url: xmlDec(xmlTag(m[1], 'ht:news_item_url')),
    date: xmlTag(m[1], 'pubDate'),
  }));
}

// ---------- So sánh hiệu suất tương đối với BTC ----------
// Tính % thay đổi của tỷ giá Tài_sản / BTC: nếu > 0 nghĩa là tăng mạnh hơn (hoặc giảm ít hơn) BTC
const round2 = (n) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 100) / 100);
const relVsBtc = (assetPct, btcPct) => (assetPct != null && btcPct != null && (100 + btcPct) > 0)
  ? round2((((100 + assetPct) / (100 + btcPct)) - 1) * 100)
  : null;
const pctChange = (cur, base) => (cur != null && base > 0) ? round2(((cur - base) / base) * 100) : null;

// ---------- Yahoo Finance: dữ liệu cổ phiếu Xe điện, AI (và dự phòng BTC-USD) ----------
async function yahooChart(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1mo&interval=1d`;
  const j = await getJSON(url);
  const res = j?.chart?.result?.[0];
  if (!res) throw new Error('không có dữ liệu');
  const meta = res.meta || {};
  const rawCloses = res.indicators?.quote?.[0]?.close || [];
  const rawTs = res.timestamp || [];
  const points = [];
  for (let i = 0; i < rawCloses.length; i++) {
    const v = rawCloses[i], ts = rawTs[i];
    if (typeof v === 'number' && Number.isFinite(v) && ts) {
      points.push({ d: vnDate(new Date(ts * 1000)), v: Math.round(v * 100) / 100 });
    }
  }
  const closes = rawCloses.filter((x) => typeof x === 'number' && Number.isFinite(x));
  const price = meta.regularMarketPrice ?? closes[closes.length - 1] ?? null;
  if (price == null) throw new Error('thiếu giá');
  const prev1 = meta.regularMarketPreviousClose
    ?? (closes.length >= 2 ? closes[closes.length - 2] : meta.chartPreviousClose);
  const base7 = closes.length >= 6 ? closes[closes.length - 6] : (closes[0] ?? meta.chartPreviousClose);
  const base30 = meta.chartPreviousClose ?? closes[0];
  return {
    symbol: meta.symbol || symbol,
    currency: meta.currency || 'USD',
    price,
    change_24h: pctChange(price, prev1),
    change_7d: pctChange(price, base7),
    change_30d: pctChange(price, base30),
    high_52w: meta.fiftyTwoWeekHigh ?? null,
    low_52w: meta.fiftyTwoWeekLow ?? null,
    spark: closes.slice(-14).map((x) => Math.round(x * 100) / 100),
    points,
  };
}

// ---------- Thị trường Crypto (CoinGecko + Fear & Greed + so sánh BTC) ----------
async function collectCrypto(cfgCoins, usdVnd, prevCrypto, errors) {
  const list = Array.isArray(cfgCoins) && cfgCoins.length ? cfgCoins : [
    { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', group: 'Chuẩn BTC' },
  ];
  const ids = [...new Set(['bitcoin', ...list.map((c) => c.id)])].join(',');
  let marketRows = [];
  try {
    marketRows = await getJSON(`https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${encodeURIComponent(ids)}&per_page=100&price_change_percentage=24h,7d,30d,1y`);
  } catch (e) {
    errors.push('Crypto CoinGecko: ' + e.message);
  }
  const byId = new Map(marketRows.map((x) => [x.id, x]));

  let globalData = prevCrypto?.global || null;
  try {
    await sleep(400);
    const g = (await getJSON('https://api.coingecko.com/api/v3/global'))?.data;
    if (g) {
      globalData = {
        total_mcap_usd: g.total_market_cap?.usd ?? null,
        total_vol_usd: g.total_volume?.usd ?? null,
        mcap_change_24h: round2(g.market_cap_change_percentage_24h_usd),
        btc_dominance: round2(g.market_cap_percentage?.btc),
        eth_dominance: round2(g.market_cap_percentage?.eth),
      };
    }
  } catch (e) {
    errors.push('Crypto Global: ' + e.message);
  }

  let fng = prevCrypto?.fng || null;
  try {
    const f = await getJSON('https://api.alternative.me/fng/?limit=7');
    if (f?.data?.length) {
      fng = {
        value: Number(f.data[0].value),
        label: f.data[0].value_classification,
        history: f.data.map((x) => Number(x.value)).reverse(),
      };
    }
  } catch (e) {
    errors.push('Fear & Greed: ' + e.message);
  }

  // Chuẩn BTC để đối chiếu toàn thị trường (ưu tiên CoinGecko, dự phòng Yahoo BTC-USD)
  let btc = null;
  const cgBtc = byId.get('bitcoin');
  if (cgBtc?.current_price) {
    btc = {
      price_usd: cgBtc.current_price,
      price_vnd: Math.round(cgBtc.current_price * usdVnd),
      change_24h: round2(cgBtc.price_change_percentage_24h_in_currency ?? cgBtc.price_change_percentage_24h),
      change_7d: round2(cgBtc.price_change_percentage_7d_in_currency),
      market_cap: cgBtc.market_cap ?? null,
      volume_24h: cgBtc.total_volume ?? null,
      dominance: globalData?.btc_dominance ?? null,
      image: cgBtc.image || '',
      ath: cgBtc.ath ?? null,
      ath_change_pct: round2(cgBtc.ath_change_percentage),
      ath_date: cgBtc.ath_date || '',
      circulating_supply: cgBtc.circulating_supply ?? null,
      max_supply: cgBtc.max_supply ?? 21000000,
    };
  } else {
    try {
      const yBtc = await yahooChart('BTC-USD');
      btc = {
        price_usd: yBtc.price,
        price_vnd: Math.round(yBtc.price * usdVnd),
        change_24h: yBtc.change_24h,
        change_7d: yBtc.change_7d,
        market_cap: prevCrypto?.btc?.market_cap ?? null,
        volume_24h: prevCrypto?.btc?.volume_24h ?? null,
        dominance: globalData?.btc_dominance ?? null,
        image: prevCrypto?.btc?.image || '',
        ath: prevCrypto?.btc?.ath ?? null,
        ath_change_pct: prevCrypto?.btc?.ath_change_pct ?? null,
        ath_date: prevCrypto?.btc?.ath_date || '',
        circulating_supply: prevCrypto?.btc?.circulating_supply ?? null,
        max_supply: prevCrypto?.btc?.max_supply ?? 21000000,
      };
    } catch {
      btc = prevCrypto?.btc || null;
    }
  }

  const btcPrice = btc?.price_usd || 0;
  const coins = list.map((cfg) => {
    const m = byId.get(cfg.id);
    if (!m) return prevCrypto?.coins?.find((x) => x.id === cfg.id) || null;
    const p = m.current_price;
    const c24 = round2(m.price_change_percentage_24h_in_currency ?? m.price_change_percentage_24h);
    const c7 = round2(m.price_change_percentage_7d_in_currency);
    return {
      id: cfg.id,
      symbol: (cfg.symbol || m.symbol || '').toUpperCase(),
      name: cfg.name || m.name,
      group: cfg.group || 'Crypto',
      image: m.image || '',
      price_usd: p,
      price_vnd: p != null ? Math.round(p * usdVnd) : null,
      price_btc: (p != null && btcPrice > 0) ? p / btcPrice : null,
      units_per_btc: (p > 0 && btcPrice > 0) ? btcPrice / p : null,
      change_24h: c24,
      change_7d: c7,
      change_30d: round2(m.price_change_percentage_30d_in_currency),
      change_1y: round2(m.price_change_percentage_1y_in_currency),
      high_24h: m.high_24h ?? null,
      low_24h: m.low_24h ?? null,
      vs_btc_24h: cfg.id === 'bitcoin' ? 0 : relVsBtc(c24, btc?.change_24h),
      vs_btc_7d: cfg.id === 'bitcoin' ? 0 : relVsBtc(c7, btc?.change_7d),
      market_cap: m.market_cap ?? null,
      fdv: m.fully_diluted_valuation ?? null,
      circulating_supply: m.circulating_supply ?? null,
      total_supply: m.total_supply ?? null,
      max_supply: m.max_supply ?? null,
      ath: m.ath ?? null,
      ath_change_pct: round2(m.ath_change_percentage),
      ath_date: m.ath_date || '',
      volume_24h: m.total_volume ?? null,
      rank: m.market_cap_rank ?? null,
      url: `https://www.coingecko.com/en/coins/${encodeURIComponent(cfg.id)}`,
    };
  }).filter(Boolean);

  let trending = prevCrypto?.trending || [];
  try {
    await sleep(400);
    const tr = await getJSON('https://api.coingecko.com/api/v3/search/trending');
    const aiRe = /\b(ai|gpt|bot|neural|agent|gpu|compute|depin|iot|auto|ev|mob|robot|render|tao|fet|near|dimo|peaq)\b/i;
    if (tr?.coins?.length) {
      trending = tr.coins.slice(0, 10).map(({ item }) => {
        const pUsd = typeof item.data?.price === 'number' ? item.data.price : null;
        const c24 = round2(item.data?.price_change_percentage_24h?.usd);
        return {
          id: item.id,
          symbol: (item.symbol || '').toUpperCase(),
          name: item.name,
          rank: item.market_cap_rank ?? null,
          image: item.thumb || item.small || '',
          price_usd: pUsd,
          price_btc: (pUsd != null && btcPrice > 0) ? pUsd / btcPrice : (item.price_btc ?? null),
          change_24h: c24,
          vs_btc_24h: relVsBtc(c24, btc?.change_24h),
          is_ai_ev: aiRe.test(`${item.name} ${item.symbol} ${item.data?.content?.title || ''}`),
          url: `https://www.coingecko.com/en/coins/${encodeURIComponent(item.id)}`,
        };
      });
    }
  } catch (e) {
    errors.push('Crypto Trending: ' + e.message);
  }

  let news_vi = prevCrypto?.news_vi || [];
  try {
    news_vi = await googleNews('("Bitcoin" OR "Ethereum" OR "Solana" OR "tiền mã hóa" OR "tiền số" OR "crypto") when:7d', 'vi', 'VN', 'VN:vi', 12);
  } catch (e) {
    errors.push('Crypto News VI: ' + e.message);
  }

  const COIN_NEWS_QUERIES = {
    BTC: { q: '("Bitcoin" OR "BTC") ("tiền số" OR crypto OR ETF) when:7d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    ETH: { q: '("Ethereum" OR "ETH") ("tiền số" OR crypto OR ETF OR Layer) when:14d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    SOL: { q: '("Solana" OR "SOL crypto") when:14d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    BNB: { q: '("BNB" OR "BNB Chain" OR "Binance") crypto when:14d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    XRP: { q: '("XRP" OR "Ripple") crypto when:14d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    TAO: { q: '("Bittensor" OR "TAO token" OR "TAO crypto") when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    FET: { q: '("Fetch.ai" OR "Artificial Superintelligence Alliance" OR "FET token") when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    RENDER: { q: '("Render Network" OR "RENDER token" OR "RNDR") crypto when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    NEAR: { q: '("NEAR Protocol" OR "NEAR token" OR "NEAR blockchain") when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    IOTX: { q: '("IoTeX" OR "IOTX") (crypto OR DePIN OR blockchain) when:60d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    DIMO: { q: '("DIMO" AND (DePIN OR crypto OR vehicle OR blockchain)) when:60d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    PEAQ: { q: '("peaq" AND (DePIN OR blockchain OR "Machine Economy" OR token)) when:60d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    VET: { q: '("VeChain" OR "VET crypto" OR "VeBetterDAO") when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
  };
  const coin_news = { ...(prevCrypto?.coin_news || {}) };
  for (let i = 0; i < list.length; i += 6) {
    const chunk = list.slice(i, i + 6);
    await Promise.all(chunk.map(async (cfg) => {
      const sym = (cfg.symbol || '').toUpperCase();
      if (!sym) return;
      const spec = COIN_NEWS_QUERIES[sym] || { q: `("${cfg.name}" OR "${sym} crypto") when:30d`, hl: 'en-US', gl: 'US', ceid: 'US:en' };
      try {
        const items = await googleNews(spec.q, spec.hl, spec.gl, spec.ceid, 4);
        if (items.length) {
          coin_news[sym] = items.map((it) => ({ ...it, lang: spec.hl.startsWith('vi') ? 'vi' : 'en' }));
        }
      } catch (e) {
        errors.push(`Crypto News ${sym}: ${e.message}`);
      }
    }));
    if (i + 6 < list.length) await sleep(160);
  }

  const CRYPTO_X_SPECS = {
    BTC: { handles: ['michael_saylor', 'jack'], q: '("Michael Saylor" OR "Jack Dorsey") Bitcoin (X OR posted OR tweet OR says) when:14d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    ETH: { handles: ['VitalikButerin', 'ethereum'], q: '"Vitalik Buterin" (X OR Ethereum OR posted OR says) when:14d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    SOL: { handles: ['aeyakovenko', 'solana'], q: '("Anatoly Yakovenko" OR "Raj Gokal") Solana (X OR says OR posted) when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    BNB: { handles: ['cz_binance', 'heyibinance'], q: '("Changpeng Zhao" OR "CZ") (X OR BNB OR Binance OR posted) when:14d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    XRP: { handles: ['bgarlinghouse', 'JoelKatz'], q: '("Brad Garlinghouse" OR "David Schwartz") (XRP OR Ripple) (X OR posted OR says) when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    LINK: { handles: ['SergeyNazarov', 'chainlink'], q: '"Sergey Nazarov" Chainlink (X OR says OR posted) when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    TRX: { handles: ['justinsuntron', 'trondao'], q: '"Justin Sun" TRON (X OR says OR posted) when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    DOGE: { handles: ['elonmusk', 'dogecoin'], q: '"Elon Musk" Dogecoin (X OR says OR posted) when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    ADA: { handles: ['IOHK_Charles', 'Cardano'], q: '"Charles Hoskinson" Cardano (X OR says OR posted) when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    AVAX: { handles: ['el33th4xor', 'avax'], q: '"Emin Gün Sirer" Avalanche (X OR says OR posted) when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    SUI: { handles: ['EmanAbio', 'SuiNetwork'], q: '("Evan Cheng" OR "Adeniyi Abiodun") Sui (X OR crypto) when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    HYPE: { handles: ['chameleon_jeff', 'HyperliquidX'], q: '"Jeff Yan" Hyperliquid (X OR says OR posted) when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    UNI: { handles: ['haydenzadams', 'Uniswap'], q: '"Hayden Adams" Uniswap (X OR says OR posted) when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    AAVE: { handles: ['StaniKulechov', 'aave'], q: '"Stani Kulechov" Aave (X OR says OR posted) when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    WLD: { handles: ['sama', 'worldcoin'], q: '"Sam Altman" (Worldcoin OR World) (X OR says) when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    TAO: { handles: ['opentensor', 'const_reborn'], q: '("Jacob Steeves" OR "Bittensor" OR "OpenTensor") (X OR founder OR says) when:60d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    FET: { handles: ['HMsheikh4', 'Fetch_ai'], q: '("Humayun Sheikh" OR "Ben Goertzel") ("Fetch.ai" OR "ASI Alliance") when:60d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    RENDER: { handles: ['JulesUrbach', 'rendernetwork'], q: '"Jules Urbach" ("Render Network" OR OTOY OR AI) when:60d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    NEAR: { handles: ['ilblackdragon', 'NEARProtocol'], q: '"Illia Polosukhin" ("NEAR Protocol" OR AI OR X) when:60d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    IOTX: { handles: ['raullen', 'iotex_io'], q: '"Raullen Chai" (IoTeX OR DePIN OR AI) when:90d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    DIMO: { handles: ['DIMO_Network', 'andychatham'], q: '("Andy Chatham" OR "Alex Rawitz" OR "DIMO Network") (DePIN OR vehicle) when:90d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    PEAQ: { handles: ['peaq', 'tillwendler'], q: '("Till Wendler" OR "Max Thake" OR "peaq") DePIN when:90d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    VET: { handles: ['sunshinelu24', 'vechainofficial'], q: '"Sunny Lu" (VeChain OR VET OR X) when:60d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
  };
  const x_posts = await collectXMap(CRYPTO_X_SPECS, prevCrypto?.x_posts || {}, 6);

  console.log(`✓ Crypto: BTC $${btc?.price_usd?.toLocaleString('en-US') ?? '?'} (${btc?.change_24h ?? '?'}%), ${coins.length} coin theo dõi, ${trending.length} coin trending, ${news_vi.length} tin chung, ${Object.keys(coin_news).length} mã có tin riêng, ${Object.keys(x_posts).length} mã có tin X/CEO` + (fng ? `, F&G ${fng.value} (${fng.label})` : ''));
  return { btc, global: globalData, fng, coins, trending, news_vi, coin_news, x_posts };
}

// ---------- Google News RSS: tin tức nóng thị trường Xe điện & AI ----------
const PRESS_NOISE_RE = /(?:^|\s)(sốc|chấn động|ngỡ ngàng|cười xỉu|showbiz|hoa hậu|ca sĩ|diễn viên|bóng đá|tử vi|trúng số|xổ số|vietlott|bắt tạm giam|khởi tố vụ án|gây bão mạng|lộ diện chân dung|giật mình trước|hot girl|clip nóng|drama)(?:\s|$|[:!?,.-])/i;
function cleanPressSummary(raw, title = '') {
  const decoded = xmlDec(String(raw || ''));
  const txt = decoded
    .replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, (m) => (/news\.google\.com|http/i.test(m) ? ' ' : m.replace(/<[^>]+>/g, ' ')))
    .replace(/<[^>]+>/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!txt || txt.length < 35 || /<a\b|href=/i.test(txt)) return '';
  if (title && fold(txt).startsWith(fold(title).slice(0, 35)) && txt.length < title.length + 45) return '';
  return txt.length > 220 ? txt.slice(0, 217).trim() + '…' : txt;
}

async function googleNews(query, hl, gl, ceid, limit = 10) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${hl}&gl=${gl}&ceid=${encodeURIComponent(ceid)}`;
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const xml = await r.text();
  const seen = new Set();
  const out = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const rawTitle = xmlDec(xmlTag(m[1], 'title'));
    const source = xmlDec(xmlTag(m[1], 'source'));
    // Google News thường ghép "Tiêu đề - Tên báo" -> tách gọn tên báo
    const title = source && rawTitle.endsWith(' - ' + source) ? rawTitle.slice(0, -(' - ' + source).length) : rawTitle;
    const key = fold(title).slice(0, 60);
    if (!title || seen.has(key) || PRESS_NOISE_RE.test(title)) continue;
    seen.add(key);
    const summary = cleanPressSummary(xmlTag(m[1], 'description'), title);
    out.push({
      title,
      source,
      url: xmlDec(xmlTag(m[1], 'link')),
      date: xmlTag(m[1], 'pubDate'),
      ...(summary ? { summary } : {}),
    });
    if (out.length >= limit) break;
  }
  return out;
}

// ---------- Thu thập bài đăng X (Twitter) & phát ngôn mới nhất của CEO / Nhà sáng lập ----------
function stripHtmlText(html) {
  return xmlDec(String(html || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

async function fetchXFeedServer(handle, limit = 4) {
  if (!handle) return [];
  try {
    const r = await fetch(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent('https://x.com/' + handle)}`, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(6500),
    });
    if (!r.ok) return [];
    const j = await r.json();
    if (j?.status !== 'ok' || !Array.isArray(j.items)) return [];
    const author = (j.feed?.title || '').replace(/\s*\(@[^)]+\)\s*$/, '').trim() || ('@' + handle);
    const avatar = j.feed?.image || '';
    const followers = j.feed?.stats?.followers || null;
    return j.items.slice(0, limit).map((it) => {
      const raw = stripHtmlText(it.description || it.title || '');
      const text = raw.length > 260 ? raw.slice(0, 257) + '…' : raw;
      const link = String(it.link || '').replace(/^https?:\/\/(?:xcancel\.com|nitter\.[^/]+)\//i, 'https://x.com/');
      return {
        kind: 'x_post',
        handle,
        author,
        avatar,
        followers,
        title: text || it.title || '',
        url: link || `https://x.com/${handle}`,
        date: it.pubDate ? new Date(it.pubDate.replace(' ', 'T') + 'Z').toISOString() : '',
        stats: it.stats ? { likes: it.stats.likes || 0, shares: it.stats.shares || 0, comments: it.stats.comments || 0, views: it.stats.views || 0 } : null,
      };
    }).filter((x) => x.title && x.url);
  } catch { return []; }
}

const VI_DIACRITIC_RE = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
function needsViTr(text) {
  const s = String(text || '').trim();
  if (!s || VI_DIACRITIC_RE.test(s)) return false;
  return (s.match(/[A-Za-z]/g) || []).length >= 4;
}
function polishViFinance(vi) {
  return String(vi || '')
    .replace(/khôi phục qua mạng xã hội|khôi phục xã hội/gi, 'khôi phục ví qua người tin cậy (Social Recovery)')
    .replace(/trừu tượng hóa tài khoản/gi, 'tài khoản ví thông minh (Account Abstraction)')
    .replace(/\bAA riêng tư(?=$|[\s.,:;!?)\]])/gi, 'ví thông minh riêng tư (Private AA)')
    .replace(/bằng chứng không có kiến thức|chứng minh không kiến thức|không kiến thức/gi, 'bằng chứng không tiết lộ (Zero-Knowledge / ZK)')
    .replace(/mã thông báo/gi, 'token')
    .replace(/mùa đông chí/gi, 'Đông chí')
    .replace(/thị trường bò/gi, 'thị trường tăng giá (Bull)')
    .replace(/thị trường gấu/gi, 'thị trường giảm giá (Bear)')
    .replace(/chữ ký đơn/gi, 'ví 1 chữ ký (singlesig)')
    .replace(/chữ ký nhiều chữ ký|nhiều chữ ký|đa chữ ký/gi, 'ví đa chữ ký (multisig)')
    .replace(/(?:giao thức\s+)?(?:làm xáo trộn|làm rối mã)/gi, 'giao thức mã hóa ẩn logic (obfuscation)')
    .replace(/hậu lượng tử|sau lượng tử/gi, 'chống máy tính lượng tử (Post-Quantum)')
    .replace(/công ty nhàm chán/gi, 'The Boring Company')
    .replace(/\s+/g, ' ')
    .trim();
}
async function translateEnToViServer(text) {
  if (!needsViTr(text)) return '';
  const q = String(text).slice(0, 420);
  try {
    const r = await fetch(`https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=vi&q=${encodeURIComponent(q)}`, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(5500),
    });
    if (r.ok) {
      const j = await r.json();
      const raw = Array.isArray(j) ? (Array.isArray(j[0]) ? j[0][0] : j[0]) : '';
      if (raw && typeof raw === 'string' && raw.trim() !== q.trim()) return polishViFinance(raw);
    }
  } catch {}
  try {
    const r = await fetch(`https://api.mymemory.translated.net/get?langpair=en|vi&q=${encodeURIComponent(q)}`, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(5500),
    });
    if (r.ok) {
      const j = await r.json();
      const raw = j?.responseData?.translatedText || '';
      if (raw && !/MYMEMORY WARNING/i.test(raw) && raw.trim() !== q.trim()) return polishViFinance(raw);
    }
  } catch {}
  return '';
}

async function collectXMap(specs, prevMap = {}, chunkSize = 4) {
  const out = { ...(prevMap || {}) };
  const prevTr = new Map();
  for (const arr of Object.values(prevMap || {})) {
    for (const it of arr || []) if (it?.title && it?.title_vi) prevTr.set(it.title, it.title_vi);
  }
  const entries = Object.entries(specs || {});
  for (let i = 0; i < entries.length; i += chunkSize) {
    const chunk = entries.slice(i, i + chunkSize);
    await Promise.all(chunk.map(async ([sym, spec]) => {
      const collected = [];
      for (const h of (spec.handles || []).slice(0, 2)) {
        const posts = await fetchXFeedServer(h, 4);
        if (posts.length) {
          collected.push(...posts);
          if (collected.length >= 4) break;
        }
      }
      if (collected.length < 3 && spec.q) {
        try {
          const g = await googleNews(spec.q, spec.hl || 'en-US', spec.gl || 'US', spec.ceid || 'US:en', 4);
          for (const it of g) {
            collected.push({
              kind: 'ceo_news',
              handle: spec.handles?.[0] || '',
              author: it.source || 'Tin CEO / X',
              title: it.title,
              url: it.url,
              date: it.date,
              lang: (spec.hl || '').startsWith('vi') ? 'vi' : 'en',
            });
          }
        } catch {}
      }
      if (collected.length) {
        const seen = new Set();
        const dedup = [];
        for (const it of collected) {
          const k = fold(it.title || '').slice(0, 64);
          if (!k || seen.has(k)) continue;
          seen.add(k);
          dedup.push(it);
        }
        dedup.sort((a, b) => (Date.parse(b.date || '') || 0) - (Date.parse(a.date || '') || 0));
        const top = dedup.slice(0, 6);
        await Promise.all(top.map(async (it) => {
          if (!needsViTr(it.title)) return;
          if (prevTr.has(it.title)) { it.title_vi = prevTr.get(it.title); return; }
          const vi = await translateEnToViServer(it.title);
          if (vi) { it.title_vi = vi; prevTr.set(it.title, vi); }
        }));
        out[sym] = top;
      }
    }));
    if (i + chunkSize < entries.length) await sleep(220);
  }
  return out;
}

const EV_AI_THEMES = [
  { id: 'robotaxi', label: 'Robotaxi & Xe tự lái (FSD / ADAS)', re: /robotaxi|self[- ]driving|autonomous|fsd|adas|tự lái|waymo|cybercab|mobileye/i },
  { id: 'vinfast', label: 'VinFast & Xe điện Việt Nam', re: /vinfast|vfs|xe máy điện|xe điện việt|trạm sạc|v-green|dat bike|yadea|selex/i },
  { id: 'byd_cn', label: 'BYD & Xe điện Trung Quốc', re: /\bbyd\b|xpeng|li auto|\bnio\b|xiaomi.*(ev|su7|xe điện)|trung quốc.*xe điện|chinese ev/i },
  { id: 'ai_chip', label: 'AI Chip & Xe thông minh (Smart EV)', re: /\bai\b|nvidia|smart ev|cockpit|trí tuệ nhân tạo|xe thông minh|llm|agent/i },
  { id: 'battery', label: 'Pin thể rắn & Sạc siêu nhanh', re: /solid[- ]state|pin thể rắn|lithium|battery|sạc nhanh|đổi pin|catl|quantumscape/i },
  { id: 'tesla', label: 'Tesla & Hệ sinh thái AI', re: /tesla|tsla|elon musk|optimus|megapack/i },
];

async function collectEvAi(cfgStocks, usdVnd, btc, prevEvAi, errors) {
  const list = Array.isArray(cfgStocks) ? cfgStocks : [];
  const btcPrice = btc?.price_usd || 0;
  let hkdUsd = 0.1285;
  if (list.some((s) => /\.HK$/i.test(s.symbol))) {
    try { hkdUsd = (await yahooChart('HKDUSD=X')).price || 0.1285; } catch {}
  }

  const stocks = [];
  for (const cfg of list) {
    try {
      const q = await yahooChart(cfg.symbol);
      const priceUsd = q.currency === 'HKD' ? q.price * hkdUsd : q.price;
      stocks.push({
        symbol: cfg.symbol,
        name: cfg.name || cfg.symbol,
        group: cfg.group || 'EV',
        note: cfg.note || '',
        currency: 'USD',
        price_usd: round2(priceUsd),
        price_vnd: Math.round(priceUsd * usdVnd),
        price_btc: btcPrice > 0 ? priceUsd / btcPrice : null,
        shares_per_btc: (priceUsd > 0 && btcPrice > 0) ? round2(btcPrice / priceUsd) : null,
        change_24h: q.change_24h,
        change_7d: q.change_7d,
        change_30d: q.change_30d,
        vs_btc_24h: relVsBtc(q.change_24h, btc?.change_24h),
        vs_btc_7d: relVsBtc(q.change_7d, btc?.change_7d),
        high_52w: q.high_52w != null ? round2(q.currency === 'HKD' ? q.high_52w * hkdUsd : q.high_52w) : null,
        low_52w: q.low_52w != null ? round2(q.currency === 'HKD' ? q.low_52w * hkdUsd : q.low_52w) : null,
        spark: q.spark,
        _pts: cfg.symbol === 'TSLA' ? q.points : undefined,
        url: `https://finance.yahoo.com/quote/${encodeURIComponent(cfg.symbol)}`,
      });
    } catch (e) {
      errors.push(`Cổ phiếu ${cfg.symbol}: ${e.message}`);
      const old = prevEvAi?.stocks?.find((x) => x.symbol === cfg.symbol);
      if (old) stocks.push(old);
    }
    await sleep(250);
  }

  let newsVn = prevEvAi?.news_vn || [];
  try {
    newsVn = await googleNews('("xe điện" OR VinFast OR BYD OR "xe máy điện" OR "trạm sạc") when:7d', 'vi', 'VN', 'VN:vi', 10);
  } catch (e) { errors.push('Tin Xe điện VN: ' + e.message); }

  let newsAi = prevEvAi?.news_ai || [];
  try {
    newsAi = await googleNews('("electric vehicle" AI OR robotaxi OR "autonomous EV" OR "Tesla FSD" OR "smart EV" OR "solid state battery") when:7d', 'en-US', 'US', 'US:en', 10);
  } catch (e) { errors.push('Tin Xe điện AI: ' + e.message); }

  // Xếp hạng chủ đề đang hot nhất trong lĩnh vực Xe điện & AI dựa trên tần suất tin tức 7 ngày qua
  const allNews = [...newsVn, ...newsAi];
  const hotTopics = EV_AI_THEMES.map((t) => {
    const matched = allNews.filter((n) => t.re.test(n.title));
    return { id: t.id, label: t.label, count: matched.length, sample: matched[0]?.title || '', sample_url: matched[0]?.url || '' };
  }).filter((t) => t.count > 0).sort((a, b) => b.count - a.count);

  const EV_NEWS_QUERIES = {
    TSLA: { q: '("Tesla" OR "TSLA") (EV OR FSD OR Robotaxi OR Optimus OR earnings) when:14d', hq: '("Tesla") (hiring OR jobs OR layoffs OR factory OR engineers OR workforce) when:60d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    VFS: { q: '("VinFast" OR "VFS") ("xe điện" OR "doanh số" OR "nhà máy" OR "cổ phiếu") when:30d', hq: '("VinFast") ("tuyển dụng" OR "nhân sự" OR "nhà máy" OR "mở rộng" OR hiring) when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    BYDDY: { q: '("BYD") ("electric vehicle" OR EV OR battery OR sales) when:14d', hq: '("BYD") (hiring OR workforce OR factory OR "jobs" OR expansion) when:60d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    XPEV: { q: '("XPeng" OR "XPEV") (EV OR AI OR autonomous OR deliveries) when:30d', hq: '("XPeng") (hiring OR engineers OR AI talent OR workforce OR expansion) when:90d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    LI: { q: '("Li Auto") (EV OR deliveries OR autonomous OR earnings) when:30d', hq: '("Li Auto") (hiring OR workforce OR engineers OR layoffs OR expansion) when:90d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    NIO: { q: '("NIO") (EV OR "battery swap" OR deliveries OR earnings) when:30d', hq: '("NIO") (hiring OR workforce OR jobs OR expansion OR layoffs) when:90d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    RIVN: { q: '("Rivian" OR "RIVN") (EV OR R2 OR Volkswagen OR deliveries) when:30d', hq: '("Rivian") (hiring OR jobs OR factory OR workforce OR layoffs) when:90d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    NVDA: { q: '("NVIDIA" OR "NVDA") (AI OR Blackwell OR Rubin OR DRIVE OR earnings) when:14d', hq: '("NVIDIA") (hiring OR jobs OR engineers OR workforce OR Vietnam) when:60d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    MBLY: { q: '("Mobileye" OR "MBLY") (autonomous OR ADAS OR EV OR Intel) when:30d', hq: '("Mobileye") (hiring OR jobs OR engineers OR workforce OR layoffs) when:90d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    QS: { q: '("QuantumScape" OR "solid-state battery") when:30d', hq: '("QuantumScape") (hiring OR workforce OR jobs OR manufacturing) when:90d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
  };
  const stock_news = { ...(prevEvAi?.stock_news || {}) };
  const stock_hiring = { ...(prevEvAi?.stock_hiring || {}) };
  for (let i = 0; i < list.length; i += 4) {
    const chunk = list.slice(i, i + 4);
    await Promise.all(chunk.map(async (cfg) => {
      const sym = (cfg.symbol || '').toUpperCase();
      if (!sym) return;
      const spec = EV_NEWS_QUERIES[sym] || { q: `("${cfg.name}" OR "${sym}") when:30d`, hq: `("${cfg.name}") (hiring OR jobs OR workforce) when:90d`, hl: 'en-US', gl: 'US', ceid: 'US:en' };
      try {
        const items = await googleNews(spec.q, spec.hl, spec.gl, spec.ceid, 4);
        if (items.length) stock_news[sym] = items.map((it) => ({ ...it, lang: spec.hl.startsWith('vi') ? 'vi' : 'en' }));
      } catch (e) { errors.push(`EV News ${sym}: ${e.message}`); }
      try {
        const hItems = await googleNews(spec.hq, spec.hl, spec.gl, spec.ceid, 3);
        if (hItems.length) stock_hiring[sym] = hItems.map((it) => ({ ...it, lang: spec.hl.startsWith('vi') ? 'vi' : 'en' }));
      } catch {}
    }));
    if (i + 4 < list.length) await sleep(220);
  }

  const EV_X_SPECS = {
    TSLA: { handles: ['elonmusk', 'Tesla'], q: '"Elon Musk" Tesla (X OR posted OR tweet OR Robotaxi OR Optimus) when:14d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    VFS: { handles: ['VinFastofficial', 'VinFastUS'], q: '("Phạm Nhật Vượng" OR "Lê Thị Thu Thủy") VinFast when:60d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    BYDDY: { handles: ['BYDCompany', 'BYD_Global'], q: '("Wang Chuanfu" OR "BYD") (X OR CEO OR says OR announces) when:30d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    XPEV: { handles: ['XPengMotors', 'HeXiaopeng'], q: '"He Xiaopeng" XPeng (AI OR EV OR X OR says) when:60d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    LI: { handles: ['LiAutoOfficial'], q: '"Li Xiang" "Li Auto" (EV OR AI OR says) when:60d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    NIO: { handles: ['NIOGlobal'], q: '"William Li" NIO (EV OR "battery swap" OR says) when:60d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    RIVN: { handles: ['RJScaringe', 'Rivian'], q: '"RJ Scaringe" Rivian (X OR says OR R2 OR EV) when:60d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    NVDA: { handles: ['nvidia', 'NVIDIAAI'], q: '"Jensen Huang" NVIDIA (AI OR X OR says OR keynote) when:14d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    MBLY: { handles: ['Mobileye'], q: '"Amnon Shashua" Mobileye (autonomous OR AI OR says) when:90d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
    QS: { handles: ['QuantumScapeCo'], q: '("Siva Sivaram" OR "Jagdeep Singh") QuantumScape when:90d', hl: 'en-US', gl: 'US', ceid: 'US:en' },
  };
  const x_posts = await collectXMap(EV_X_SPECS, prevEvAi?.x_posts || {}, 4);

  console.log(`✓ Thị trường Xe điện & AI: ${stocks.length} mã cổ phiếu, ${newsVn.length} tin EV VN, ${newsAi.length} tin EV AI, ${Object.keys(stock_news).length} mã có tin riêng, ${Object.keys(x_posts).length} mã có tin X/CEO`);
  return { stocks, news_vn: newsVn, news_ai: newsAi, hot_topics: hotTopics, stock_news, stock_hiring, x_posts };
}

// ---------- Thị trường Chứng khoán Việt Nam (VNDirect + dự phòng Yahoo *.VN + tin CKVN) ----------
async function vndirectHistory(symbol, isIndex = false) {
  const now = Math.floor(Date.now() / 1000);
  const from = now - 45 * 86400;
  const url = `https://dchart-api.vndirect.com.vn/dchart/history?resolution=D&symbol=${encodeURIComponent(symbol)}&from=${from}&to=${now}`;
  let j;
  for (let i = 1; i <= 3; i++) {
    try {
      // VNDirect trả text/plain -> phải gửi Accept: */* để tránh HTTP 406
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      j = await r.json();
      break;
    } catch (e) {
      if (i === 3) throw e;
      await sleep(1000 * i);
    }
  }
  if (j?.s !== 'ok' || !Array.isArray(j.c) || !j.c.length) throw new Error('không có dữ liệu');
  const mult = isIndex ? 1 : 1000;
  const closes = [];
  const points = [];
  for (let i = 0; i < j.c.length; i++) {
    const v = Number(j.c[i]) * mult;
    if (!Number.isFinite(v) || v <= 0) continue;
    closes.push(v);
    if (j.t?.[i]) points.push({ d: vnDate(new Date(j.t[i] * 1000)), v: isIndex ? round2(v) : Math.round(v) });
  }
  if (!closes.length) throw new Error('thiếu giá đóng cửa');
  const n = closes.length;
  const price = closes[n - 1];
  const prev1 = n >= 2 ? closes[n - 2] : price;
  const base7 = closes[Math.max(0, n - 6)];
  const base30 = closes[Math.max(0, n - 22)];
  const vols = Array.isArray(j.v) ? j.v : [];
  const volume = (vols[n - 1] || (n >= 2 ? vols[n - 2] : 0) || 0);
  const lastTs = j.t?.[j.t.length - 1];
  return {
    price: isIndex ? round2(price) : Math.round(price),
    diff_1d: isIndex ? round2(price - prev1) : Math.round(price - prev1),
    change_24h: pctChange(price, prev1),
    change_7d: pctChange(price, base7),
    change_30d: pctChange(price, base30),
    volume: Math.round(volume),
    session_date: lastTs ? vnDate(new Date(lastTs * 1000)) : today,
    spark: closes.slice(-14).map((x) => (isIndex ? round2(x) : Math.round(x))),
    points,
  };
}

const VN_INDICES = [
  { symbol: 'VNINDEX', name: 'VN-Index', exchange: 'HOSE' },
  { symbol: 'VN30', name: 'VN30', exchange: 'Top 30 HOSE' },
  { symbol: 'HNX', name: 'HNX-Index', exchange: 'HNX' },
  { symbol: 'UPCOM', name: 'UPCoM', exchange: 'UPCoM' },
];

async function collectVnStocks(cfgStocks, usdVnd, btc, prevVn, errors) {
  const btcPrice = btc?.price_usd || 0;
  const indices = [];
  for (const idx of VN_INDICES) {
    try {
      const q = await vndirectHistory(idx.symbol, true);
      indices.push({
        ...idx,
        value: q.price,
        diff_1d: q.diff_1d,
        change_24h: q.change_24h,
        change_7d: q.change_7d,
        change_30d: q.change_30d,
        vs_btc_24h: relVsBtc(q.change_24h, btc?.change_24h),
        vs_btc_7d: relVsBtc(q.change_7d, btc?.change_7d),
        session_date: q.session_date,
        spark: q.spark,
        _pts: idx.symbol === 'VNINDEX' ? q.points : undefined,
      });
    } catch (e) {
      errors.push(`Chỉ số ${idx.name}: ${e.message}`);
      const old = prevVn?.indices?.find((x) => x.symbol === idx.symbol);
      if (old) indices.push(old);
    }
    await sleep(180);
  }

  const list = Array.isArray(cfgStocks) ? cfgStocks : [];
  const stocks = [];
  for (const cfg of list) {
    try {
      let q;
      try {
        q = await vndirectHistory(cfg.symbol, false);
      } catch {
        // Dự phòng Yahoo Finance (*.VN) nếu VNDirect lỗi
        const y = await yahooChart(cfg.symbol + '.VN');
        q = {
          price: Math.round(y.price),
          diff_1d: null,
          change_24h: y.change_24h,
          change_7d: y.change_7d,
          change_30d: y.change_30d,
          volume: 0,
          session_date: today,
          spark: y.spark.map((x) => Math.round(x)),
        };
      }
      const priceUsd = usdVnd > 0 ? q.price / usdVnd : null;
      stocks.push({
        symbol: cfg.symbol,
        name: cfg.name || cfg.symbol,
        group: cfg.group || 'Cổ phiếu VN',
        note: cfg.note || '',
        price_vnd: q.price,
        price_usd: round2(priceUsd),
        price_btc: (priceUsd != null && btcPrice > 0) ? priceUsd / btcPrice : null,
        shares_per_btc: (priceUsd > 0 && btcPrice > 0) ? Math.round(btcPrice / priceUsd) : null,
        diff_1d: q.diff_1d,
        change_24h: q.change_24h,
        change_7d: q.change_7d,
        change_30d: q.change_30d,
        vs_btc_24h: relVsBtc(q.change_24h, btc?.change_24h),
        vs_btc_7d: relVsBtc(q.change_7d, btc?.change_7d),
        volume: q.volume,
        session_date: q.session_date,
        spark: q.spark,
        url: `https://fireant.vn/ma-chung-khoan/${encodeURIComponent(cfg.symbol)}`,
      });
    } catch (e) {
      errors.push(`CKVN ${cfg.symbol}: ${e.message}`);
      const old = prevVn?.stocks?.find((x) => x.symbol === cfg.symbol);
      if (old) stocks.push(old);
    }
    await sleep(180);
  }

  let news = prevVn?.news || [];
  try {
    news = await googleNews('("VN-Index" OR "chứng khoán Việt Nam" OR "cổ phiếu" HOSE) when:7d', 'vi', 'VN', 'VN:vi', 10);
  } catch (e) { errors.push('Tin CKVN: ' + e.message); }

  let newsRe = prevVn?.news_re || [];
  try {
    newsRe = await googleNews('("bất động sản" OR "nhà đất" OR "chung cư" OR "luật đất đai" OR "nhà ở xã hội" OR "Vinhomes") when:7d', 'vi', 'VN', 'VN:vi', 10);
  } catch (e) { errors.push('Tin BĐS VN: ' + e.message); }

  // Tin doanh nghiệp & tuyển dụng từng mã CKVN (VNDirect API v4 + Google News VI)
  const stock_news = { ...(prevVn?.stock_news || {}) };
  const stock_hiring = { ...(prevVn?.stock_hiring || {}) };
  for (let i = 0; i < list.length; i += 6) {
    const chunk = list.slice(i, i + 6);
    await Promise.all(chunk.map(async (cfg) => {
      const sym = (cfg.symbol || '').toUpperCase();
      if (!sym) return;
      try {
        const r = await fetch(`https://api-finfo.vndirect.com.vn/v4/news?q=tagCodes:${encodeURIComponent(sym)}&size=5&sort=newsDate:desc`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(7000) });
        if (r.ok) {
          const j = await r.json();
          const vndItems = (j?.data || []).filter((x) => x.newsTitle && (x.newsUrl || x.dstockUrl)).map((x) => ({
            title: String(x.newsTitle).trim(),
            url: x.newsUrl || x.dstockUrl,
            source: x.newsSource || 'VNDirect',
            date: x.newsDate ? `${x.newsDate}T${x.newsTime || '00:00:00'}+07:00` : '',
            kind: x.newsType === 'company_report' ? 'report' : x.newsGroup === 'disclosure' ? 'disclosure' : 'news',
          }));
          if (vndItems.length) stock_news[sym] = vndItems;
        }
      } catch {}
      if (!stock_news[sym]?.length) {
        try {
          const gItems = await googleNews(`("${cfg.name}" OR "cổ phiếu ${sym}") when:30d`, 'vi', 'VN', 'VN:vi', 4);
          if (gItems.length) stock_news[sym] = gItems;
        } catch {}
      }
      try {
        const hItems = await googleNews(`("${cfg.name}" OR "${sym}") ("tuyển dụng" OR "tuyển nhân sự" OR "nhân sự" OR "mở rộng" OR "nhà máy") when:120d`, 'vi', 'VN', 'VN:vi', 3);
        if (hItems.length) stock_hiring[sym] = hItems;
      } catch {}
    }));
    if (i + 6 < list.length) await sleep(200);
  }

  const VN_X_SPECS = {
    VIC: { handles: ['VinFastofficial'], q: '"Phạm Nhật Vượng" (Vingroup OR VinFast OR phát biểu OR chia sẻ) when:60d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    FPT: { handles: ['FPT_Software', 'FPT_Corp'], q: '("Trương Gia Bình" OR "Nguyễn Văn Khoa") FPT when:60d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    CMG: { handles: ['CMCCorporation'], q: '"Nguyễn Trung Chính" CMC when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    GEX: { handles: [], q: '("Nguyễn Văn Tuấn" OR "Nguyễn Trọng Hiền") Gelex when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    VCB: { handles: ['Vietcombank'], q: '"Nguyễn Thanh Tùng" Vietcombank when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    BID: { handles: [], q: '"Phan Đức Tú" BIDV when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    CTG: { handles: [], q: '"Trần Minh Bình" VietinBank when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    TCB: { handles: ['TechcombankVN'], q: '("Hồ Hùng Anh" OR "Jens Lottner") Techcombank when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    MBB: { handles: ['MBBank_Official'], q: '("Lưu Trung Thái" OR "Phạm Như Ánh") MBBank when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    VPB: { handles: [], q: '("Ngô Chí Dũng" OR "Nguyễn Đức Vinh") VPBank when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    SSI: { handles: ['SSI_Securities'], q: '"Nguyễn Duy Hưng" SSI when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    VCI: { handles: [], q: '("Tô Hải" OR "Nguyễn Thanh Phượng") Vietcap when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    HPG: { handles: [], q: '"Trần Đình Long" "Hòa Phát" when:60d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    MWG: { handles: [], q: '"Nguyễn Đức Tài" ("Thế Giới Di Động" OR "Bách Hóa Xanh" OR MWG) when:60d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    VNM: { handles: ['VinamilkVN'], q: '"Mai Kiều Liên" Vinamilk when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    MSN: { handles: ['MasanGroup'], q: '("Nguyễn Đăng Quang" OR "Danny Le") Masan when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    VHM: { handles: [], q: '("Phạm Thiếu Hoa" OR "Nguyễn Thu Hằng") Vinhomes when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    VRE: { handles: [], q: '("Trần Mai Hoa" OR "Phạm Thị Thu Hiền") "Vincom Retail" when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    NVL: { handles: [], q: '"Bùi Thành Nhơn" Novaland when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    KDH: { handles: [], q: '"Khang Điền" ("chủ tịch" OR "lãnh đạo" OR "đại hội cổ đông" OR KDH) when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    NLG: { handles: [], q: '"Nguyễn Xuân Quang" "Nam Long" when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    PDR: { handles: [], q: '("Nguyễn Văn Đạt" OR "Bùi Quang Anh Vũ") "Phát Đạt" when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    DIG: { handles: [], q: '("Nguyễn Hùng Cường" OR "Nguyễn Quang Tín") "DIC Corp" when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    DXG: { handles: [], q: '"Lương Trí Thìn" "Đất Xanh" when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    KBC: { handles: [], q: '"Đặng Thành Tâm" "Kinh Bắc" when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    BCM: { handles: [], q: '("Nguyễn Văn Hùng" OR "Phạm Ngọc Thuận") Becamex when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    IDC: { handles: [], q: '("Đặng Chính Trung" OR "Lê Bá Thọ") IDICO when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    SZC: { handles: [], q: '"Sonadezi Châu Đức" ("chủ tịch" OR "lãnh đạo" OR "kế hoạch" OR SZC) when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
    GAS: { handles: [], q: '("Phạm Văn Phong" OR "Nguyễn Thanh Bình") "PV Gas" when:90d', hl: 'vi', gl: 'VN', ceid: 'VN:vi' },
  };
  const x_posts = await collectXMap(VN_X_SPECS, prevVn?.x_posts || {}, 6);

  const vni = indices.find((x) => x.symbol === 'VNINDEX');
  console.log(`✓ Chứng khoán VN: VN-Index ${vni?.value ?? '?'} (${vni?.change_24h ?? '?'}%), ${indices.length} chỉ số, ${stocks.length} mã CP, ${news.length} tin CKVN, ${newsRe.length} tin BĐS VN, ${Object.keys(stock_news).length} mã có tin DN, ${Object.keys(x_posts).length} mã có tin X/CEO`);
  return { indices, stocks, news, news_re: newsRe, stock_news, stock_hiring, x_posts };
}

// ---------- Vàng (Việt Nam vs Thế giới) & Dầu (WTI / Brent & Xăng dầu VN) ----------
const OZ_PER_LUONG = 37.5 / 31.1034768; // 1 lượng = 37.5g ≈ 1.205653 troy oz
const LITERS_PER_BBL = 158.9873;        // 1 thùng dầu thô = 158.9873 lít

// Chuẩn hóa giá vàng CafeF (có thể ở đơn vị triệu/lượng, nghìn/chỉ, nghìn/lượng hoặc VNĐ/lượng) -> VNĐ/lượng
function normGoldVndLuong(raw) {
  const v = Number(raw);
  if (!Number.isFinite(v) || v <= 0) return null;
  if (v >= 1e7) return Math.round(v);
  if (v >= 40000 && v < 500000) return Math.round(v * 1000);   // nghìn/lượng (VD: 91300 -> 91.3 tr)
  if (v >= 5000 && v < 40000) return Math.round(v * 10000);    // nghìn/chỉ (VD: 13070 -> 130.7 tr)
  if (v >= 50 && v < 500) return Math.round(v * 1e6);          // triệu/lượng (VD: 135.5 -> 135.5 tr)
  return null;
}

async function fetchCafefNgState(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const html = await r.text();
  const m = html.match(/<script id="ng-state"[^>]*>([\s\S]*?)<\/script>/);
  return m ? JSON.parse(m[1]) : null;
}

async function collectCommodities(usdVnd, btc, prevCom, errors) {
  const btcPrice = btc?.price_usd || 0;
  const btcVnd = btc?.price_vnd || (btcPrice * usdVnd);

  // 1) Vàng & Bạc Thế giới (Yahoo GC=F, SI=F + spot realtime từ gold-api.com)
  let worldGold = prevCom?.world_gold || null;
  try {
    const g = await yahooChart('GC=F');
    let spot = g.price;
    try {
      const sp = await getJSON('https://api.gold-api.com/price/XAU');
      if (sp?.price > 0) spot = sp.price;
    } catch {}
    const vndLuong = Math.round(spot * OZ_PER_LUONG * usdVnd);
    worldGold = {
      symbol: 'XAU',
      name: 'Vàng Thế giới (Spot)',
      price_usd: round2(spot),
      price_vnd_luong: vndLuong,
      change_24h: g.change_24h,
      change_7d: g.change_7d,
      change_30d: g.change_30d,
      vs_btc_24h: relVsBtc(g.change_24h, btc?.change_24h),
      vs_btc_7d: relVsBtc(g.change_7d, btc?.change_7d),
      oz_per_btc: (spot > 0 && btcPrice > 0) ? round2(btcPrice / spot) : null,
      luong_per_btc: (vndLuong > 0 && btcVnd > 0) ? round2(btcVnd / vndLuong) : null,
      spark: g.spark,
      _pts: g.points,
      url: 'https://www.tradingview.com/symbols/XAUUSD/',
    };
  } catch (e) { errors.push('Vàng thế giới: ' + e.message); }

  let worldSilver = prevCom?.world_silver || null;
  try {
    const si = await yahooChart('SI=F');
    let spot = si.price;
    try {
      const sp = await getJSON('https://api.gold-api.com/price/XAG');
      if (sp?.price > 0) spot = sp.price;
    } catch {}
    worldSilver = {
      symbol: 'XAG',
      name: 'Bạc Thế giới (Spot)',
      price_usd: round2(spot),
      change_24h: si.change_24h,
      change_7d: si.change_7d,
      change_30d: si.change_30d,
      vs_btc_24h: relVsBtc(si.change_24h, btc?.change_24h),
      vs_btc_7d: relVsBtc(si.change_7d, btc?.change_7d),
      spark: si.spark,
      url: 'https://www.tradingview.com/symbols/XAGUSD/',
    };
  } catch (e) { errors.push('Bạc thế giới: ' + e.message); }

  // 2) Vàng Việt Nam: SJC (CafeF AJAX) + Nhẫn 9999 & các thương hiệu (CafeF ng-state)
  let sjc = prevCom?.vn_gold?.sjc || null;
  let ring = prevCom?.vn_gold?.ring || null;
  let brands = prevCom?.vn_gold?.brands || [];
  try {
    const r = await fetch('https://cafef.vn/du-lieu/Ajax/ajaxgoldpricehistory.ashx?index=1m', {
      headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    const hist = (j?.Data?.goldPriceWorldHistories || []).filter((x) => x.sellPrice > 0);
    if (j?.Data?.goldPriceWorlds?.price > 0 && worldGold) {
      if (j.Data.goldPriceWorlds.goldPriceWorldVND > 0) worldGold.cafef_vnd_luong = Math.round(j.Data.goldPriceWorlds.goldPriceWorldVND);
    }
    if (hist.length) {
      const latest = hist[0];
      const buyVnd = normGoldVndLuong(latest.buyPrice);
      const sellVnd = normGoldVndLuong(latest.sellPrice);
      const prev1 = hist[1] ? normGoldVndLuong(hist[1].sellPrice) : sellVnd;
      const base7 = hist[Math.min(hist.length - 1, 7)] ? normGoldVndLuong(hist[Math.min(hist.length - 1, 7)].sellPrice) : sellVnd;
      const base30 = hist[hist.length - 1] ? normGoldVndLuong(hist[hist.length - 1].sellPrice) : sellVnd;
      const refWorld = worldGold?.price_vnd_luong || worldGold?.cafef_vnd_luong || 0;
      const c24 = pctChange(sellVnd, prev1);
      const c7 = pctChange(sellVnd, base7);
      sjc = {
        name: 'Vàng miếng SJC',
        buy_vnd: buyVnd,
        sell_vnd: sellVnd,
        spread_buy_sell: (sellVnd && buyVnd) ? sellVnd - buyVnd : null,
        diff_world_vnd: (sellVnd && refWorld) ? sellVnd - refWorld : null,
        diff_world_pct: (sellVnd && refWorld) ? round2(((sellVnd - refWorld) / refWorld) * 100) : null,
        change_24h: c24,
        change_7d: c7,
        change_30d: pctChange(sellVnd, base30),
        vs_btc_24h: relVsBtc(c24, btc?.change_24h),
        vs_btc_7d: relVsBtc(c7, btc?.change_7d),
        luong_per_btc: (sellVnd > 0 && btcVnd > 0) ? round2(btcVnd / sellVnd) : null,
        spark: hist.slice(0, 14).reverse().map((x) => Math.round((normGoldVndLuong(x.sellPrice) || 0) / 1e5) / 10),
        _pts: hist.map((x) => ({ d: String(x.createdAt || '').slice(0, 10), v: normGoldVndLuong(x.sellPrice) })).filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.d) && p.v > 0).reverse(),
        updated_at: latest.createdAt || '',
      };
    }
  } catch (e) { errors.push('Vàng SJC VN: ' + e.message); }

  try {
    const ng = await fetchCafefNgState('https://cafef.vn/du-lieu/gia-vang-hom-nay/trong-nuoc.chn');
    if (ng) {
      const refWorld = worldGold?.price_vnd_luong || 0;
      for (const v of Object.values(ng)) {
        if (v?.u?.endsWith('/gold-price/ring')) {
          const rh = (v.b?.Data?.goldPriceWorldHistories || []).filter((x) => x.sellPrice > 0);
          if (rh.length) {
            const latest = rh[0];
            const buyVnd = normGoldVndLuong(latest.buyPrice);
            const sellVnd = normGoldVndLuong(latest.sellPrice);
            const prev1 = rh[1] ? normGoldVndLuong(rh[1].sellPrice) : sellVnd;
            const base7 = rh[Math.min(rh.length - 1, 7)] ? normGoldVndLuong(rh[Math.min(rh.length - 1, 7)].sellPrice) : sellVnd;
            const c24 = pctChange(sellVnd, prev1), c7 = pctChange(sellVnd, base7);
            if (sellVnd) {
              ring = {
                name: latest.name || 'Vàng nhẫn 9999',
                buy_vnd: buyVnd,
                sell_vnd: sellVnd,
                spread_buy_sell: (sellVnd && buyVnd) ? sellVnd - buyVnd : null,
                diff_world_vnd: refWorld ? sellVnd - refWorld : null,
                diff_world_pct: refWorld ? round2(((sellVnd - refWorld) / refWorld) * 100) : null,
                change_24h: c24,
                change_7d: c7,
                vs_btc_7d: relVsBtc(c7, btc?.change_7d),
                luong_per_btc: (sellVnd > 0 && btcVnd > 0) ? round2(btcVnd / sellVnd) : null,
                spark: rh.slice(0, 14).reverse().map((x) => Math.round((normGoldVndLuong(x.sellPrice) || 0) / 1e5) / 10),
                updated_at: latest.lastUpdated || '',
              };
            }
          }
        }
        if (v?.u?.endsWith('/gold-price')) {
          const seen = new Set();
          const outB = [];
          for (const item of v.b?.Data || []) {
            if (!item?.name || /0[,.]1\s*chỉ|750|680|585|416|18k|16[.,]3k|14k|10k/i.test(item.name)) continue;
            const buyVnd = normGoldVndLuong(item.buyPrice);
            const sellVnd = normGoldVndLuong(item.sellPrice);
            if (!sellVnd || !buyVnd) continue;
            const k = fold(item.name);
            if (seen.has(k)) continue;
            seen.add(k);
            outB.push({
              name: item.name,
              buy_vnd: buyVnd,
              sell_vnd: sellVnd,
              spread_buy_sell: sellVnd - buyVnd,
              diff_world_vnd: refWorld ? sellVnd - refWorld : null,
              diff_world_pct: refWorld ? round2(((sellVnd - refWorld) / refWorld) * 100) : null,
              updated_at: item.lastUpdated || '',
            });
            if (outB.length >= 10) break;
          }
          if (outB.length) brands = outB;
        }
      }
    }
  } catch (e) { errors.push('Vàng nhẫn/thương hiệu VN: ' + e.message); }

  // 3) Dầu Thế giới (WTI CL=F & Brent BZ=F) + Xăng dầu Việt Nam (CafeF hang-hoa)
  const oil = [];
  for (const [sym, name, tv] of [
    ['CL=F', 'Dầu thô WTI', 'TVC:USOIL'],
    ['BZ=F', 'Dầu thô Brent', 'TVC:UKOIL'],
  ]) {
    try {
      const q = await yahooChart(sym);
      const vndLiter = Math.round((q.price * usdVnd) / LITERS_PER_BBL);
      oil.push({
        symbol: sym === 'CL=F' ? 'WTI' : 'BRENT',
        yahoo: sym,
        name,
        price_usd: round2(q.price),
        price_vnd_liter: vndLiter,
        change_24h: q.change_24h,
        change_7d: q.change_7d,
        change_30d: q.change_30d,
        vs_btc_24h: relVsBtc(q.change_24h, btc?.change_24h),
        vs_btc_7d: relVsBtc(q.change_7d, btc?.change_7d),
        barrels_per_btc: (q.price > 0 && btcPrice > 0) ? Math.round(btcPrice / q.price) : null,
        spark: q.spark,
        _pts: sym === 'BZ=F' ? q.points : undefined,
        url: `https://www.tradingview.com/symbols/${tv.replace(':', '-')}/`,
      });
    } catch (e) {
      errors.push(`${name}: ${e.message}`);
      const old = prevCom?.oil?.find((x) => x.yahoo === sym);
      if (old) oil.push(old);
    }
    await sleep(200);
  }

  let vnFuel = prevCom?.vn_fuel || null;
  try {
    const ng = await fetchCafefNgState('https://cafef.vn/du-lieu/hang-hoa.chn');
    if (ng) {
      for (const v of Object.values(ng)) {
        if (v?.u?.includes('/goods/gasoline') && v.b?.data?.items?.length) {
          vnFuel = {
            updated_date: v.b.data.selectedDate || v.b.data.displayDate || '',
            items: v.b.data.items.map((x) => ({
              name: x.name,
              price_vnd: Number(x.price) || null,
              change_vnd: Number(x.change) || 0,
            })).filter((x) => x.name && x.price_vnd),
          };
          break;
        }
      }
    }
  } catch (e) { errors.push('Xăng dầu VN: ' + e.message); }

  let news = prevCom?.news || [];
  try {
    news = await googleNews('("giá vàng" OR "vàng SJC" OR "giá dầu" OR "giá xăng") when:7d', 'vi', 'VN', 'VN:vi', 10);
  } catch (e) { errors.push('Tin Vàng & Dầu: ' + e.message); }

  const wti = oil.find((x) => x.symbol === 'WTI'), brent = oil.find((x) => x.symbol === 'BRENT');
  console.log(`✓ Vàng & Dầu: XAU $${worldGold?.price_usd ?? '?'}, SJC ${sjc?.sell_vnd ? (sjc.sell_vnd / 1e6).toFixed(1) + 'tr' : '?'}, WTI $${wti?.price_usd ?? '?'}, Brent $${brent?.price_usd ?? '?'}, ${vnFuel?.items?.length || 0} loại xăng dầu VN`);
  return { world_gold: worldGold, world_silver: worldSilver, vn_gold: { sjc, ring, brands }, oil, vn_fuel: vnFuel, news };
}

// ---------- Tỷ giá tự động (USD Vietcombank, USDT/VNĐ, CNY/VNĐ) & Chỉ số Vĩ mô Mỹ ----------
async function collectMacroFx(prevMacro, fallbackUsdVnd, errors) {
  const fx = { ...(prevMacro?.fx || {}) };
  const parseVcb = (s) => { const n = Number(String(s || '').replace(/,/g, '').trim()); return Number.isFinite(n) && n > 0 ? n : null; };

  // 1) Tỷ giá chính thức Vietcombank XML (USD, CNY, EUR, JPY)
  try {
    const r = await fetch('https://portal.vietcombank.com.vn/Usercontrols/TVPortal.TyGia/pXML.aspx', {
      headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const xml = await r.text();
    const dt = (xml.match(/<DateTime>([^<]+)<\/DateTime>/) || [])[1]?.trim() || '';
    const getCur = (code) => {
      const m = xml.match(new RegExp(`<Exrate[^>]*CurrencyCode="${code}"[^>]*>`, 'i'));
      if (!m) return null;
      const attr = (a) => parseVcb((m[0].match(new RegExp(`${a}="([^"]*)"`, 'i')) || [])[1]);
      return { buy: attr('Buy'), transfer: attr('Transfer'), sell: attr('Sell') };
    };
    const usd = getCur('USD'), cny = getCur('CNY'), eur = getCur('EUR');
    if (usd?.sell) {
      fx.usd_vcb_buy = usd.buy;
      fx.usd_vcb_transfer = usd.transfer;
      fx.usd_vcb_sell = usd.sell;
      fx.vcb_updated = dt;
    }
    if (cny?.sell) {
      fx.cny_vcb_buy = cny.buy;
      fx.cny_vcb_sell = cny.sell;
      fx.cny_vnd = cny.sell;
    }
    if (eur?.sell) fx.eur_vnd = eur.sell;
  } catch (e) { errors.push('Tỷ giá VCB: ' + e.message); }

  // 2) Dự phòng / bổ sung tỷ giá thị trường (open.er-api.com)
  try {
    const er = await getJSON('https://open.er-api.com/v6/latest/USD');
    if (er?.rates?.VND > 0) {
      fx.usd_mid = Math.round(er.rates.VND);
      if (!fx.cny_vnd && er.rates.CNY > 0) fx.cny_vnd = Math.round(er.rates.VND / er.rates.CNY);
    }
  } catch {}

  // 3) Tỷ giá USDT/VNĐ thực tế trên thị trường Crypto (CoinGecko)
  try {
    const cg = await getJSON('https://api.coingecko.com/api/v3/simple/price?ids=tether&vs_currencies=vnd&include_24hr_change=true');
    if (cg?.tether?.vnd > 0) {
      fx.usdt_vnd = Math.round(cg.tether.vnd);
      fx.usdt_change_24h = round2(cg.tether.vnd_24h_change);
    }
  } catch (e) { errors.push('Tỷ giá USDT/VNĐ: ' + e.message); }

  const bankRef = fx.usd_vcb_sell || fx.usd_mid || fallbackUsdVnd;
  if (fx.usdt_vnd && bankRef > 0) {
    fx.usdt_vs_bank_vnd = fx.usdt_vnd - bankRef;
    fx.usdt_vs_bank_pct = round2(((fx.usdt_vnd - bankRef) / bankRef) * 100);
  }
  fx.usd_vnd = Math.round(bankRef);

  // 4) Chỉ số Vĩ mô Mỹ (S&P 500, Nasdaq, DXY, US 10Y Yield)
  const MACRO_DEFS = [
    { symbol: 'SPX', yahoo: '^GSPC', cnbc: '.SPX', tv: 'SP:SPX', name: 'S&P 500', note: '500 DN lớn nhất Mỹ' },
    { symbol: 'IXIC', yahoo: '^IXIC', cnbc: '.IXIC', tv: 'NASDAQ:IXIC', name: 'Nasdaq', note: 'Cổ phiếu công nghệ & AI' },
    { symbol: 'DXY', yahoo: 'DX-Y.NYB', cnbc: '.DXY', tv: 'TVC:DXY', name: 'Chỉ số USD (DXY)', note: 'Sức mạnh đồng USD toàn cầu' },
    { symbol: 'US10Y', yahoo: '^TNX', cnbc: 'US10Y', tv: 'TVC:US10Y', name: 'Lợi suất TP Mỹ 10Y', note: 'Lãi suất chuẩn toàn cầu (%)', unit: '%' },
  ];
  const indices = [];
  let spxPoints = [];
  for (const def of MACRO_DEFS) {
    try {
      const q = await yahooChart(def.yahoo);
      if (def.symbol === 'SPX') spxPoints = q.points || [];
      indices.push({
        symbol: def.symbol,
        cnbc: def.cnbc,
        tv: def.tv,
        name: def.name,
        note: def.note,
        unit: def.unit || '',
        value: round2(q.price),
        change_24h: q.change_24h,
        change_7d: q.change_7d,
        change_30d: q.change_30d,
        spark: q.spark,
        url: `https://www.tradingview.com/symbols/${def.tv.replace(':', '-')}/`,
      });
    } catch (e) {
      errors.push(`Vĩ mô ${def.name}: ${e.message}`);
      const old = prevMacro?.indices?.find((x) => x.symbol === def.symbol);
      if (old) indices.push(old);
    }
    await sleep(200);
  }

  console.log(`✓ Tỷ giá & Vĩ mô: USD VCB ${fx.usd_vcb_sell ?? fx.usd_vnd}₫, USDT ${fx.usdt_vnd ?? '?'}₫, CNY ${fx.cny_vnd ?? '?'}₫, ${indices.length} chỉ số Mỹ`);
  return { fx, indices, spxPoints };
}

// ---------- Chuỗi so sánh 30 ngày chuẩn hóa (%) giữa các tài sản lớn ----------
function buildCompare30d(seriesDefs) {
  const dateSet = new Set();
  for (const s of seriesDefs) for (const p of s.points || []) if (p?.d && p.v > 0) dateSet.add(p.d);
  const dates = [...dateSet].sort().slice(-22);
  if (dates.length < 3) return null;

  const series = [];
  for (const s of seriesDefs) {
    const pts = (s.points || []).filter((p) => p?.d && p.v > 0).sort((a, b) => a.d.localeCompare(b.d));
    if (pts.length < 3) continue;
    const byDate = new Map(pts.map((p) => [p.d, p.v]));
    const vals = [];
    let last = pts[0].v;
    // Tìm giá gần nhất trước hoặc tại ngày đầu tiên trong `dates`
    for (const p of pts) { if (p.d <= dates[0]) last = p.v; else break; }
    for (const d of dates) {
      if (byDate.has(d)) last = byDate.get(d);
      vals.push(last);
    }
    const base = vals[0];
    if (!(base > 0)) continue;
    const pcts = vals.map((v) => round2(((v - base) / base) * 100));
    series.push({ id: s.id, label: s.label, color: s.color, pcts, end_pct: pcts[pcts.length - 1], start_val: round2(base), end_val: round2(vals[vals.length - 1]) });
  }
  return series.length ? { dates, series } : null;
}

// ---------- So sánh đa khung thời gian (1M, 3M, 6M, 1Y, 3Y, 5Y) & theo từng năm dương lịch ----------
async function yahooPoints(symbol, range = '5y', interval = '1wk') {
  const j = await getJSON(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`);
  const res = j?.chart?.result?.[0];
  const rawC = res?.indicators?.quote?.[0]?.close || [], rawT = res?.timestamp || [];
  const pts = [];
  for (let i = 0; i < rawC.length; i++) {
    if (typeof rawC[i] === 'number' && Number.isFinite(rawC[i]) && rawC[i] > 0 && rawT[i]) {
      pts.push({ d: vnDate(new Date(rawT[i] * 1000)), v: Math.round(rawC[i] * 100) / 100 });
    }
  }
  return pts;
}

async function vndirectPoints5y(symbol) {
  const now = Math.floor(Date.now() / 1000);
  const from = now - 5 * 365 * 86400 - 15 * 86400;
  const r = await fetch(`https://dchart-api.vndirect.com.vn/dchart/history?resolution=D&symbol=${encodeURIComponent(symbol)}&from=${from}&to=${now}`, {
    headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) return [];
  const j = await r.json();
  if (j?.s !== 'ok' || !Array.isArray(j.c)) return [];
  const pts = [];
  for (let i = 0; i < j.c.length; i++) {
    const v = Number(j.c[i]);
    if (Number.isFinite(v) && v > 0 && j.t?.[i]) pts.push({ d: vnDate(new Date(j.t[i] * 1000)), v: round2(v) });
  }
  return pts;
}

async function cafefSjcPointsAll() {
  const r = await fetch('https://cafef.vn/du-lieu/Ajax/ajaxgoldpricehistory.ashx?index=all', {
    headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) return [];
  const j = await r.json();
  const byDate = new Map();
  for (const x of j?.Data?.goldPriceWorldHistories || []) {
    const d = String(x.createdAt || '').slice(0, 10);
    const v = normGoldVndLuong(x.sellPrice);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && v > 0 && !byDate.has(d)) byDate.set(d, Math.round(v / 1e5) / 10); // triệu đ/lượng
  }
  return [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([d, v]) => ({ d, v }));
}

function downsampleDates(allDates, maxPts) {
  if (allDates.length <= maxPts) return allDates;
  const out = [];
  for (let i = 0; i < maxPts; i++) {
    const idx = Math.round((i / (maxPts - 1)) * (allDates.length - 1));
    if (!out.length || out[out.length - 1] !== allDates[idx]) out.push(allDates[idx]);
  }
  return out;
}

function buildFrame(seriesDefs, daysBack, maxPts) {
  const cutoff = vnDate(new Date(Date.now() - daysBack * 86400e3));
  const dateSet = new Set();
  for (const s of seriesDefs) for (const p of s.points || []) if (p.d >= cutoff) dateSet.add(p.d);
  const allDates = [...dateSet].sort();
  if (allDates.length < 3) return null;
  const dates = downsampleDates(allDates, maxPts);
  const firstDate = dates[0];

  const series = [];
  for (const s of seriesDefs) {
    const pts = (s.points || []).filter((p) => p?.d && p.v > 0).sort((a, b) => a.d.localeCompare(b.d));
    if (pts.length < 3) continue;
    // Chỉ đưa tài sản vào khung thời gian này nếu lịch sử của nó thực sự phủ gần mốc bắt đầu (sai số <= 35 ngày)
    if (daysBetween(firstDate, pts[0].d) > 35) continue;
    let pIdx = 0, last = pts[0].v;
    const vals = [];
    for (const d of dates) {
      while (pIdx < pts.length && pts[pIdx].d <= d) { last = pts[pIdx].v; pIdx++; }
      vals.push(last);
    }
    const base = vals[0];
    if (!(base > 0)) continue;
    const pcts = vals.map((v) => round2(((v - base) / base) * 100));
    series.push({
      id: s.id, label: s.label, color: s.color, unit: s.unit || '',
      pcts, end_pct: pcts[pcts.length - 1],
      start_val: round2(base), end_val: round2(vals[vals.length - 1]),
    });
  }
  return series.length ? { dates, series } : null;
}

function computeYearlyReturns(seriesDefs, years) {
  return seriesDefs.map((s) => {
    const pts = (s.points || []).filter((p) => p?.d && p.v > 0).sort((a, b) => a.d.localeCompare(b.d));
    const byYear = {};
    for (const y of years) {
      const yStr = String(y), prevStr = String(y - 1);
      const inY = pts.filter((p) => p.d.startsWith(yStr + '-'));
      if (inY.length < 2) { byYear[yStr] = null; continue; }
      const inPrev = pts.filter((p) => p.d.startsWith(prevStr + '-'));
      // Lấy giá đóng cửa cuối năm trước; nếu năm đầu tiên chưa có năm trước thì chỉ tính nếu có dữ liệu từ tháng 1
      const base = inPrev.length ? inPrev[inPrev.length - 1].v : (inY[0].d <= `${yStr}-01-20` ? inY[0].v : null);
      const end = inY[inY.length - 1].v;
      byYear[yStr] = (base > 0 && end > 0) ? round2(((end - base) / base) * 100) : null;
    }
    return { id: s.id, label: s.label, color: s.color, unit: s.unit || '', years: byYear };
  });
}

async function collectCompareMulti(frame1m, prevMulti) {
  try {
    const [btc5, xau5, brent5, tsla5, spx5, vni5, sjcAll] = await Promise.all([
      yahooPoints('BTC-USD').catch(() => []),
      yahooPoints('GC=F').catch(() => []),
      yahooPoints('BZ=F').catch(() => []),
      yahooPoints('TSLA').catch(() => []),
      yahooPoints('^GSPC').catch(() => []),
      vndirectPoints5y('VNINDEX').catch(() => []),
      cafefSjcPointsAll().catch(() => []),
    ]);
    const defs = [
      { id: 'BTC', label: 'Bitcoin (BTC)', color: '#f59e0b', unit: '$', points: btc5 },
      { id: 'XAU', label: 'Vàng Thế giới', color: '#eab308', unit: '$', points: xau5 },
      { id: 'SJC', label: 'Vàng miếng SJC', color: '#ea580c', unit: 'tr', points: sjcAll },
      { id: 'VNINDEX', label: 'VN-Index', color: '#ef4444', unit: 'đ', points: vni5 },
      { id: 'BRENT', label: 'Dầu Brent', color: '#06b6d4', unit: '$', points: brent5 },
      { id: 'TSLA', label: 'Tesla (EV/AI)', color: '#8b5cf6', unit: '$', points: tsla5 },
      { id: 'SPX', label: 'S&P 500', color: '#2563eb', unit: '', points: spx5 },
    ];
    const frames = {};
    if (frame1m) frames['1M'] = frame1m;
    const f3m = buildFrame(defs, 92, 28); if (f3m) frames['3M'] = f3m;
    const f6m = buildFrame(defs, 184, 30); if (f6m) frames['6M'] = f6m;
    const f1y = buildFrame(defs, 366, 34); if (f1y) frames['1Y'] = f1y;
    const f3y = buildFrame(defs, 3 * 365 + 1, 36); if (f3y) frames['3Y'] = f3y;
    const f5y = buildFrame(defs, 5 * 365 + 1, 40); if (f5y) frames['5Y'] = f5y;

    const curYear = Number(today.slice(0, 4));
    const years = [curYear - 4, curYear - 3, curYear - 2, curYear - 1, curYear];
    const yearly = computeYearlyReturns(defs, years);
    console.log(`✓ Lịch sử so sánh đa khung: ${Object.keys(frames).join(', ')} · Các năm: ${years.join(', ')}`);
    return { frames, years, yearly };
  } catch (e) {
    console.log('… Lịch sử đa khung lỗi:', e.message);
    return prevMulti || null;
  }
}

// ---------- Dữ liệu nhập tay (Shopee, TikTok, Lazada, Facebook...) ----------
function parseCSV(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
const num = (s) => {
  const n = Number(String(s || '').replace(/[^\d.]/g, ''));
  return Number.isFinite(n) && String(s || '').trim() !== '' ? n : null;
};
function manual() {
  const f = path.join(ROOT, 'data', 'manual.csv');
  if (!fs.existsSync(f)) return [];
  const [head, ...rows] = parseCSV(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
  const idx = Object.fromEntries(head.map((h, i) => [h.trim(), i]));
  const g = (r, k) => (r[idx[k]] ?? '').trim();
  return rows
    .filter((r) => g(r, 'ten_san_pham') && !/^VÍ DỤ/i.test(g(r, 'ten_san_pham')))
    .map((r, i) => ({
      key: 'manual:' + i,
      platform: g(r, 'nen_tang') || 'Khác',
      keyword: g(r, 'tu_khoa'),
      name: g(r, 'ten_san_pham'),
      price: num(g(r, 'gia')),
      sold: num(g(r, 'da_ban')) ?? 0,
      per_day: num(g(r, 'ban_moi_ngay')),
      url: g(r, 'link'),
      date: g(r, 'ngay'),
      rating: 0, reviews: 0, manual: true,
    }));
}

// ---------- Lịch sử: so sánh số đã bán để ra "bán/ngày" ----------
function loadHistory() {
  if (!fs.existsSync(HIST_DIR)) return [];
  return fs.readdirSync(HIST_DIR)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) < today)
    .sort()
    .map((f) => ({ date: f.slice(0, 10), sold: JSON.parse(fs.readFileSync(path.join(HIST_DIR, f), 'utf8')).sold }));
}

// Chọn mốc so sánh: cũ nhất trong vòng 7 ngày gần đây (ít nhất 1 ngày)
function baseline(history, key) {
  for (const h of history) {
    const d = daysBetween(h.date, today);
    if (d >= 1 && d <= 7 && h.sold[key] != null) return { days: d, sold: h.sold[key] };
  }
  return null;
}

const norm = (vals) => {
  const max = Math.max(...vals, 0);
  return (v) => (max > 0 ? v / max : 0);
};

function score(list) {
  // Điểm hot 0-100: ưu tiên bán/ngày & đã bán (nếu có nhập tay Shopee/TikTok), hoặc độ phổ biến theo số shop VN đang bán
  const hasVel = list.some((p) => p.per_day != null);
  const hasSold = list.some((p) => (p.sold || 0) > 0);
  const nv = norm(list.map((p) => Math.log1p(p.per_day || 0)));
  const ns = norm(list.map((p) => Math.log1p(p.sold || 0)));
  const nm = norm(list.map((p) => Math.log1p(p.merchants || 1)));
  for (const p of list) {
    const r = (p.rating || 0) / 5;
    const s = hasVel ? 0.6 * nv(Math.log1p(p.per_day || 0)) + 0.3 * ns(Math.log1p(p.sold)) + 0.1 * r
      : hasSold ? 0.85 * ns(Math.log1p(p.sold)) + 0.15 * r
      : 0.75 * nm(Math.log1p(p.merchants || 1)) + 0.25;
    p.score = Math.round(s * 100);
  }
}

// ---------- Mã hóa dữ liệu bằng tài khoản + mật khẩu (AES-GCM, khóa PBKDF2) ----------
// Dashboard phải nhập đúng tài khoản/mật khẩu mới giải mã được. Cấu hình qua biến môi trường
// DASHBOARD_USER và DASHBOARD_PASSWORD (trên GitHub: Settings → Secrets → Actions).
const USER = (process.env.DASHBOARD_USER || '').trim();
const PASS = (process.env.DASHBOARD_PASSWORD || '').trim();
const ITER = 250000;
const b64 = (u8) => Buffer.from(u8).toString('base64');
const unb64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
async function deriveKey(salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(USER.trim().toLowerCase() + '\n' + PASS), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encrypt(obj) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deriveKey(salt), new TextEncoder().encode(JSON.stringify(obj)));
  return {
    encrypted: true,
    v: 1,
    updated_at: obj.updated_at,
    date: obj.date,
    iter: ITER,
    salt: b64(salt),
    iv: b64(iv),
    data: b64(new Uint8Array(ct)),
  };
}
function shouldSkipByInterval() {
  const minHours = Number(process.env.MIN_INTERVAL_HOURS || 0);
  if (!(minHours > 0) || !fs.existsSync(OUT)) return false;
  try {
    const j = JSON.parse(fs.readFileSync(OUT, 'utf8'));
    if (!j.updated_at || j.date !== today) return false;
    const ageHours = (Date.now() - Date.parse(j.updated_at)) / 3600e3;
    if (Number.isFinite(ageHours) && ageHours >= 0 && ageHours < minHours) {
      console.log(`⏭️ Dữ liệu hôm nay (${today}) vừa cập nhật ${ageHours.toFixed(1)} giờ trước (< ${minHours}h), bỏ qua lần chạy này.`);
      return true;
    }
  } catch {}
  return false;
}
async function readPrev() {
  if (!fs.existsSync(OUT)) return null;
  const j = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  if (!j.encrypted) return j;
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(j.iv) }, await deriveKey(unb64(j.salt)), unb64(j.data));
    return JSON.parse(new TextDecoder().decode(pt));
  } catch { return null; }
}

async function main() {
  if (shouldSkipByInterval()) return;
  if (process.env.CI && !(USER && PASS)) {
    throw new Error('Thiếu DASHBOARD_USER / DASHBOARD_PASSWORD trong GitHub Secrets (ADMIN, ADMIN2) – dừng để không công khai dữ liệu chưa mã hóa.');
  }
  if (USER && PASS) {
    // Chỉ in độ dài (không in giá trị) để dò lỗi gõ thừa khoảng trắng / xuống dòng
    const raw = (v) => process.env[v] || '';
    console.log(`🔐 Tài khoản: ${USER.length} ký tự (gốc ${raw('DASHBOARD_USER').length}); mật khẩu: ${PASS.length} ký tự (gốc ${raw('DASHBOARD_PASSWORD').length})`);
  }
  const history = loadHistory();
  const prev = await readPrev();
  const errors = [];
  const keywords = [];
  const snapshot = {};
  let micBlocked = false;

  for (const [category, kws] of Object.entries(config.nganh_hang)) {
    for (const kw of kws) {
      const prevKw = prev?.keywords.find((k) => k.keyword === kw);
      const prevProducts = prevKw?.products.filter((p) => !p.manual && p.platform !== 'Tiki') || [];
      let products = prevProducts;
      try {
        products = await websosanh(kw);
      } catch (e) {
        console.log(`  … Websosanh "${kw}": ${e.message}`);
      }
      let hints = prevKw?.shopee_hints || [];
      try {
        const h = await shopeeHints(kw);
        if (h.length) hints = h;
      } catch {}

      for (const p of products) {
        if (p.sold > 0) {
          snapshot[p.key] = p.sold;
          const b = baseline(history, p.key);
          p.per_day = b ? Math.max(0, Math.round(((p.sold - b.sold) / b.days) * 10) / 10) : null;
          p.base_days = b?.days ?? null;
        }
      }
      // Nguồn hàng Trung Quốc (cần từ khóa tiếng Anh/Trung trong config.json → tu_khoa_nguon_hang)
      const tr = config.tu_khoa_nguon_hang?.[kw];
      const prevChina = prevKw?.china;
      let china = null;
      if (tr?.en) {
        china = { en: tr.en, zh: tr.zh || '', aliexpress: [], mic: [] };
        try { china.aliexpress = await aliexpress(tr.en); }
        catch (e) { errors.push(`AliExpress "${tr.en}": ${e.message}`); china.aliexpress = prevChina?.aliexpress || []; }
        china.mic = prevChina?.mic || [];
        if (!micBlocked) {
          await sleep(800);
          try { china.mic = await madeInChina(tr.en); }
          catch (e) {
            // Made-in-China chặn IP máy chủ GitHub (403): báo 1 lần rồi bỏ qua các từ khóa còn lại
            if (/403|captcha/.test(e.message)) { micBlocked = true; console.log(`  … Made-in-China chặn máy chủ (${e.message}), bỏ qua`); }
            else errors.push(`Made-in-China "${tr.en}": ${e.message}`);
          }
        }
      }
      keywords.push({ category, keyword: kw, shopee_hints: hints, products, china });
      console.log(`✓ ${category} / ${kw}: ${products.length} giá VN, ${hints.length} từ khóa hot Shopee` + (china ? `, ${china.aliexpress.length} AliExpress` : ''));
      await sleep(700);
    }
  }

  // Gộp dữ liệu nhập tay vào đúng từ khóa (hoặc tạo từ khóa mới)
  for (const m of manual()) {
    let k = keywords.find((x) => x.keyword.toLowerCase() === m.keyword.toLowerCase());
    if (!k) { k = { category: 'Nhập tay', keyword: m.keyword || '(không từ khóa)', products: [] }; keywords.push(k); }
    k.products.push(m);
  }

  for (const k of keywords) {
    score(k.products);
    k.products.sort((a, b) => b.score - a.score);
    k.total_sold = k.products.reduce((s, p) => s + (p.sold || 0), 0);
    k.total_per_day = k.products.some((p) => p.per_day != null)
      ? Math.round(k.products.reduce((s, p) => s + (p.per_day || 0), 0)) : null;
  }

  let trends = [];
  try { trends = await googleTrends(); } catch (e) { errors.push('Google Trends: ' + e.message); trends = prev?.trends || []; }

  let ecom_news = prev?.ecom_news || [];
  try {
    ecom_news = await googleNews('("thương mại điện tử" OR "TikTok Shop" OR "Shopee" OR "livestream bán hàng" OR "hành vi mua sắm") when:7d', 'vi', 'VN', 'VN:vi', 10);
  } catch (e) { errors.push('Tin TMĐT VN: ' + e.message); }

  let ai_gadgets_news = prev?.ai_gadgets_news || [];
  try {
    ai_gadgets_news = await googleNews('("thiết bị AI" OR "kính thông minh AI" OR "robot AI" OR "loa AI" OR "đồ chơi AI" OR "nhà thông minh" OR "máy in 3D") when:14d', 'vi', 'VN', 'VN:vi', 10);
  } catch (e) { errors.push('Tin Thiết bị AI: ' + e.message); }

  // Tin hiếm (Alpha chuỗi cung ứng, FDI, vĩ mô ngầm), Báo chí Tinh Hoa (Tier-1 VN & Quốc tế) & Đánh giá chuyên gia
  let rare_expert_news = prev?.rare_expert_news || [];
  try {
    const [vnExp, rareMacro, globalExp, vnTier1Press, globalTier1Press] = await Promise.allSettled([
      googleNews('("SSI Research" OR "Dragon Capital" OR "VinaCapital" OR "FiinGroup" OR "Cấn Văn Lực" OR "Savills" OR "CBRE" OR "Shark Phú" OR "chuyên gia nhận định" OR "báo cáo chiến lược") when:14d', 'vi', 'VN', 'VN:vi', 10),
      googleNews('("Vietnam FDI" OR "China plus one" OR "container freight" OR "central bank gold" OR "Fed liquidity" OR "Vietnam semiconductor" OR "Vietnam land law") when:14d', 'en', 'US', 'US:en', 8),
      googleNews('("Ray Dalio" OR "Howard Marks" OR "Goldman Sachs" OR "JPMorgan" OR "IMF Vietnam" OR "World Bank Vietnam" OR "BlackRock" OR "on-chain whale") when:14d', 'en', 'US', 'US:en', 8),
      googleNews('(site:vneconomy.vn OR site:thesaigontimes.vn OR site:baodautu.vn OR site:vietstock.vn) ("lãi suất" OR "vĩ mô" OR "tỷ giá" OR "FDI" OR "đất đai" OR "chứng khoán" OR "giá vàng" OR "xuất khẩu" OR "chính sách") when:7d', 'vi', 'VN', 'VN:vi', 12),
      googleNews('(site:reuters.com OR site:bloomberg.com OR site:asia.nikkei.com OR site:ft.com) (Vietnam OR "Federal Reserve" OR gold OR "supply chain" OR "electric vehicle" OR AI) when:7d', 'en', 'US', 'US:en', 10),
    ]);
    const list = [
      ...(vnTier1Press.status === 'fulfilled' ? vnTier1Press.value : []).map((x) => ({ ...x, cat: 'policy', catLabel: '🏛️ Báo Tinh Hoa VN', rarity: 'elite', lang: 'vi' })),
      ...(globalTier1Press.status === 'fulfilled' ? globalTier1Press.value : []).map((x) => ({ ...x, cat: 'policy', catLabel: '🌍 Báo Tinh Hoa QT', rarity: 'elite', lang: 'en' })),
      ...(vnExp.status === 'fulfilled' ? vnExp.value : []).map((x) => ({ ...x, cat: 'expert', catLabel: '🎓 Chuyên gia VN', rarity: 'expert', lang: 'vi' })),
      ...(rareMacro.status === 'fulfilled' ? rareMacro.value : []).map((x) => ({ ...x, cat: 'rare', catLabel: '💎 Tin hiếm Alpha', rarity: 'rare', lang: 'en' })),
      ...(globalExp.status === 'fulfilled' ? globalExp.value : []).map((x) => ({ ...x, cat: 'expert', catLabel: '🎓 Chuyên gia Toàn cầu', rarity: 'expert', lang: 'en' })),
    ];
    if (list.length) rare_expert_news = list;
  } catch (e) { errors.push('Tin Hiếm & Chuyên gia: ' + e.message); }

  const macroRes = await collectMacroFx(prev?.macro_fx, config.ty_gia_usd_vnd || 26000, errors);
  const usdVnd = macroRes.fx?.usd_vnd || config.ty_gia_usd_vnd || 26000;
  const crypto = await collectCrypto(config.thi_truong_crypto, usdVnd, prev?.crypto, errors);
  const ev_ai = await collectEvAi(config.thi_truong_xe_dien_ai, usdVnd, crypto?.btc, prev?.ev_ai, errors);
  const vn_stocks = await collectVnStocks(config.thi_truong_chung_khoan_vn, usdVnd, crypto?.btc, prev?.vn_stocks, errors);
  const commodities = await collectCommodities(usdVnd, crypto?.btc, prev?.commodities, errors);

  // Gắn so sánh BTC cho chỉ số vĩ mô Mỹ
  const macro_fx = {
    fx: macroRes.fx,
    indices: (macroRes.indices || []).map((idx) => ({
      ...idx,
      vs_btc_24h: relVsBtc(idx.change_24h, crypto?.btc?.change_24h),
      vs_btc_7d: relVsBtc(idx.change_7d, crypto?.btc?.change_7d),
    })),
  };

  // Lấy chuỗi 30 ngày BTC-USD để dựng biểu đồ so sánh đa tài sản (chuẩn hóa 0%)
  let btcPoints = [];
  try { btcPoints = (await yahooChart('BTC-USD')).points || []; } catch {}
  const tslaObj = (ev_ai?.stocks || []).find((s) => s.symbol === 'TSLA');
  const vniObj = (vn_stocks?.indices || []).find((x) => x.symbol === 'VNINDEX');
  const brentObj = (commodities?.oil || []).find((o) => o.symbol === 'BRENT');
  const compare_30d = buildCompare30d([
    { id: 'BTC', label: 'Bitcoin (BTC)', color: '#f59e0b', points: btcPoints },
    { id: 'XAU', label: 'Vàng Thế giới', color: '#eab308', points: commodities?.world_gold?._pts },
    { id: 'SJC', label: 'Vàng miếng SJC', color: '#ea580c', points: commodities?.vn_gold?.sjc?._pts },
    { id: 'VNINDEX', label: 'VN-Index', color: '#ef4444', points: vniObj?._pts },
    { id: 'BRENT', label: 'Dầu Brent', color: '#06b6d4', points: brentObj?._pts },
    { id: 'TSLA', label: 'Tesla (EV/AI)', color: '#8b5cf6', points: tslaObj?._pts },
    { id: 'SPX', label: 'S&P 500', color: '#2563eb', points: macroRes.spxPoints },
  ]) || prev?.compare_30d || null;

  // Xóa trường tạm _pts để giữ data.json gọn nhẹ
  for (const o of [tslaObj, vniObj, brentObj, commodities?.world_gold, commodities?.vn_gold?.sjc]) if (o) delete o._pts;

  // Chuỗi lịch sử nhiều tháng / nhiều năm (1M, 3M, 6M, 1Y, 3Y, 5Y) & hiệu suất từng năm dương lịch
  const compare_multi = await collectCompareMulti(compare_30d, prev?.compare_multi);

  const marketSnap = {
    btc_usd: crypto?.btc?.price_usd ?? null,
    usd_vnd: usdVnd,
    vnindex: vniObj?.value ?? null,
    gold_usd: commodities?.world_gold?.price_usd ?? null,
    sjc_sell: commodities?.vn_gold?.sjc?.sell_vnd ?? null,
    wti_usd: commodities?.oil?.find((x) => x.symbol === 'WTI')?.price_usd ?? null,
    brent_usd: brentObj?.price_usd ?? null,
    stocks: Object.fromEntries((ev_ai?.stocks || []).map((s) => [s.symbol, s.price_usd])),
    vn_stocks: Object.fromEntries((vn_stocks?.stocks || []).map((s) => [s.symbol, s.price_vnd])),
    coins: Object.fromEntries((crypto?.coins || []).map((c) => [c.symbol, c.price_usd])),
  };

  fs.mkdirSync(HIST_DIR, { recursive: true });
  fs.writeFileSync(path.join(HIST_DIR, today + '.json'), JSON.stringify({ date: today, sold: snapshot, market: marketSnap }));

  // Xóa lịch sử cũ hơn 60 ngày cho repo gọn
  for (const f of fs.readdirSync(HIST_DIR)) if (daysBetween(f.slice(0, 10), today) > 60) fs.unlinkSync(path.join(HIST_DIR, f));

// ---------- Phụ tùng xe máy Honda · Yamaha · VinFast LIVE (Websosanh + Shopee Hints + Tỷ giá CNY) ----------
const MOTO_PARTS_LIVE_SPECS = [
  { id: 'hd_bothang_dia', q: 'bố thắng đĩa trước wave vision', base: 95000 },
  { id: 'hd_bothang_dum', q: 'bố thắng đùm sau wave vision', base: 85000 },
  { id: 'hd_locgio_vision', q: 'lọc gió vision air blade', base: 85000 },
  { id: 'hd_curoa_bando', q: 'dây curoa bando vision air blade', base: 340000 },
  { id: 'hd_binoi_kepp', q: 'bi nồi vision air blade', base: 135000 },
  { id: 'hd_nsd_wave', q: 'nhông sên dĩa wave 428h', base: 295000 },
  { id: 'hd_bugi_ngk', q: 'bugi ngk xe máy honda', base: 90000 },
  { id: 'hd_acquy_5a', q: 'bình ắc quy xe máy vision 12v', base: 420000 },
  { id: 'hd_phuoc_sau', q: 'phuộc sau xe wave air blade', base: 690000 },
  { id: 'hd_den_led', q: 'đèn bi cầu mini h4 xe máy', base: 235000 },
  { id: 'hd_bomxang_fi', q: 'mô tơ bơm xăng vision air blade', base: 390000 },
  { id: 'hd_smartkey_vo', q: 'ốp khóa smartkey honda', base: 139000 },
  { id: 'ym_nsd_sirius', q: 'nhông sên dĩa sirius jupiter', base: 299000 },
  { id: 'ym_nsd_ex155', q: 'nhông sên dĩa exciter 155', base: 540000 },
  { id: 'ym_bothang_ex', q: 'bố thắng đĩa exciter sirius', base: 95000 },
  { id: 'ym_locgio_grande', q: 'lọc gió grande janus nvx', base: 115000 },
  { id: 'ym_curoa_ym', q: 'dây curoa grande janus nvx', base: 380000 },
  { id: 'ym_boc_noi_ex', q: 'bố nồi exciter 150 155', base: 310000 },
  { id: 'ym_daycon_ex', q: 'dây côn exciter 150 155', base: 120000 },
  { id: 'ym_giamxoc_mono', q: 'phuộc sau exciter 150 155', base: 980000 },
  { id: 'ym_guong_cnc', q: 'gương chiếu hậu cnc xe máy', base: 175000 },
  { id: 'vf_maphanh_ev', q: 'má phanh xe máy điện vinfast', base: 120000 },
  { id: 'vf_sac_lfp', q: 'sạc xe máy điện vinfast 400w', base: 790000 },
  { id: 'vf_tayga_ev', q: 'tay ga xe máy điện vinfast', base: 195000 },
  { id: 'vf_ic_controller', q: 'ic điều tốc xe máy điện 72v', base: 950000 },
  { id: 'vf_lop_ev', q: 'lốp không săm 90/90-12 xe điện', base: 495000 },
  { id: 'vf_tham_san', q: 'thảm lót sàn xe điện vinfast evo200', base: 169000 },
  { id: 'vf_baga_thung', q: 'baga sau xe máy điện vinfast', base: 290000 },
  { id: 'vf_doidien_12v', q: 'cục đổi nguồn 72v sang 12v xe điện', base: 155000 },
  { id: 'vf_kinh_chan_gio', q: 'kính chắn gió xe điện vinfast evo200', base: 325000 },
];

async function collectMotoPartsLive(errors) {
  const outPath = path.join(ROOT, 'docs', 'phu-tung-live.json');
  let prev = null;
  try { if (fs.existsSync(outPath)) prev = JSON.parse(fs.readFileSync(outPath, 'utf8')); } catch {}
  let cnyBank = prev?.cny_vnd_bank || 3550;
  try {
    const fx = await getJSON('https://open.er-api.com/v6/latest/CNY');
    if (fx?.rates?.VND > 2500 && fx?.rates?.VND < 6000) cnyBank = Math.round(fx.rates.VND);
  } catch (e) { errors.push('CNY FX: ' + e.message); }
  const cnyOrder = Math.round((cnyBank * 1.02) / 10) * 10;

  const items = { ...(prev?.items || {}) };
  let liveOk = 0;
  for (let i = 0; i < MOTO_PARTS_LIVE_SPECS.length; i += 6) {
    const chunk = MOTO_PARTS_LIVE_SPECS.slice(i, i + 6);
    await Promise.all(chunk.map(async (sp) => {
      try {
        const [wsRes, shRes] = await Promise.allSettled([websosanh(sp.q), shopeeHints(sp.q)]);
        const ws = wsRes.status === 'fulfilled' ? wsRes.value : [];
        const hints = shRes.status === 'fulfilled' ? shRes.value : [];
        // Lọc giá ngoại lai (tránh dính cả chiếc xe hoặc ốc vít lẻ) và sắp xếp giá rẻ nhất lên đầu
        const loBound = sp.base * 0.35, hiBound = sp.base * 2.8;
        const valid = ws.filter((x) => x.price >= loBound && x.price <= hiBound).sort((a, b) => a.price - b.price);
        const prices = valid.map((x) => x.price);
        const shops = ws.reduce((a, x) => a + (x.merchants || 1), 0);
        if (prices.length || hints.length) {
          const mid = prices.length ? prices[Math.floor(prices.length / 2)] : (items[sp.id]?.vn_mid || null);
          const vnOffers = valid.slice(0, 3).map((x) => ({
            price: x.price,
            seller: x.seller || 'Shop VN',
            name: (x.name || '').slice(0, 90),
            url: x.url || '',
          })).filter((x) => x.url);
          const bestVn = vnOffers[0] || items[sp.id]?.best_vn || null;
          items[sp.id] = {
            vn_min: prices.length ? prices[0] : (items[sp.id]?.vn_min || null),
            vn_mid: mid,
            vn_max: prices.length ? prices[prices.length - 1] : (items[sp.id]?.vn_max || null),
            shops: shops || items[sp.id]?.shops || 0,
            hints: hints.length ? hints.slice(0, 5) : (items[sp.id]?.hints || []),
            best_vn: bestVn,
            vn_offers: vnOffers.length ? vnOffers : (items[sp.id]?.vn_offers || []),
            sample_url: bestVn?.url || ws[0]?.url || items[sp.id]?.sample_url || '',
          };
          liveOk++;
        }
      } catch {}
    }));
    if (i + 6 < MOTO_PARTS_LIVE_SPECS.length) await sleep(200);
  }
  const payload = {
    updated_at: new Date().toISOString(),
    cny_vnd_bank: cnyBank,
    cny_vnd_order: cnyOrder,
    live_count: liveOk,
    items,
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(payload));
  console.log(`✓ Phụ tùng xe máy LIVE: CNY ${cnyBank}₫ (order ${cnyOrder}₫), cập nhật ${liveOk}/${MOTO_PARTS_LIVE_SPECS.length} mã`);
}

  const out = {
    updated_at: new Date().toISOString(),
    date: today,
    history_days: history.length,
    mic_blocked: micBlocked,   // Made-in-China chặn máy chủ GitHub: không phải lỗi, chỉ ghi chú trên dashboard
    usd_vnd: usdVnd,
    keywords,
    trends,
    ecom_news,
    ai_gadgets_news,
    rare_expert_news,
    crypto,
    ev_ai,
    vn_stocks,
    commodities,
    macro_fx,
    compare_30d,
    compare_multi,
    errors,
  };
  await collectMotoPartsLive(errors);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(USER && PASS ? await encrypt(out) : out));
  if (!(USER && PASS)) console.log('⚠️  Chưa đặt DASHBOARD_USER/DASHBOARD_PASSWORD: data.json KHÔNG mã hóa (chỉ dùng trên máy).');

  // Optional 24/7 Telegram 60s Briefing Push (khi đặt secrets TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID)
  if (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) {
    try {
      const btc = crypto?.btc;
      const sjc = commodities?.vn_gold?.sjc?.sell_vnd;
      const vni = (vn_stocks?.indices || []).find((x) => x.symbol === 'VNINDEX');
      let cny = 3620;
      try { const pl = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'phu-tung-live.json'), 'utf8')); if (pl?.cny_vnd_order) cny = pl.cny_vnd_order; } catch {}
      const topMovers = [...(crypto?.coins || [])].filter((c) => Math.abs(c.change_24h_pct || 0) >= 5).sort((a, b) => Math.abs(b.change_24h_pct) - Math.abs(a.change_24h_pct)).slice(0, 3);
      const msg = [
        `🏛️ BẢN TIN TƯỚNG QUÂN 60s — FINRADAR PRO`,
        `₿ BTC: $${btc?.price_usd ? Math.round(btc.price_usd).toLocaleString('en-US') : '–'} (${btc?.change_24h_pct >= 0 ? '+' : ''}${(btc?.change_24h_pct || 0).toFixed(1)}%)`,
        `🥇 Vàng SJC: ${sjc ? (sjc / 1e6).toFixed(1) + ' tr/lượng' : '–'}`,
        `📈 VN-Index: ${vni?.value ? vni.value.toFixed(1) : '–'}`,
        `🇨🇳 Tệ order 1688: ${cny.toLocaleString('vi-VN')}₫/¥`,
        topMovers.length ? `🚨 Biến động mạnh 24h: ${topMovers.map((c) => `${c.symbol} ${c.change_24h_pct >= 0 ? '+' : ''}${c.change_24h_pct.toFixed(1)}%`).join(' · ')}` : '',
        `👉 Mở War Room: https://nguyentaiduc97.github.io/radar-thi-truong/war-room.html`,
      ].filter(Boolean).join('\n');
      const r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(process.env.TELEGRAM_BOT_TOKEN)}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text: msg }),
      });
      console.log(r.ok ? '✓ Đã bắn Bản tin 60s Telegram' : '⚠️ Lỗi bắn Telegram: HTTP ' + r.status);
    } catch (e) { console.log('⚠️ Telegram skip:', e.message); }
  }

  console.log(`\nXong: ${keywords.length} từ khóa, ${trends.length} xu hướng Google, ${ev_ai.stocks.length} mã EV/AI, ${vn_stocks.stocks.length} mã CKVN, ${crypto.coins.length} coin Crypto, Vàng & Dầu. Lỗi: ${errors.length}`);
  if (errors.length) console.log(errors.join('\n'));
}

main().catch((e) => { console.error(e); process.exit(1); });
