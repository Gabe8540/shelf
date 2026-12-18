/* Shelf web version: keep the list in step with GitHub while the page is open. */
(function () {
  'use strict';
  const kick = function () { if (!document.hidden && typeof self.ghSync === 'function') return self.ghSync(); };
  // the first pull, kept so a save from the Safari bookmark can wait for it and not work from an old copy of the list
  self.ghFirstSync = new Promise(function (done) { setTimeout(function () { Promise.resolve(kick()).then(done, done); }, 200); });
  setInterval(kick, 60000);
  document.addEventListener('visibilitychange', kick); // coming back to the tab or the Home Screen app
})();
