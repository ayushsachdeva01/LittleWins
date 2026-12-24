// Look settings, written on the page: a small "Aa" in the top corner of the right page (or right-click)
// opens a slip of paper with the cover colour, the page ruling, the writing, and backing up.
import { $, prefs, ui } from "./util.js";
import { book, loadArt } from "./book.js";
import { placePages } from "./pages.js";
import { whenIdle } from "./turn.js";

const flat = $("flat"), panel = $("look");
const COVERS = { black: "#17181b", navy: "#16264f", red: "#8c1f1a", green: "#1b4a34", tan: "#a9713c" };
const RULES = ["dots", "lines", "grid", "plain"];
const FONTS = ["Mansalva", "Noteworthy", "Bradley Hand", "Marker Felt", "Chalkboard SE", "American Typewriter"];
const OWN = "LWA Own";                 // a font file the person added themselves; it stays on their computer
let api = null, have = null, status = null, own = false;

export const coverHex = () => COVERS[book.color] || COVERS.black;

function installed(name) {              // measured against two fallbacks: a missing font matches both
  if (name === "Mansalva") return true; // loaded from Google Fonts for everyone
  const g = document.createElement("canvas").getContext("2d"), text = "little wins mmmwwwlli 0123";
  return ["monospace", "serif"].some((base) => {
    g.font = `40px ${base}`; const a = g.measureText(text).width;
    g.font = `40px "${name}", ${base}`; return Math.abs(g.measureText(text).width - a) > 0.5;
  });
}

export async function loadOwn() {
  const u = prefs.get("font", null);
  if (!u) return false;
  try {
    const bin = atob(u.split(",")[1]), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const f = new FontFace(OWN, bytes.buffer);
    await f.load();
    document.fonts.add(f);
    return (own = true);
  } catch { return false; }
}
function pickFont(after) {
  const input = document.createElement("input");
  input.type = "file"; input.accept = ".ttf,.otf,.woff,.woff2"; input.hidden = true;
  document.body.append(input);
  input.onchange = async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    if (file.size > 1500000) return note("that font file is too big to keep (1.5 MB at most)");
    const url = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ok(null); r.readAsDataURL(file); });
    const before = prefs.get("font", null);
    prefs.set("font", url);
    if (!url || prefs.get("font", null) !== url || !(await loadOwn())) { prefs.set("font", before); return note("could not use that font file"); }
    prefs.set("hand", OWN);
    applyLook(); after?.();
  };
  input.click();
}

export function applyLook() {
  flat.dataset.rule = prefs.get("rule", "dots");
  const hand = prefs.get("hand", "Mansalva");
  document.documentElement.style.setProperty("--hand", `"${hand}", "Mansalva", "Noteworthy", "Bradley Hand", cursive`);
}

async function covers() {               // only colours whose art is published with the page
  if (!have) {
    const ok = await Promise.all(Object.keys(COVERS).map((c) => fetch(`art/out/${c}-open-plain.webp`, { method: "HEAD" }).then((r) => r.ok, () => false)));
    have = Object.keys(COVERS).filter((_, i) => ok[i]);
  }
  return have;
}

function setCover(c) {
  if (c === book.color) return;
  whenIdle(async () => {
    try { await loadArt(c); } catch { return note("that cover is not here yet"); }
    prefs.set("cover", c);
    placePages();
    api.recovered();
    mark();
  });
}

const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const note = (t) => { if (status) status.textContent = t; };
// One row of the menu: the label in its own column, everything else lined up in the column beside it.
function row(label, kids, cls = "") {
  const r = make("div", "lrow " + cls), v = make("div", "lvals");
  v.append(...kids); r.append(make("span", "llabel", label), v);
  return r;
}
function mark() { markLook(); }
export function markLook() {
  const panel = document;
  for (const b of panel.querySelectorAll("[data-cover]")) b.classList.toggle("on", b.dataset.cover === book.color);
  for (const b of panel.querySelectorAll("[data-rule]")) b.classList.toggle("on", b.dataset.rule === prefs.get("rule", "dots"));
  for (const b of panel.querySelectorAll("[data-hand]")) b.classList.toggle("on", b.dataset.hand === prefs.get("hand", "Mansalva"));
}

export async function coverButtons() {
  return (await covers()).map((c) => { const b = make("button", "swatch"); b.dataset.cover = c; b.title = c; b.style.background = COVERS[c]; b.onclick = () => setCover(c); return b; });
}
export function fontButtons(rebuild) {
  const list = FONTS.filter(installed).map((f) => [f, f.toLowerCase()]);
  if (own) list.unshift([OWN, "my own"]);
  const out = list.map(([f, label]) => { const b = make("button", "lopt", label); b.dataset.hand = f; b.style.fontFamily = `"${f}"`;
    b.onclick = () => { prefs.set("hand", f); applyLook(); mark(); }; return b; });
  const add = make("button", "lopt ladd", own ? "change my font\u2026" : "add my own font\u2026");
  add.onclick = () => pickFont(rebuild);
  return [...out, add];
}

async function build() {
  const cs = await coverButtons();
  const rs = RULES.map((r) => { const b = make("button", "lopt", r); b.dataset.rule = r; b.onclick = () => { prefs.set("rule", r); applyLook(); mark(); }; return b; });
  const fs = fontButtons(build);
  const nm = make("input", "lname"); nm.maxLength = 28; nm.placeholder = "little wins"; nm.value = prefs.get("name", "");
  nm.onchange = () => { prefs.set("name", nm.value.trim()); api.renamed(); };
  const keep = [make("button", "lopt", "add pictures\u2026"), make("button", "lopt", "back up"), make("button", "lopt", "restore")];
  keep[0].onclick = () => api.pickPictures();
  keep[1].onclick = () => api.backup(note);
  keep[2].onclick = () => api.restore(note);
  const clear = make("button", "lopt", "clear all\u2026"); keep.push(clear);
  clear.onclick = () => {                               // asked on the page itself, and only done on a plain yes
    const n = api.count();
    if (!n) return note("there is nothing to clear");
    const yes = make("button", "lopt lyes", "yes, clear it"), no = make("button", "lopt lyes", "no");
    status.replaceChildren(make("span", "lask", `remove all ${n} ${n === 1 ? "win" : "wins"}? ${api.kept()}`), yes, no);
    no.onclick = () => note(api.where());
    yes.onclick = async () => { note("clearing\u2026"); note(await api.clearAll()); };
  };
  if (api.folder()) { const b = make("button", "lopt", "open folder"); b.onclick = () => api.folder()(); keep.push(b); }
  const desk = (await api.desk()).map((x) => { const b = make("button", "lopt", x.label); b.classList.toggle("on", x.on);
    b.onclick = async () => { if (!b.classList.contains("on")) b.classList.toggle("on", await x.ask()); }; return b; });
  status = make("div", "lstatus", api.where());
  panel.replaceChildren(row("name", [nm]), row("cover", cs, "mid"), row("pages", rs), row("writing", fs, "fonts"),
                        row("wins", keep, "sect first"), status);
  if (desk.length) status.before(row("desktop", desk, "sect stack"));
  const sz = api.sizes();                               // only on the real desktop: on the page's own desk it fills the picture
  if (sz) status.before(row("size", sz.all.map((s) => { const b = make("button", "lopt", s); b.dataset.size = s; b.classList.toggle("on", s === sz.now);
    b.onclick = () => { sz.set(s); for (const o of panel.querySelectorAll("[data-size]")) o.classList.toggle("on", o === b); }; return b; }), desk.length ? "" : "sect"));
  mark();
}

export async function openLook() {
  if (ui.modal || book.state !== "open" || !panel.hidden) return;
  await build();
  const R = book.meta.open.rightPage;                   // sits on the right page, under the Aa
  panel.style.right = ((1 - R.x - R.w) * 100 + 1.6).toFixed(2) + "%";
  panel.style.top = (R.y * 100 + 7).toFixed(2) + "%";
  panel.hidden = false;
}
export function closeLook() { panel.hidden = true; }
export const lookOpen = () => !panel.hidden;

export function initLook(a) {
  api = a;
  applyLook();
  loadOwn();
  flat.addEventListener("lwa-press", (e) => {
    const t = e.detail.target;
    if (t instanceof Element && t.closest(".aa")) openLook(); else closeLook();
  });
  flat.addEventListener("contextmenu", (e) => {
    if (e.target.closest?.("textarea, input")) return;
    e.preventDefault();
    if (panel.hidden) openLook(); else closeLook();
  });
  addEventListener("pointerdown", (e) => { if (!panel.hidden && !e.target.closest?.("#flat")) closeLook(); }, true);
}
