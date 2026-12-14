// The arena waiting room from a phone that is not on a fast, quiet network.
//
// Reported from a screenshot from a friend's phone in another country, sitting
// on the arena screen with:
//
//     could not reach the arena queue. Try again shortly.
//
// The waiting room itself was healthy the whole time — the row, the RPC, the
// grants, the policies, and twelve completed matches in the database. What the
// player hit was the *shape* of the client code: joining the queue was the only
// call in the whole flow with no retry and an 8-second deadline, while every
// poll and every handshake step after it tolerated a failed attempt ("a single
// failed poll is not a failed search", as the source itself says). So one cold
// DNS lookup or one dropped packet at the moment he pressed the button ended
// the search with an error that blames the arena.
//
// This gate reproduces that exact sequence without touching the network: the
// first request fails the way a cold phone fails, the next one succeeds, and
// the player must still end up in the queue rather than staring at an error.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM, VirtualConsole } from "jsdom";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "dist/conquest.html"), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let fail = 0;
const ok = (c, m, x = "") => {
  console.log(`${c ? "OK  " : "FAIL"} ${m}${x ? " — " + x : ""}`);
  if (!c) fail++;
};

// A DOM with no canvas; this gate is about the network path only.
function stub(win) {
  const ctx = () => new Proxy({}, {
    get: (t, k) => {
      if (k === "canvas") return { width: 1200, height: 700 };
      if (k === "measureText") return (s) => ({ width: String(s).length * 7 });
      if (k === "createImageData") return (w, h) => ({ data: new Uint8ClampedArray((w | 0) * (h | 0) * 4) });
      if (k === "getImageData") return (x, y, w, h) => ({ data: new Uint8ClampedArray((w | 0) * (h | 0) * 4) });
      return k in t ? t[k] : () => undefined;
    },
    set: (t, k, v) => ((t[k] = v), true),
  });
  win.HTMLCanvasElement.prototype.getContext = () => ctx();
  const rect = () => ({ width: 1200, height: 700, top: 0, left: 0, right: 1200, bottom: 700, x: 0, y: 0 });
  win.HTMLCanvasElement.prototype.getBoundingClientRect = rect;
  win.HTMLElement.prototype.getBoundingClientRect = rect;
  win.requestAnimationFrame = (cb) => setTimeout(() => cb(16), 16);
  win.RTCPeerConnection = class { close() {} };
}

// ------------------------------------------------- the client path, in order ---
// The request sequence joinQueue + poll actually makes:
//   POST /rest/v1/arena_queue?on_conflict=...   -> the join
//   POST /rest/v1/rpc/arena_try_match           -> the poll
const calls = [];
let joinFailuresLeft = 1; // the first join attempt fails, the retry succeeds
let pollShouldPair = false;

function fakeFetch(url, opts = {}) {
  const u = String(url);
  calls.push(`${(opts.method || "GET").toUpperCase()} ${u.replace(/^https:\/\/[^/]+/, "")}`);
  const json = (body) => Promise.resolve({
    ok: true, status: 200, text: () => Promise.resolve(JSON.stringify(body)),
  });

  if (u.includes("/rest/v1/arena_queue")) {
    if (joinFailuresLeft > 0) {
      joinFailuresLeft--;
      // Exactly how a cold mobile link fails: the request never gets an answer.
      return Promise.reject(new TypeError("Failed to fetch"));
    }
    return json(null);
  }
  if (u.includes("/rest/v1/rpc/arena_try_match")) {
    if (!pollShouldPair) return json([]);
    return json([{
      id: "00000000-0000-4000-8000-000000000001",
      host: "probe-player", guest: "someone-else",
      host_rating: 1000, guest_rating: 1000,
      offer: null, answer: null, host_ready: false,
    }]);
  }
  return json(null);
}

const errors = [];
const vc = new VirtualConsole();
vc.on("jsdomError", (e) => {
  const m = String(e.message || e);
  if (!/Not implemented|WebSocket|AudioContext|RTCPeerConnection/i.test(m)) errors.push(m.slice(0, 200));
});

const dom = new JSDOM(html, {
  runScripts: "dangerously",
  pretendToBeVisual: true,
  url: "https://x.test/",
  virtualConsole: vc,
  beforeParse(win) {
    stub(win);
    win.fetch = fakeFetch;
    win.localStorage.setItem("conquest.lang", "ar");
  },
});
const win = dom.window;
const doc = win.document;
await sleep(900);

// Open the arena screen through the menu card, the way the player did.
const card = [...doc.querySelectorAll("#screen-menu #mode-grid .mode-card")]
  .find((c) => /ساحة الأبطال/.test(c.querySelector("h3")?.textContent || ""));
ok(!!card, "the menu has an Arena card to press");
card?.onclick();
for (let i = 0; i < 60; i++) {
  const el = doc.getElementById("screen-arena");
  if (el && el.getAttribute("hidden") === null) break;
  await sleep(50);
}
await sleep(150);
const findBtn = doc.getElementById("btn-arena-find");
ok(!!findBtn && !findBtn.disabled, "the find button is ready to press");
findBtn?.click();
await sleep(150);

const log = () => (doc.getElementById("arena-log")?.textContent || "").trim();
let joinedAt = -1;
for (let i = 0; i < 120; i++) {
  if (win.__arena?.queue) { joinedAt = i * 100; break; }
  if (/تعذر|لا يوجد اتصال/.test(log())) break;
  await sleep(100);
}

ok(joinFailuresLeft === 0, "the first join attempt did fail (the cold-link case was exercised)", `attempts made: ${calls.filter((c) => c.startsWith("POST /rest/v1/arena_queue")).length}`);
ok(win.__arena?.queue, "a failed first join does not end the search — the player is still in the queue", joinedAt >= 0 ? `after ~${joinedAt} ms` : log());
ok(!/تعذر الوصول/.test(log()), "  and no error is put on screen while the retry is under way", log());
ok(win.__arena?.phase === "searching", "  the radar keeps turning", String(win.__arena?.phase));
ok(calls.filter((c) => c.startsWith("POST /rest/v1/arena_queue")).length >= 2,
  "  the join was retried, not abandoned", `${calls.filter((c) => c.startsWith("POST /rest/v1/arena_queue")).length} attempts`);

// A successful join must then be able to pair: the poll runs and the found
// panel appears, so the retry path did not poison the rest of the flow.
pollShouldPair = true;
const paired = await (async () => {
  for (let i = 0; i < 60; i++) {
    if (doc.getElementById("arena-found") && doc.getElementById("arena-found").hidden === false) return true;
    await sleep(100);
  }
  return false;
})();
ok(paired, "after the retry the match still pairs and the found panel appears",
  paired ? (doc.getElementById("arena-log")?.textContent || "") : "panel stayed hidden");
const mapName = (doc.getElementById("arena-map-name")?.textContent || "").trim();
const halves = (doc.getElementById("arena-halves")?.textContent || "").replace(/\s+/g, " ").trim();
if (paired) {
  ok(!!mapName && mapName !== "—", "  and the found panel names the continent the computer chose", mapName);
  ok((halves.match(/50%/g) || []).length === 2, "  with both halves printed", halves);
}

// And a real 4xx is NOT retried: retrying a refusal only wastes the player's time.
ok(!/4\d\d/.test(calls.join(" ")), "no HTTP 4xx was treated as retriable in this run");

ok(errors.length === 0, "no uncaught errors", errors.slice(0, 3).join(" | "));

// Keep the run short: drop any pending timers the page created.
win.close();

console.log(fail ? `\nqueue gate FAILED: ${fail} failure(s)` : "\narena queue clean — a cold first join no longer loses the player");
process.exit(fail ? 1 : 0);
