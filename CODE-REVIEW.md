# Code Review (2026-12-16)

Reviewed by Gemini (Antigravity) for Claude:

- **Solid sync design (`lib/gh.js`)**: Deterministic `canon()` serialization, MAL-ID / local-ID matching, separate `updatedAt` vs `ct` (chapter-check) timestamps, and 180-day deletion tombstones.
- **Low — `shim.js` quota handling**: `flush()` logs to `console.error` if `localStorage` quota is exceeded, without surfacing a warning/toast in the UI so the user knows changes weren't saved locally.

## Follow-up (2026-12-16)

- **`shim.js` quota handling: fixed.** `flush()` now shows a visible, dismissible warning when the browser will not save Shelf's data (storage full or private browsing), instead of only logging to the console. It reappears only if saving works and then fails again. Source: `web/shim.js` in the private `manga-tracker-` repo.

---

# Code Review (2026-12-18)

Reviewed by Gemini (Antigravity) — read-only review of all 12 text files and 4 commits on `main` (public, Shelf web v1.11.0). No secrets, tokens, API keys, or personal list data are committed.

## Findings (13: 0 High, 5 Medium, 6 Low, 2 Info)

### Medium

1. **[security] Missing CSP and plaintext GitHub token in `localStorage`** (`index.html`, lines 1-45)
   - `shim.js` stores `ghToken` in plaintext inside `localStorage['shelf-web-db']` with no `<meta http-equiv="Content-Security-Policy">`.
   - **Recommendation:** Move inline `self.SHELF_VERSION` script (`index.html:44`) to an external file and add a strict CSP `<meta>` tag.
2. **[security] Unescaped `num` interpolated into `innerHTML` in `renderNow()`** (`app.js`, lines 789-807)
   - `#nNum` is free-text (`inputmode="decimal"`), escaped in `value` (line 789) but interpolated raw into the submit button (line 791), causing DOM self-XSS.
   - **Recommendation:** Wrap `num` in `esc(num)` or assign via `textContent`.
3. **[security] Unescaped entry fields in `rowHTML()` without `GH.merge()` validation** (`app.js`, lines 142-159)
   - `e.status`, `fmt(e.progress)`, `e.total`, and `nx.number` are interpolated without `esc()`, and `GH.merge()` (`lib/gh.js:61`) does not validate their types/allowed values.
   - **Recommendation:** Escape all interpolated values with `esc()` and validate types/enums in `GH.merge()`.
4. **[security] OAuth PKCE `state` reuses prefix of `code_verifier`** (`background.js`, lines 827-832)
   - `state` is `verifier.slice(0, 16)` (exposing 64 bits of the verifier in redirects/logs).
   - **Recommendation:** Generate `state` independently with `crypto.getRandomValues`.
5. **[bug] `ghSync()` can drop concurrent deletion tombstones on no-op sync** (`background.js`, lines 82-93)
   - Calls `chrome.storage.local.remove('ghGone')` when `GH.same()` is true, wiping tombstones added while sync was in flight (contrast lines 91-93 which delete selectively).
   - **Recommendation:** Reuse selective deletion of only `res.gone` keys on the `GH.same` branch.

### Low

6. **[bug] Stale `next.url` hostname after same-brand site move in `apply()`** (`background.js`, lines 186-211).
7. **[bug] `encodeURIComponent` on full `cfg.path` breaks nested paths** (`lib/gh.js`, lines 157-180).
8. **[validation] Unanchored regex in `GH.parseRepo()` accepts non-GitHub URLs** (`lib/gh.js`, lines 120-123).
9. **[correctness] Plain-object key lookups vulnerable to prototype keys** (`lib/gh.js`, lines 56-62; `shim.js`, lines 51, 57).
10. **[bug] Missing `CSS.escape(id)` in site-button `querySelector`** (`app.js`, line 273).
11. **[bug] Timezone mismatch in `statsFor()` active-this-week cutoff** (`app.js`, lines 379-380).

### Info

12. **[security] No sender origin/context check on privileged messages** (`background.js`, lines 1039-1228) — defense-in-depth note for the extension build (`!sender.tab`).
13. **[hygiene] Web bundle includes extension-only code, `CODE-REVIEW.md` is publicly served via Pages, and older commits contain a personal email address (redacted).** Keep using GitHub's noreply email and optionally exclude internal review notes from Pages output.

## Strengths

- No leaked secrets/tokens/personal list data; `exportBtn` (`app.js:612`) excludes `ghToken`/`malAuth`; warns if sync repo is public.
- Clean sync/merge design in `lib/gh.js` and verified `#storageWarn` quota fix in commit `fcbb77f0`.
- Good defensive bounds in `lib/core.js` (`html.slice(0, 800000)`) and same-host link validation.

## Follow-up (2026-12-18)

This repo is the built web version. Each fix was made in the source, `Gabe8540/manga-tracker-` commit b3fe70f, and published here in a4d8f64 with `node web/build.mjs`.

1. **CSP and token in localStorage: Fixed (a4d8f64) for the CSP.** `index.html` has a Content-Security-Policy meta (`script-src 'self'`, no inline script), and the version line moved to `version.js`. A browser test injected `<img onerror>` into synced data: it did not run and Chromium logged a CSP violation. The token stays in localStorage: a static page has no other place to keep it.
2. **Unescaped `num` in `renderNow()`: Fixed (a4d8f64).** `num`, `hit.progress` and `hit.total` go through `esc()`.
3. **Unescaped fields in `rowHTML()`: Fixed (a4d8f64).** `e.kind`, `e.status`, progress, total and the next or due chapter numbers are escaped. `GH.merge()` still accepts any value; escaping at output covers it.
4. **`state` from the verifier: Fixed (a4d8f64).** `state` is 16 separate random bytes. The `plain` challenge stays until MyAnimeList is confirmed to accept S256 (Needs Gabe, see the manga-tracker- follow-up).
5. **`ghSync()` drops tombstones on a no-op sync: Fixed (a4d8f64).** Only the keys that sync used are removed. Browser test: a deletion added during the sync survived.
6. **Stale `next.url` after a site move: Fixed (a4d8f64).** `apply()` moves its own copy too.
7. **`encodeURIComponent` on the whole path: Fixed (a4d8f64).** Each folder name is encoded on its own; a test request went to `/contents/data/shelf.json`.
8. **Unanchored `parseRepo()`: Fixed (a4d8f64).** Only `owner/name` or a github.com address is accepted; `gitlab.com/a/b` is refused.
9. **Prototype keys: Fixed (a4d8f64).** Merge results and tombstones use objects with no prototype; the web storage shim checks own keys only.
10. **Missing `CSS.escape(id)`: Fixed (a4d8f64).**
11. **Time zone in `statsFor()`: Fixed (a4d8f64).** The 6-day cutoff is worked out in UTC on the date string. The old code was one day off in US time zones in the week after the clocks go back.
12. **No sender check: Fixed (a4d8f64).** In the extension, a content script on a web page may only send the 11 message types it uses; the web version is not affected.
13. **Hygiene: Not a bug / Needs Gabe.** The extension-only code is the shared `background.js`; it is guarded by `SHELF_WEB` and does not run here. This repo is public, so `CODE-REVIEW.md` is public with or without Pages. For the email in old commits: GitHub Settings, Emails, turn on "Keep my email addresses private"; history is left as it is.

Also published from the same source: the fix for the loop that pushed `shelf.json` every 82 s, a web storage write only when something changed, a Safari bookmark save that waits for the first GitHub pull, and "today/tomorrow" by calendar day.
