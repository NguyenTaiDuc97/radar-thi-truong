#!/usr/bin/env node
/**
 * Thu thập tin tức mới nhất cho trang Radar Tin Xanh & Năng Lượng Sạch:
 *   1. vegan   - Ăn chay & Thuần chay
 *   2. peace   - Tin tích cực & Hòa bình
 *   3. animal  - Động vật & Bảo tồn
 *   4. climate - Môi trường & Biến đổi khí hậu
 *   5. nuclear - Điện hạt nhân & Năng lượng sạch
 *
 * Xuất file tĩnh sạch: docs/tin-xanh-live.json (không đụng docs/data.json).
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE = path.resolve(__dirname, '../docs/tin-xanh-live.json');

const UA = 'Mozilla/5.0 (compatible; FinRadarTinXanh/1.0; +https://github.com/NguyenTaiDuc97/radar-thi-truong)';

const gnewsVi = (q) =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=vi&gl=VN&ceid=VN:vi`;

const FEEDS = [
  // 1. Ăn chay & Thuần chay
  { cat: 'vegan', lang: 'vi', label: 'Google News VN', url: gnewsVi('"ăn chay" OR "thuần chay" OR "thực phẩm thực vật" OR "đạm thực vật" when:14d') },
  { cat: 'vegan', lang: 'vi', label: 'Google News VN', url: gnewsVi('"sống xanh" OR "ẩm thực chay" OR "sữa hạt" OR "dinh dưỡng thực vật" when:21d') },
  { cat: 'vegan', lang: 'en', label: 'Plant Based News', url: 'https://plantbasednews.org/feed/' },

  // 2. Tin tích cực & Hòa bình
  { cat: 'peace', lang: 'vi', label: 'Google News VN', url: gnewsVi('"hòa bình" OR "đàm phán hòa bình" OR "ngừng bắn" OR "hợp tác nhân đạo" when:10d') },
  { cat: 'peace', lang: 'vi', label: 'Google News VN', url: gnewsVi('"việc tử tế" OR "hành động đẹp" OR "cứu sống" OR "lan tỏa yêu thương" when:10d') },
  { cat: 'peace', lang: 'en', label: 'Good News Network', url: 'https://www.goodnewsnetwork.org/feed/' },

  // 3. Động vật & Bảo tồn
  { cat: 'animal', lang: 'vi', label: 'Google News VN', url: gnewsVi('"bảo tồn động vật" OR "động vật hoang dã" OR "cứu hộ động vật" OR "thả về tự nhiên" when:14d') },
  { cat: 'animal', lang: 'vi', label: 'Google News VN', url: gnewsVi('"vườn quốc gia" OR "loài quý hiếm" OR "san hô" OR "rùa biển" OR "voọc" when:21d') },
  { cat: 'animal', lang: 'en', label: 'Mongabay', url: 'https://news.mongabay.com/feed/', filter: /wildlife|species|animal|bird|whale|elephant|tiger|coral|monkey|ape|turtle|marine|conservation|park|forest|habitat|bear|wolf|panda|shark|bee|frog/i },

  // 4. Môi trường & Biến đổi khí hậu
  { cat: 'climate', lang: 'vi', label: 'Google News VN', url: gnewsVi('"biến đổi khí hậu" OR "Net Zero" OR "giảm phát thải" OR "năng lượng tái tạo" when:10d') },
  { cat: 'climate', lang: 'vi', label: 'Google News VN', url: gnewsVi('"bảo vệ môi trường" OR "trồng rừng" OR "điện gió" OR "điện mặt trời" OR "kinh tế tuần hoàn" when:10d') },
  { cat: 'climate', lang: 'vi', label: 'VnExpress Khoa học', url: 'https://vnexpress.net/rss/khoa-hoc.rss', filter: /môi trường|khí hậu|rừng|biển|động vật|sinh vật|tái tạo|pin|năng lượng|hạt nhân|nhiệt hạch|carbon|khí thải|ô nhiễm|xanh|sinh thái/i },
  { cat: 'climate', lang: 'vi', label: 'Tuổi Trẻ Khoa học', url: 'https://tuoitre.vn/rss/khoa-hoc.rss', filter: /môi trường|khí hậu|rừng|biển|động vật|sinh vật|tái tạo|năng lượng|hạt nhân|nhiệt hạch|carbon|xanh|sinh thái/i },
  { cat: 'climate', lang: 'en', label: 'Mongabay Climate', url: 'https://news.mongabay.com/feed/', filter: /climate|carbon|solar|renewable|forest|deforestation|ocean|warming|emissions|peatland|mangrove|ecosystem|water|plastic|pollution/i },

  // 5. Điện hạt nhân & Năng lượng sạch
  { cat: 'nuclear', lang: 'vi', label: 'Google News VN', url: gnewsVi('"điện hạt nhân" OR "nhà máy điện hạt nhân" OR "Ninh Thuận" điện hạt nhân when:21d') },
  { cat: 'nuclear', lang: 'vi', label: 'Google News VN', url: gnewsVi('"lò phản ứng mô-đun nhỏ" OR "điện hạt nhân SMR" OR "năng lượng nhiệt hạch" OR "lò phản ứng hạt nhân" when:30d') },
  { cat: 'nuclear', lang: 'en', label: 'World Nuclear News', url: 'https://www.world-nuclear-news.org/rss' },
];

// Loại trừ tin bạo lực / giật gân / xung đột leo thang khỏi mục Tin tích cực & Hòa bình
const PEACE_BLOCK_RE = /án mạng|giết người|thảm sát|đánh bom|xả súng|tử hình|hiếp dâm|cướp giật|ma túy|lừa đảo|chém|đâm chết|tai nạn thảm khốc|không kích|pháo kích|tấn công|vi phạm thỏa thuận|cáo buộc lẫn nhau|thương vong/i;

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
  // Bỏ toàn bộ thẻ HTML và thuộc tính
  s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  // Lặp thêm 1 lần phòng trường hợp double-encoded
  s = decodeEntities(s).replace(/<[^>]+>/g, ' ');
  // Xóa triệt để URL thô, đường dẫn Google News, boilerplate RSS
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
  // Nếu vẫn sót dấu hiệu HTML/URL rác thì bỏ sạch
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
  const q = clean.slice(0, 600);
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
  if (/điện hạt nhân|lò phản ứng|nhiệt hạch|nuclear|reactor|uranium|smr|fusion/i.test(hay)) return 'nuclear';
  if (/ăn chay|thuần chay|vegan|plant-based|thực phẩm thực vật|sữa hạt|đạm thực vật/i.test(hay)) return 'vegan';
  if (/bảo tồn động vật|động vật hoang dã|cứu hộ động vật|rùa biển|voọc|voi|hổ|san hô|wildlife|species|whale|elephant|tiger/i.test(hay) && defaultCat === 'climate') return 'animal';
  return defaultCat;
}

function truncateClean(s, maxLen = 260) {
  if (!s || s.length <= maxLen) return s;
  const cut = s.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxLen * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[,;:\-–]+$/, '').trim()}…`;
}

async function run() {
  const rawCollected = [];
  const feedStats = [];

  // Fetch theo batch 5 nguồn song song
  for (let i = 0; i < FEEDS.length; i += 5) {
    const batch = FEEDS.slice(i, i + 5);
    const results = await Promise.allSettled(
      batch.map(async (feed) => {
        const xml = await fetchXml(feed.url);
        const parsed = parseRssItems(xml);
        let kept = 0;
        for (const it of parsed.slice(0, 22)) {
          let title = scrubCleanText(it.rawTitle);
          if (!title || title.length < 16) continue;

          // Tách tên báo ở cuối tiêu đề Google News (vd: "Tiêu đề bài báo - VnExpress")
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
          // Google News RSS description thường chỉ lặp lại tiêu đề + tên báo → bỏ để không lặp rác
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

          const ts = it.pubDate ? Date.parse(it.pubDate) : Date.now();
          const publishedAt = Number.isFinite(ts) && ts > 946684800000 ? new Date(ts).toISOString() : new Date().toISOString();

          rawCollected.push({
            cat,
            lang: feed.lang,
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

  // Khử trùng theo tiêu đề chuẩn hóa & giữ bản mới nhất / có summary tốt hơn
  const seen = new Map();
  for (const item of rawCollected) {
    const key = normCompare(item.title).slice(0, 72);
    if (!key) continue;
    const prev = seen.get(key);
    if (!prev || (item.summary.length > prev.summary.length && item.ts >= prev.ts - 86400000) || item.ts > prev.ts + 3600000) {
      seen.set(key, item);
    }
  }

  // Chọn tối đa 16 bài chất lượng nhất mỗi chuyên mục (ưu tiên cân bằng VN + Quốc tế)
  const CATEGORIES = ['vegan', 'peace', 'animal', 'climate', 'nuclear'];
  const selected = [];
  for (const cat of CATEGORIES) {
    const pool = [...seen.values()].filter((x) => x.cat === cat).sort((a, b) => b.ts - a.ts);
    const viList = pool.filter((x) => x.lang === 'vi').slice(0, 11);
    const enList = pool.filter((x) => x.lang === 'en').slice(0, 6);
    const merged = [...viList, ...enList].sort((a, b) => b.ts - a.ts).slice(0, 16);
    selected.push(...merged);
  }

  // Tự động dịch tiêu đề & sapo các bài quốc tế sang tiếng Việt (batch nhỏ lịch sự)
  const enItems = selected.filter((x) => x.lang === 'en');
  for (let i = 0; i < enItems.length; i += 4) {
    const chunk = enItems.slice(i, i + 4);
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
          it.summary = truncateClean(sVi, 280);
        }
      }),
    );
  }

  // Sắp xếp chung theo thời gian mới nhất & gán ID ổn định
  selected.sort((a, b) => b.ts - a.ts);
  const items = selected.map((it, idx) => ({
    id: `tx_${it.cat}_${idx + 1}_${Math.abs(hashCode(it.link || it.title)).toString(36)}`,
    cat: it.cat,
    lang: it.lang,
    source: it.source,
    title: it.title,
    title_orig: it.title_orig || '',
    summary: it.summary || '',
    link: it.link,
    publishedAt: it.publishedAt,
  }));

  const counts = {};
  for (const cat of CATEGORIES) counts[cat] = items.filter((x) => x.cat === cat).length;

  const payload = {
    updatedAt: new Date().toISOString(),
    updatedLabel: new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false }),
    total: items.length,
    counts,
    items,
  };

  // Bảo vệ: nếu lỗi mạng khiến total quá thấp (<8) mà file cũ còn dữ liệu thì giữ file cũ
  if (items.length < 8) {
    try {
      const oldRaw = await fs.readFile(OUT_FILE, 'utf8');
      const old = JSON.parse(oldRaw);
      if (old?.items?.length >= 8) {
        console.warn(`[tin-xanh] Thu được quá ít bài (${items.length}), giữ nguyên bản cũ (${old.items.length} bài).`);
        return;
      }
    } catch {
      // No old file, write what we have
    }
  }

  await fs.writeFile(OUT_FILE, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(`[tin-xanh] Đã lưu ${items.length} bài vào docs/tin-xanh-live.json:`, counts);
  const failed = feedStats.filter((f) => f.error);
  if (failed.length) console.log('[tin-xanh] Nguồn bị lỗi tạm:', failed);
}

function hashCode(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  }
  return h;
}

run().catch((err) => {
  console.error('[tin-xanh] Lỗi thu thập:', err);
  process.exitCode = 0; // Không làm fail workflow chính
});
