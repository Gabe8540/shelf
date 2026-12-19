'use strict';
// fetch with a timeout. In tests, SHELF_CR_TEST_HOSTS maps real hosts to stand-in servers.
const MAP = (function () { try { return JSON.parse(process.env.SHELF_CR_TEST_HOSTS || '{}'); } catch (e) { return {}; } })();
const realFetch = globalThis.fetch;

function fetchx(url, opts) {
  url = String(url);
  for (const host in MAP) {
    const pre = 'https://' + host;
    if (url === pre || url.startsWith(pre + '/') || url.startsWith(pre + '?')) { url = MAP[host] + url.slice(pre.length); break; }
  }
  opts = Object.assign({}, opts);
  if (!opts.signal) opts.signal = AbortSignal.timeout(30000);
  return realFetch(url, opts);
}
globalThis.fetch = fetchx; // lib/gh.js calls the global fetch

const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
module.exports = { fetchx: fetchx, sleep: sleep };
