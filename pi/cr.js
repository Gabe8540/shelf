'use strict';
/* Crunchyroll, through the same private API its website uses. There is no public API, so this signs in the way
   the site does on load: your etp_rt cookie is exchanged for a short-lived access token. Nothing is ever posted
   or changed on Crunchyroll; it only reads. */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { fetchx, sleep } = require('./net');

const BASE = 'https://www.crunchyroll.com';
const WEB_CLIENT = 'Basic bm9haWhkZXZtXzZpeWcwYThsMHE6'; // the website's own client id, no secret
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DIR = process.env.SHELF_CR_STATE_DIR || __dirname; // the Pi keeps its Crunchyroll sign-in next to the script
const STATE = path.join(DIR, 'state.json');

const hash = function (s) { return crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 16); };
function load() { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (e) { return {}; } }
function save(st) {
  try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(st), { mode: 0o600 }); } catch (e) { /* best effort */ }
}
function fail(msg, extra) { const e = new Error(msg); Object.assign(e, extra || {}); return e; }

// What you pasted may be the bare value, "etp_rt=...", or a whole Cookie header.
function cookieValue(s) {
  s = String(s || '').trim();
  const m = /(?:^|;\s*)etp_rt=([^;]+)/.exec(s);
  return (m ? m[1] : s).trim();
}

class Crunchyroll {
  constructor(etpRt) {
    this.given = cookieValue(etpRt);
    this.st = load();
    if (!this.st.device) this.st.device = crypto.randomUUID();
    // A cookie you paste in again replaces whatever this computer had saved.
    if (this.given && this.st.givenHash !== hash(this.given)) { this.st = { device: this.st.device, givenHash: hash(this.given), rt: this.given }; save(this.st); }
  }

  async token(force) {
    const st = this.st;
    if (!force && st.access && st.exp - Date.now() > 60000) return st.access;
    const rt = st.rt || this.given;
    if (!rt) throw fail('No Crunchyroll sign-in yet. Paste your etp_rt cookie into the connector settings.', { auth: true });
    const body = new URLSearchParams({ grant_type: 'etp_rt_cookie', scope: 'offline_access', device_id: st.device, device_type: 'Chrome on Windows' });
    let r;
    try {
      r = await fetchx(BASE + '/auth/v1/token', { method: 'POST', body: body.toString(),
        headers: { Authorization: WEB_CLIENT, 'Content-Type': 'application/x-www-form-urlencoded', Cookie: 'etp_rt=' + rt, 'User-Agent': UA, Accept: 'application/json', Origin: BASE, Referer: BASE + '/' } });
    } catch (e) { throw fail('Could not reach Crunchyroll.'); }
    if (r.status === 400 || r.status === 401) throw fail('Crunchyroll did not accept the sign-in cookie. It has probably expired: copy a fresh etp_rt cookie from crunchyroll.com and paste it into the connector settings.', { auth: true });
    if (r.status === 403) throw fail('Crunchyroll blocked the request (' + r.status + '). Their site protection sometimes turns away apps; try again in a while.');
    if (!r.ok) throw fail('Crunchyroll returned an error signing in (' + r.status + ').');
    const j = await r.json();
    // Crunchyroll may hand out a new cookie; keep it so the next sign-in still works.
    const set = (r.headers.get('set-cookie') || '').match(/etp_rt=([^;]+)/);
    st.rt = (set && set[1]) || j.refresh_token || rt;
    st.access = j.access_token;
    st.exp = Date.now() + (Number(j.expires_in) || 300) * 1000;
    if (j.account_id) st.account = j.account_id;
    if (j.profile_id) st.profile = j.profile_id;
    save(st);
    return st.access;
  }

  async get(p, retry) {
    const tok = await this.token();
    let r;
    try { r = await fetchx(BASE + p, { headers: { Authorization: 'Bearer ' + tok, 'User-Agent': UA, Accept: 'application/json' } }); }
    catch (e) { throw fail('Could not reach Crunchyroll.'); }
    if (r.status === 401 && !retry) { await this.token(true); return this.get(p, true); }
    if (r.status === 429 && !retry) { await sleep(3000); return this.get(p, true); }
    if (!r.ok) throw fail('Crunchyroll returned an error (' + r.status + ') for ' + p.split('?')[0].replace(/[0-9a-f-]{20,}/gi, '…') + '.');
    return r.json();
  }

  async account() {
    await this.token(); // signing in usually says which account this is
    if (this.st.account) return this.st.account;
    const me = await this.get('/accounts/v1/me');
    this.st.account = me.account_id; save(this.st);
    if (!me.account_id) throw fail('Crunchyroll did not say which account this is.');
    return me.account_id;
  }

  // Newest first. Each item: { episodeId, seriesId, seriesTitle, seasonId, seasonTitle, seasonNumber, episodeNumber, sequence, title, played, playhead, duration, done }
  async history(pages) {
    const acct = await this.account(), out = [];
    for (let page = 1; page <= (pages || 5); page++) {
      const j = await this.get('/content/v2/' + encodeURIComponent(acct) + '/watch-history?page=' + page + '&page_size=100&locale=en-US');
      const items = j.data || j.items || [];
      for (const it of items) {
        const p = it.panel || it, m = p.episode_metadata || {};
        if (!m.series_title && !m.season_title) continue;
        const duration = (Number(m.duration_ms) || 0) / 1000, playhead = Number(it.playhead) || 0;
        out.push({ episodeId: p.id || it.id, seriesId: m.series_id, seriesTitle: m.series_title || '', seasonId: m.season_id, seasonTitle: m.season_title || '',
          seasonNumber: Number(m.season_number) || null, episodeNumber: m.episode_number == null ? null : Number(m.episode_number), sequence: Number(m.sequence_number) || null,
          title: p.title || '', played: it.date_played || null, playhead: playhead, duration: duration,
          done: !!it.fully_watched || (duration > 0 && playhead >= duration * 0.85) });
      }
      const total = Number(j.total) || 0;
      if (!items.length || items.length < 100 || (total && out.length >= total)) break;
      await sleep(300);
    }
    return out;
  }

  // The season's real episodes in order (specials and recaps without a number left out).
  async seasonEpisodes(seasonId) {
    const j = await this.get('/content/v2/cms/seasons/' + encodeURIComponent(seasonId) + '/episodes?locale=en-US');
    return (j.data || j.items || []).filter(function (e) { return e.episode_number != null && Number.isFinite(Number(e.episode_number)); })
      .sort(function (a, b) { return (Number(a.sequence_number) || 0) - (Number(b.sequence_number) || 0); })
      .map(function (e) { return { id: e.id, number: Number(e.episode_number), sequence: Number(e.sequence_number) || null }; });
  }

  async watchlist() {
    const acct = await this.account(), out = [];
    for (let start = 0; start < 1000; start += 100) {
      const j = await this.get('/content/v2/discover/' + encodeURIComponent(acct) + '/watchlist?n=100&start=' + start + '&locale=en-US');
      const items = j.data || j.items || [];
      for (const it of items) {
        const p = it.panel || it, m = p.episode_metadata || {};
        out.push({ series: m.series_title || p.title || '', seriesId: m.series_id || (p.type === 'series' ? p.id : null), next: m.series_title ? { season: m.season_title, episode: m.episode_number, title: p.title } : null,
          neverWatched: !!it.never_watched, fullyWatched: !!it.fully_watched });
      }
      if (items.length < 100) break;
      await sleep(300);
    }
    return out;
  }
}

module.exports = { Crunchyroll: Crunchyroll, cookieValue: cookieValue, STATE: STATE };
