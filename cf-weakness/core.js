/* core.js — pure report logic for the Codeforces weak-topics extension.
   No DOM, no chrome.*; loaded before app.js and also unit-tested in node. */
(function (root) {
  'use strict';

  // Judged failures that say something about the topic.
  var FAILURE = {
    WRONG_ANSWER: 1, TIME_LIMIT_EXCEEDED: 1, RUNTIME_ERROR: 1, MEMORY_LIMIT_EXCEEDED: 1,
    PRESENTATION_ERROR: 1, IDLENESS_LIMIT_EXCEEDED: 1, FAILED: 1, CHALLENGED: 1
  };
  // Not a signal about the topic: never counted as a wrong attempt.
  var NOT_WRONG = { COMPILATION_ERROR: 1, SKIPPED: 1, TESTING: 1, PARTIAL: 1 };

  var DEFAULTS = {
    minAttempts: 3,     // a tag needs this many distinct problems to be ranked
    volumeK: 6,         // volume weighting: attempted / (attempted + volumeK)
    levelWindowBelow: 300,
    levelWindowAbove: 200,
    suggestions: 4
  };

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  // Local calendar day of a timestamp, as YYYY-MM-DD.
  function dayKey(ms) {
    var d = new Date(ms);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function normalizeHandle(raw) { return String(raw || '').trim().replace(/^@+/, ''); }
  function isValidHandle(h) { return /^[A-Za-z0-9_.-]{2,32}$/.test(String(h || '')); }

  function subKey(p) {
    if (!p) return null;
    if (p.contestId !== undefined && p.contestId !== null) return p.contestId + ':' + p.index;
    if (p.problemsetName) return 'ps:' + p.problemsetName + ':' + p.index;
    return 'x:' + p.index;
  }

  // problemset.problems -> { key: {tags, rating, name, solvedCount, contestId, index} }
  function indexProblemset(problems, statistics) {
    var counts = Object.create(null);
    (statistics || []).forEach(function (s) {
      counts[s.contestId + ':' + s.index] = s.solvedCount || 0;
    });
    var map = Object.create(null);
    (problems || []).forEach(function (p) {
      var k = subKey(p);
      if (!k) return;
      map[k] = {
        tags: p.tags || [],
        rating: p.rating || null,
        name: p.name || '',
        solvedCount: counts[k] || 0,
        contestId: p.contestId === undefined ? null : p.contestId,
        index: p.index
      };
    });
    return map;
  }

  // Per problem: was it judged at all, solved, and how many judged failures.
  function perProblem(submissions, sinceMs) {
    var per = Object.create(null);
    var total = 0;
    (submissions || []).forEach(function (s) {
      if (!s || !s.problem) return;
      if (sinceMs && (Number(s.creationTimeSeconds) * 1000) < sinceMs) return;
      var k = subKey(s.problem);
      if (!k) return;
      total++;
      var rec = per[k] || (per[k] = { ok: false, judged: false, wrong: 0, name: s.problem.name || '' });
      var v = s.verdict;
      if (v === 'TESTING') return;
      if (v === 'SKIPPED') return;              // skipped in a mashup: not an attempt
      rec.judged = true;
      if (v === 'OK') rec.ok = true;
      else if (FAILURE[v]) rec.wrong++;
      // COMPILATION_ERROR / PARTIAL: attempted, but not counted as wrong
    });
    return { per: per, total: total };
  }

  function aggregate(submissions, index, sinceMs) {
    var pp = perProblem(submissions, sinceMs);
    var tags = Object.create(null);
    var solvedKeys = Object.create(null);
    var skipped = 0;
    var problemsUsed = 0;

    Object.keys(pp.per).forEach(function (k) {
      var rec = pp.per[k];
      if (!rec.judged) return;
      var meta = index[k];
      if (!meta) { skipped++; return; }   // gym / ICPC problem missing from problemset
      problemsUsed++;
      if (rec.ok) solvedKeys[k] = true;
      var list = meta.tags.length ? meta.tags : [];
      for (var i = 0; i < list.length; i++) {
        var t = list[i];
        var st = tags[t] || (tags[t] = { tag: t, attempted: 0, solved: 0, unsolved: 0, wrong: 0 });
        st.attempted++;
        if (rec.ok) st.solved++; else st.unsolved++;
        st.wrong += rec.wrong;
      }
    });

    return { tags: tags, solvedKeys: solvedKeys, skipped: skipped, problemsUsed: problemsUsed, submissions: pp.total };
  }

  function tagRows(tagStats) {
    return Object.keys(tagStats).map(function (t) {
      var s = tagStats[t];
      var failRate = s.attempted ? s.unsolved / s.attempted : 0;
      return {
        tag: s.tag,
        attempted: s.attempted,
        solved: s.solved,
        unsolved: s.unsolved,
        wrong: s.wrong,
        failRate: failRate
      };
    });
  }

  // Weakness score: failure rate discounted by how little evidence there is.
  // One failed attempt cannot outrank a tag with a real track record.
  function score(row, opts) {
    var o = opts || {};
    var k = o.volumeK === undefined ? DEFAULTS.volumeK : o.volumeK;
    var volume = row.attempted / (row.attempted + k);
    return row.failRate * volume;
  }

  function rankTags(tagStats, opts) {
    var o = opts || {};
    var min = o.minAttempts === undefined ? DEFAULTS.minAttempts : o.minAttempts;
    var rows = tagRows(tagStats)
      .filter(function (r) { return r.attempted >= min && r.unsolved > 0 && usableTag(r.tag); })
      .map(function (r) { r.score = score(r, o); return r; });
    rows.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      if (b.unsolved !== a.unsolved) return b.unsolved - a.unsolved;
      if (b.wrong !== a.wrong) return b.wrong - a.wrong;
      return a.tag < b.tag ? -1 : 1;
    });
    return rows;
  }

  // Training level: the rating he actually solves at, not one lucky hard problem.
  // 75th percentile of the ratings of problems he has solved, rounded to 100.
  function percentile(sorted, p) {
    if (!sorted.length) return 0;
    var i = Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)));
    return sorted[i];
  }

  function deriveLevel(submissions, index) {
    var pp = perProblem(submissions);
    var solved = [], tried = [];
    Object.keys(pp.per).forEach(function (k) {
      var meta = index[k];
      if (!meta || !meta.rating) return;
      tried.push(meta.rating);
      if (pp.per[k].ok) solved.push(meta.rating);
    });
    solved.sort(function (a, b) { return a - b; });
    tried.sort(function (a, b) { return a - b; });
    function round100(v) { return Math.max(800, Math.round(v / 100) * 100); }
    if (solved.length >= 5) return { level: round100(percentile(solved, 0.75)), source: 'solved' };
    if (solved.length) return { level: round100(percentile(solved, 0.9)), source: 'solved' };
    if (tried.length) return { level: round100(percentile(tried, 0.5)), source: 'attempted' };
    return { level: 800, source: 'default' };
  }

  function usableTag(t) { return t && t.charAt(0) !== '*'; }

  // Unsolved problems in a tag at a rating near his level.
  function recommend(index, tag, level, solvedKeys, opts) {
    var o = opts || {};
    var below = o.levelWindowBelow === undefined ? DEFAULTS.levelWindowBelow : o.levelWindowBelow;
    var above = o.levelWindowAbove === undefined ? DEFAULTS.levelWindowAbove : o.levelWindowAbove;
    var n = o.suggestions === undefined ? DEFAULTS.suggestions : o.suggestions;
    var perRatingMax = o.perRating === undefined ? 2 : o.perRating;
    var out = [];
    Object.keys(index).forEach(function (k) {
      var m = index[k];
      if (!m.rating || m.contestId === null) return;
      if (m.tags.indexOf(tag) === -1) return;
      if (solvedKeys[k]) return;
      if (m.rating < level - below || m.rating > level + above) return;
      out.push({ key: k, contestId: m.contestId, index: m.index, name: m.name, rating: m.rating, solvedCount: m.solvedCount });
    });
    out.sort(function (a, b) {
      var da = Math.abs(a.rating - level), db = Math.abs(b.rating - level);
      if (da !== db) return da - db;
      if (b.solvedCount !== a.solvedCount) return b.solvedCount - a.solvedCount;
      return a.key < b.key ? -1 : 1;
    });
    // At most two problems per rating, so the list is not four copies of the same level.
    var picked = [], perRating = Object.create(null);
    for (var i = 0; i < out.length && picked.length < n; i++) {
      var c = out[i];
      var used = perRating[c.rating] || 0;
      if (used >= perRatingMax) continue;
      perRating[c.rating] = used + 1;
      picked.push(c);
    }
    return picked;
  }

  function maxSolvedRating(submissions, index) {
    var pp = perProblem(submissions);
    var best = 0;
    Object.keys(pp.per).forEach(function (k) {
      var m = index[k];
      if (!m || !m.rating) return;
      if (pp.per[k].ok && m.rating > best) best = m.rating;
    });
    return best;
  }

  function ratingSummary(contests) {
    var list = (contests || []).slice().sort(function (a, b) {
      return a.ratingUpdateTimeSeconds - b.ratingUpdateTimeSeconds;
    });
    if (!list.length) return { contests: 0, current: null, max: null, last: null, maxContest: null };
    var last = list[list.length - 1];
    var max = -1, maxContest = null;
    list.forEach(function (c) {
      if (c.newRating > max) { max = c.newRating; maxContest = c.contestName; }
    });
    return {
      contests: list.length,
      current: last.newRating,
      max: max,
      last: {
        name: last.contestName,
        rank: last.rank,
        at: last.ratingUpdateTimeSeconds,
        delta: last.newRating - last.oldRating
      },
      maxContest: maxContest
    };
  }

  function strongestTags(tagStats, opts) {
    var o = opts || {};
    var min = o.minAttempts === undefined ? DEFAULTS.minAttempts : o.minAttempts;
    return tagRows(tagStats)
      .filter(function (r) { return r.attempted >= min && r.solved > 0 && usableTag(r.tag); })
      .map(function (r) { r.solveRate = r.attempted ? r.solved / r.attempted : 0; return r; })
      .sort(function (a, b) {
        if (b.solved !== a.solved) return b.solved - a.solved;
        if (b.solveRate !== a.solveRate) return b.solveRate - a.solveRate;
        return a.tag < b.tag ? -1 : 1;
      });
  }

  function buildReport(submissions, index, opts) {
    var o = opts || {};
    var now = o.nowMs || Date.now();
    var all = aggregate(submissions, index);
    var sinceMs = o.windowDays ? now - o.windowDays * 86400000 : 0;
    var win = sinceMs ? aggregate(submissions, index, sinceMs) : all;
    var derived = deriveLevel(submissions, index);
    var manual = Number(o.level) > 0;
    var level = manual ? Number(o.level) : derived.level;
    var ranked = rankTags(win.tags, o);
    var strong = strongestTags(win.tags, o);
    var headline = ranked.length ? ranked[0] : null;
    var topTags = ranked.slice(0, o.topTags || 3).map(function (row) {
      return { row: row, problems: recommend(index, row.tag, level, all.solvedKeys, o) };
    });
    return {
      headline: headline,
      ranked: ranked,
      strongest: strong.slice(0, o.topStrong || 3),
      topTags: topTags,
      level: level,
      levelSource: manual ? 'manual' : derived.source,
      derivedLevel: derived.level,
      windowDays: o.windowDays || 0,
      overall: {
        solved: Object.keys(all.solvedKeys).length,
        maxSolvedRating: maxSolvedRating(submissions, index),
        submissions: all.submissions,
        problemsUsed: all.problemsUsed,
        skipped: all.skipped,
        windowSolved: Object.keys(win.solvedKeys).length,
        windowSubmissions: win.submissions,
        tagCount: Object.keys(win.tags).length
      },
      rating: ratingSummary(o.contests),
      contests: o.contests || []
    };
  }


  // ---------- per-tag level ----------

  function levelFromRatings(sorted) {
    var n = sorted.length;
    if (n < 3) return { level: null, samples: n, low: true, label: 'not enough data' };
    var p = n >= 6 ? 0.6 : 0.75;
    var v = sorted[Math.min(n - 1, Math.floor(p * (n - 1)))];
    return {
      level: Math.max(800, Math.round(v / 100) * 100),
      samples: n,
      low: n < 5,
      label: null
    };
  }

  // Rating he actually solves at, per tag: a percentile of the ratings he solved there.
  function tagLevels(submissions, index) {
    var pp = perProblem(submissions);
    var byTag = Object.create(null);
    Object.keys(pp.per).forEach(function (k) {
      if (!pp.per[k].ok) return;
      var m = index[k];
      if (!m || !m.rating) return;
      var tags = m.tags || [];
      for (var i = 0; i < tags.length; i++) {
        var t = tags[i];
        if (!usableTag(t)) continue;
        (byTag[t] || (byTag[t] = [])).push(m.rating);
      }
    });
    var out = Object.create(null);
    Object.keys(byTag).forEach(function (t) {
      out[t] = levelFromRatings(byTag[t].sort(function (a, b) { return a - b; }));
    });
    return out;
  }

  // ---------- activity ----------

  function activity(submissions, opts) {
    var o = opts || {};
    var nowMs = o.nowMs || Date.now();
    var weeks = o.weeks || 52;
    var days = Object.create(null);
    var seen = Object.create(null);
    (submissions || []).forEach(function (s) {
      var t = Number(s.creationTimeSeconds) * 1000;
      if (!isFinite(t) || t <= 0) return;
      var k = dayKey(t);
      var d = days[k] || (days[k] = { solved: 0, subs: 0 });
      d.subs++;
      if (s.verdict === 'OK' && s.problem) {
        var pk = k + '|' + subKey(s.problem);
        if (!seen[pk]) { seen[pk] = 1; d.solved++; }
      }
    });

    var end = new Date(nowMs); end.setHours(12, 0, 0, 0);
    var start = new Date(end.getTime());
    start.setDate(end.getDate() - (weeks * 7 - 1));
    start.setDate(start.getDate() - start.getDay());   // back to Sunday

    var cols = [], months = [], lastMonth = -1;
    var cursor = new Date(start.getTime());
    var totals = { solved: 0, subs: 0, activeDays: 0, best: 0, bestDay: null };
    while (cursor <= end) {
      var col = [];
      for (var r = 0; r < 7; r++) {
        var d = new Date(cursor.getTime());
        d.setDate(cursor.getDate() + r);
        var k = dayKey(d.getTime());
        var rec = days[k];
        var inRange = d.getTime() <= end.getTime();
        col.push({
          key: k, date: d.getTime(), inRange: inRange,
          solved: inRange && rec ? rec.solved : 0,
          subs: inRange && rec ? rec.subs : 0
        });
        if (inRange && rec) {
          totals.solved += rec.solved;
          totals.subs += rec.subs;
          if (rec.solved > 0) totals.activeDays++;
          if (rec.solved > totals.best) { totals.best = rec.solved; totals.bestDay = k; }
        }
      }
      var m = new Date(col[0].date).getMonth();
      if (m !== lastMonth) { months.push({ index: cols.length, month: m }); lastMonth = m; }
      cols.push(col);
      cursor.setDate(cursor.getDate() + 7);
    }
    return { cols: cols, months: months, totals: totals, start: start.getTime(), end: end.getTime() };
  }

  // ---------- solved problems by rating bucket ----------

  function typeGroup(type) {
    if (type === 'CONTESTANT') return 'live';
    if (type === 'VIRTUAL') return 'virtual';
    return 'practice';
  }

  function solvedByBucket(submissions, index) {
    var firstOk = Object.create(null);
    (submissions || []).forEach(function (s) {
      if (!s || s.verdict !== 'OK' || !s.problem) return;
      var k = subKey(s.problem);
      var t = Number(s.creationTimeSeconds) || 0;
      var cur = firstOk[k];
      if (!cur || t < cur.t) {
        firstOk[k] = { t: t, type: typeGroup(s.author && s.author.participantType) };
      }
    });
    var buckets = Object.create(null);
    var total = 0, unrated = 0, missing = 0;
    Object.keys(firstOk).forEach(function (k) {
      var m = index[k];
      if (!m) { missing++; return; }
      if (!m.rating) { unrated++; return; }
      var b = Math.floor(m.rating / 100) * 100;
      var rec = buckets[b] || (buckets[b] = { rating: b, live: 0, virtual: 0, practice: 0, total: 0 });
      rec[firstOk[k].type]++;
      rec.total++;
      total++;
    });
    var list = Object.keys(buckets).map(function (b) { return buckets[b]; })
      .sort(function (a, b) { return a.rating - b.rating; });
    var max = 0;
    list.forEach(function (r) { if (r.total > max) max = r.total; });
    return { buckets: list, total: total, unrated: unrated, missing: missing, max: max };
  }

  function tagsSolvedRows(tagStats) {
    return tagRows(tagStats)
      .filter(function (r) { return usableTag(r.tag) && r.solved > 0; })
      .sort(function (a, b) { return b.solved - a.solved || a.tag.localeCompare(b.tag); });
  }

  // ---------- one call for the profile page ----------

  function buildProfile(submissions, index, opts) {
    var o = opts || {};
    var nowMs = o.nowMs || Date.now();
    var agg = aggregate(submissions, index);
    var levels = tagLevels(submissions, index);
    var ranked = rankTags(agg.tags, o);
    var derived = deriveLevel(submissions, index);
    var manual = Number(o.level) > 0;
    var level = manual ? Number(o.level) : derived.level;
    var headline = ranked.length ? ranked[0] : null;
    var weak = ranked.slice(0, o.topTags || 3).map(function (row) {
      return {
        row: row,
        level: levels[row.tag] || { level: null, samples: 0, low: true, label: 'not enough data' },
        problems: recommend(index, row.tag, level, agg.solvedKeys, o)
      };
    });
    var rows = ranked.map(function (row) {
      return { row: row, level: levels[row.tag] || { level: null, samples: 0, low: true, label: 'not enough data' } };
    });
    var allSolved = Object.create(null);
    (submissions || []).forEach(function (s) {
      if (s && s.verdict === 'OK' && s.problem) allSolved[subKey(s.problem)] = 1;
    });
    return {
      overall: {
        solved: Object.keys(allSolved).length,
        indexedSolved: Object.keys(agg.solvedKeys).length,
        touched: agg.problemsUsed + agg.skipped,
        submissions: agg.submissions,
        maxSolvedRating: maxSolvedRating(submissions, index),
        skipped: agg.skipped
      },
      rating: ratingSummary(o.contests),
      contests: o.contests || [],
      level: level,
      levelSource: manual ? 'manual' : derived.source,
      headline: headline,
      ranked: rows,
      weakest: weak,
      strongest: strongestTags(agg.tags, o).slice(0, o.topStrong || 3),
      tagsSolved: tagsSolvedRows(agg.tags),
      activity: activity(submissions, { nowMs: nowMs, weeks: o.weeks || 52 }),
      buckets: solvedByBucket(submissions, index),
      plan: plan(index, agg, weak, levels, level, ratingSummary(o.contests)),
      tagCount: Object.keys(agg.tags).length
    };
  }

  // One concrete next step: drill a topic or practise at his level, decided by a visible rule.
  function plan(index, agg, ranked, levels, level, rating) {
    var ratingNow = rating && rating.current ? rating.current : 0;
    var solid = ranked.filter(function (r) { return r.row.attempted >= 6; })
      .map(function (r) { return r.row.failRate; })
      .sort(function (a, b) { return a - b; });
    var med = solid.length ? solid[Math.floor(solid.length / 2)] : 0;

    var pick = null, gap = 0;
    for (var i = 0; i < ranked.length; i++) {
      var r = ranked[i], row = r.row;
      if (row.attempted < 8 || row.unsolved < 3) continue;
      gap = r.level && r.level.level ? level - r.level.level : 0;
      var worse = med > 0 ? row.failRate >= med * 1.4 : false;
      if (gap >= 100 || worse) { pick = r; break; }
    }

    if (pick) {
      var tagLevel = pick.level.level || level;
      var problems = recommend(index, pick.row.tag, tagLevel, agg.solvedKeys, {
        suggestions: 3, perRating: 1, levelWindowBelow: 100, levelWindowAbove: 200
      });
      if (problems.length) {
        return {
          mode: 'drill',
          tag: pick.row.tag,
          band: [tagLevel - 100, tagLevel + 200],
          bandLabel: (tagLevel - 100) + '–' + (tagLevel + 200),
          rule: 'Focus on ' + pick.row.tag + ' this week',
          why: 'Your level in ' + pick.row.tag + ' is about ' + tagLevel + ', below your overall level (' + level + '), ' +
               'and you have ' + pick.row.unsolved + ' problems you tried but never solved, so a specific tag is a better target than general practice.',
          problems: problems,
          tagUrl: 'https://codeforces.com/problemset?tags=' + encodeURIComponent(pick.row.tag)
        };
      }
    }

    var base = Math.max(level, Math.ceil((ratingNow || level) / 100) * 100);
    var pool = [];
    Object.keys(index).forEach(function (k) {
      var m = index[k];
      if (!m.rating || m.contestId === null || agg.solvedKeys[k]) return;
      if (m.rating < base || m.rating > base + 100) return;
      pool.push({ key: k, contestId: m.contestId, index: m.index, name: m.name, rating: m.rating, solvedCount: m.solvedCount });
    });
    pool.sort(function (a, b) { return b.solvedCount - a.solvedCount; });
    var seenTag = Object.create(null), problems = [];
    for (var j = 0; j < pool.length && problems.length < 3; j++) {
      var c = pool[j], tags = (index[c.key].tags || []);
      var dup = tags.some(function (t) { return seenTag[t]; });
      if (dup) continue;
      tags.forEach(function (t) { seenTag[t] = 1; });
      problems.push(c);
    }
    return {
      mode: 'general',
      tag: null,
      band: [base, base + 100],
      bandLabel: base + '–' + (base + 100),
      rule: 'General practice at ' + base + '–' + (base + 100),
      why: 'No single tag stands out as weak against your overall level, so general practice at ' + base + '–' + (base + 100) +
           ' and covering different tags is the better next step.',
      problems: problems,
      tagUrl: 'https://codeforces.com/problemset'
    };
  }

  // ---------- API ----------

  var API_BASE = 'https://codeforces.com/api/';
  var GAP_MS = 2100;

  function createLimiter(gapMs) {
    var chain = Promise.resolve();
    var last = 0;
    function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
    return function schedule(fn) {
      var run = chain.then(function () {
        var wait = Math.max(0, last + gapMs - Date.now());
        return (wait ? sleep(wait) : Promise.resolve()).then(function () {
          last = Date.now();
          return fn();
        });
      });
      chain = run.then(function () {}, function () {});
      return run;
    };
  }

  var limiter = createLimiter(GAP_MS);

  function classify(body, httpStatus) {
    var comment = String((body && body.comment) || '');
    if (/not found/i.test(comment)) return { code: 'unknown-handle' };
    if (/limit exceeded/i.test(comment)) return { code: 'rate-limited' };
    if (comment) return { code: 'api', detail: comment };
    if (httpStatus === 400) return { code: 'api' };
    return { code: 'http', detail: 'HTTP ' + httpStatus };
  }

  function callOnce(path) {
    return fetch(API_BASE + path, { credentials: 'omit', cache: 'no-store' })
      .then(function (res) {
        return res.json().catch(function () { return null; }).then(function (body) {
          if (body && body.status === 'OK') return { ok: true, result: body.result };
          return { ok: false, failure: classify(body, res.status) };
        });
      })
      .catch(function () { return { ok: false, failure: { code: 'network' } }; });
  }

  function apiCall(path) {
    return limiter(function () {
      return callOnce(path).then(function (r) {
        if (r.ok || r.failure.code !== 'rate-limited') return r;
        return new Promise(function (res) { setTimeout(res, 3500); })
          .then(function () { return limiter(function () { return callOnce(path); }); });
      });
    });
  }

  // user.status, paginated: the API caps one page at 10000 submissions.
  function fetchAllSubmissions(handle, onPage) {
    var all = [];
    var seen = Object.create(null);
    function page(from) {
      return apiCall('user.status?handle=' + encodeURIComponent(handle) + '&from=' + from + '&count=10000')
        .then(function (r) {
          if (!r.ok) return r;
          var got = r.result || [];
          got.forEach(function (s) { if (s && s.id !== undefined && !seen[s.id]) { seen[s.id] = 1; all.push(s); } });
          if (onPage) onPage(all.length, got.length);
          if (got.length < 10000) return { ok: true, submissions: all };
          if (from > 30000) return { ok: true, submissions: all };
          return page(from + 10000);
        });
    }
    return page(1);
  }

  // Keep only what the report needs, so the cache stays small.
  function slimSubmissions(list) {
    return (list || []).map(function (s) {
      return {
        id: s.id,
        verdict: s.verdict,
        creationTimeSeconds: s.creationTimeSeconds,
        problem: s.problem ? { contestId: s.problem.contestId, index: s.problem.index, name: s.problem.name } : null,
        // Needed to split solved problems into live / virtual / practice.
        author: s.author ? { participantType: s.author.participantType } : null
      };
    });
  }

  root.CFWeak = {
    DEFAULTS: DEFAULTS,
    API_BASE: API_BASE,
    GAP_MS: GAP_MS,
    subKey: subKey,
    dayKey: dayKey,
    normalizeHandle: normalizeHandle,
    isValidHandle: isValidHandle,
    indexProblemset: indexProblemset,
    perProblem: perProblem,
    aggregate: aggregate,
    tagRows: tagRows,
    score: score,
    rankTags: rankTags,
    deriveLevel: deriveLevel,
    recommend: recommend,
    buildReport: buildReport,
    levelFromRatings: levelFromRatings,
    tagLevels: tagLevels,
    activity: activity,
    solvedByBucket: solvedByBucket,
    tagsSolvedRows: tagsSolvedRows,
    buildProfile: buildProfile,
    plan: plan,
    strongestTags: strongestTags,
    ratingSummary: ratingSummary,
    maxSolvedRating: maxSolvedRating,
    createLimiter: createLimiter,
    apiCall: apiCall,
    fetchAllSubmissions: fetchAllSubmissions,
    slimSubmissions: slimSubmissions
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
