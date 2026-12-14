// Numbers are 0-9 in every language — Arabic included.
//
// This gate was written the other way round a round ago, on the assumption that
// an Arabic screen should print Arabic-Indic digits (٠١٢٣٤٥٦٧٨٩). The player
// corrected it explicitly: "I do not want ٥٠, I want 50 in every language".
// Digits are not words; they are the one part of the HUD a player can read,
// copy and type back. So this now asserts the OPPOSITE: no Arabic-Indic digit
// may appear anywhere, in Arabic or English, in the raw HTML or after boot.
//
// Reported from a screenshot: the objective row read "الهدف: 50% من الأرض" and
// "قوة الهجوم 50%" — Latin digits and a Latin percent sign inside Arabic copy,
// while the resource bar beside them used Arabic-Indic digits. Two numeral
// systems on one line.
//
// The cause was three-fold and is checked here as three separate claims:
//   1. static HTML defaults were written with 0-9 ("50% من الأرض");
//   2. short-number formatters welded Latin units onto Arabic digits ("٧.٣ك");
//   3. some values skipped the formatter entirely and used toLocaleString("en-US")
//      (`${troops.toLocaleString("en-US")}` inside an Arabic sentence).
//
// It walks the REAL screens — menu, arena, a live match, and the panels — and
// fails on any text node that mixes Arabic letters with Western digits.
import fs from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";

const html = fs.readFileSync(new URL("../dist/conquest.html", import.meta.url), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, label, extra = "") => {
  console.log(`${cond ? "OK  " : "FAIL"} ${label}${extra ? ` — ${extra}` : ""}`);
  if (!cond) failures++;
};

function stub(w) {
  const c = () =>
    new Proxy(
      {},
      {
        get(t, k) {
          if (k === "canvas") return { width: 1200, height: 700 };
          if (k === "measureText") return (s) => ({ width: String(s).length * 7 });
          if (k === "createImageData") return (a, b) => ({ data: new Uint8ClampedArray((a | 0) * (b | 0) * 4) });
          if (k === "getImageData") return (x, y, a, b) => ({ data: new Uint8ClampedArray((a | 0) * (b | 0) * 4) });
          if (k in t) return t[k];
          return () => undefined;
        },
        set: (t, k, v) => ((t[k] = v), true),
      },
    );
  w.HTMLCanvasElement.prototype.getContext = () => c();
  const r = () => ({ width: 1200, height: 700, top: 0, left: 0, right: 1200, bottom: 700, x: 0, y: 0 });
  w.HTMLCanvasElement.prototype.getBoundingClientRect = r;
  w.HTMLElement.prototype.getBoundingClientRect = r;
  w.requestAnimationFrame = () => 0;
  w.fetch = () => Promise.reject(new Error("offline"));
}

const errors = [];
async function page() {
  const vc = new VirtualConsole();
  vc.on("jsdomError", (e) => errors.push(e.message));
  const d = new JSDOM(html, {
    runScripts: "dangerously", pretendToBeVisual: true, url: "https://x.test/",
    virtualConsole: vc,
    beforeParse(w) { stub(w); w.localStorage.setItem("conquest.lang", "ar"); },
  });
  await sleep(900);
  return d;
}

const arabic = /[\u0600-\u06FF]/;
const western = /[\u0660-\u0669]/;   // the forbidden class now: Arabic-Indic
// Text that legitimately keeps ASCII: key hints (R, Q/E, Shift), version stamps,
// room codes the player types, and the "k/M/B" of the ENGLISH locale only.
const allowed = /^(R|Q\/E|Shift|E|Ctrl)$/;
function scan(doc, label) {
  const bad = [];
  for (const el of doc.querySelectorAll("*")) {
    if (["SCRIPT", "STYLE"].includes(el.nodeName)) continue;
    for (const n of el.childNodes) {
      if (n.nodeType !== 3) continue;
      const tx = n.textContent.trim();
      if (!tx) continue;
      if (!arabic.test(tx) || !western.test(tx)) continue;
      if (allowed.test(tx)) continue;
      // "اليوم 2026-11-21" style build stamps are ASCII by design.
      if (/^\d{4}-\d{2}-\d{2}/.test(tx)) continue;
      bad.push(`${el.id ? "#" + el.id : el.className || el.nodeName}: "${tx.slice(0, 70)}"`);
    }
  }
  ok(bad.length === 0, `${label}: no Arabic-Indic digits in any language`, bad.slice(0, 3).join(" | "));
  return bad.length;
}

// 1. menu
{
  const d = await page();
  scan(d.window.document, "menu");
}

// 2. the raw HTML as the browser parses it, before a single script has run.
//
// This is the layer the report came from: a player opens the file, the match
// screen is already in the document, and for the first frames the objective row
// says whatever the HTML says. Checking only the localised DOM after boot misses
// it entirely — that is exactly how "50% من الأرض" survived every earlier gate.
{
  const raw = new JSDOM(html);
  const doc = raw.window.document;
  const bad = [];
  const SKIP = new Set(["SCRIPT", "STYLE"]);
  const walk = (node) => {
    if (node.nodeType === 1) {
      if (SKIP.has(node.nodeName)) return;
      for (const a of node.attributes || []) {
        if (arabic.test(a.value) && western.test(a.value) && !allowed.test(a.value.trim())) {
          bad.push(`<${node.nodeName.toLowerCase()} ${a.name}="${a.value.slice(0, 50)}">`);
        }
      }
    }
    if (node.nodeType === 3) {
      const tx = node.textContent.trim();
      // A version stamp ("نسخة 2026-11-21") is an ISO date and stays ASCII on
      // purpose: it identifies a build, it is not a number the player reads.
      const isStamp = /نسخة\s*\d{4}-\d{2}-\d{2}/.test(tx);
      if (arabic.test(tx) && western.test(tx) && !allowed.test(tx) && !isStamp) {
        bad.push(`"${tx.slice(0, 60)}"`);
      }
      return;
    }
    for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
  };
  walk(doc.body);
  ok(bad.length === 0, "the raw HTML ships 0-9, before any script runs", bad.slice(0, 4).join(" | "));
}

// 3. the HUD formatters themselves
{
  const d = await page();
  const doc = d.window.document;
  let bad = 0;
  for (const id of ["res-gold", "res-army", "mood-val", "goal-pct", "obj-val", "force-val", "pol-mood",
    "pol-tax-val", "pol-wages-val", "pol-shop-val", "arena-record"]) {
    const el = doc.getElementById(id);
    if (!el) continue;
    const tx = el.textContent || "";
    if (western.test(tx)) { bad++; console.log(`FAIL  #${id} still shows ${JSON.stringify(tx)}`); }
  }
  ok(bad === 0, "every HUD readout uses 0-9");
}

// 3. a live ranked match, guest side
{
  const host = await page();
  const guest = await page();
  const room = new host.window.__ArenaRoom({
    pairId: "digits-1", era: "modern", hostName: "H", guestName: "G",
    send: () => {}, broadcast: () => {}, onEnd: () => {},
  });
  guest.window.__arenaBoot({ role: "guest", peer: { open: false, send: () => {} } });
  room.sendTo = (s, m) => { if (s !== 0) guest.window.__routeIncoming(false, m); };
  room.broadcastFn = (m) => guest.window.__routeIncoming(false, m);
  room.handle(0, { t: "hello", name: "H" });
  room.start();
  const g0 = room.game;
  g0.ceasefireEndsAt = 0;
  g0.launchAttack(g0.nationOfSeat(0), g0.nationOfSeat(1), 1);
  for (let k = 0; k < 200; k++) {
    g0.update(0.08);
    if (k % 4 === 0) room.broadcastState();
  }
  await sleep(500);
  const doc = guest.window.document;
  scan(doc, "live match");
  // the feed is the place the old bug lived: an Arabic sentence with a Latin number
  const feedBad = [...doc.querySelectorAll("#feed .fi")]
    .map((e) => e.textContent)
    .filter((tx) => arabic.test(tx) && western.test(tx));
  ok(feedBad.length === 0, "the battle feed carries 0-9", feedBad[0] || "");

  // the panels a player opens mid-match
  for (const id of ["btn-research", "btn-diplo"]) {
    const b = doc.getElementById(id);
    if (!b) continue;
    b.click();
    await sleep(250);
    scan(doc, `panel ${id}`);
  }
}

ok(errors.length === 0, "no uncaught errors", errors[0] || "");
console.log(failures === 0 ? "western digits clean" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
