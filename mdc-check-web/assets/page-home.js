/* =========================================================================
 * MDC CHECK DESK — page-home.js
 * Minimal landing page: two mode links; settings ride along as URL params.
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
