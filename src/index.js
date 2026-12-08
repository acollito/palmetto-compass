import { Resvg, initWasm } from '@resvg/resvg-wasm';
import resvgWasm from '@resvg/resvg-wasm/index_bg.wasm';

let wasmInitialized = false;

const SHEET_GVIZ_URL =
  'https://docs.google.com/spreadsheets/d/1S-k9hNJMkusyw0WF81AvKDE1inbiaDe6foEdM0zdQdU/gviz/tq?tqx=out:json';

const BLOCKED_TERMS = ['bulldog', 'palmetto carriage works', 'schooner pride'];

const GOOGLE_FONTS_CSS_URL =
  'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;700&family=Cinzel:wght@700';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/api/stay-events.png') {
      return handleStayEventsPng(request, url, ctx);
    }

    // Serve static Palmetto Compass files (index.html, events.html, etc.)
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not found', { status: 404 });
  },
};

async function handleStayEventsPng(request, url, ctx) {
  try {
    if (!wasmInitialized) {
      await initWasm(resvgWasm);
      wasmInitialized = true;
    }

    const { startIso, endIso, hasExplicitDates } = parseStayWindow(
      url.searchParams.get('checkin'),
      url.searchParams.get('checkout')
    );

    const [events, fontBuffers] = await Promise.all([
      fetchLiveEvents(ctx),
      loadFonts(ctx),
    ]);

    const selected = pickTopStayEvents(events, startIso, endIso, 3);
    const svg = buildStayEventsSvg(selected, startIso, endIso, hasExplicitDates);

    const resvg = new Resvg(svg, {
      fitTo: { mode: 'width', value: 1200 },
      font: {
        fontBuffers,
        defaultFontFamily: 'Plus Jakarta Sans',
        sansSerifFamily: 'Plus Jakarta Sans',
        serifFamily: 'Cinzel',
      },
    });

    const pngData = resvg.render();
    const pngBuffer = pngData.asPng();

    return new Response(pngBuffer, {
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  } catch (err) {
    return new Response(`Error rendering stay events: ${err.message}`, {
      status: 500,
      headers: { 'Content-Type': 'text/plain' },
    });
  }
}

function parseStayWindow(rawCheckin, rawCheckout) {
  const isoRegex = /^\d{4}-\d{2}-\d{2}$/;
  const today = new Date();
  const toIso = (d) => d.toISOString().slice(0, 10);

  const validIn = rawCheckin && isoRegex.test(rawCheckin.trim());
  const validOut = rawCheckout && isoRegex.test(rawCheckout.trim());

  if (validIn) {
    const startIso = rawCheckin.trim();
    let endIso = validOut ? rawCheckout.trim() : '';
    if (!endIso || endIso < startIso) {
      const d = new Date(`${startIso}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 3);
      endIso = toIso(d);
    }
    return { startIso, endIso, hasExplicitDates: true };
  }

  const startIso = toIso(today);
  const endDate = new Date(today);
  endDate.setUTCDate(endDate.getUTCDate() + 4);
  return { startIso, endIso: toIso(endDate), hasExplicitDates: false };
}

async function fetchLiveEvents(ctx) {
  const cache = caches.default;
  const cacheKey = new Request(SHEET_GVIZ_URL);
  let res = await cache.match(cacheKey);

  if (!res) {
    const upstream = await fetch(SHEET_GVIZ_URL);
    if (!upstream.ok) {
      throw new Error(`Google Sheet fetch failed (${upstream.status})`);
    }
    const text = await upstream.text();
    res = new Response(text, {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=900',
      },
    });
    ctx.waitUntil(cache.put(cacheKey, res.clone()));
  }

  const rawText = await res.text();
  const jsonStart = rawText.indexOf('{');
  const jsonEnd = rawText.lastIndexOf('}');
  const json = JSON.parse(rawText.slice(jsonStart, jsonEnd + 1));

  const rows = json?.table?.rows || [];
  const events = [];

  for (const row of rows) {
    const c = row.c;
    if (!c) continue;

    const getVal = (idx) => {
      if (!c[idx]) return '';
      if (c[idx].f !== undefined && c[idx].f !== null) return String(c[idx].f).trim();
      if (c[idx].v !== undefined && c[idx].v !== null) return String(c[idx].v).trim();
      return '';
    };

    const name = getVal(0);
    if (!name || name.toLowerCase() === 'event name') continue;

    const active = getVal(8).toLowerCase();
    if (active !== 'yes') continue;

    if (BLOCKED_TERMS.some((b) => name.toLowerCase().includes(b))) continue;

    const startDate = normalizeSheetDate(getVal(2));
    const endDate = normalizeSheetDate(getVal(3)) || startDate;
    if (!startDate) continue;

    events.push({
      name,
      category: getVal(1) || 'Charleston Event',
      startDate,
      endDate,
      venue: getVal(4) || 'Downtown Charleston',
      ticket: getVal(6),
    });
  }

  return events;
}

function normalizeSheetDate(val) {
  if (!val) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  if (val.startsWith('Date(')) {
    const parts = val.replace('Date(', '').replace(')', '').split(',');
    if (parts.length >= 3) {
      const y = parts[0].trim();
      const m = String(parseInt(parts[1].trim(), 10) + 1).padStart(2, '0');
      const d = String(parseInt(parts[2].trim(), 10)).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }
  const parsed = new Date(val);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return '';
}

function pickTopStayEvents(events, startIso, endIso, limit = 3) {
  let matching = events.filter((ev) => ev.startDate <= endIso && ev.endDate >= startIso);

  if (matching.length < limit) {
    const upcoming = events.filter((ev) => ev.endDate >= startIso);
    const seen = new Set(matching.map((e) => `${e.name}|${e.startDate}`));
    for (const ev of upcoming) {
      const key = `${ev.name}|${ev.startDate}`;
      if (!seen.has(key)) {
        matching.push(ev);
        seen.add(key);
      }
    }
  }

  const dayDiff = (a, b) =>
    Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 86400000);

  matching.sort((a, b) => {
    const aStartsInStay = a.startDate >= startIso && a.startDate <= endIso ? 0 : 1;
    const bStartsInStay = b.startDate >= startIso && b.startDate <= endIso ? 0 : 1;
    if (aStartsInStay !== bStartsInStay) return aStartsInStay - bStartsInStay;

    const aDur = Math.max(1, dayDiff(a.startDate, a.endDate));
    const bDur = Math.max(1, dayDiff(b.startDate, b.endDate));
    const aLong = aDur > 21 ? 1 : 0;
    const bLong = bDur > 21 ? 1 : 0;
    if (aLong !== bLong) return aLong - bLong;

    return a.startDate.localeCompare(b.startDate);
  });

  return matching.slice(0, limit);
}

function formatBadgeDate(startIso, endIso) {
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const [, sm, sd] = startIso.split('-').map(Number);
  if (!endIso || endIso === startIso) {
    return `${months[sm - 1]} ${String(sd).padStart(2, '0')}`;
  }
  const [, em, ed] = endIso.split('-').map(Number);
  if (sm === em) {
    return `${months[sm - 1]} ${sd}-${ed}`;
  }
  return `${months[sm - 1]} ${sd}`;
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function truncate(str, maxLen) {
  if (!str) return '';
  return str.length > maxLen ? `${str.slice(0, maxLen - 1).trim()}...` : str;
}

function buildStayEventsSvg(events, startIso, endIso, hasExplicitDates) {
  const width = 1200;
  const headerHeight = 92;
  const rowHeight = 104;
  const footerHeight = 44;
  const height = headerHeight + Math.max(events.length, 1) * rowHeight + footerHeight;

  const stayLabel = hasExplicitDates
    ? `${formatBadgeDate(startIso, startIso)} - ${formatBadgeDate(endIso, endIso)}`
    : 'UPCOMING IN CHARLESTON';

  const rowsSvg = events
    .map((ev, idx) => {
      const y = headerHeight + idx * rowHeight;
      const badge = formatBadgeDate(ev.startDate, ev.endDate);
      const badgeBg = idx % 2 === 0 ? '#1E4E79' : '#4B5D4C';
      const title = escapeXml(truncate(ev.name, 46));
      const meta = escapeXml(truncate(`${ev.venue}  |  ${ev.category}`, 58));

      return `
        <g transform="translate(0, ${y})">
          ${idx > 0 ? `<line x1="36" y1="0" x2="${width - 36}" y2="0" stroke="#E3EAE1" stroke-width="2" />` : ''}
          <rect x="36" y="28" width="142" height="44" rx="8" fill="${badgeBg}" />
          <text x="107" y="56" text-anchor="middle" font-family="Plus Jakarta Sans" font-size="20" font-weight="700" fill="#FFFFFF" letter-spacing="0.8">${escapeXml(badge)}</text>
          <text x="204" y="47" font-family="Cinzel" font-size="27" font-weight="700" fill="#4B5D4C">${title}</text>
          <text x="204" y="79" font-family="Plus Jakarta Sans" font-size="20" font-weight="400" fill="#6E816F">${meta}</text>
          <text x="${width - 36}" y="58" text-anchor="end" font-family="Plus Jakarta Sans" font-size="20" font-weight="700" fill="#1E4E79">Details &#8594;</text>
        </g>
      `;
    })
    .join('');

  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="16" fill="#FAFAF3" stroke="#C2D3BF" stroke-width="2" />
      <rect x="2" y="2" width="${width - 4}" height="${headerHeight - 2}" rx="14" fill="#F2F5F0" />
      <line x1="2" y1="${headerHeight}" x2="${width - 2}" y2="${headerHeight}" stroke="#C2D3BF" stroke-width="2" />

      <text x="36" y="42" font-family="Plus Jakarta Sans" font-size="16" font-weight="700" fill="#6E816F" letter-spacing="2">DURING YOUR STAY</text>
      <text x="36" y="73" font-family="Cinzel" font-size="29" font-weight="700" fill="#4B5D4C">Featured Charleston Events</text>

      <rect x="${width - 290}" y="26" width="254" height="40" rx="20" fill="#FFFFFF" stroke="#C2D3BF" stroke-width="2" />
      <text x="${width - 163}" y="52" text-anchor="middle" font-family="Plus Jakarta Sans" font-size="17" font-weight="700" fill="#4B5D4C">${escapeXml(stayLabel)}</text>

      ${rowsSvg}

      <line x1="36" y1="${height - footerHeight}" x2="${width - 36}" y2="${height - footerHeight}" stroke="#E3EAE1" stroke-width="2" />
      <text x="${width / 2}" y="${height - 15}" text-anchor="middle" font-family="Plus Jakarta Sans" font-size="17" font-weight="700" fill="#1E4E79" letter-spacing="1.2">TAP TO EXPLORE THE FULL 140+ EVENT CALENDAR &#8594;</text>
    </svg>
  `;
}

async function loadFonts(ctx) {
  const cache = caches.default;
  const cssReq = new Request(GOOGLE_FONTS_CSS_URL);
  let cssRes = await cache.match(cssReq);

  if (!cssRes) {
    const upstreamCss = await fetch(GOOGLE_FONTS_CSS_URL, {
      headers: { 'User-Agent': 'curl/8.0' },
    });
    if (!upstreamCss.ok) {
      throw new Error(`Google Fonts CSS fetch failed (${upstreamCss.status})`);
    }
    const cssText = await upstreamCss.text();
    cssRes = new Response(cssText, {
      headers: { 'Cache-Control': 'public, max-age=604800' },
    });
    ctx.waitUntil(cache.put(cssReq, cssRes.clone()));
  }

  const css = await cssRes.text();
  const fontUrls = [...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.ttf)\)/g)].map(
    (m) => m[1]
  );

  if (fontUrls.length === 0) {
    throw new Error('No .ttf font URLs found in Google Fonts CSS');
  }

  return Promise.all(
    fontUrls.map(async (fontUrl) => {
      const req = new Request(fontUrl);
      let res = await cache.match(req);
      if (!res) {
        const upstream = await fetch(fontUrl);
        if (!upstream.ok) throw new Error(`Font fetch failed: ${fontUrl}`);
        res = new Response(await upstream.arrayBuffer(), {
          headers: { 'Cache-Control': 'public, max-age=604800' },
        });
        ctx.waitUntil(cache.put(req, res.clone()));
      }
      return new Uint8Array(await res.arrayBuffer());
    })
  );
}
