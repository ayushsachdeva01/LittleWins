// Encrypted wins: IndexedDB cache on the device, one encrypted file per win in Google Drive.
import { toPng } from "./storage.js";
import { CLIENT_ID } from "./config.js";
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u) => btoa(String.fromCharCode(...new Uint8Array(u)));
const un64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const API = "https://www.googleapis.com/drive/v3/files", UP = "https://www.googleapis.com/upload/drive/v3/files";
let reask = false, key, token = "", until = 0, client, folder;

// ---- crypto
const aes = (raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
async function seal(k, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, data));
  const out = new Uint8Array(12 + c.length); out.set(iv); out.set(c, 12); return out;
}
const unseal = async (k, d) => new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: d.slice(0, 12) }, k, d.slice(12)));
async function passKey(pass, salt) {
  const base = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function pack(w, png) {
  const j = enc.encode(JSON.stringify(w)), p = png ? new Uint8Array(await png.arrayBuffer()) : new Uint8Array();
  const all = new Uint8Array(4 + j.length + p.length);
  new DataView(all.buffer).setUint32(0, j.length); all.set(j, 4); all.set(p, 4 + j.length);
  return seal(key, all);
}
async function unpack(data) {
  const a = await unseal(key, data), n = new DataView(a.buffer).getUint32(0);
  return { w: JSON.parse(dec.decode(a.slice(4, 4 + n))), png: a.length > 4 + n ? new Blob([a.slice(4 + n)], { type: "image/png" }) : null };
}

// ---- Google sign-in and Drive
function signIn() {
  return new Promise((ok, bad) => {
    if (!window.google) return bad(new Error("Google is not reachable"));
    client ||= google.accounts.oauth2.initTokenClient({ client_id: CLIENT_ID, scope: "https://www.googleapis.com/auth/drive.file", callback: () => {}, login_hint: localStorage.getItem("lw.hint") || undefined });
    client.callback = (r) => { if (r.error) return bad(new Error(r.error));
      if (r.scope && !r.scope.includes("drive.file")) return bad(new Error("Drive access was not ticked. Press the button again and tick the Google Drive box."));
      token = r.access_token; until = Date.now() + (r.expires_in - 60) * 1000; keep().catch(() => {}); ok(); };
    client.error_callback = (e) => bad(new Error(e.type));
    client.requestAccessToken({ prompt: reask ? "consent" : "" }); reask = false;
  });
}
async function call(url, opt = {}) {
  if (Date.now() > until) throw new Error("signed out");
  const r = await fetch(url, { ...opt, headers: { Authorization: "Bearer " + token, ...opt.headers } });
  if (!r.ok) {
    const why = (await r.json().catch(() => null))?.error?.message || "";
    if (r.status === 401) until = 0;
    if (/insufficient/i.test(why)) { until = 0; reask = true; throw new Error("Drive access was not ticked. Press the button again and allow Google Drive."); }
    throw new Error(`Drive ${r.status}: ${why}`);
  }
  return r;
}
async function find(q) {
  let out = [], page = "";
  do {
    const j = await (await call(`${API}?pageSize=1000&fields=nextPageToken,files(id,name,modifiedTime)&q=${encodeURIComponent(q + " and trashed=false")}&pageToken=${page}`)).json();
    out = out.concat(j.files); page = j.nextPageToken || "";
  } while (page);
  return out;
}
const make = async (meta) => (await call(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(meta) })).json();
const put = async (id, body) => (await call(`${UP}/${id}?uploadType=media&fields=modifiedTime`, { method: "PATCH", headers: { "Content-Type": "application/octet-stream" }, body })).json();
const get = async (id) => new Uint8Array(await (await call(`${API}/${id}?alt=media`)).arrayBuffer());
async function getFolder() {
  if (folder) return folder;
  const f = await find("name='Little Wins' and mimeType='application/vnd.google-apps.folder'");
  return (folder = (f[0] || await make({ name: "Little Wins", mimeType: "application/vnd.google-apps.folder" })).id);
}

// The hour-long token is kept encrypted, so a reload does not need Google again.
async function keep() {
  if (!key || !token) return;
  localStorage.setItem("lw.tok", b64(await seal(key, enc.encode(JSON.stringify({ token, until })))));
  if (!localStorage.getItem("lw.hint")) localStorage.setItem("lw.hint", (await (await call("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)")).json()).user.emailAddress);
}
async function recall() {
  try { const t = JSON.parse(dec.decode(await unseal(key, un64(localStorage.getItem("lw.tok"))))); if (t.until > until) ({ token, until } = t); } catch { /* none yet */ }
}

// ---- cover, name, writing: one encrypted file, the newest change wins
const SHARED = ["cover", "name", "rule", "hand", "font", "size", "welcomed", "example"];
let setVer;
async function syncSettings(dir) {
  const f = (await find(`name='settings.enc' and '${dir}' in parents`))[0];
  let at = Number(localStorage.getItem("lw.at") || 0), theirs = 0;
  if (f) {
    if (f.modifiedTime === setVer && at <= Number(localStorage.getItem("lw.pushed") || 0)) return;
    const s = JSON.parse(dec.decode(await unseal(key, await get(f.id))));
    theirs = s.at;
    if (theirs > at) {
      for (const [k, v] of Object.entries(s.values)) localStorage.setItem("lwa." + k, v);
      localStorage.setItem("lw.at", theirs); localStorage.setItem("lw.pushed", theirs);
      dispatchEvent(new Event("lw-settings"));
    }
    setVer = f.modifiedTime;
  }
  if (!f || at > theirs) {
    const values = {};
    for (const k of SHARED) { const v = localStorage.getItem("lwa." + k); if (v !== null) values[k] = v; }
    if (!Object.keys(values).length) return;
    at ||= Date.now();
    const id = f?.id || (await make({ name: "settings.enc", parents: [dir] })).id;
    setVer = (await put(id, await seal(key, enc.encode(JSON.stringify({ at, values }))))).modifiedTime;
    localStorage.setItem("lw.at", at); localStorage.setItem("lw.pushed", at);
  }
}

// ---- local cache (only ciphertext is stored)
let dbp;
async function db(mode, fn) {
  dbp ||= new Promise((ok, bad) => { const r = indexedDB.open("little-wins-drive", 1); r.onupgradeneeded = () => r.result.createObjectStore("rows", { keyPath: "id" }); r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); });
  const d = await dbp;
  return new Promise((ok, bad) => { const t = d.transaction("rows", mode), q = fn(t.objectStore("rows")); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => bad(t.error); });
}
const row = (id) => db("readonly", (s) => s.get(id));
const rows = () => db("readonly", (s) => s.getAll());
const save = (r) => db("readwrite", (s) => s.put(r));
const drop = (id) => db("readwrite", (s) => s.delete(id));

// ---- sync
let chain = Promise.resolve();
const sync = () => (chain = chain.then(run).then(() => chip(false), () => chip(true)));
async function run() {
  const dir = await getFolder();
  await syncSettings(dir);
  const remote = new Map((await find(`'${dir}' in parents`)).filter((f) => f.name.endsWith(".win")).map((f) => [f.name.slice(0, -4), f]));
  let changed = false;
  for (const r of await rows()) {
    const f = remote.get(r.id);
    if (r.fid && !f && !r.dirty) { await drop(r.id); changed = true; }
    if (r.deleted) {
      if (f) await call(`${API}/${f.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: '{"trashed":true}' });
      await drop(r.id); remote.delete(r.id);
    }
  }
  for (const [id, f] of remote) {
    const r = await row(id);
    if (r && r.ver === f.modifiedTime) continue;
    try {
      const data = await get(f.id), { w } = await unpack(data);
      if (r?.dirty && r.at >= w.updatedAt) continue;
      await save({ id, fid: f.id, ver: f.modifiedTime, at: w.updatedAt, data }); changed = true;
    } catch (e) { if (e.name !== "OperationError") throw e; }
  }
  for (const r of await rows()) {
    if (!r.dirty || r.deleted) continue;
    const fid = remote.get(r.id)?.id || (await make({ name: r.id + ".win", parents: [dir] })).id;
    const { modifiedTime } = await put(fid, r.data);
    const now = await row(r.id);
    if (now) await save({ ...now, fid, ver: modifiedTime, dirty: now.at !== r.at });
  }
  if (changed) dispatchEvent(new Event("lw-synced"));
}
function chip(show) {
  let c = document.getElementById("lwChip");
  if (!c) {
    c = Object.assign(document.createElement("button"), { id: "lwChip", type: "button", className: "hit", textContent: "not synced \u00b7 tap to reconnect" });
    c.style.cssText = "position:fixed;left:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:99;font:16px Mansalva,cursive;padding:6px 12px;border-radius:12px;border:0;cursor:pointer";
    c.onclick = () => signIn().then(sync, () => {});
    document.body.append(c);
  }
  c.hidden = !show;
}

// ---- the same interface the app already uses
export function driveStorage() {
  const urls = new Map();
  const write = async (w, png) => {
    w.updatedAt = new Date().toISOString();
    const old = await row(w.id);
    await save({ ...old, id: w.id, at: w.updatedAt, dirty: true, data: await pack(w, png) });
    sync();
  };
  const read = async (id) => unpack((await row(id)).data);
  return {
    kind: "drive",
    async list() {
      const out = [];
      for (const r of await rows()) {
        if (r.deleted) continue;
        const { w, png } = await unpack(r.data);
        if (png && !urls.has(w.id)) urls.set(w.id, URL.createObjectURL(png));
        out.push(w);
      }
      return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },
    async add({ kind, text, blob, createdAt }) {
      const s = blob ? await toPng(blob) : null;
      const w = { id: crypto.randomUUID(), createdAt: createdAt || new Date().toISOString(), kind, text: text || "", image: null };
      if (s) { Object.assign(w, { image: w.id + ".png", width: s.width, height: s.height }); urls.set(w.id, URL.createObjectURL(s.png)); }
      await write(w, s?.png); return w;
    },
    async update(w, patch) { Object.assign(w, patch); await write(w, (await read(w.id)).png); return w; },
    async remove(w) { const r = await row(w.id); await save({ ...r, deleted: true, dirty: true }); sync(); },
    async url(w) { return urls.get(w.id) || null; },
    async blob(w) { return (await read(w.id)).png; },
  };
}

// ---- unlock screen, drawn inside the diary's own welcome card
async function deviceSecret(id, salt) {
  const c = await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), userVerification: "required",
    allowCredentials: [{ type: "public-key", id }], extensions: { prf: { eval: { first: salt } } } } });
  const out = c.getClientExtensionResults().prf?.results?.first;
  if (!out) throw new Error("this device cannot do that; use your passphrase");
  return aes(out);
}
async function enrol(raw) {
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const c = await navigator.credentials.create({ publicKey: { challenge: salt, rp: { name: "Little Wins" }, user: { id: salt, name: "Little Wins", displayName: "Little Wins" },
    pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required" }, extensions: { prf: {} } } });
  const k = await deviceSecret(c.rawId, salt);
  localStorage.setItem("lw.device", JSON.stringify({ id: b64(c.rawId), salt: b64(salt), wrap: b64(await seal(k, raw)) }));
}
export async function unlock() {
  const card = document.getElementById("hello"), kept = [...card.childNodes];
  card.classList.add("locking");
  const art = Object.assign(new Image(), { id: "uBook", alt: "", src: `art/lock-${JSON.parse(localStorage.getItem("lwa.cover") || '"black"')}.webp` });
  document.body.append(art);
  card.innerHTML = `<div id="hTitle">little wins</div><p id="uMsg"></p>
    <label class="hrow"><span>passphrase</span><input id="uPass" type="password" autocomplete="current-password"></label>
    <label class="hrow" id="uAgainRow" hidden><span>again</span><input id="uAgain" type="password"></label>
    <label class="hrow" id="uDevRow"><span></span><span><input id="uDev" type="checkbox"> use this device's lock</span></label>
    <div id="hGo"><button id="hMain" type="button">sign in and open</button><button id="hSkip" type="button" hidden>use device lock</button></div>`;
  card.hidden = false;
  card.onkeydown = (e) => { if (e.key === "Enter") card.querySelector("#hMain").click(); };
  const $ = (id) => card.querySelector("#" + id), say = (t) => ($("uMsg").textContent = t);
  let meta = JSON.parse(localStorage.getItem("lw.meta") || "null");
  const dev = JSON.parse(localStorage.getItem("lw.device") || "null");
  say("Your wins are encrypted. A forgotten passphrase and recovery key cannot be reset.");
  if (dev) { $("hSkip").hidden = false; $("uDevRow").hidden = true; }
  await new Promise((done) => {
    let shown;
    const open = async (raw) => { key = await aes(raw); await unseal(key, un64(meta.check)); };
    $("hSkip").onclick = async () => {
      const signed = until > Date.now() ? Promise.resolve() : signIn(); signed.catch(() => {});
      try { await open(await unseal(await deviceSecret(un64(dev.id), un64(dev.salt)), un64(dev.wrap))); await recall(); await signed.then(sync, () => chip(true)); done(); } catch (e) { say(e.message); }
    };
    $("hMain").onclick = async () => {
      try {
        const signed = signIn(); signed.catch(() => {});
        if (!meta) await signed;
        const pass = $("uPass").value.trim();
        let raw, file;
        if (!meta) {
          file = (await find(`name='key.json' and '${await getFolder()}' in parents`))[0];
          if (file) meta = JSON.parse(dec.decode(await get(file.id)));
        }
        if (!meta) {
          if (pass.length < 10) return say("First time: choose a passphrase of 10 or more characters.");
          $("uAgainRow").hidden = false;
          if ($("uAgain").value.trim() !== pass) return say("Type it again to confirm.");
          raw = shown || crypto.getRandomValues(new Uint8Array(32));
          if (!shown) { shown = raw; return say("Save this recovery key somewhere safe, then press the button again: " + b64(raw)); }
          key = await aes(raw);
          const salt = crypto.getRandomValues(new Uint8Array(16));
          meta = { salt: b64(salt), wrap: b64(await seal(await passKey(pass, salt), raw)), check: b64(await seal(key, enc.encode("ok"))) };
          await put((await make({ name: "key.json", parents: [folder] })).id, JSON.stringify(meta));
        }
        say("unlocking\u2026");
        try { raw = await unseal(await passKey(pass, un64(meta.salt)), un64(meta.wrap)); await open(raw); }
        catch { try { raw = un64(pass); await open(raw); } catch { return say("That passphrase or recovery key is not right."); } }
        localStorage.setItem("lw.meta", JSON.stringify(meta));
        if ($("uDev").checked && !dev) await enrol(raw).catch(() => alert("Device lock is not supported here. Your passphrase still works."));
        await recall(); await signed.then(() => keep().then(sync), () => chip(true));
        done();
      } catch (e) { say({ popup_closed: "The Google window closed before sign-in finished. Press the button and finish signing in there.",
        popup_failed_to_open: "Your browser blocked the Google window. Allow pop-ups for this site and try again.",
        access_denied: "Google access was not allowed. Press the button and allow it." }[e.message] || "could not open: " + e.message); }
    };
  });
  card.onkeydown = null; art.remove(); card.classList.remove("locking"); card.replaceChildren(...kept); card.hidden = true;
  addEventListener("online", sync);
  let soon, asked = 0;
  addEventListener("lw-pref", () => { clearTimeout(soon); soon = setTimeout(sync, 1500); });
  // Google tokens last an hour: the next tap after that quietly gets a new one.
  addEventListener("click", () => {
    if (Date.now() < until || Date.now() - asked < 300000 || !navigator.onLine) return;
    asked = Date.now(); signIn().then(sync, () => chip(true));
  }, true);
  addEventListener("visibilitychange", () => !document.hidden && sync());
  setInterval(() => !document.hidden && sync(), 60000);
  return driveStorage();
}
