/* Shelf: finding a series' page on your sites, and telling when a site has moved to a new address.
   Pure functions; the background does the fetching. */
(function (root) {
  'use strict';
  const TL = root.TL;
  const F = {};

  // "asurascans.com", "asuracomic.net", "asura.gg" -> "asura"; "en-thunderscans.com" -> "thunder"
  F.brand = function (host) {
    const parts = String(host || '').toLowerCase().replace(/^www\./, '').split('.');
    if (parts.length > 2 && /^(?:en|www\d?|m|read|new)$/.test(parts[0])) parts.shift();
    let b = (parts.length > 1 ? parts.slice(0, -1) : parts).join('').replace(/^(?:en|read|new)-/, '');
    b = b.replace(/[^a-z0-9]/g, '').replace(/(?:scans?|scanlations?|comics?|toons?|manga|manhwa|manhua|webtoons?|reader|team|online|official|\d+)+$/g, '');
    return b.length >= 3 ? b : '';
  };
  F.sameBrand = function (a, b) { const x = F.brand(a); return !!x && x === F.brand(b) && a !== b; };

  // Is this the site's "checking your browser" page rather than the real one?
  F.challenged = function (status, html) {
    if (status === 403 || status === 429 || status === 503) return true;
    return /<title>\s*(?:just a moment|attention required|ddos-guard|checking your browser)/i.test(String(html || '').slice(0, 4000));
  };

  const unent = function (s) { return String(s || '').replace(/&amp;/g, '&').replace(/&#0?39;|&apos;|&#8217;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&#8211;|&ndash;/g, '-').replace(/&[a-z]+;|&#\d+;/g, ' '); };
  const textOf = function (h) { return unent(String(h || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim(); };

  // Names to search a site with, best first: an English-looking one, then the main title.
  F.queries = function (e) {
    const names = [e.title].concat(e.alt || []).filter(function (t) { return t && /^[\x20-\x7E‘-”]+$/.test(t) && t.length <= 90; });
    const english = /\b(?:the|of|a|an|i|my|is|in|to|and|with|after|from|who|how|return|regress\w*|reincarnat\w*|level|god|king|hunter|player|system|genius|son|lord|academy|sword)\b/i;
    const pick = names.slice().sort(function (a, b) { return (english.test(b) ? 1 : 0) - (english.test(a) ? 1 : 0); });
    const out = [];
    for (const n of pick) { const q = n.replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim(); if (q.length >= 2 && out.indexOf(q) < 0) out.push(q); if (out.length === 2) break; }
    return out;
  };

  // What series addresses on this site look like, learned from the ones already in your list.
  F.shapeOf = function (urls) {
    const segs = new Map(), suffix = new Map();
    let slash = 0, n = 0;
    for (const u of urls || []) {
      let p;
      try { p = new URL(u).pathname; } catch (e) { continue; }
      const parts = p.split('/').filter(Boolean);
      if (parts.length !== 2) continue;
      n++;
      segs.set(parts[0], (segs.get(parts[0]) || 0) + 1);
      if (/\/$/.test(p)) slash++;
      const m = /-([0-9a-f]{6,10})$/.exec(parts[1]);
      suffix.set(m ? m[1] : '', (suffix.get(m ? m[1] : '') || 0) + 1);
    }
    if (!n) return null;
    let seg = '', best = 0;
    segs.forEach(function (c, s) { if (c > best) { best = c; seg = s; } });
    let suf = '', sb = 0;
    suffix.forEach(function (c, s) { if (c > sb) { sb = c; suf = s; } });
    return { seg: seg, slash: slash * 2 >= n, suffix: sb === n && n >= 2 ? suf : '' }; // a shared tail only when every known address has it
  };
  F.slug = function (t) { return String(t || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); };

  // Addresses to try for one search, most likely first.
  F.searchUrls = function (host, q, shape) {
    const o = 'https://' + host, e = encodeURIComponent(q), out = [];
    if (shape && shape.seg) out.push({ key: 'direct', url: o + '/' + shape.seg + '/' + F.slug(q) + (shape.suffix ? '-' + shape.suffix : '') + (shape.slash ? '/' : ''), direct: true });
    out.push({ key: 's', url: o + '/?s=' + e });
    if (shape && shape.seg) out.push({ key: 'segname', url: o + '/' + shape.seg + '?name=' + e }, { key: 'segsearch', url: o + '/' + shape.seg + '?search=' + e });
    out.push({ key: 'series', url: o + '/series?name=' + e }, { key: 'searchq', url: o + '/search?q=' + e }, { key: 'api', url: 'https://api.' + host + '/api/query?page=1&perPage=20&searchTerm=' + e });
    return out;
  };

  const SKIP = /^(?:genres?|tags?|authors?|artists?|type|status|page|search|latest|popular|bookmarks?|login|register|user|account|category|categories)$/i;
  // Same series name? The same words in the same order, give or take "the"/"a"/"an", punctuation and a tiny
  // spelling difference. "Leveling With the Gods" is not "Leveling Up With the Gods", and "X Novel" is not "X".
  const core = function (n) { return n.split(' ').filter(function (w) { return w !== 'the' && w !== 'a' && w !== 'an'; }).join(' '); };
  F.sameName = function (a, b) { // both already TL.norm'd
    if (!a || !b) return 0;
    if (a === b || core(a) === core(b)) return 1;
    const x = TL.simNorm(core(a), core(b));
    return x >= 0.96 && core(a).split(' ').length === core(b).split(' ').length ? x : 0;
  };
  function nameScore(text, names) {
    const t = TL.norm(text);
    if (!t) return 0;
    let s = 0;
    for (const n of names) { const x = F.sameName(t, n); if (x > s) s = x; }
    return s;
  }
  // Series links in a search results page (or a search API's JSON) that match one of the names.
  F.pick = function (body, base, names, shape) {
    const out = [], seen = new Set();
    let origin, host;
    try { const b = new URL(base); host = b.hostname.replace(/^api\./, ''); origin = 'https://' + host; } catch (e) { return out; }
    const add = function (url, text) {
      if (seen.has(url)) return;
      const s = nameScore(text, names);
      if (s > 0) { seen.add(url); out.push({ url: url, text: text, score: s }); }
    };
    const t = String(body || '').trim();
    if (t.charAt(0) === '{' || t.charAt(0) === '[') { // a search API
      let j;
      try { j = JSON.parse(t); } catch (e) { j = null; }
      const walk = function (v, d) {
        if (!v || d > 6) return;
        if (Array.isArray(v)) { v.slice(0, 60).forEach(function (x) { walk(x, d + 1); }); return; }
        if (typeof v !== 'object') return;
        const name = v.postTitle || v.title || v.name, slug = v.slug;
        if (typeof name === 'string' && typeof slug === 'string' && /^[\w-]+$/.test(slug)) add(origin + '/' + ((shape && shape.seg) || 'series') + '/' + slug + (shape && shape.slash ? '/' : ''), name);
        Object.keys(v).forEach(function (k) { if (v[k] && typeof v[k] === 'object') walk(v[k], d + 1); });
      };
      walk(j, 0);
    } else {
      const re = /<a\b([^>]*?)href\s*=\s*["']([^"'#]+)["']([^>]*)>([\s\S]{0,1500}?)<\/a>/gi;
      let m, guard = 0;
      while ((m = re.exec(t)) && guard++ < 4000) {
        let u;
        try { u = new URL(unent(m[2]), base); } catch (e) { continue; }
        if (u.hostname.replace(/^www\./, '') !== host.replace(/^www\./, '') || u.search) continue;
        const parts = u.pathname.split('/').filter(Boolean);
        if (!parts.length || parts.length > 3 || SKIP.test(parts[0]) || TL.fromUrl(u.href)) continue; // not a chapter, genre or page link
        if (shape && shape.seg && parts[0] !== shape.seg) continue;
        const attrs = m[1] + ' ' + m[3] + ' ' + m[4];
        const tt = /\btitle\s*=\s*["']([^"']{2,200})["']/i.exec(attrs), alt = /\balt\s*=\s*["']([^"']{2,200})["']/i.exec(m[4]);
        const href = u.origin + u.pathname;
        [textOf(m[4]), tt && unent(tt[1]), alt && unent(alt[1])].forEach(function (x) { if (x && x.length <= 200) add(href, x); });
      }
    }
    return out.sort(function (a, b) { return b.score - a.score; }).slice(0, 3);
  };

  // Is this page the series' own page? Its name has to match, and it should list chapters.
  F.verify = function (html, url, names, kind) {
    const h = String(html || '');
    const t = [/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i, /<h1\b[^>]*>([\s\S]{0,400}?)<\/h1>/i, /<title[^>]*>([^<]*)<\/title>/i]
      .map(function (re) { const m = re.exec(h); return m ? textOf(m[1]).replace(/\s*\|.*$|\s+[\-–—]\s+[^\-–—]*$/, '').replace(/^(?:read|manga|manhwa|comic)\s*[:-]?\s*/i, '') : ''; });
    const score = Math.max.apply(null, t.map(function (x) { return nameScore(x, names); }));
    if (!(score > 0)) return null;
    const sc = TL.scanChapters(h, url, kind || 'manga', null);
    if (!sc.map.size) return null; // a series page lists its chapters
    return { score: score, latest: sc.max || null, chapters: sc.map.size };
  };

  root.SF = F;
  if (typeof module !== 'undefined' && module.exports) module.exports = F;
})(typeof self !== 'undefined' ? self : globalThis);
