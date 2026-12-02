/* data.js — cached Codeforces data for the weak-topics extension. */
(function (root) {
  'use strict';
  var C = root.CFWeak;
  var K = { settings: 'cfw:settings', ps: 'cfw:problemset' };
  var TTL = { status: 5 * 60 * 1000, ps: 24 * 60 * 60 * 1000 };
  var statusKey = function (h) { return 'cfw:status:' + String(h).toLowerCase(); };

  function get(keys) {
    return new Promise(function (resolve) {
      try { chrome.storage.local.get(keys, function (v) { resolve(v || {}); }); }
      catch (e) { resolve({}); }
    });
  }
  function set(obj) {
    return new Promise(function (resolve) {
      try { chrome.storage.local.set(obj, function () { resolve(); }); }
      catch (e) { resolve(); }
    });
  }

  function getSettings() {
    return get(K.settings).then(function (v) {
      var s = v[K.settings] || {};
      return {
        handle: C.normalizeHandle(s.handle || ''),
        level: Number(s.level) > 0 ? Number(s.level) : 0,
        windowDays: Number(s.windowDays) === 30 ? 30 : 0,
        collapsed: !!s.collapsed
      };
    });
  }

  function saveSettings(patch) {
    return getSettings().then(function (cur) {
      var next = { handle: cur.handle, level: cur.level, windowDays: cur.windowDays, collapsed: cur.collapsed };
      Object.keys(patch || {}).forEach(function (k) { next[k] = patch[k]; });
      var obj = {}; obj[K.settings] = next;
      return set(obj).then(function () { return next; });
    });
  }

  function compactProblemset(result) {
    var counts = Object.create(null);
    (result.problemStatistics || []).forEach(function (s) {
      counts[s.contestId + ':' + s.index] = s.solvedCount || 0;
    });
    return (result.problems || []).map(function (p) {
      return [
        p.contestId === undefined ? null : p.contestId,
        p.index,
        (p.tags || []).join('|'),
        p.rating || 0,
        counts[p.contestId + ':' + p.index] || 0,
        p.name || ''
      ];
    });
  }

  function indexFromList(list) {
    var map = Object.create(null);
    (list || []).forEach(function (r) {
      var key = (r[0] === null ? 'x' : r[0]) + ':' + r[1];
      map[key] = {
        contestId: r[0],
        index: r[1],
        tags: r[2] ? String(r[2]).split('|') : [],
        rating: r[3] || null,
        solvedCount: r[4] || 0,
        name: r[5] || ''
      };
    });
    return map;
  }

  function problemset(force) {
    return get(K.ps).then(function (v) {
      var rec = v[K.ps];
      if (!force && rec && (Date.now() - rec.at) < TTL.ps) {
        return { index: indexFromList(rec.list), at: rec.at, cached: true };
      }
      return C.apiCall('problemset.problems').then(function (r) {
        if (!r.ok) {
          if (rec) return { index: indexFromList(rec.list), at: rec.at, cached: true, stale: true, failure: r.failure };
          return { failure: r.failure };
        }
        var list = compactProblemset(r.result);
        var obj = {}; obj[K.ps] = { at: Date.now(), list: list };
        return set(obj).then(function () { return { index: indexFromList(list), at: Date.now(), cached: false }; });
      });
    });
  }

  function status(handle, force, onProgress) {
    var key = statusKey(handle);
    return get(key).then(function (v) {
      var rec = v[key];
      if (!force && rec && (Date.now() - rec.at) < TTL.status) {
        return { submissions: rec.subs, at: rec.at, cached: true };
      }
      return C.fetchAllSubmissions(handle, onProgress).then(function (r) {
        if (!r.ok) {
          if (rec) return { submissions: rec.subs, at: rec.at, cached: true, stale: true, failure: r.failure };
          return { failure: r.failure };
        }
        var slim = C.slimSubmissions(r.submissions);
        var obj = {}; obj[key] = { at: Date.now(), subs: slim };
        return set(obj).then(function () { return { submissions: slim, at: Date.now(), cached: false }; });
      });
    });
  }

  function loadData(opts) {
    var o = opts || {};
    var handle = C.normalizeHandle(o.handle || '');
    if (!C.isValidHandle(handle)) return Promise.resolve({ ok: false, failure: { code: 'bad-handle' } });
    return Promise.all([
      problemset(o.force),
      status(handle, o.force, o.onProgress)
    ]).then(function (rs) {
      var ps = rs[0], st = rs[1];
      if (!ps.index) return { ok: false, failure: ps.failure || { code: 'api' }, stage: 'problemset' };
      if (!st.submissions) return { ok: false, failure: st.failure || { code: 'api' }, stage: 'status' };
      return {
        ok: true,
        index: ps.index,
        subs: st.submissions,
        contests: [],
        meta: {
          statusAt: st.at, psAt: ps.at,
          stale: !!(st.stale || ps.stale),
          cached: !!(st.cached && ps.cached)
        }
      };
    });
  }

  root.CFWeakData = {
    TTL: TTL,
    getSettings: getSettings,
    saveSettings: saveSettings,
    loadData: loadData,
    indexFromList: indexFromList
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
