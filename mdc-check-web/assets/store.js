/* =========================================================================
 * MDC CHECK DESK — store.js
 * Tiny IndexedDB key/value store used to carry the imported dataset across
 * the three pages (home / one-pass / step). Falls back to no-op when
 * IndexedDB is unavailable (private mode, very old browser).
 * ========================================================================= */
(function (global) {
  "use strict";

  var DB_NAME = "mdc-check-desk";
  var STORE = "kv";
  var dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!global.indexedDB) { reject(new Error("no indexedDB")); return; }
      var req = global.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error("indexedDB open failed")); };
    });
    return dbPromise;
  }

  function tx(mode, fn) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(STORE, mode);
        var store = t.objectStore(STORE);
        var req = fn(store);
        if (req) {
          req.onsuccess = function () { resolve(req.result); };
          req.onerror = function () { reject(req.error); };
        } else {
          t.oncomplete = function () { resolve(); };
          t.onerror = function () { reject(t.error); };
        }
      });
    });
  }

  var api = {
    get: function (key) { return tx("readonly", function (s) { return s.get(key); }); },
    put: function (key, val) { return tx("readwrite", function (s) { return s.put(val, key); }); },
    del: function (key) { return tx("readwrite", function (s) { return s["delete"](key); }); }
  };

  global.MDCStore = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
