export const $ = (id) => document.getElementById(id);
export const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeOutBack = (t) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);
export const ui = { modal: 0 };        // something is over the diary (zoom, add animation, a dialog): pages stay put
export const sineInOut = (t) => -(Math.cos(Math.PI * t) - 1) / 2;
export const frame = () => new Promise((r) => requestAnimationFrame(r));
// Under 700px wide the diary is laid out for a phone: one page at a time.
export const phone = () => innerWidth < 700;
export const deviceWord = () => (phone() || matchMedia("(pointer: coarse)").matches ? "device" : "computer");
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Small per-viewer conveniences only (position, look). Never the wins themselves.
export const prefs = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("lwa." + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("lwa." + k, JSON.stringify(v));
      if (["cover", "name", "rule", "hand", "font", "size", "welcomed", "example"].includes(k)) { localStorage.setItem("lw.at", Date.now()); dispatchEvent(new Event("lw-pref")); } } catch { /* private mode */ } },
};

// Run fn(k) with k going 0 to 1 over ms, by elapsed time, so a throttled or hidden window catches up cleanly.
export function tween(ms, fn) {
  return new Promise((done) => {
    const t0 = performance.now();
    const step = () => {
      const k = clamp((performance.now() - t0) / ms);
      fn(k);
      if (k < 1) requestAnimationFrame(step); else done();
    };
    step();
  });
}
