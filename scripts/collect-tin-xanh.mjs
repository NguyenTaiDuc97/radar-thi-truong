#!/usr/bin/env node
/**
 * Thu thập tin tức TOÀN THẾ GIỚI & VIỆT NAM cập nhật mỗi ngày cho Radar Tin Xanh & Năng Lượng Sạch:
 *   1. vegan   - Ăn chay & Thuần chay
 *   2. peace   - Tin tích cực & Hòa bình
 *   3. animal  - Động vật & Bảo tồn
 *   4. climate - Môi trường & Biến đổi khí hậu
 *   5. nuclear - Điện hạt nhân & Năng lượng sạch (Gen III+, SMR, Fusion, IAEA)
 *
 * Nguồn toàn cầu (~70%) tự động dịch sang tiếng Việt + nguồn Việt Nam (~30%).
 * Xuất file tĩnh sạch: docs/tin-xanh-live.json (không đụng docs/data.json).
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE = path.resolve(__dirname, '../docs/tin-xanh-live.json');

const UA = 'Mozilla/5.0 (compatible; FinRadarTinXanh/2.0; +https://github.com/NguyenTaiDuc97/radar-thi-truong)';

const gnewsEn = (q) =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;
const gnewsVi = (q) =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=vi&gl=VN&ceid=VN:vi`;

const FEEDS = [
  // 1. Ăn chay & Thuần chay (Global + VN)
  { cat: 'vegan', lang: 'en', label: 'Global Vegan News', url: gnewsEn('(vegan OR "plant-based" OR "plant-based diet" OR "meat alternative" OR "veganuary") when:2d') },
  { cat: 'vegan', lang: 'en', label: 'Plant Based News', url: 'https://plantbasednews.org/feed/' },
  { cat: 'vegan', lang: 'vi', label: 'Google News VN', url: gnewsVi('"ăn chay" OR "thuần chay" OR "thực phẩm thực vật" OR "sữa hạt" OR "sống xanh" when:7d') },

  // 2. Tin tích cực & Hòa bình (Global + VN)
  { cat: 'peace', lang: 'en', label: 'Good News Network', url: 'https://www.goodnewsnetwork.org/feed/' },
  { cat: 'peace', lang: 'en', label: 'Global Peace & Positive', url: gnewsEn('("peace agreement" OR "peace talks" OR "humanitarian breakthrough" OR "medical breakthrough" OR "inspiring" OR "good news") when:2d') },
  { cat: 'peace', lang: 'en', label: 'UN News Peace', url: 'https://news.un.org/feed/subscribe/en/news/topic/peace-and-security/feed/rss.xml', filter: /peace|truce|dialogue|diplomacy|aid|humanitarian|release|agreement|hope|rebuild|cooperation|protect|medics/i },
  { cat: 'peace', lang: 'vi', label: 'Google News VN', url: gnewsVi('"việc tử tế" OR "cứu sống" OR "hòa bình" OR "nhân đạo" OR "lan tỏa yêu thương" when:7d') },

  // 3. Động vật & Bảo tồn (Global + VN)
  { cat: 'animal', lang: 'en', label: 'Global Wildlife News', url: gnewsEn('("wildlife conservation" OR "endangered species" OR "animal rescue" OR "biodiversity" OR "animal sanctuary" OR "marine life") when:2d') },
  { cat: 'animal', lang: 'en', label: 'Mongabay Wildlife', url: 'https://news.mongabay.com/feed/', filter: /wildlife|species|animal|bird|whale|elephant|tiger|coral|monkey|ape|turtle|marine|conservation|park|habitat|bear|wolf|panda|shark|bee|frog|dolphin|lion|rhino/i },
  { cat: 'animal', lang: 'vi', label: 'Google News VN', url: gnewsVi('"bảo tồn động vật" OR "động vật hoang dã" OR "cứu hộ động vật" OR "thả về tự nhiên" OR "rùa biển" when:10d') },

  // 4. Môi trường & Biến đổi khí hậu (Global + VN)
  { cat: 'climate', lang: 'en', label: 'Global Climate News', url: gnewsEn('("climate change" OR "renewable energy" OR "reforestation" OR "clean energy" OR "carbon capture" OR "net zero") when:2d') },
  { cat: 'climate', lang: 'en', label: 'UN News Climate', url: 'https://news.un.org/feed/subscribe/en/news/topic/climate-change/feed/rss.xml' },
  { cat: 'climate', lang: 'en', label: 'CleanTechnica', url: 'https://cleantechnica.com/feed/', filter: /solar|wind|renewable|battery|climate|clean energy|grid|carbon|green|ocean|forest|emission|storage/i },
  { cat: 'climate', lang: 'en', label: 'Mongabay Climate', url: 'https://news.mongabay.com/feed/', filter: /climate|carbon|solar|renewable|forest|deforestation|ocean|warming|emissions|peatland|mangrove|ecosystem|water|plastic/i },
  { cat: 'climate', lang: 'vi', label: 'Google News VN', url: gnewsVi('"biến đổi khí hậu" OR "Net Zero" OR "giảm phát thải" OR "năng lượng tái tạo" OR "trồng rừng" when:7d') },
  { cat: 'climate', lang: 'vi', label: 'Tuổi Trẻ Khoa học', url: 'https://tuoitre.vn/rss/khoa-hoc.rss', filter: /môi trường|khí hậu|rừng|biển|động vật|sinh vật|tái tạo|năng lượng|hạt nhân|nhiệt hạch|carbon|xanh|sinh thái/i },

  // 5. Điện hạt nhân & Năng lượng sạch (Global + VN)
  { cat: 'nuclear', lang: 'en', label: 'World Nuclear News', url: 'https://www.world-nuclear-news.org/rss' },
  { cat: 'nuclear', lang: 'en', label: 'IAEA Top News', url: 'https://www.iaea.org/feeds/topnews' },
  { cat: 'nuclear', lang: 'en', label: 'Global Nuclear News', url: gnewsEn('("nuclear power" OR "small modular reactor" OR "nuclear fusion" OR "nuclear energy" OR "nuclear plant") when:3d') },
  { cat: 'nuclear', lang: 'vi', label: 'Google News VN', url: gnewsVi('"điện hạt nhân" OR "nhà máy điện hạt nhân" OR "lò phản ứng mô-đun nhỏ" OR "nhiệt hạch" OR "Ninh Thuận" hạt nhân when:14d') },
];

// Loại trừ tin bạo lực / xung đột leo thang / cổ phiếu ETF khỏi mục Tin tích cực & Hòa bình
const PEACE_BLOCK_RE = /án mạng|giết người|thảm sát|đánh bom|xả súng|tử hình|hiếp dâm|cướp giật|ma túy|lừa đảo|chém|đâm chết|tai nạn thảm khốc|không kích|pháo kích|tấn công|vi phạm thỏa thuận|cáo buộc lẫn nhau|thương vong|airstrike|bombing|massacre|killed in|deadly attack|shooting|murder|terrorist|shelling|missile strike|motley fool|\betf\b|stock price|dividend stock|wall street|nasdaq|s&p 500/i;

// Loại trừ tin vũ khí hạt nhân / không kích quân sự khỏi mục Điện hạt nhân dân sự
const NUCLEAR_WEAPONS_BLOCK_RE = /nuclear weapon|warhead|icbm|ballistic missile|airstrike|missile strike|strike on|attack on|fordow|natanz|bombing|vũ khí hạt nhân|đầu đạn hạt nhân|tên lửa đạn đạo|thử bom hạt nhân|tấn công.*hạt nhân/i;

function decodeEntities(str) {
  if (!str) return '';
  let s = String(str);
  for (let i = 0; i < 3; i++) {
    s = s
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
        try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; }
      })
      .replace(/&#(\d+);/g, (_, d) => {
        try { return String.fromCodePoint(parseInt(d, 10)); } catch { return ''; }
      })
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&apos;|&#39;|&rsquo;|&lsquo;/gi, "'")
      .replace(/&ldquo;|&rdquo;/gi, '"')
      .replace(/&ndash;|&mdash;/gi, '–')
      .replace(/&hellip;/gi, '…');
  }
  return s;
}

function scrubCleanText(raw) {
  if (!raw) return '';
  let s = decodeEntities(raw);
  s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s).replace(/<[^>]+>/g, ' ');
  s = s
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/www\.\S+/gi, '')
    .replace(/news\.google\.com\S*/gi, '')
    .replace(/articles\/C[A-Za-z0-9_-]+/g, '')
    .replace(/\bhref\s*=\s*["']?[^"'\s>]+["']?/gi, '')
    .replace(/The post .*? appeared first on .*?\.?$/i, '')
    .replace(/This (?:article|post|recipe|story) was written by .*?$/i, '')
    .replace(/Continue reading.*$/i, '')
    .replace(/Read more.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (/[<>]|href=|https?:|news\.google|articles\/CB/i.test(s)) return '';
  return s;
}

function normCompare(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function extractTag(block, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = block.match(re);
  return m ? m[1].trim() : '';
}

function parseRssItems(xml) {
  const items = [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) || xml.match(/<entry\b[\s\S]*?<\/entry>/gi) || [];
  for (const block of itemMatches) {
    const rawTitle = extractTag(block, 'title');
    let link = extractTag(block, 'link');
    if (!link) {
      const lm = block.match(/<link[^>]+href=["']([^"']+)["']/i);
      if (lm) link = lm[1];
    }
    link = decodeEntities(link).trim();
    const rawDesc = extractTag(block, 'description') || extractTag(block, 'summary') || extractTag(block, 'content:encoded');
    const pubDate = extractTag(block, 'pubDate') || extractTag(block, 'published') || extractTag(block, 'updated') || extractTag(block, 'dc:date');
    const sourceTag = extractTag(block, 'source');
    items.push({ rawTitle, link, rawDesc, pubDate, sourceTag });
  }
  return items;
}

async function fetchXml(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 11000);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8' },
      signal: ctrl.signal,
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function translateEnToVi(text) {
  const clean = String(text || '').trim();
  if (!clean) return '';
  const q = clean.slice(0, 620);
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 6500);
    const res = await fetch(
      `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=vi&dt=t&q=${encodeURIComponent(q)}`,
      { headers: { 'User-Agent': UA }, signal: ctrl.signal },
    );
    clearTimeout(t);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.[0])) {
        const joined = data[0].map((part) => (Array.isArray(part) ? part[0] : '')).join('').trim();
        if (joined) return joined;
      }
    }
  } catch {
    // Fallback below
  }
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(
      `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=vi&q=${encodeURIComponent(q)}`,
      { headers: { 'User-Agent': UA }, signal: ctrl.signal },
    );
    clearTimeout(t);
    if (res.ok) {
      const data = await res.json();
      const s = Array.isArray(data) ? (Array.isArray(data[0]) ? data[0][0] : data[0]) : '';
      if (typeof s === 'string' && s.trim()) return s.trim();
    }
  } catch {
    // Keep original if translation unavailable
  }
  return '';
}

function classifyOverride(defaultCat, title, summary) {
  const hay = `${title} ${summary}`;
  if (/điện hạt nhân|lò phản ứng|nhiệt hạch|nuclear power|nuclear plant|nuclear energy|small modular reactor|\bsmr\b|fusion reactor|iaea|uranium/i.test(hay)) return 'nuclear';
  if (/ăn chay|thuần chay|\bvegan\b|plant-based|veganuary|thực phẩm thực vật|sữa hạt|đạm thực vật/i.test(hay)) return 'vegan';
  if (/bảo tồn động vật|động vật hoang dã|cứu hộ động vật|rùa biển|voọc|wildlife|endangered species|animal rescue|biodiversity|whale|elephant|tiger|coral reef/i.test(hay) && defaultCat === 'climate') return 'animal';
  return defaultCat;
}

function detectRegion(lang, title, summary) {
  if (lang === 'vi') return 'VN';
  const hay = `${title} ${summary}`;
  if (/\b(Vietnam|Viet Nam)\b/i.test(hay)) return 'VN';
  if (/\b(US|U\.S\.|USA|United States|America|California|Texas|New York|Canada|Washington)\b/i.test(hay)) return 'US';
  if (/\b(Europe|EU|UK|Britain|London|France|Germany|Spain|Italy|Sweden|Finland|Poland|Netherlands|Switzerland|Norway|Ukraine)\b/i.test(hay)) return 'EU';
  if (/\b(China|Japan|Korea|India|Indonesia|Thailand|Singapore|Malaysia|Philippines|Australia|New Zealand|Asia)\b/i.test(hay)) return 'ASIA';
  if (/\b(Africa|Kenya|Congo|South Africa|Brazil|Amazon|Latin America|Peru|Colombia|Mexico)\b/i.test(hay)) return 'LATAM_AF';
  return 'GLOBAL';
}

function truncateClean(s, maxLen = 260) {
  if (!s || s.length <= maxLen) return s;
  const cut = s.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxLen * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[,;:\-–]+$/, '').trim()}…`;
}

function hashCode(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  }
  return h;
}

async function run() {
  const rawCollected = [];
  const feedStats = [];

  for (let i = 0; i < FEEDS.length; i += 6) {
    const batch = FEEDS.slice(i, i + 6);
    const results = await Promise.allSettled(
      batch.map(async (feed) => {
        const xml = await fetchXml(feed.url);
        const parsed = parseRssItems(xml);
        let kept = 0;
        for (const it of parsed.slice(0, 24)) {
          let title = scrubCleanText(it.rawTitle);
          if (!title || title.length < 16) continue;

          let source = scrubCleanText(it.sourceTag) || feed.label;
          if (feed.url.includes('news.google.com')) {
            const sepIdx = title.lastIndexOf(' - ');
            if (sepIdx > 16 && title.length - sepIdx <= 72) {
              const maybeSrc = title.slice(sepIdx + 3).trim();
              if (maybeSrc && !/[?!]/.test(maybeSrc)) {
                if (!it.sourceTag) source = maybeSrc;
                title = title.slice(0, sepIdx).trim();
              }
            }
          }

          let summary = scrubCleanText(it.rawDesc);
          if (feed.url.includes('news.google.com')) {
            const nt = normCompare(title);
            const ns = normCompare(summary);
            if (!ns || ns === nt || ns.startsWith(nt) || ns.length < nt.length + 22) {
              summary = '';
            }
          }
          summary = truncateClean(summary, 270);

          if (feed.filter && !feed.filter.test(`${title} ${summary}`)) continue;
          const cat = classifyOverride(feed.cat, title, summary);
          if (cat === 'peace' && PEACE_BLOCK_RE.test(`${title} ${summary}`)) continue;
          if (cat === 'nuclear' && NUCLEAR_WEAPONS_BLOCK_RE.test(`${title} ${summary}`)) continue;

          const ts = it.pubDate ? Date.parse(it.pubDate) : Date.now();
          const publishedAt = Number.isFinite(ts) && ts > 946684800000 ? new Date(ts).toISOString() : new Date().toISOString();
          const region = detectRegion(feed.lang, title, summary);

          rawCollected.push({
            cat,
            lang: feed.lang,
            region,
            source,
            title,
            summary,
            link: it.link,
            publishedAt,
            ts: Number.isFinite(ts) ? ts : 0,
          });
          kept++;
        }
        return { feed: feed.label, cat: feed.cat, total: parsed.length, kept };
      }),
    );

    results.forEach((r, idx) => {
      if (r.status === 'fulfilled') feedStats.push(r.value);
      else feedStats.push({ feed: batch[idx].label, cat: batch[idx].cat, error: r.reason?.message || 'failed' });
    });
  }

  // Khử trùng theo tiêu đề chuẩn hóa
  const seen = new Map();
  for (const item of rawCollected) {
    const key = normCompare(item.title).slice(0, 72);
    if (!key) continue;
    const prev = seen.get(key);
    if (!prev || (item.summary.length > prev.summary.length && item.ts >= prev.ts - 86400000) || item.ts > prev.ts + 3600000) {
      seen.set(key, item);
    }
  }

  // Chọn ~20 bài tươi mới nhất mỗi chuyên mục: ưu tiên TOÀN THẾ GIỚI (~14 bài) + VIỆT NAM (~6 bài)
  const CATEGORIES = ['vegan', 'peace', 'animal', 'climate', 'nuclear'];
  const selected = [];
  for (const cat of CATEGORIES) {
    const pool = [...seen.values()].filter((x) => x.cat === cat).sort((a, b) => b.ts - a.ts);
    const enList = pool.filter((x) => x.lang === 'en').slice(0, 14);
    const viList = pool.filter((x) => x.lang === 'vi').slice(0, 6);
    const merged = [...enList, ...viList].sort((a, b) => b.ts - a.ts).slice(0, 20);
    selected.push(...merged);
  }

  // Tự động dịch 100% tiêu đề & sapo tin toàn thế giới sang tiếng Việt (batch 6 song song)
  const enItems = selected.filter((x) => x.lang === 'en');
  for (let i = 0; i < enItems.length; i += 6) {
    const chunk = enItems.slice(i, i + 6);
    await Promise.all(
      chunk.map(async (it) => {
        const [tVi, sVi] = await Promise.all([
          translateEnToVi(it.title),
          it.summary ? translateEnToVi(it.summary) : Promise.resolve(''),
        ]);
        if (tVi) {
          it.title_orig = it.title;
          it.title = tVi;
        }
        if (sVi) {
          it.summary_orig = it.summary;
          it.summary = truncateClean(
            sVi.replace(/\s*Bài viết này được viết bởi .*?$/i, '').trim(),
            280,
          );
        }
      }),
    );
  }

  // Sắp xếp chung theo thời gian mới nhất
  selected.sort((a, b) => b.ts - a.ts);
  const items = selected.map((it, idx) => ({
    id: `tx_${it.cat}_${idx + 1}_${Math.abs(hashCode(it.link || it.title)).toString(36)}`,
    cat: it.cat,
    lang: it.lang,
    region: it.region,
    source: it.source,
    title: it.title,
    title_orig: it.title_orig || '',
    summary: it.summary || '',
    link: it.link,
    publishedAt: it.publishedAt,
  }));

  const counts = {};
  for (const cat of CATEGORIES) counts[cat] = items.filter((x) => x.cat === cat).length;
  const nowMs = Date.now();
  const last24h = items.filter((x) => nowMs - Date.parse(x.publishedAt) <= 86400000).length;
  const globalCount = items.filter((x) => x.lang === 'en').length;

  const payload = {
    updatedAt: new Date().toISOString(),
    updatedLabel: new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false }),
    scope: 'global',
    total: items.length,
    globalCount,
    last24h,
    counts,
    items,
  };

  if (items.length < 10) {
    try {
      const oldRaw = await fs.readFile(OUT_FILE, 'utf8');
      const old = JSON.parse(oldRaw);
      if (old?.items?.length >= 10) {
        console.warn(`[tin-xanh] Thu được quá ít bài (${items.length}), giữ nguyên bản cũ (${old.items.length} bài).`);
        return;
      }
    } catch {
      // No old file
    }
  }

  await fs.writeFile(OUT_FILE, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(`[tin-xanh] Đã lưu ${items.length} bài (Toàn cầu: ${globalCount}, 24h qua: ${last24h}):`, counts);
  const failed = feedStats.filter((f) => f.error);
  if (failed.length) console.log('[tin-xanh] Nguồn lỗi tạm:', failed);
}

run().catch((err) => {
  console.error('[tin-xanh] Lỗi thu thập:', err);
  process.exitCode = 0;
});
