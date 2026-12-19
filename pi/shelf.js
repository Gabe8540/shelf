'use strict';
/* Your Shelf list on GitHub (shelf.json), and turning Crunchyroll watch history into Shelf progress.
   Changes are written the same way a Shelf device writes them: the row's updatedAt moves forward, so every
   device takes the new progress at its next sync. Progress only ever goes up here, never down. */
require('./net');
const TL = require('./lib/core.js');
const GH = require('./lib/gh.js');
const { fetchx, sleep } = require('./net');

const DUB = /\s*[([]\s*(?:[a-z]+(?:[- ][a-z]+)?\s+)?(?:dub(?:bed)?|sub(?:bed)?|dubbed version)\s*[)\]]\s*/gi;
const clean = function (s) { return String(s || '').replace(DUB, ' ').replace(/\s+/g, ' ').trim(); };

function repoCfg(text) {
  const c = GH.parseRepo(text || 'Gabe8540/manga-tracker-');
  if (!c) throw new Error('The repo setting should look like Gabe8540/manga-tracker-.');
  return Object.assign(c, { path: 'shelf.json' });
}

async function readList(repo, token) {
  const cfg = repoCfg(repo);
  const r = await GH.read(cfg, token);
  if (!r.doc) throw new Error('There is no shelf.json in ' + cfg.owner + '/' + cfg.repo + ' yet. Connect Shelf to that repo first.');
  return { cfg: cfg, doc: r.doc, sha: r.sha };
}

// Rows as Shelf entries, with their file key.
function entriesOf(doc) {
  const out = [];
  for (const k in doc.e || {}) { const r = doc.e[k]; if (r && r.kind && r.title) out.push(Object.assign({ _key: k }, r)); }
  return out;
}

/* Edit the list: fn(doc) changes doc.e in place and returns a summary. Retries when another device wrote first. */
async function editList(repo, token, fn, message) {
  for (let tries = 0; tries < 4; tries++) {
    const { cfg, doc, sha } = await readList(repo, token);
    const res = await fn(doc);
    if (!res || !res.changed) return res;
    doc.u = Date.now(); doc.by = 'Raspberry Pi';
    try { await GH.write(cfg, token, doc, sha, message || 'Shelf: progress from Crunchyroll'); return res; }
    catch (e) { if (!e.conflict) throw e; await sleep(800 * (tries + 1)); }
  }
  throw new Error('Other devices kept changing the list. Try again in a minute.');
}

/* ---------- MyAnimeList lookups (Jikan, public) for titles that do not match by name ---------- */
let jikanAt = 0;
const jikanCache = new Map();
async function jikan(q) {
  if (jikanCache.has(q)) return jikanCache.get(q);
  const wait = jikanAt + 1100 - Date.now();
  if (wait > 0) await sleep(wait);
  jikanAt = Date.now();
  let list = [];
  try {
    const r = await fetchx('https://api.jikan.moe/v4/anime?limit=8&q=' + encodeURIComponent(q.slice(0, 100)));
    if (r.ok) list = ((await r.json()).data || []).map(function (a) {
      return { malId: a.mal_id, title: a.title, names: [a.title, a.title_english, a.title_japanese].concat((a.titles || []).map(function (t) { return t.title; }), a.title_synonyms || []).filter(Boolean),
        episodes: a.episodes || 0, image: a.images && a.images.jpg && (a.images.jpg.image_url || a.images.jpg.large_image_url) || null, type: a.type || 'TV', dur: a.duration ? parseInt(a.duration, 10) || null : null };
    });
  } catch (e) { /* Jikan is optional */ }
  jikanCache.set(q, list);
  return list;
}
function bestJikan(list, titles) {
  let best = null, bs = 0;
  for (const a of list) for (const n of a.names) for (const t of titles) {
    const s = TL.simNorm(TL.norm(n), TL.norm(t));
    if (s > bs) { bs = s; best = a; }
  }
  return bs >= 0.88 ? best : null;
}

/* ---------- Crunchyroll history -> one line per season ---------- */

// Names to try for a season, best first: "Frieren Season 2", "Frieren 2", the bare series name for season 1.
function seasonTitles(s) {
  const t = [], st = clean(s.seasonTitle), se = clean(s.seriesTitle), n = s.seasonNumber;
  if (st) t.push(st);
  if (se && n > 1) t.push(se + ' Season ' + n, se + ' ' + n);
  if (se && (!n || n === 1)) t.push(se);
  return Array.from(new Set(t));
}

/* Group plays by season (sub and dub of the same season together), and work out how many episodes into the
   season you are: the season's own episode list is used, so a season numbered 25-48 on Crunchyroll still
   counts as 1-24. */
async function seasonsFrom(cr, plays, opts) {
  opts = opts || {};
  const groups = new Map();
  for (const p of plays) {
    if (!p.done || !p.seasonId) continue;
    const k = TL.norm(clean(p.seasonTitle) || clean(p.seriesTitle)) + '|' + (p.seasonNumber || 1);
    let g = groups.get(k);
    if (!g) groups.set(k, g = { seriesTitle: clean(p.seriesTitle), seasonTitle: clean(p.seasonTitle), seasonNumber: p.seasonNumber, seasonIds: new Set(), plays: [] });
    g.seasonIds.add(p.seasonId); g.plays.push(p);
  }
  const out = [];
  for (const g of groups.values()) {
    let watched = 0, total = 0;
    const pos = new Map();
    for (const id of g.seasonIds) {
      try {
        const eps = await cr.seasonEpisodes(id);
        total = Math.max(total, eps.length);
        eps.forEach(function (e, i) { pos.set(e.id, i + 1); });
        await sleep(250);
      } catch (e) { /* fall back to the numbers below */ }
    }
    const minNum = Math.min.apply(null, g.plays.map(function (p) { return p.episodeNumber || Infinity; }));
    g.plays.forEach(function (p) {
      let i = pos.get(p.episodeId);
      if (i == null && Number.isInteger(p.episodeNumber)) i = !pos.size && total === 0 && minNum > 1 && opts.fixOffset ? p.episodeNumber - minNum + 1 : p.episodeNumber;
      p.index = i || 0;
      if (p.index > watched) watched = p.index;
    });
    g.plays.sort(function (a, b) { return Date.parse(a.played || 0) - Date.parse(b.played || 0); });
    const last = g.plays[g.plays.length - 1];
    out.push({ seriesTitle: g.seriesTitle, seasonTitle: g.seasonTitle, seasonNumber: g.seasonNumber, titles: seasonTitles(g), watched: Math.floor(watched),
      crTotal: total || null, lastPlayed: last && last.played, lastEpisodeId: last && last.episodeId, plays: g.plays });
  }
  out.sort(function (a, b) { return Date.parse(b.lastPlayed || 0) - Date.parse(a.lastPlayed || 0); });
  return out;
}

/* ---------- matching a season to a Shelf anime ---------- */
async function match(entries, ix, s) {
  const anime = entries.filter(function (e) { return e.kind === 'anime'; });
  const m = TL.bestMatch(anime, 'anime', s.titles, ix);
  if (m && m.score >= 0.9) return { entry: m.entry, how: m.score >= 0.99 ? 'title' : 'close title' };
  const jk = bestJikan(await jikan(s.titles[0]), s.titles);
  if (jk) {
    const byMal = anime.find(function (e) { return e.malId === jk.malId; });
    if (byMal) return { entry: byMal, how: 'MyAnimeList' };
    return { entry: null, mal: jk };
  }
  if (m && m.score >= 0.8) return { entry: null, maybe: m.entry.title };
  return { entry: null };
}

const ymd = function (t) { const d = new Date(t); return isNaN(d) ? TL.today() : d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

// New row values for one season; null when Shelf is already there or further.
function raise(e, s, now) {
  const have = Number(e.progress) || 0;
  let to = s.watched;
  if (e.total > 0 && to > e.total) to = e.total; // MyAnimeList splits some seasons differently
  if (!(to > have)) return null;
  const n = Object.assign({}, e, { progress: to, updatedAt: now });
  delete n._key;
  n.status = e.total && to >= e.total ? 'completed' : 'current';
  n.lastRead = ymd(s.lastPlayed || now);
  // the log counts episodes per day, from the plays that took you past where Shelf was
  let log = (e.log || []).map(function (x) { return [x[0], x[1]]; });
  const lastDay = log.length ? log[log.length - 1][0] : -Infinity;
  for (const p of s.plays) {
    if (!(p.index > have) || !p.played) continue;
    const day = TL.dayNum(Date.parse(p.played));
    if (day < lastDay) continue;
    log = TL.logRead(log, 1, day);
  }
  n.log = log;
  if (s.lastEpisodeId) { n.lastUrl = 'https://www.crunchyroll.com/watch/' + s.lastEpisodeId; n.site = 'www.crunchyroll.com'; if (!n.source) n.source = 'Crunchyroll'; }
  return n;
}

function newRow(mal, s, now) {
  const progress = mal.episodes ? Math.min(s.watched, mal.episodes) : s.watched;
  const n = { id: TL.newId('anime'), kind: 'anime', title: mal.title, alt: s.seasonTitle && TL.norm(s.seasonTitle) !== TL.norm(mal.title) ? [s.seasonTitle] : [],
    malId: mal.malId, total: mal.episodes || null, progress: progress, status: mal.episodes && progress >= mal.episodes ? 'completed' : 'current',
    score: 0, origin: mal.type || 'TV', image: mal.image, links: { mal: 'https://myanimelist.net/anime/' + mal.malId }, lastRead: ymd(s.lastPlayed || now), updatedAt: now,
    log: [], site: 'www.crunchyroll.com', source: 'Crunchyroll' };
  if (mal.dur) n.dur = mal.dur;
  if (s.lastEpisodeId) n.lastUrl = 'https://www.crunchyroll.com/watch/' + s.lastEpisodeId;
  s.plays.forEach(function (p) { if (p.index > 0 && p.played) n.log = TL.logRead(n.log, 1, TL.dayNum(Date.parse(p.played))); });
  return n;
}

/* Plan (and with apply, write) what Crunchyroll says you have watched. */
async function syncFromCrunchyroll(cr, repo, token, opts) {
  opts = opts || {};
  const plays = await cr.history(opts.pages || 5);
  const cutoff = opts.days ? Date.now() - opts.days * 864e5 : 0;
  const recent = cutoff ? plays.filter(function (p) { return Date.parse(p.played || 0) >= cutoff; }) : plays;
  const seasons = await seasonsFrom(cr, recent);
  const first = await readList(repo, token);
  const entries = entriesOf(first.doc), ix = TL.makeIndex(entries.filter(function (e) { return e.kind === 'anime'; }));
  const plan = [];
  for (const s of seasons) {
    if (!s.watched) continue;
    const m = await match(entries, ix, s);
    const label = s.seasonTitle || s.seriesTitle;
    if (m.entry) {
      const n = raise(m.entry, s, 0);
      plan.push({ cr: label, shelf: m.entry.title, key: m.entry._key, how: m.how, from: m.entry.progress || 0, to: n ? n.progress : null, total: m.entry.total || null,
        status: n ? n.status : m.entry.status, upToDate: !n, s: s });
    } else if (m.mal) {
      plan.push({ cr: label, shelf: null, mal: m.mal, add: true, to: Math.min(s.watched, m.mal.episodes || Infinity), total: m.mal.episodes || null, s: s });
    } else plan.push({ cr: label, shelf: null, unmatched: true, maybe: m.maybe || null, watched: s.watched, s: s });
  }
  const view = function (list) {
    return list.map(function (p) {
      const o = { crunchyroll: p.cr, last_watched: p.s.lastPlayed ? ymd(p.s.lastPlayed) : null, episodes_watched_on_crunchyroll: p.s.watched };
      if (p.shelf) Object.assign(o, { shelf: p.shelf, matched_by: p.how, shelf_progress: p.from + (p.total ? '/' + p.total : ''), change: p.upToDate ? 'already up to date' : p.from + ' -> ' + p.to + (p.status === 'completed' ? ' (completed)' : '') });
      else if (p.add) Object.assign(o, { shelf: null, myanimelist: p.mal.title + ' (#' + p.mal.malId + ')', change: opts.addMissing ? 'add to Shelf at ' + p.to + (p.total ? '/' + p.total : '') : 'not in Shelf (set add_missing to add it)' });
      else Object.assign(o, { shelf: null, change: 'no match found' + (p.maybe ? ' (closest in Shelf: ' + p.maybe + ')' : '') });
      return o;
    });
  };
  const todo = plan.filter(function (p) { return (p.shelf && !p.upToDate) || (p.add && opts.addMissing); });
  if (!opts.apply || !todo.length) return { applied: false, history_items_read: plays.length, seasons: view(plan), changes: todo.length };

  const res = await editList(repo, token, function (doc) {
    const now = Date.now(), list = entriesOf(doc), done = [];
    for (const p of todo) {
      if (p.shelf) {
        const cur = doc.e[p.key] && Object.assign({ _key: p.key }, doc.e[p.key]);
        const n = cur && raise(cur, p.s, now);
        if (n) { doc.e[p.key] = GH.row(n); done.push(p.shelf + ': ' + (cur.progress || 0) + ' -> ' + n.progress); }
      } else if (p.add) {
        const k = 'A' + p.mal.malId;
        if (doc.e[k] || list.some(function (e) { return e.kind === 'anime' && e.malId === p.mal.malId; })) continue;
        doc.e[k] = GH.row(newRow(p.mal, p.s, now));
        if (doc.g) delete doc.g[k];
        done.push(p.mal.title + ': added at ' + doc.e[k].progress);
      }
    }
    if (done.length && opts.pi) doc.pi = Object.assign({}, opts.pi, { updated: done.slice(0, 20) }); // the Pi's last run, shown in Shelf
    return { changed: done.length > 0, done: done };
  }, 'Shelf: progress from Crunchyroll (Raspberry Pi)');
  return { applied: true, history_items_read: plays.length, updated: res.done, seasons: view(plan) };
}

/* Set one anime by hand. episodes can go down here, because you asked for it. */
async function setAnime(repo, token, a) {
  return editList(repo, token, function (doc) {
    const entries = entriesOf(doc).filter(function (e) { return e.kind === 'anime'; });
    const m = TL.bestMatch(entries, 'anime', [a.title], TL.makeIndex(entries));
    if (!m || m.score < 0.85) return { changed: false, error: 'No anime called "' + a.title + '" in Shelf' + (m ? ' (closest: ' + m.entry.title + ')' : '') + '.' };
    const e = m.entry, n = Object.assign({}, e, { updatedAt: Date.now() });
    delete n._key;
    if (a.episodes != null) {
      const ep = Math.max(0, Math.floor(a.episodes));
      if (ep > (e.progress || 0)) { const d = ep - (e.progress || 0); n.log = TL.logRead(e.log, d > 5 ? 1 : d); n.lastRead = TL.today(); }
      n.progress = ep;
      if (!a.status) n.status = e.total && ep >= e.total ? 'completed' : ep > 0 ? 'current' : e.status;
    }
    if (a.status) n.status = a.status;
    if (a.score != null) n.score = Math.max(0, Math.min(10, Math.round(a.score)));
    doc.e[e._key] = GH.row(n);
    return { changed: true, done: [n.title + ': ' + (n.progress || 0) + (n.total ? '/' + n.total : '') + ', ' + n.status + (n.score ? ', score ' + n.score : '')] };
  }, 'Shelf: ' + a.title + ' updated from Claude');
}

async function listAnime(repo, token, q) {
  const { doc } = await readList(repo, token);
  let list = entriesOf(doc).filter(function (e) { return e.kind === 'anime'; });
  if (q.status) list = list.filter(function (e) { return e.status === q.status; });
  if (q.query) {
    const want = TL.norm(q.query);
    list = list.map(function (e) { return { e: e, s: Math.max.apply(null, TL.searchKey(e).map(function (n) { return n.indexOf(want) >= 0 ? 1 : TL.simNorm(n, want); })) }; })
      .filter(function (x) { return x.s >= 0.6; }).sort(function (a, b) { return b.s - a.s; }).map(function (x) { return x.e; });
  } else list.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
  const all = list.length;
  return { count: all, anime: list.slice(0, q.limit || 50).map(function (e) {
    return { title: e.title, progress: (e.progress || 0) + (e.total ? '/' + e.total : ''), status: e.status, score: e.score || null, last_watched: e.lastRead || null, myanimelist: e.malId || null };
  }) };
}

module.exports = { syncFromCrunchyroll: syncFromCrunchyroll, seasonsFrom: seasonsFrom, setAnime: setAnime, listAnime: listAnime, clean: clean, raise: raise };
