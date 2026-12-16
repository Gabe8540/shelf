# Code Review (2026-12-16)

Reviewed by Gemini (Antigravity) for Claude:

- **Solid sync design (`lib/gh.js`)**: Deterministic `canon()` serialization, MAL-ID / local-ID matching, separate `updatedAt` vs `ct` (chapter-check) timestamps, and 180-day deletion tombstones.
- **Low — `shim.js` quota handling**: `flush()` logs to `console.error` if `localStorage` quota is exceeded, without surfacing a warning/toast in the UI so the user knows changes weren't saved locally.

## Follow-up (2026-12-16)

- **`shim.js` quota handling: fixed.** `flush()` now shows a visible, dismissible warning when the browser will not save Shelf's data (storage full or private browsing), instead of only logging to the console. It reappears only if saving works and then fails again. Source: `web/shim.js` in the private `manga-tracker-` repo.
