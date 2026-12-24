// Where wins live. One small interface, two backends:
//   files   - installed app with full access: ~/Documents/Little Wins Artifact/YYYY-MM/<name>.json (+ .png)
//   browser - IndexedDB in this viewer's browser
// A win: { id, createdAt, kind: "note" | "screenshot", text, image }
// Every backend: kind, list(), add({kind, text, blob}), update(win, {text}), remove(win), url(win), reveal?()
const ROOT = "~/Documents/Little Wins Artifact";
const pad = (n) => String(n).padStart(2, "0");
const newId = () => Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);

// Any picture a browser can decode becomes a PNG, at most 2600 px on its long side.
export async function toPng(blob) {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, 2600 / Math.max(bmp.width, bmp.height));
  if (k === 1 && blob.type === "image/png") {          // already what we keep: no need to draw and encode it again
    const same = { png: blob.slice(0, blob.size, "image/png"), width: bmp.width, height: bmp.height };
    bmp.close?.();
    return same;
  }
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const png = await new Promise((r) => c.toBlob(r, "image/png"));
  if (!png) throw new Error("could not read that picture");
  return { png, width: c.width, height: c.height };
}

function fresh(kind, text, size) {
  return { id: newId(), createdAt: new Date().toISOString(), kind, text: text || "", image: null,
           ...(size ? { width: size.width, height: size.height } : {}) };
}
const byDate = (a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0);

// ---------------------------------------------------------------- files on disk
export function fileStorage(desktop) {
  const { fs, shell } = desktop;
  const urls = new Map(), where = new Map();       // id -> blob: URL, id -> { dir, name }
  const clean = (w) => { const { _dir, _name, ...rest } = w; return rest; };
  return {
    kind: "files",
    async list() {
      let months;
      try { months = await fs.readdir(ROOT); } catch (e) { if (String(e.message).startsWith("ENOENT")) return []; throw e; }
      const out = [];
      await Promise.all(months.filter((m) => m.isDirectory && /^\d{4}-\d{2}$/.test(m.name)).map(async (m) => {
        const dir = `${ROOT}/${m.name}`;
        const names = (await fs.readdir(dir)).filter((f) => f.isFile && f.name.endsWith(".json"));
        await Promise.all(names.map(async (f) => {
          try {
            const w = JSON.parse(await fs.readFile(`${dir}/${f.name}`, "utf8"));
            if (!w || !w.id || !w.createdAt) return;
            where.set(w.id, { dir, name: f.name.slice(0, -5) });
            out.push(w);
          } catch { /* a file that is not ours */ }
        }));
      }));
      return out.sort(byDate);
    },
    async add({ kind, text, blob, createdAt }) {
      const size = blob ? await toPng(blob) : null;
      const w = fresh(kind, text, size);
      if (createdAt) w.createdAt = createdAt;
      const d = new Date(w.createdAt);
      const dir = `${ROOT}/${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
      const name = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${w.id.slice(-6)}`;
      await fs.mkdir(dir, { recursive: true });
      if (size) {
        await fs.writeFile(`${dir}/${name}.png`, new Uint8Array(await size.png.arrayBuffer()));
        w.image = `${name}.png`;
        urls.set(w.id, URL.createObjectURL(size.png));
      }
      await fs.writeFile(`${dir}/${name}.json`, JSON.stringify(w, null, 1), "utf8");
      where.set(w.id, { dir, name });
      return w;
    },
    async update(w, patch) {
      const at = where.get(w.id);
      Object.assign(w, patch);
      await fs.writeFile(`${at.dir}/${at.name}.json`, JSON.stringify(clean(w), null, 1), "utf8");
      return w;
    },
    async remove(w) {                                 // to the Trash, never deleted for good
      const at = where.get(w.id);
      if (w.image) await shell.trashItem(`${at.dir}/${w.image}`).catch(() => {});
      await shell.trashItem(`${at.dir}/${at.name}.json`);
      where.delete(w.id);
    },
    async url(w) {
      if (!w.image) return null;
      if (!urls.has(w.id)) {
        const bytes = await fs.readFile(`${where.get(w.id).dir}/${w.image}`);
        urls.set(w.id, URL.createObjectURL(new Blob([bytes], { type: "image/png" })));
      }
      return urls.get(w.id);
    },
    async blob(w) { return w.image ? (await fetch(await this.url(w))).blob() : null; },
    async reveal() { await fs.mkdir(ROOT, { recursive: true }); await shell.openPath(ROOT); },
  };
}

// ---------------------------------------------------------------- this browser
export function browserStorage() {
  const urls = new Map(), blobs = new Map();          // id -> blob: URL, id -> the picture itself
  let memory = null;                                  // used only if IndexedDB is refused
  const open = () => new Promise((ok, bad) => {
    const r = indexedDB.open("little-wins-artifact", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("wins", { keyPath: "id" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => bad(r.error);
  });
  let dbp = null;
  const tx = async (mode, fn) => {
    if (memory) return fn(null)?.result;
    try { dbp ||= open(); const db = await dbp;
      return await new Promise((ok, bad) => {
        const t = db.transaction("wins", mode), req = fn(t.objectStore("wins"));
        t.oncomplete = () => ok(req?.result); t.onerror = () => bad(t.error); t.onabort = () => bad(t.error);
      });
    } catch (e) { memory = new Map(); self.dispatchEvent(new CustomEvent("lwa-storage-lost")); return fn(null)?.result; }
  };
  const strip = ({ blob, ...w }) => w;
  return {
    kind: "browser",
    get temporary() { return !!memory; },
    async list() {
      const rows = (await tx("readonly", (s) => (s ? s.getAll() : { result: [...memory.values()] }))) || [];
      rows.forEach((r) => { if (r.blob) blobs.set(r.id, r.blob); if (r.blob && !urls.has(r.id)) urls.set(r.id, URL.createObjectURL(r.blob)); });
      return rows.map(strip).sort(byDate);
    },
    async add({ kind, text, blob, createdAt }) {
      const size = blob ? await toPng(blob) : null;
      const w = fresh(kind, text, size);
      if (createdAt) w.createdAt = createdAt;
      if (size) { w.image = w.id + ".png"; blobs.set(w.id, size.png); urls.set(w.id, URL.createObjectURL(size.png)); }
      const row = { ...w, blob: size ? size.png : null };
      await tx("readwrite", (s) => (s ? s.put(row) : memory.set(w.id, row)));
      return w;
    },
    async update(w, patch) {
      Object.assign(w, patch);
      const b = await this.blob(w);
      const row = { ...w, blob: b };
      await tx("readwrite", (s) => (s ? s.put(row) : memory.set(w.id, row)));
      return w;
    },
    async remove(w) { await tx("readwrite", (s) => (s ? s.delete(w.id) : memory.delete(w.id))); blobs.delete(w.id); },
    async url(w) { return urls.get(w.id) || null; },
    async blob(w) { return blobs.get(w.id) || (urls.has(w.id) ? (await fetch(urls.get(w.id))).blob() : null); },
    // Some browsers will not show a blob: link inside an embedded page; the same picture as a data: link still shows.
    async plain(w) {
      const b = blobs.get(w.id);
      if (!b) return null;
      return new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => bad(r.error); r.readAsDataURL(b); });
    },
  };
}

// Wins saved in the browser before files were allowed move to disk once, oldest first.
export async function migrate(from, to) {
  const wins = await from.list();
  for (const w of wins) {
    await to.add({ kind: w.kind, text: w.text, blob: await from.blob(w), createdAt: w.createdAt });
    await from.remove(w);
  }
  return wins.length;
}
