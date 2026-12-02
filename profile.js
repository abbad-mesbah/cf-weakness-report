/* profile.js — the weakness report card injected into a Codeforces profile page. */
(function () {
  'use strict';

  var G = (typeof globalThis !== 'undefined') ? globalThis : window;
  var C = G.CFWeak || window.CFWeak, D = G.CFWeakData || window.CFWeakData;
  if (!C || !D) return;

  var m = location.pathname.match(/^\/profile\/([^\/?#]+)/);
  if (!m) return;
  var handle = decodeURIComponent(m[1]);
  var ROOT = 'cfx-root';

  // ---------- small helpers ----------
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function pct(v) { return Math.round((Number(v) || 0) * 100); }
  function problemUrl(p) { return 'https://codeforces.com/problemset/problem/' + p.contestId + '/' + p.index; }
  // Codeforces' own rating colours, so a 1400 looks like a 1400 everywhere.
  function rc(r) {
    var v = Number(r) || 0;
    if (!v) return 'rt0';
    if (v < 1200) return 'rt1';
    if (v < 1400) return 'rt2';
    if (v < 1600) return 'rt3';
    if (v < 1900) return 'rt4';
    if (v < 2100) return 'rt5';
    if (v < 2400) return 'rt6';
    return 'rt7';
  }
  function chip(p) {
    return '<a class="cx-p" href="' + problemUrl(p) + '">' +
      '<b>' + p.contestId + p.index + '</b>' +
      '<span class="' + rc(p.rating) + '">' + (p.rating || '—') + '</span>' +
      '<span class="cx-pn" title="' + esc(p.name) + '">' + esc(p.name) + '</span></a>';
  }
  function levelCell(lv) {
    if (!lv || !lv.level) return '<span class="cx-lvl low">not enough data</span>';
    return '<span class="cx-lvl">≈' + lv.level + '</span>';
  }
  function card(title, sub, body, extraCls) {
    return '<section class="cx-card' + (extraCls ? ' ' + extraCls : '') + '">' +
      '<div class="cx-hd"><h3>' + title + '</h3>' + (sub ? '<span class="cx-sub">' + sub + '</span>' : '') + '</div>' +
      '<div class="cx-bd">' + body + '</div></section>';
  }
  // ---------- always-open card ----------
  function weaknessCard(p) {
    var h = p.headline;
    var o = p.overall;
    var heroLevel = (p.weakest[0] && p.weakest[0].level) || null;

    var hero = '';
    if (h) {
      hero = '<div class="cx-hero">' +
        '<div><div class="cx-kicker">Weakest tag</div>' +
        '<div class="cx-hero-tag">' + esc(h.tag) + '</div>' +
        '<div class="cx-hero-line"><b>' + h.attempted + '</b> attempted · <b>' + h.solved + '</b> solved · ' +
        '<b>' + h.unsolved + '</b> unsolved · <b>' + h.wrong + '</b> wrong answers</div></div>' +
        '<div class="cx-hero-side"><div class="cx-lvlbig">' +
        (heroLevel && heroLevel.level ? '≈' + heroLevel.level : '—') + '</div>' +
        '<div class="cx-lvlcap">' + (heroLevel && heroLevel.level ? 'your level · estimate' : 'not enough data') + '</div></div>' +
        '</div>';
    }

    var rows = p.ranked.slice(0, 12).map(function (w, i) {
      var r = w.row, f = pct(r.failRate);
      return '<tr' + (i >= 6 ? ' class="cx-extra"' : '') + '>' +
        '<td class="cx-tag">' + esc(r.tag) + '</td>' +
        '<td>' + levelCell(w.level) + '</td>' +
        '<td class="num">' + r.attempted + '</td>' +
        '<td class="num">' + r.solved + '</td>' +
        '<td class="num' + (r.unsolved ? ' cx-warn' : '') + '">' + r.unsolved + '</td>' +
        '<td class="num">' + r.wrong + '</td>' +
        '<td><div class="cx-fail"><div class="cx-track"><i style="width:' + Math.min(100, f) + '%"></i></div>' +
        '<span class="num">' + f + '%</span></div></td></tr>';
    }).join('');

    var more = p.ranked.length > 6
      ? '<button class="cx-more" type="button">All ' + p.ranked.length + ' tags</button>' : '';

    var table = '<table class="cx-t"><colgroup><col class="c-tag"><col class="c-lvl">' +
      '<col class="c-n"><col class="c-n"><col class="c-n"><col class="c-n"><col class="c-fail"></colgroup>' +
      '<thead><tr><th>Tag</th><th>Your level</th><th class="num">Attempted</th><th class="num">Solved</th>' +
      '<th class="num">Unsolved</th><th class="num">Wrong</th><th>Fail rate</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table>' +
      '<p class="cx-cap">Sorted by a mix of fail rate and how many problems you attempted in the tag, so the fail-rate column is not monotonic.</p>' + more;

    var sug = p.weakest.map(function (t) {
      if (!t.problems.length) return '';
      return '<div class="cx-sugrow"><div class="cx-sugtag">' + esc(t.row.tag) + '</div>' +
        '<span class="cx-sugn"><b>' + t.row.unsolved + '</b> unsolved of <b>' + t.row.attempted + '</b></span>' +
        '<div class="cx-chips">' + t.problems.map(chip).join('') + '</div></div>';
    }).join('');

    var body = hero + table +
      '<div class="cx-sug"><div class="cx-sugtitle">Suggested problems at your level</div>' + sug + '</div>' +
      '<p class="cx-note">The level is an estimate from the ratings of the problems you solved in each tag, ' +
      'not an official Codeforces rating. Fail rate = wrong answers ÷ all your attempts in that tag. ' +
      'Everything is computed from ' + o.submissions + ' submissions via the Codeforces API.</p>';

    return card('Weakness report', o.submissions + ' submissions · ' + o.solved + ' solved', body, 'cx-main');
  }

  function failCard(failure) {
    var code = (failure && failure.code) || 'api';
    var msg = {
      'unknown-handle': 'No Codeforces account with that handle.',
      'rate-limited': 'Codeforces asked us to slow down. Reload the page in a minute.',
      'network': "Can't reach Codeforces right now.",
      'bad-handle': 'That handle is not valid.'
    }[code] || 'Something went wrong while loading your Codeforces data.';
    return '<section class="cx-card"><div class="cx-hd"><h3>Weakness report</h3></div>' +
      '<div class="cx-bd"><p class="cx-plan-why">' + msg + '</p>' +
      '<p class="cx-note">Data comes from the Codeforces API only. Nothing leaves your browser.</p></div></section>';
  }

  // ---------- tooltips ----------
  var tipEl = null;
  function showTip(e) {
    var t = e.target.closest('[data-tip]');
    if (!t) return;
    if (!tipEl) {
      tipEl = document.createElement('div');
      tipEl.className = 'cx-tip';
      document.body.appendChild(tipEl);
    }
    tipEl.textContent = t.getAttribute('data-tip');
    tipEl.classList.add('on');
    moveTip(e);
  }
  function moveTip(e) {
    if (!tipEl || !tipEl.classList.contains('on')) return;
    var x = e.clientX + 14, y = e.clientY + 16;
    var w = tipEl.offsetWidth, h = tipEl.offsetHeight;
    if (x + w > window.innerWidth - 8) x = e.clientX - w - 14;
    if (y + h > window.innerHeight - 8) y = e.clientY - h - 12;
    tipEl.style.left = x + 'px';
    tipEl.style.top = y + 'px';
  }
  function hideTip() { if (tipEl) tipEl.classList.remove('on'); }

  // ---------- mount ----------
  function mount() {
    if (document.getElementById(ROOT)) return true;
    var page = document.getElementById('pageContent');
    if (!page) return false;

    var host = document.createElement('div');
    host.id = ROOT;
    host.className = 'cfx';

    var anchor = page.querySelector('._UserActivityFrame_frame');
    var block = anchor ? (anchor.closest('.roundbox') || anchor) : null;
    if (!block) {
      var boxes = page.querySelectorAll(':scope > .roundbox');
      block = boxes[boxes.length - 1] || null;
    }
    if (block && block.parentNode) block.parentNode.insertBefore(host, block.nextSibling);
    else page.appendChild(host);

    host.addEventListener('mouseover', showTip);
    host.addEventListener('mousemove', moveTip);
    host.addEventListener('mouseout', hideTip);

    host.addEventListener('click', function (e) {
      var head = e.target.closest('.cx-fold-hd');
      if (head) {
        var cardEl = head.parentNode, body = cardEl.querySelector('.cx-bd');
        var open = cardEl.classList.toggle('open');
        head.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (body) body.hidden = !open;
        return;
      }
      var more = e.target.closest('.cx-more');
      if (more) {
        more.closest('.cx-card').classList.add('cx-open-all');
        more.remove();
      }
    });

    host.innerHTML = '<section class="cx-card"><div class="cx-hd"><h3>Weakness report</h3>' +
      '<span class="cx-sub">' + esc(handle) + '</span></div>' +
      '<div class="cx-bd"><p class="cx-plan-why">Loading your Codeforces data…</p></div></section>';

    D.loadData({ handle: handle }).then(function (r) {
      if (!r.ok) { window.__cfxFail = r; host.innerHTML = failCard(r.failure); return; }
      var p = C.buildProfile(r.subs, r.index, { topTags: 3, suggestions: 2 });
      host.innerHTML = weaknessCard(p);
      host.setAttribute('data-ready', '1');
    }).catch(function (e) {
      window.__cfxErr = String(e && e.stack || e);
      host.innerHTML = failCard({ code: 'api' });
    });
    return true;
  }

  if (!mount()) {
    var tries = 0;
    var iv = setInterval(function () {
      if (mount() || ++tries > 100) clearInterval(iv);
    }, 100);
  }
})();
