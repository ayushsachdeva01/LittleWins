// What is on the pages. Oldest first, four wins to a spread (two a page), then 40 blank spreads.
// Win text is only ever set with textContent; pictures are blob: URLs from storage.
// Each page of each spread is its own element; the spreads either side of the open one are built
// ahead of time and parked in a hidden holder, so a page can be picked up instantly.
import { $, prefs } from "./util.js";
import { book } from "./book.js";

const BLANK = 40;
const TILT = [-1.2, 1, 1.4, -0.9];
const TAPE = ["#d9bd85", "#8fbcae"];
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august",
                "september", "october", "november", "december"];

export const pages = { wins: [], store: null, spread: 0, pending: null };   // pending: a win whose print has not landed yet
export const slots = [$("slotL"), $("slotR")];
const holder = $("pre");
const built = new Map();                              // "spread:side" -> element

// Two wins a page, and a new month always starts on a new page.
const monthOf = (w) => { const d = new Date(w.createdAt); return d.getFullYear() * 12 + d.getMonth(); };
function layout() {
  const out = [];
  for (const w of pages.wins) {
    const last = out[out.length - 1];
    if (last && last.length < 2 && monthOf(last[0]) === monthOf(w)) last.push(w); else out.push([w]);
  }
  return out;
}
export const pageAt = (w) => Math.max(0, layout().findIndex((p) => p.some((x) => x.id === w.id)));
export const written = () => Math.ceil(layout().length / 2);          // spreads with something on them
export const spreadCount = () => Math.max(1, written()) + BLANK;
export const latest = () => Math.max(0, written() - 1);

const make = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

// A picture fits a 27 x 14.5 unit box; a note long enough to wrap takes a line of that height for itself.
// A tall picture sits beside its words; a wide one sits above them. Long notes are written smaller, never cut.
const small = (t) => (t.length > 200 ? "0.62em" : t.length > 130 ? "0.72em" : t.length > 70 ? "0.85em" : "");
function size(img, win) {
  const w = win.width || 4, h = win.height || 3, n = win.text.length;
  const k = h > w * 1.15 ? Math.min(13 / w, 17 / h) : Math.min(27 / w, (n > 130 ? 6.8 : n > 20 ? 12.2 : 14.5) / h);
  img.style.width = `calc(var(--u) * ${(w * k).toFixed(2)})`;
  img.style.aspectRatio = `${w} / ${h}`;
}

function slot(win, index) {
  const s = make("div", "slot");
  s.dataset.id = win.id;
  if (pages.pending === win.id) s.classList.add("pending");
  const d = new Date(win.createdAt);
  const date = make("span", "date", `${DAYS[d.getDay()]} ${d.getDate()}`);
  if (win.kind === "screenshot" && win.image) {
    const print = make("div", "print");
    print.style.setProperty("--tilt", TILT[index % 4] + "deg");
    const tape = make("div", "tape");
    tape.style.setProperty("--tape", TAPE[index % 2]);
    const img = make("img");
    img.alt = ""; img.draggable = false;
    size(img, win);
    const store = pages.store;
    img.onerror = () => {                              // the link did not load: try the picture another way, once each
      const step = (img.dataset.tried = String(+(img.dataset.tried || 0) + 1));
      const shipped = () => { if (win.id === prefs.get("example", null)) img.src = "art/example.png"; };
      if (step === "1" && store.plain) store.plain(win).then((u) => (u ? (img.src = u) : shipped()), shipped);
      else if (step === "1" || step === "2") { img.dataset.tried = "3"; shipped(); }
    };
    store.url(win).then((u) => { if (u) img.src = u; }).catch(() => {});
    print.append(tape, img);
    const cap = make("div", "cap");
    const words = win.text ? make("span", "note", win.text) : make("span", "add", "+ note");
    words.style.fontSize = small(win.text);
    cap.append(date, words);
    if ((win.height || 3) > (win.width || 4) * 1.15) s.classList.add("tall");
    else if (win.text.length > 130) s.classList.add("long");
    s.append(print, cap);
  } else {                                           // a text-only win is written straight onto the page
    s.classList.add("text");
    s.append(make("div", "cap", null), make("div", "written", win.text));
    s.lastChild.style.setProperty("--s", parseFloat(small(win.text)) || 1);
    s.firstChild.append(date);
  }
  return s;
}

// One page of one spread. side 0 = left, 1 = right.
function build(spread, side) {
  const el = make("div", "page " + (side ? "right" : "left"));
  const all = layout(), n = spread * 2 + side;
  const wins = all[n] || [];
  const month = (p) => p && MONTHS[new Date(p[0].createdAt).getMonth()];
  // a heading wherever a month begins, and along the top of each left page
  if (wins.length && (side === 0 || !all[n - 1] || monthOf(all[n - 1][0]) !== monthOf(wins[0]))) el.append(make("div", "month", month(wins)));
  else el.append(make("div", "month", ""));
  wins.forEach((w, i) => el.append(slot(w, side * 2 + i)));
  const last = all[all.length - 1];
  const free = !all.length ? 0 : last.length < 2 ? all.length - 1 : all.length;   // the page with the next free place
  for (let i = wins.length; i < 2; i++) {
    const s = make("div", "slot empty");
    if (n === free && i === wins.length) {             // a pencilled frame that takes a picture
      s.classList.add("next");
      const b = make("div", "plus");
      b.append(make("span", "cross", "+"), make("span", null, "add a win"), make("span", "just", "or just write"));
      s.append(b);
    }
    el.append(s);
  }
  const onlyExample = pages.wins.length === 1 && pages.wins[0].id === prefs.get("example", null);
  if ((!pages.wins.length || onlyExample) && spread === 0 && side === 1)
    el.append(make("div", "firstline", onlyExample ? "that one is an example. drop a screenshot on the book and yours gets taped in here"
      : "drop a screenshot on the book and it gets taped in here"));
  if (side === 1) el.append(make("div", "aa", "Aa"));

  el.dataset.spread = spread;
  return el;
}

export function pageEl(spread, side) {
  const key = spread + ":" + side;
  if (!built.has(key)) { const el = build(spread, side); built.set(key, el); holder.append(el); }
  return built.get(key);
}
export const stash = (el) => { if (el) holder.append(el); };

// Keep the open spread and its neighbours built; drop the rest.
export function tidy() {
  const keep = new Set();
  for (let s = pages.spread - 1; s <= pages.spread + 1; s++) {
    if (s < 0 || s >= spreadCount()) continue;
    for (const side of [0, 1]) { keep.add(s + ":" + side); pageEl(s, side); }
  }
  for (const [key, el] of built) if (!keep.has(key)) { el.remove(); built.delete(key); }
  $("flat").classList.toggle("marked", pages.spread === latest());   // the ribbon keeps your place: the latest spread
}

export function show(spread = pages.spread) {
  pages.spread = Math.max(0, Math.min(spread, spreadCount() - 1));
  for (const side of [0, 1]) {
    const old = slots[side].firstElementChild, el = pageEl(pages.spread, side);
    if (old !== el) { slots[side].replaceChildren(el); stash(old); }
  }
  tidy();
}

// Put the page boxes where the render says the paper is, as fractions of the flat book.
export function placePages() {
  const O = book.meta.open, pc = (v) => (v * 100).toFixed(3) + "%";
  for (const [el, b] of [[slots[0], O.leftPage], [slots[1], O.rightPage], [holder, O.rightPage]]) {
    el.style.left = pc(b.x); el.style.top = pc(b.y); el.style.width = pc(b.w); el.style.height = pc(b.h);
  }
}

// Only call when no page is in the air (turn.js whenIdle).
export function setWins(wins, store, { jump = true } = {}) {
  pages.wins = wins; pages.store = store;
  for (const el of built.values()) el.remove();
  built.clear();
  slots.forEach((s) => s.replaceChildren());
  show(jump ? latest() : pages.spread);
}

export const slotFor = (id) => slots.map((s) => [...s.querySelectorAll(".slot[data-id]")].find((e) => e.dataset.id === id)).find(Boolean);

// A note changed: rewrite just that caption, wherever the win is built.
export function patchCaption(win) {
  for (const el of document.querySelectorAll(".slot[data-id]")) {
    if (el.dataset.id !== win.id) continue;
    const words = el.querySelector(".written"), cap = el.querySelector(".cap");
    if (words) { words.textContent = win.text; words.style.setProperty("--s", parseFloat(small(win.text)) || 1); }
    else if (cap) {
      cap.replaceChildren(cap.firstChild, win.text ? make("span", "note", win.text) : make("span", "add", "+ note"));
      const note = cap.querySelector(".note");
      if (note) note.style.fontSize = small(win.text);
      const img = el.querySelector(".print img");
      if (img) size(img, win);
    }
  }
}
