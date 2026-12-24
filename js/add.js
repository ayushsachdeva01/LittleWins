// Adding a win: the new print falls onto its page, the book gives a small bump and the tape slaps on.
// app.js opens the book at that page (or turns to it) first and puts the book back after. No reward flourish.
import { $, tween, wait, clamp, easeOutBack } from "./util.js";
import { geometry } from "./book.js";
import { slotFor } from "./pages.js";

const flat = $("flat"), fx = $("fx");

// The new print falls onto its slot, the book bumps, the tape slaps on. Resolves after the hold.
export async function land(win, hold = 750) {
  const slot = slotFor(win.id);
  if (!slot) return;
  const print = slot.querySelector(".print"), H = geometry().H;
  if (print) {
    const r = print.getBoundingClientRect(), w = print.offsetWidth, h = print.offsetHeight;
    const tilt = parseFloat(print.style.getPropertyValue("--tilt")) || 0;
    fx.style.setProperty("--u", flat.style.getPropertyValue("--u"));
    const fly = print.cloneNode(true), tape = fly.querySelector(".tape");
    Object.assign(fly.style, { position: "absolute", left: r.left + r.width / 2 - w / 2 + "px", top: r.top + r.height / 2 - h / 2 + "px",
                               rotate: "0deg", opacity: 0, margin: 0 });
    if (tape) tape.style.opacity = 0;
    fx.append(fly);
    await tween(520, (k) => {                           // opaque within the first 12%, or the ruling shows through
      const e = easeOutBack(k), away = 1 - e;
      fly.style.opacity = clamp(k / 0.12);
      fly.style.transform = `translateY(${-0.62 * H * away}px) rotate(${tilt + 16 * away}deg) scale(${1 + 0.55 * away})`;
    });
    bump();
    if (tape) await tween(170, (k) => {
      tape.style.opacity = 0.9 * clamp(k / 0.3);
      tape.style.scale = String(1.9 - 0.9 * easeOutBack(k));
    });
    await wait(hold);
    slot.classList.remove("pending");                   // print and tape become part of the page
    fly.remove();
  } else {                                              // a text-only win is written onto the page
    const words = slot.querySelector(".written");
    slot.classList.remove("pending");
    if (words) {
      await tween(520, (k) => { words.style.clipPath = `inset(0 ${(100 * (1 - k)).toFixed(1)}% 0 0)`; });
      words.style.clipPath = "";
    }
    bump();
    await wait(hold);
  }
}

function bump() {
  flat.classList.remove("bumping");
  void flat.offsetWidth;
  flat.classList.add("bumping");
  setTimeout(() => flat.classList.remove("bumping"), 260);
}
