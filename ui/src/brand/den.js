/* Den logo engine. ES5, no modules, works on file://. Needs den.css. Spec: DEN.md.
   Markup: Den.svg(size) or <span data-den="21"></span> slots (filled on load and by Den.fill()).
   API: Den.mood(target, m), Den.trick(target, t), Den.level(l), Den.loops(on), Den.fill(root).
   In Node (no document) only Den.svg is available, for generators. */
(function (root) {
  "use strict";
  var Den = { version: "1.1" };

  /* ---------- markup ---------- */
  var F64 = "M2 45V29A30 21 0 0 1 62 29V45a3 3 0 0 1-3 3H52V30A20 14 0 0 0 12 30V48H5a3 3 0 0 1-3-3Z";
  var F16 = "M0 12V8A8 6 0 0 1 16 8V12H14V8.5A6 4.5 0 0 0 2 8.5V12Z";
  var PRE = "den" + Math.floor(Math.random() * 1679616).toString(36) + "-", gid = 0;
  function f2(n) { return +n.toFixed(2); }
  function star(cx, cy, r) {
    var k = r * 0.18;
    return "M" + cx + " " + f2(cy - r) + "Q" + f2(cx + k) + " " + f2(cy - k) + " " + f2(cx + r) + " " + cy +
      "Q" + f2(cx + k) + " " + f2(cy + k) + " " + cx + " " + f2(cy + r) + "Q" + f2(cx - k) + " " + f2(cy + k) + " " + f2(cx - r) + " " + cy +
      "Q" + f2(cx - k) + " " + f2(cy - k) + " " + cx + " " + f2(cy - r) + "Z";
  }
  function fx(O) {
    function st(cls, r) { return '<g class="fx-star ' + cls + '"><path d="' + star(0, 0, r) + '" stroke="none"/></g>'; }
    return '<g class="den-fx" fill="' + O + '" stroke="' + O + '" stroke-linecap="round" stroke-linejoin="round">' +
      '<g class="fx fx-bang"><g class="fx-in"><rect x="55.6" y="-1" width="3.6" height="9" rx="1.8" stroke="none"/><circle cx="57.4" cy="12" r="2" stroke="none"/></g></g>' +
      '<g class="fx fx-z"><g class="fx-in"><path class="z1" d="M49 7h4.4l-4.4 4.6h4.4" fill="none" stroke-width="1.6"/><path class="z2" d="M55 -2h6l-6 6.2h6" fill="none" stroke-width="2"/></g></g>' +
      '<g class="fx fx-spark"><g class="fx-in"><path d="' + star(57, 5, 4.6) + '" stroke="none"/><path d="' + star(7, 6, 3.4) + '" stroke="none"/><path d="' + star(49.5, -1.5, 2.4) + '" stroke="none"/></g></g>' +
      '<g class="fx fx-q"><g class="fx-in"><path d="M53.8 4.4a3.4 3.4 0 1 1 4.7 3.1c-1 .4-1.5 1.1-1.5 2.3" fill="none" stroke-width="2.2"/><circle cx="57" cy="13.2" r="1.3" stroke="none"/></g></g>' +
      '<g class="fx fx-drop"><g class="fx-in"><path d="M57 2.5c2.6 3.6 3.8 5.6 3.8 7.3a3.8 3.8 0 0 1-7.6 0c0-1.7 1.2-3.7 3.8-7.3Z" stroke="none"/></g></g>' +
      '<g class="fx fx-heart"><g class="fx-in"><path d="M57 12c-4.2-2.8-6.2-5-6.2-7.4a3.1 3.1 0 0 1 6.2-1.1a3.1 3.1 0 0 1 6.2 1.1c0 2.4-2 4.6-6.2 7.4Z" stroke="none"/></g></g>' +
      '<g class="fx fx-anger"><g class="fx-in"><path d="M53.2 2.6q2.3 1 2.8 3.3M60.8 2.6q-2.3 1-2.8 3.3M53.2 11.2q2.3-1 2.8-3.3M60.8 11.2q-2.3-1-2.8-3.3" fill="none" stroke-width="1.8"/></g></g>' +
      '<g class="fx fx-stars"><g transform="translate(32 1)">' + st("s1", 2.8) + st("s2", 2.2) + st("s3", 2.5) + "</g></g></g>";
  }
  /* size in px as shown; 20 and below use the hand-tuned 16 grid */
  Den.svg = function (size) {
    var big = !(size <= 20), W = big ? 64 : 16, id = PRE + (++gid), O = "url(#" + id + ")";
    var h = '<svg xmlns="http://www.w3.org/2000/svg" class="den' + (big ? " big" : "") + (size < 40 ? " tiny" : "") + '" data-r="' + (big ? 3 : 0.9) + '" viewBox="0 0 ' + W + " " + W +
      '" aria-hidden="true" focusable="false"><defs><linearGradient id="' + id + '" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="' + W + '" y2="' + W +
      '"><stop offset="0" style="stop-color:var(--accent-a, #D2483A)"/><stop offset="1" style="stop-color:var(--accent-b, #F2A03D)"/></linearGradient></defs><g class="den-lean"><g class="den-body">';
    if (big) {
      return h + '<path fill-rule="evenodd" d="' + F64 + '" fill="' + O + '"/><rect x="1" y="53.33" width="62" height="5.34" rx="2.5" fill="' + O + '"/>' +
        '<g class="den-eyes"><g class="den-look"><g transform="rotate(-6 32 38)"><ellipse class="den-eye l" cx="24" cy="38" rx="4.1" ry="5.2" fill="' + O + '"/>' +
        '<ellipse class="den-eye r" cx="40" cy="38" rx="4.1" ry="5.2" fill="' + O + '"/><path class="den-happy" d="M20 40Q24 31 28 40M36 40Q40 31 44 40" fill="none" stroke="' + O +
        '" stroke-width="2.8" stroke-linecap="round"/><path class="den-x" d="M20.5 34.5l7 7M27.5 34.5l-7 7M36.5 34.5l7 7M43.5 34.5l-7 7" fill="none" stroke="' + O +
        '" stroke-width="3.6" stroke-linecap="round"/></g></g></g></g></g>' + fx(O) + "</svg>";
    }
    return h + '<path fill-rule="evenodd" d="' + F16 + '" fill="' + O + '"/><rect y="13" width="16" height="1" fill="' + O + '"/>' +
      '<g class="den-eyes"><g class="den-look"><circle class="den-eye l" cx="5.5" cy="8.5" r="1.5" fill="' + O + '"/><circle class="den-eye r" cx="10.5" cy="8.5" r="1.5" fill="' + O + '"/>' +
      '<path class="den-happy" d="M4 9.6Q5.5 6.2 7 9.6M9 9.6Q10.5 6.2 12 9.6" fill="none" stroke="' + O + '" stroke-width="1.3" stroke-linecap="round"/>' +
      '<path class="den-x" d="M4.3 7.3l2.4 2.4M6.7 7.3l-2.4 2.4M9.3 7.3l2.4 2.4M11.7 7.3l-2.4 2.4" fill="none" stroke="' + O + '" stroke-width="1.2" stroke-linecap="round"/></g></g></g></g></svg>';
  };
  Den.moods = ["", "working", "needs", "done", "error", "sleep"];
  var DUR = { "p-curious": 1900, "p-suspicious": 2200, "p-bored": 2600, "p-proud": 1900, "p-zoomies": 1700, giggle: 1600, dizzy: 2600, annoyed: 2600 };
  Den.tricks = Object.keys(DUR);

  if (typeof document === "undefined") { root.Den = Den; return; }

  /* ---------- runtime ---------- */
  var html = document.documentElement;
  var reduceMQ = root.matchMedia ? root.matchMedia("(prefers-reduced-motion: reduce)") : null;
  var dozing = false, queued = false, tickT = null;
  var mx = -1, my = -1, pmx = -1, pmy = -1, pdir = 0, trail = [], lastDizzy = 0;
  var typeUntil = 0, enterUntil = 0, lastInput = Date.now(), lastMove = 0, stage = 0;
  var ACTIVE_MS = 60000; /* app mode: idle life only within 60 s of the last input */

  function level() { var l = html.getAttribute("data-den-level"); return l === "calm" || l === "still" ? l : "playful"; }
  function moving() { return level() !== "still" && !(reduceMQ && reduceMQ.matches); }
  function loopsOn() { return html.classList.contains("den-loops"); }
  function all() { return document.querySelectorAll("svg.den"); }
  function pick(t) {
    var out = [], i, j, els;
    if (!t) return out;
    if (typeof t === "string") els = document.querySelectorAll(t);
    else if (t.nodeType === 1) els = [t];
    else els = t;
    for (i = 0; i < els.length; i++) {
      if (els[i].matches && els[i].matches("svg.den")) out.push(els[i]);
      else if (els[i].querySelectorAll) { var inner = els[i].querySelectorAll("svg.den"); for (j = 0; j < inner.length; j++) out.push(inner[j]); }
    }
    return out;
  }
  function vis(s, vh) { var r = s.getBoundingClientRect(); return (r.width === 0 || r.bottom < 0 || r.top > vh) ? null : r; }
  function apply(s) {
    var m = s.__tmp || s.__mood || (dozing ? "sleep" : "");
    if (m) s.setAttribute("data-m", m); else s.removeAttribute("data-m");
  }
  function kick() { if (!queued) { queued = true; (root.requestAnimationFrame || setTimeout)(frame); } }
  function flash(s, cls, ms) {
    clearTimeout(s["__t_" + cls]);
    s.classList.add(cls);
    s["__t_" + cls] = setTimeout(function () { s.classList.remove(cls); kick(); }, ms);
  }
  function act(s, name, force) {
    var now = Date.now();
    if (!moving() || !s.classList.contains("fun")) return false;
    if (!force && s.__busy > now) return false;
    if (force) for (var k in DUR) s.classList.remove(k);
    s.__busy = now + DUR[name];
    flash(s, name, DUR[name]);
    kick();
    return true;
  }
  function eachIdle(fn) {
    var a = all(), vh = innerHeight;
    for (var i = 0; i < a.length; i++) if (!a[i].getAttribute("data-m") && vis(a[i], vh)) fn(a[i]);
  }
  function hop(s) { flash(s, "hop1", s.classList.contains("fun") ? 700 : 450); }
  function rest(s) {
    var g = s.querySelector(".den-eyes"), L = s.querySelector(".den-lean");
    if (g) g.style.transform = "";
    if (L) L.style.transform = "";
    s.style.removeProperty("--es");
    s.classList.remove("fun", "hop1", "wink", "blink", "yawn", "glance", "search");
    for (var k in DUR) s.classList.remove(k);
  }

  function frame() {
    queued = false;
    var a = all(), vh = innerHeight, now = Date.now(), lv = level(), mv = moving();
    for (var i = 0; i < a.length; i++) {
      var s = a[i], r = vis(s, vh);
      if (!r) continue;
      if (!mv) { rest(s); s.classList.toggle("tiny", r.width < 40); continue; }
      var fun = r.width >= 40 && lv === "playful" && !s.closest("[data-den-calm]");
      s.classList.toggle("tiny", r.width < 40);
      s.classList.toggle("fun", fun);
      var m = s.getAttribute("data-m") || "", R = parseFloat(s.getAttribute("data-r")) || 3;
      var tx = 0, ty = 0, es = 1, lean = 0;
      if (m === "" && now < enterUntil) ty = -R * 0.9;
      else if (m === "" && now < typeUntil) { tx = -R * 0.15; ty = R * 0.9; }
      else if (m === "error") { tx = -R * 0.35; ty = R * 0.6; }
      else if (m === "done") ty = -R * 0.3;
      else if (m === "sleep") ty = R * 0.3;
      else if ((m === "" || m === "needs") && mx >= 0) {
        var cx = r.left + r.width / 2, cy = r.top + r.height * 0.6;
        var dx = mx - cx, dy = my - cy, d = Math.sqrt(dx * dx + dy * dy) || 1, k = Math.min(1, d / 260);
        var near = Math.max(0, 1 - d / (r.width * 2.5 + 140));
        tx = dx / d * R * k; ty = dy / d * R * 0.75 * k; es = 1 + near * 0.35;
        lean = Math.max(-1, Math.min(1, dx / (r.width * 1.5))) * near * (fun ? 3.5 : 1.5);
        if (r.width < 40) lean = 0;
      }
      if (s.classList.contains("annoyed")) { tx = (tx > 0 ? -1 : 1) * R * 0.9; ty = -R * 0.25; lean = (lean > 0 ? -1 : 1) * 4; es = 1; }
      if (s.__pop > now) es *= 1.4;
      var g = s.querySelector(".den-eyes"), L = s.querySelector(".den-lean");
      if (g) g.style.transform = "translate(" + tx.toFixed(2) + "px," + ty.toFixed(2) + "px)";
      if (L) L.style.transform = "rotate(" + lean.toFixed(2) + "deg)";
      s.style.setProperty("--es", es.toFixed(3));
    }
  }

  /* ---------- idle life: one timer, only while needed ---------- */
  function wantTick() { return moving() && !document.hidden && (loopsOn() || Date.now() - lastInput < ACTIVE_MS); }
  function wakeTick() { if (!tickT && wantTick()) tickT = setInterval(tick, 350); }
  function trickPick() { var x = Math.random(); return x < 0.3 ? "p-curious" : x < 0.5 ? "p-suspicious" : x < 0.7 ? "p-bored" : x < 0.9 ? "p-proud" : "p-zoomies"; }
  function tick() {
    if (!wantTick()) { clearInterval(tickT); tickT = null; return; }
    var now = Date.now(), idle = now - lastInput, a = all(), vh = innerHeight, i;
    if (loopsOn()) {
      if (!dozing && stage === 0 && idle > 18400) { stage = 1; eachIdle(function (s) { flash(s, "yawn", 1600); }); }
      if (!dozing && idle > 20000) { dozing = true; for (i = 0; i < a.length; i++) apply(a[i]); kick(); }
    }
    for (i = 0; i < a.length; i++) {
      var s = a[i];
      if (!vis(s, vh)) continue;
      var m = s.getAttribute("data-m") || "", fun = s.classList.contains("fun"), busy = s.__busy > now;
      if (m === "sleep" || m === "done" || s.classList.contains("yawn")) continue;
      if (fun && m === "" && !busy && now - lastMove > 2500) {
        if (!s.__nextP) s.__nextP = now + 2500 + Math.random() * 5000;
        else if (now > s.__nextP) { act(s, trickPick()); s.__nextP = now + 7000 + Math.random() * 8000; continue; }
      }
      if (busy) continue;
      if (Math.random() < 0.05) flash(s, Math.random() < 0.3 ? "wink" : "blink", 140);
      else if (!fun && m === "" && now - lastMove > 3000 && Math.random() < 0.004) flash(s, "glance", 1800);
      else if (loopsOn() && m === "" && idle > 9000 && Math.random() < 0.002) flash(s, "yawn", 1600);
    }
  }
  function wake() {
    var now = Date.now();
    lastInput = now; stage = 0;
    wakeTick();
    if (!dozing) return;
    dozing = false;
    var a = all();
    for (var i = 0; i < a.length; i++) { apply(a[i]); a[i].__pop = now + 320; }
    setTimeout(kick, 340);
  }
  function rub(now) {
    eachIdle(function (s) {
      if (!s.classList.contains("fun")) return;
      var r = s.getBoundingClientRect();
      if (mx < r.left - 10 || mx > r.right + 10 || my < r.top - 10 || my > r.bottom + 10) return;
      if (!(now - s.__rubT < 900)) s.__rubN = 0;
      s.__rubN = (s.__rubN || 0) + 1;
      s.__rubT = now;
      if (s.__rubN >= 4) { s.__rubN = 0; if (!s.classList.contains("giggle")) act(s, "giggle", true); }
    });
  }

  /* ---------- events ---------- */
  addEventListener("mousemove", function (e) {
    var now = Date.now();
    mx = e.clientX; my = e.clientY; lastMove = now;
    wake();
    if (!moving()) return;
    if (pmx >= 0) {
      var ddx = mx - pmx, ddy = my - pmy, dir = ddx > 2 ? 1 : (ddx < -2 ? -1 : 0), flip = dir !== 0 && pdir !== 0 && dir !== pdir;
      if (dir) pdir = dir;
      trail.push([now, Math.sqrt(ddx * ddx + ddy * ddy), flip ? 1 : 0]);
      while (trail.length && now - trail[0][0] > 800) trail.shift();
      var len = 0, flips = 0;
      for (var i = 0; i < trail.length; i++) { len += trail[i][1]; flips += trail[i][2]; }
      if (len > 2400 && flips >= 5 && now - lastDizzy > 4000) {
        lastDizzy = now; trail = [];
        eachIdle(function (s) { act(s, "dizzy", true); });
      } else if (flip) rub(now);
    }
    pmx = mx; pmy = my;
    kick();
  }, { passive: true });
  addEventListener("scroll", kick, { passive: true });
  addEventListener("resize", kick, { passive: true });
  addEventListener("wheel", wake, { passive: true });
  addEventListener("mousedown", wake);
  document.addEventListener("mouseout", function (e) {
    if (e.relatedTarget) return;
    mx = -1; pmx = -1;
    if (moving()) eachIdle(function (s) { flash(s, "search", 2400); });
    kick();
  });
  document.addEventListener("keydown", function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    wake();
    if (!moving()) return;
    var now = Date.now();
    if (e.key === "Enter") {
      enterUntil = now + 800; typeUntil = 0;
      eachIdle(hop);
      setTimeout(kick, 820);
    } else if (e.key && (e.key.length === 1 || e.key === "Backspace")) {
      typeUntil = now + 900;
      setTimeout(kick, 920);
    }
    kick();
  });
  document.addEventListener("click", function (e) {
    var s = e.target.closest && e.target.closest("svg.den");
    if (!s || !moving()) return;
    var now = Date.now();
    s.__clicks = (s.__clicks || []).filter(function (t) { return now - t < 2200; });
    s.__clicks.push(now);
    if (s.__clicks.length >= 5 && s.classList.contains("fun")) {
      s.__clicks = []; s.__tmp = ""; apply(s);
      act(s, "annoyed", true);
      return;
    }
    flash(s, "wink", 320);
    hop(s);
    s.__pop = now + 260;
    kick();
    setTimeout(kick, 280);
  });
  document.addEventListener("dblclick", function (e) {
    var s = e.target.closest && e.target.closest("svg.den");
    if (!s || !moving()) return;
    setTimeout(function () {
      var t = Date.now();
      if ((s.__clicks || []).filter(function (c) { return t - c < 800; }).length > 2 || s.classList.contains("annoyed")) return;
      s.__tmp = "done"; apply(s); kick();
      setTimeout(function () { s.__tmp = ""; apply(s); kick(); }, 1600);
    }, 280);
  });
  document.addEventListener("visibilitychange", function () {
    html.classList.toggle("den-paused", document.hidden);
    if (!document.hidden) { wakeTick(); kick(); }
  });
  if (reduceMQ && reduceMQ.addEventListener) reduceMQ.addEventListener("change", kick);

  /* ---------- API ---------- */
  Den.fill = function (scope) {
    var slots = (scope || document).querySelectorAll("[data-den]:not([data-den-done])");
    for (var i = 0; i < slots.length; i++) {
      var el = slots[i], size = parseFloat(el.getAttribute("data-den")) || 21;
      el.classList.add("den-slot");
      el.style.width = size + "px"; el.style.height = size + "px";
      el.innerHTML = Den.svg(size);
      el.setAttribute("data-den-done", "");
      var mood = el.getAttribute("data-den-mood");
      if (mood) { el.firstChild.__mood = mood; apply(el.firstChild); }
    }
    kick();
  };
  Den.mood = function (target, m) {
    Den.fill();
    var a = pick(target);
    for (var i = 0; i < a.length; i++) {
      for (var k in DUR) { clearTimeout(a[i]["__t_" + k]); a[i].classList.remove(k); }
      a[i].__busy = 0; a[i].__mood = m || ""; apply(a[i]);
    }
    kick();
  };
  Den.trick = function (target, t) {
    if (!DUR[t]) return;
    Den.fill();
    var a = pick(target);
    for (var i = 0; i < a.length; i++) { a[i].__tmp = ""; a[i].__mood = ""; apply(a[i]); }
    frame();
    for (i = 0; i < a.length; i++) act(a[i], t, true);
  };
  Den.level = function (l) {
    if (l !== "calm" && l !== "still") l = "playful";
    html.setAttribute("data-den-level", l);
    var a = all();
    for (var i = 0; i < a.length; i++) rest(a[i]);
    wakeTick();
    kick();
    return l;
  };
  Den.loops = function (on) {
    html.classList.toggle("den-loops", !!on);
    if (!on && dozing) { dozing = false; var a = all(); for (var i = 0; i < a.length; i++) apply(a[i]); }
    wakeTick();
    kick();
  };
  Den.state = function () { return { level: level(), moving: moving(), loops: loopsOn(), paused: html.classList.contains("den-paused"), ticking: !!tickT, dozing: dozing }; };

  function init() {
    html.classList.toggle("den-paused", document.hidden);
    Den.fill();
    wakeTick();
    frame();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
  root.Den = Den;
})(typeof window !== "undefined" ? window : this);
