#!/usr/bin/env node
'use strict';
/* Shelf on a Raspberry Pi: brings your Shelf anime list up to date from your Crunchyroll watch history, on a
   timer, whether or not your computer is on. Progress only goes up; finished seasons are marked completed;
   shows you watch that are not in Shelf yet are added (found on MyAnimeList). Everything goes into shelf.json
   in your private GitHub repo, so Shelf on every device picks it up at its next sync.

   node shelf-pi.js            run once (cron runs this every few hours)
   node shelf-pi.js --preview  show what would change, change nothing
   node shelf-pi.js --status   the last run */
const fs = require('fs');
const path = require('path');
process.env.SHELF_CR_STATE_DIR = process.env.SHELF_CR_STATE_DIR || __dirname;
const { Crunchyroll } = require('./cr');
const shelf = require('./shelf');
const GH = require('./lib/gh.js');

const CFG = path.join(__dirname, 'config.json'), LAST = path.join(__dirname, 'last-run.json');
const VERSION = '1.0.0';
const log = function () { console.log.apply(console, [new Date().toISOString().replace('T', ' ').slice(0, 19)].concat(Array.from(arguments))); };
const readJSON = function (f, d) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };

async function main() {
  const args = process.argv.slice(2);
  const last = readJSON(LAST, {});
  if (args.includes('--status')) { console.log(JSON.stringify(last, null, 2)); return 0; }
  const cfg = readJSON(CFG, null);
  if (!cfg || !cfg.token || !cfg.crunchyroll) { log('No config.json yet. Run install.sh again, or see README.'); return 2; }
  const repo = cfg.repo || 'Gabe8540/manga-tracker-', preview = args.includes('--preview'), first = !last.ok;
  const pi = { at: Date.now(), ok: true, error: '', by: 'Raspberry Pi', v: VERSION };
  let res;
  try {
    res = await shelf.syncFromCrunchyroll(new Crunchyroll(cfg.crunchyroll), repo, cfg.token, {
      apply: !preview, addMissing: cfg.addMissing !== false, pages: first ? 5 : 2, days: first ? 0 : 21, pi: pi });
  } catch (e) {
    pi.ok = false; pi.error = String(e.message || e).slice(0, 300);
    log('Failed:', pi.error);
    await report(cfg, repo, pi, last); // so Shelf shows that the Pi needs attention
    fs.writeFileSync(LAST, JSON.stringify(Object.assign({}, last, { at: pi.at, ok: false, error: pi.error })));
    return 1;
  }
  const changes = (res.updated || []).length;
  if (preview) { log('Preview:', JSON.stringify(res.seasons, null, 1)); return 0; }
  log('Read ' + res.history_items_read + ' history items; ' + (changes ? 'updated: ' + res.updated.join('; ') : 'already up to date') + '.');
  // a run with no changes still reports in now and then, so Shelf can tell the Pi is alive
  if (!changes && (!last.ok || Date.now() - (last.reported || 0) > 20 * 36e5)) await report(cfg, repo, Object.assign(pi, { updated: [] }), last);
  else if (changes) last.reported = pi.at;
  fs.writeFileSync(LAST, JSON.stringify({ at: pi.at, ok: true, error: '', updated: res.updated || [], read: res.history_items_read, reported: last.reported || (changes ? pi.at : 0) }));
  return 0;
}

// Write only the Pi's status into shelf.json (no list changes).
async function report(cfg, repo, pi, last) {
  try {
    const c = Object.assign(GH.parseRepo(repo), { path: 'shelf.json' });
    for (let i = 0; i < 3; i++) {
      const r = await GH.read(c, cfg.token);
      if (!r.doc) return;
      r.doc.pi = pi;
      try { await GH.write(c, cfg.token, r.doc, r.sha, 'Shelf: Raspberry Pi ' + (pi.ok ? 'checked Crunchyroll' : 'needs attention')); last.reported = Date.now(); return; }
      catch (e) { if (!e.conflict) throw e; await new Promise(function (ok) { setTimeout(ok, 1500); }); }
    }
  } catch (e) { log('Could not report to GitHub:', e.message); }
}

main().then(function (code) { process.exitCode = code; }, function (e) { log('Crashed:', e && e.stack || e); process.exitCode = 1; });
