/* =========================================================================
 * MDC CHECK DESK — page-list.js
 * Check-list index: two package links carrying the shared settings.
 * ========================================================================= */
(function () {
  "use strict";
  var APP = window.MDCApp;
  var S = APP.state;

  function init() {
    APP.initChrome();
    S.settings = APP.loadStored();
    APP.parseQuery();
    APP.$$(".mode-a").forEach(function (a) {
      a.href = APP.pageURL(a.getAttribute("data-target"));
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
