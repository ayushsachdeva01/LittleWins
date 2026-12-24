// Turning a page: real folding geometry on live DOM.
//
// "Turn coordinates": u from the spine toward the edge being turned, v down the page.
// dir = +1 turns the right page forward, -1 turns the left page back.
// The grabbed point on the free edge starts at C = (w, gy) and is now at P. The crease is the
// perpendicular bisector of CP; the part of the page on C's side has folded over.
import { $, clamp, ui, phone } from "./util.js";
import { book, geometry } from "./book.js";
import { pages, slots, pageEl, stash, tidy, spreadCount, latest } from "./pages.js";

const flatEl = $("flat"), layer = $("turn");
const cur = $("tCur"), curPaper = $("tCurPaper"), cast = $("tCast"), castG = $("tCastG");
const rib = $("tRib"), ribG = $("tRibG"), NONE = "polygon(0 0, 0 0, 0 0)";
const drop = $("tDrop"), flap = $("tFlap"), flapPaper = $("tFlapPaper"), curl = $("tCurl"), curlG = $("tCurlG");

let T = null;                 // the page in the air, if any
const queue = [];             // clicks and arrow keys waiting, at most three
const idle = [];              // things that rewrite pages wait here
let peelBlocked = false, wheelQuiet = 0, wheelIgnoreUntil = 0;

export const turning = () => !!T;
// On a phone one page shows at a time, so a swipe or a tap at the edge moves by a page: the app decides what that means.
let stepBy = () => {};
export const onStep = (fn) => { stepBy = fn; };

function metrics() {
  const g = geometry(), O = book.meta.open, W = g.W, H = g.H;
  const px = (b) => ({ x: b.x * W, y: b.y * H, w: b.w * W, h: b.h * H });
  const R = px(O.rightPage), L = px(O.leftPage);
  return { W, H, L, R, sx: R.x, y0: R.y, w: R.w, h: R.h, oL: g.oL, oT: g.oT, u: W / 100 };
}
const local = (e, m) => ({ x: e.clientX - m.oL, y: e.clientY - m.oT });

// ---------------------------------------------------------------- geometry
function pagePoly(m, dir) {
  const r = m.u * 2.2, X = (u) => m.sx + dir * u, pts = [[X(0), m.y0]];
  for (let i = 0; i <= 6; i++) { const a = (Math.PI / 2) * (i / 6); pts.push([X(m.w - r + r * Math.sin(a)), m.y0 + r - r * Math.cos(a)]); }
  for (let i = 0; i <= 6; i++) { const a = (Math.PI / 2) * (i / 6); pts.push([X(m.w - r + r * Math.cos(a)), m.y0 + m.h - r + r * Math.sin(a)]); }
  pts.push([X(0), m.y0 + m.h]);
  return pts;
}
// Sutherland-Hodgman against one line: keep the side where s * ((q - M) . n) >= 0.
function clipPoly(poly, n, M, s) {
  const out = [], f = (q) => s * ((q[0] - M.x) * n.x + (q[1] - M.y) * n.y);
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], fa = f(a), fb = f(b);
    if (fa >= 0) out.push(a);
    if ((fa >= 0) !== (fb >= 0)) { const t = fa / (fa - fb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}
const css = (poly) => (poly.length < 3 ? "polygon(0 0, 0 0, 0 0)"
  : "polygon(" + poly.map((q) => `${q[0].toFixed(2)}px ${q[1].toFixed(2)}px`).join(",") + ")");

function box(el, b, side, m) {
  const s = el.style;
  s.left = b.x + "px"; s.top = b.y + "px"; s.width = b.w + "px"; s.height = b.h + "px";
  s.backgroundSize = `${m.W}px ${m.H}px`;
  s.backgroundPosition = `${-b.x}px ${-b.y}px`;
  el.classList.toggle("right", side === 1); el.classList.toggle("left", side === 0);
}

function render() {
  const { m, dir, C, P } = T;
  const c = { x: m.sx + dir * C.u, y: m.y0 + C.v }, p = { x: m.sx + dir * P.u, y: m.y0 + P.v };
  const dx = p.x - c.x, dy = p.y - c.y, d = Math.hypot(dx, dy);
  const folded = d > 0.75;
  // The ribbon: its tail under the book trades places with the bare shadow as the page goes over.
  const prog = clamp((m.w - P.u) / (2 * m.w));
  if (T.rib) flatEl.style.setProperty("--tm", (T.rib === "leave" ? 1 - prog : prog).toFixed(3));
  if (T.rib && !folded) rib.style.clipPath = T.rib === "leave" ? "none" : NONE;
  cast.style.display = drop.style.display = curl.style.display = folded ? "" : "none";
  if (!folded) { cur.style.clipPath = "none"; return; }
  const n = { x: dx / d, y: dy / d }, M = { x: (c.x + p.x) / 2, y: (c.y + p.y) / 2 };
  const poly = pagePoly(m, dir);
  const still = clipPoly(poly, n, M, 1), over = clipPoly(poly, n, M, -1);
  const mn = M.x * n.x + M.y * n.y;
  const reflect = (q) => { const k = 2 * (q[0] * n.x + q[1] * n.y - mn); return [q[0] - k * n.x, q[1] - k * n.y]; };
  const landed = over.map(reflect);

  cur.style.clipPath = css(still);
  cast.style.clipPath = css(over);
  // The flap holds the facing page's next content: mirror about the spine, then reflect across the crease.
  flap.style.clipPath = css(over.map((q) => [2 * m.sx - q[0], q[1]]));
  const a = 1 - 2 * n.x * n.x, b = 2 * n.x * n.y, e = 1 - 2 * n.y * n.y;
  flap.style.transform = `matrix(${-a},${b},${-b},${e},${a * 2 * m.sx + 2 * mn * n.x},${-b * 2 * m.sx + 2 * mn * n.y})`;
  curl.style.clipPath = css(landed);
  // Leaving the marked spread, the turning page takes its half of the ribbon out of sight with it;
  // arriving, the half on the far side shows only where the page has landed.
  if (T.rib) rib.style.clipPath = T.rib === "leave" ? css(still) : css(landed);
  // Arriving, that half lies on the page still in the air: it only shows as the page comes down flat by the spine.
  if (T.rib === "arrive") { const t = clamp((prog - 0.86) / 0.14); rib.style.opacity = (t * t * (3 - 2 * t)).toFixed(3); }

  // Shading, all fading as the page lands on either side.
  const k = clamp(d / (0.16 * m.w)) * clamp((1 - prog) / 0.1);
  let depth = 1;
  for (const q of landed) depth = Math.max(depth, (q[0] - M.x) * n.x + (q[1] - M.y) * n.y);
  const ang = Math.atan2(n.y, n.x), tall = 2 * (m.w + m.h);
  const strip = (el, width, rot) => {
    const s = el.style;
    s.left = M.x + "px"; s.top = M.y - tall / 2 + "px"; s.width = width + "px"; s.height = tall + "px";
    s.transform = `rotate(${rot}rad)`;
  };
  strip(curlG, depth, ang);
  strip(castG, Math.min(0.42 * m.w, 0.32 * d + 0.03 * m.w), ang + Math.PI);
  curl.style.opacity = k; cast.style.opacity = k;
  const u = m.u;
  const air = k * (0.55 + 0.45 * Math.sin(Math.PI * prog));     // highest, so darkest and softest, half way over
  drop.style.filter = `drop-shadow(${(n.x * 0.7 * u * air).toFixed(2)}px ${((0.35 + n.y * 0.3) * u * air).toFixed(2)}px ${((0.3 + 2.3 * air) * u).toFixed(2)}px rgba(40,28,14,${(0.42 * air).toFixed(3)}))`;
}

// ---------------------------------------------------------------- one turn
function start(dir, gy, mode, to) {
  if (T || book.state !== "open") return null;
  const next = to ?? pages.spread + dir;
  if (next < 0 || next >= spreadCount()) return null;
  const m = metrics(), side = dir > 0 ? 1 : 0;
  T = { dir, side, next, m, gy, mode, C: { u: m.w, v: gy }, P: { u: m.w, v: gy }, V: { u: 0, v: 0 },
        target: { u: m.w, v: gy }, rise: 0.05 * m.h, boost: 1, over: false, samples: [], wv: 0, last: performance.now() };
  T.curEl = slots[side].firstElementChild;
  T.underEl = pageEl(next, side);
  T.flapEl = pageEl(next, 1 - side);
  box(curPaper, side ? m.R : m.L, side, m); curPaper.replaceChildren(T.curEl);
  slots[side].replaceChildren(T.underEl);                 // the next page, live underneath
  box(flapPaper, side ? m.L : m.R, 1 - side, m); flapPaper.replaceChildren(T.flapEl);
  layer.classList.add("on");
  flatEl.classList.add("turning-" + (side ? "r" : "l"));
  T.rib = pages.spread === latest() ? "leave" : next === latest() ? "arrive" : null;
  rib.style.display = T.rib ? "block" : ""; rib.style.opacity = "";
  if (T.rib) {
    const leave = T.rib === "leave", mine = leave ? side : 1 - side;       // which half rides in the turn layer
    ribG.className = mine ? "right" : "left";
    rib.style.zIndex = leave ? 1 : 4;                                       // on the lifting page, or on the landed one
    flatEl.dataset.rib = mine ? "l" : "r";                                  // the other half stays where it lies
  }
  render();
  requestAnimationFrame(tick);
  return T;
}

function end(over) {
  const { side, next } = T;
  if (over) {
    const old = slots[1 - side].firstElementChild;
    slots[1 - side].replaceChildren(T.flapEl);
    stash(old); stash(T.curEl);
    pages.spread = next;
  } else {
    slots[side].replaceChildren(T.curEl);
    stash(T.underEl); stash(T.flapEl);
  }
  layer.classList.remove("on");
  flatEl.classList.remove("turning-r", "turning-l");
  delete flatEl.dataset.rib; flatEl.style.removeProperty("--tm"); rib.style.display = "";
  T = null;
  tidy();
  if (queue.length) { const d = queue.shift(); flip(d); if (T && queue.length) T.boost = 4; return; }
  while (idle.length && !T) idle.shift()();
}

// Paper does not stretch: P stays within its original distance of both ends of the spine.
function constrain() {
  const { C, P, V, m } = T;
  for (const [av, r] of [[0, Math.hypot(C.u, C.v)], [m.h, Math.hypot(C.u, m.h - C.v)]]) {
    const du = P.u, dv = P.v - av, len = Math.hypot(du, dv);
    if (len <= r) continue;
    const nu = du / len, nv = dv / len;
    P.u = nu * r; P.v = av + nv * r;
    const out = V.u * nu + V.v * nv;
    if (out > 0) { V.u -= 1.15 * out * nu; V.v -= 1.15 * out * nv; }      // a small slap on landing
  }
}

function step(dt) {
  const { m, P, V } = T, free = T.mode === "free";
  const k = free ? 105 * T.boost : 620, z = free ? 0.82 : 0.86, c = 2 * z * Math.sqrt(k);
  const n = Math.max(1, Math.ceil(dt / 0.004)), h = dt / n;
  const mid = T.gy > m.h / 2 ? -1 : 1;
  for (let i = 0; i < n; i++) {
    let tu = T.target.u, tv = T.target.v;
    if (free) {
      const prog = clamp((m.w - P.u) / (2 * m.w));
      tu = T.over ? -m.w : m.w;
      tv = T.gy + mid * Math.sin(Math.PI * prog) * T.rise;
    }
    V.u += (k * (tu - P.u) - c * V.u) * h; V.v += (k * (tv - P.v) - c * V.v) * h;
    P.u += V.u * h; P.v += V.v * h;
    constrain();
  }
  if (free) {
    const fu = T.over ? -m.w : m.w;
    if (Math.hypot(P.u - fu, P.v - T.gy) < 1 && Math.hypot(V.u, V.v) < 25) return true;
  }
  return false;
}

function tick(now) {
  if (!T) return;
  const dt = Math.min(0.033, Math.max(0, (now - T.last) / 1000));
  T.last = now;
  if (step(dt)) { end(T.over); return; }
  render();
  requestAnimationFrame(tick);
}

function release(vu = 0, vv = 0) {
  if (!T) return;
  const cap = 9 * T.m.w, sp = Math.hypot(vu, vv);
  if (sp > cap) { vu *= cap / sp; vv *= cap / sp; }
  T.mode = "free";
  T.rise = 0.05 * T.m.h;
  T.over = T.P.u + vu * 0.16 < 0;
  if (sp > 0) { T.V.u = vu; T.V.v = vv; }
  if (queue.length) T.boost = 4;
}

// A click or an arrow key: the page throws itself over.
export function flip(dir) {
  if (book.state !== "open") return;
  if (T && T.mode === "peel") {
    if (T.dir !== dir) { queue.length < 3 && queue.push(dir); putDown(); return; }
    T.mode = "free"; T.over = true; T.V.u = -2.2 * T.m.w; T.rise = 0.2 * T.m.h;
    return;
  }
  if (T) { if (T.mode === "free" && queue.length < 3) { queue.push(dir); T.boost = 4; } return; }
  const t = start(dir, metrics().h, "free");
  if (!t) return;
  t.over = true; t.V.u = -2.2 * t.m.w; t.rise = 0.2 * t.m.h;
}

function putDown() {
  if (!T) return;
  if (T.mode === "peel") { T.mode = "free"; T.over = false; T.boost = 4; peelBlocked = true; }
  else if (T.mode !== "free") { release(); T.boost = 4; }
  else T.boost = 4;
}

// Turn once, straight to another spread (the pages between go over together). Resolves when it has landed.
export function flipTo(spread) {
  return new Promise((done) => whenIdle(() => {
    if (spread === pages.spread || book.state !== "open") return done();
    const t = start(spread > pages.spread ? 1 : -1, metrics().h, "free", spread);
    if (!t) return done();
    t.over = true; t.V.u = -2.2 * t.m.w; t.rise = 0.2 * t.m.h;
    idle.push(done);
  }));
}

// Anything that rewrites pages waits until no page is in the air, first putting down a peeled corner.
export function whenIdle(fn) {
  if (!T) return fn();
  idle.push(fn);
  if (T.mode === "peel") putDown();
}
export function settled() {
  return new Promise((done) => { if (!T) return done(); queue.length = 0; idle.push(done); putDown(); });
}

// ---------------------------------------------------------------- pointer
let press = null;
const cornerOf = (m, side) => ({ x: m.sx + (side ? m.w : -m.w), y: m.y0 + m.h });
const inPage = (q, m) => Math.abs(q.x - m.sx) <= m.w && q.y >= m.y0 && q.y <= m.y0 + m.h;

function grab(e, m) {                                     // take hold of the page that is in the air
  const q = local(e, m);
  T.mode = "hand";
  T.boost = 1;
  T.grab = { x: e.clientX, y: e.clientY, P0: { ...T.P }, gain: m.w / Math.max(Math.abs(q.x - m.sx), 0.4 * m.w) };
  T.target = { ...T.P };
  T.samples = [];
}

flatEl.addEventListener("pointerdown", (e) => {
  if (book.state !== "open" || e.button !== 0 || ui.modal || e.target.closest?.("#look")) return;
  const m = metrics(), q = local(e, m);
  if (!inPage(q, m) && !T) return;
  press = { x: e.clientX, y: e.clientY, side: q.x >= m.sx ? 1 : 0, q, target: e.target, drag: false,
            corner: !!T && T.mode === "peel" };
  try { flatEl.setPointerCapture(e.pointerId); } catch { /* fine */ }
  if (T && (T.mode === "free" || T.mode === "wheel") && !phone()) { queue.length = 0; grab(e, m); press.drag = true; }
});

flatEl.addEventListener("pointermove", (e) => {
  if (book.state !== "open") return;
  if (!press) return ui.modal || phone() ? undefined : hover(e);
  if (!press.drag) {
    if (phone()) return;                                   // a swipe there is read when the finger lifts
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6) return;
    const m = metrics();
    if (T && T.mode === "peel") grab({ clientX: press.x, clientY: press.y }, m);
    else if (!T) {
      const v = press.q.y - m.y0;
      const gy = v > 0.72 * m.h ? m.h : v < 0.2 * m.h ? 0 : v;       // near a corner, take the corner
      if (!start(press.side ? 1 : -1, gy, "hand")) { press = null; return; }
      grab({ clientX: press.x, clientY: press.y }, m);
    } else return;
    press.drag = true;
  }
  if (!T || T.mode !== "hand") return;
  const g = T.grab;
  T.target.u = g.P0.u + T.dir * (e.clientX - g.x) * g.gain;
  T.target.v = g.P0.v + (e.clientY - g.y);
  const now = performance.now();
  T.samples.push({ t: now, u: T.target.u, v: T.target.v });
  while (T.samples.length > 2 && now - T.samples[0].t > 80) T.samples.shift();
});

function lift(e) {
  if (!press) return;
  const p = press; press = null;
  if (p.drag) {
    if (!T || T.mode !== "hand") return;
    const s = T.samples, now = performance.now();
    let vu = 0, vv = 0;
    if (s.length >= 2 && now - s[s.length - 1].t < 60) {            // zero if the pointer had stopped
      const a = s[0], b = s[s.length - 1], dt = (b.t - a.t) / 1000;
      if (dt > 0.008) { vu = (b.u - a.u) / dt; vv = (b.v - a.v) / dt; }
    }
    release(vu, vv);
    return;
  }
  if (e.type !== "pointerup") return;
  const m = metrics(), c = cornerOf(m, p.side);
  if (phone()) {
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (Math.abs(dx) > 30 && Math.abs(dx) > 1.2 * Math.abs(dy)) return void stepBy(dx < 0 ? 1 : -1);
    if (Math.hypot(dx, dy) > 10) return;                   // neither a swipe nor a tap
    const plain = !p.target.closest?.(".print, .cap, .written, .plus, .aa, #look, #tailHit");
    if (Math.hypot(p.q.x - c.x, p.q.y - c.y) < 0.06 * m.W) return void stepBy(p.side ? 1 : -1);
    if (plain && e.clientX > innerWidth * 0.86) return void stepBy(1);
    if (plain && e.clientX < innerWidth * 0.14) return void stepBy(-1);
    flatEl.dispatchEvent(new CustomEvent("lwa-press", { detail: { target: p.target, x: e.clientX, y: e.clientY } }));
    return;
  }
  if (p.corner || Math.hypot(p.q.x - c.x, p.q.y - c.y) < 0.06 * m.W) { flip(p.side ? 1 : -1); return; }
  flatEl.dispatchEvent(new CustomEvent("lwa-press", { detail: { target: p.target, x: e.clientX, y: e.clientY } }));
}
flatEl.addEventListener("pointerup", lift);
flatEl.addEventListener("pointercancel", lift);

// Hovering a bottom corner peels the real page up under the pointer; leaving puts it back.
function hover(e) {
  const m = metrics(), q = local(e, m), zone = 0.06 * m.W;
  const near = [0, 1].map((side) => { const c = cornerOf(m, side); return Math.hypot(q.x - c.x, q.y - c.y); });
  if (peelBlocked && near[0] > zone * 1.3 && near[1] > zone * 1.3) peelBlocked = false;
  if (T && T.mode === "peel") {
    if (near[T.side] > zone * 1.25 || !inPage(q, m)) { T.mode = "free"; T.over = false; return; }
    T.target.u = Math.min(m.w - 1, T.dir * (q.x - m.sx));
    T.target.v = Math.min(m.h - 1, q.y - m.y0);
    return;
  }
  if (T || peelBlocked || e.buttons) return;
  for (const side of [1, 0]) {
    if (near[side] < zone && inPage(q, m)) {
      const t = start(side ? 1 : -1, m.h, "peel");
      if (t) { t.target.u = Math.min(m.w - 1, t.dir * (q.x - m.sx)); t.target.v = Math.min(m.h - 1, q.y - m.y0); }
      return;
    }
  }
}
flatEl.addEventListener("pointerleave", () => { if (T && T.mode === "peel") { T.mode = "free"; T.over = false; } });

// ---------------------------------------------------------------- keys and two-finger swipe
addEventListener("keydown", (e) => {
  if (book.state !== "open" || ui.modal || e.target.closest?.("input, textarea, [contenteditable]")) return;
  const go = phone() ? stepBy : flip;
  if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
  if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
});

flatEl.addEventListener("wheel", (e) => {
  if (book.state !== "open" || ui.modal) return;
  e.preventDefault();
  const now = performance.now();
  if (now < wheelIgnoreUntil) { wheelIgnoreUntil = now + 160; return; }   // the tail of a swipe already let go
  if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || !e.deltaX) return;
  if (phone()) { if (Math.abs(e.deltaX) > 12) { wheelIgnoreUntil = now + 600; stepBy(e.deltaX > 0 ? 1 : -1); } return; }
  const dx = clamp(e.deltaX, -90, 90);                                      // one noisy sample cannot throw a page
  if (!T) { if (!start(dx > 0 ? 1 : -1, metrics().h, "wheel")) return; T.wt = now; }
  else if (T.mode === "peel") { T.mode = "wheel"; T.target = { ...T.P }; T.wt = now; T.wv = 0; }
  if (T.mode !== "wheel") return;
  const move = -T.dir * dx * 2.2;
  T.target.u = clamp(T.target.u + move, -T.m.w, T.m.w);
  const dt = Math.max(0.004, (now - T.wt) / 1000);
  T.wv = 0.6 * T.wv + 0.4 * (move / dt);
  T.wt = now;
  clearTimeout(wheelQuiet);
  wheelQuiet = setTimeout(() => {
    if (!T || T.mode !== "wheel") return;
    release(T.wv, 0);
    wheelIgnoreUntil = performance.now() + 160;
  }, 90);
}, { passive: false });

// test hooks: hold a page at a point (fractions of the page), let it go, and read its state
export const debug = {
  hold(dir, gy, u, v) { if (!T) start(dir, gy * metrics().h, "hand"); if (T) { T.mode = "hand"; T.target = { u: u * T.m.w, v: v * T.m.h }; } return !!T; },
  release(vu = 0) { if (T) release(vu * T.m.w, 0); },
  // run the physics by hand for `seconds` (the hidden preview pane throttles animation frames)
  advance(seconds) { for (let t = 0; T && t < seconds; t += 1 / 120) { if (step(1 / 120)) { end(T.over); break; } } if (T) render(); return this.state; },
  get state() { return T ? { mode: T.mode, dir: T.dir, u: T.P.u / T.m.w, v: T.P.v / T.m.h, over: T.over, queue: queue.length } : null; },
};
