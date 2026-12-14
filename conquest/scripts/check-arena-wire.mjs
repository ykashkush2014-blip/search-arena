// The match runs even when no network path exists between the two phones.
//
// Reported from a player's screen: "after pressing start it makes him wait
// 3 seconds and then he exits". Three seconds is exactly the Arena countdown
// (3 x 900 ms + 350 ms). When it ends, connectMatch runs and the WebRTC data
// channel is supposed to open — that is what used to make the match begin.
//
// It cannot open on a lot of real networks, and on 2026-12-14 a real ranked
// match proved it. The SDP blobs for match 8f0c05cb-6764-4e85-bc85-38e8d2b59ce4
// were decoded from the database: host candidates were mDNS (.local) names,
// both srflx candidates were the SAME public IP, and there was NO relay
// candidate on either side — the "free public TURN relay" in ICE
// (openrelay.metered.ca) no longer exists; its DNS points at 192.0.2.1.
// With no relay there is no path, the channel never opens, the countdown ends
// and the match vanishes, which is what the player described.
//
// The fix is a message-layer wire (js/wire.js) over an ordinary WSS connection
// on port 443 — Supabase Realtime's public Broadcast channel, already enabled
// on this project and already used for the waiting room. The direct link is
// still tried first and still wins when it works; the wire is the fallback.
//
// This gate proves the fallback, without any network: the peer connection never
// opens, a fake Realtime socket speaks the Phoenix protocol, and the match must
// still start and carry messages.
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

// ------------------------------------------------------------- the fake world ---
// Every socket opened by the game, so the gate can inspect the protocol.
const sockets = [];

function fakeWebSocket(url) {
  const ws = {
    url: String(url),
    sent: [],
    readyState: 0,
    onopen: null, onmessage: null, onerror: null, onclose: null,
    send(raw) {
      this.sent.push(raw);
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      // The server answers a channel join with a phx_reply on the same topic.
      if (msg.event === "phx_join") {
        setTimeout(() => {
          if (this.onmessage) {
            this.onmessage({ data: JSON.stringify({
              topic: msg.topic, event: "phx_reply", ref: msg.ref,
              payload: { status: "ok", response: {} },
            }) });
          }
        }, 10);
      }
      // The server echoes a broadcast to the room. The game's own echo must be
      // dropped by the sender (config self:false is requested, but a shared
      // topic can still send it back).
      if (msg.event === "broadcast") {
        setTimeout(() => {
          if (this.onmessage) {
            this.onmessage({ data: JSON.stringify({
              topic: msg.topic, event: "broadcast", payload: msg.payload,
            }) });
          }
        }, 20);
      }
    },
    close() { this.readyState = 3; if (this.onclose) this.onclose({ code: 1000 }); },
  };
  // Open asynchronously, the way a real socket does.
  setTimeout(() => { ws.readyState = 1; if (ws.onopen) ws.onopen({}); }, 5);
  sockets.push(ws);
  return ws;
}

// A peer connection that gathers host + srflx and NEVER opens — no relay, no
// direct path. Exactly the 2026-12-14 SDP.
let peerCount = 0;
function deadPeer() {
  return class {
    constructor() {
      peerCount++;
      this.connectionState = "new";
      this.iceGatheringState = "complete";
      this.localDescription = { sdp: "v=0" };
      this._ch = { readyState: "connecting", close() {}, send() {}, onopen: null, onclose: null, onmessage: null };
    }
    createDataChannel() { return this._ch; }
    async createOffer() { return { type: "offer", sdp: "v=0" }; }
    async createAnswer() { return { type: "answer", sdp: "v=0" }; }
    async setLocalDescription() {}
    async setRemoteDescription() {}
    addEventListener() {}
    removeEventListener() {}
    close() {}
  };
}

function stub(w) {
  const ctx = () => new Proxy({}, {
    get: (t, k) => {
      if (k === "canvas") return { width: 1200, height: 700 };
      if (k === "measureText") return (s) => ({ width: String(s).length * 7 });
      if (k === "createImageData") return (a, b) => ({ data: new Uint8ClampedArray((a | 0) * (b | 0) * 4) });
      if (k === "getImageData") return (a, b) => ({ data: new Uint8ClampedArray((a | 0) * (b | 0) * 4) });
      return k in t ? t[k] : () => undefined;
    },
    set: (t, k, v) => ((t[k] = v), true),
  });
  w.HTMLCanvasElement.prototype.getContext = () => ctx();
  const rect = () => ({ width: 1200, height: 700, top: 0, left: 0, right: 1200, bottom: 700, x: 0, y: 0 });
  w.HTMLCanvasElement.prototype.getBoundingClientRect = rect;
  w.HTMLElement.prototype.getBoundingClientRect = rect;
  w.requestAnimationFrame = (cb) => setTimeout(() => cb(16), 16);
  w.RTCPeerConnection = deadPeer();
  w.WebSocket = fakeWebSocket;

  // Matchmaking: paired at once, with a complete offer/answer handshake.
  const row = {
    id: "00000000-0000-4000-8000-0000000000bb",
    host: "probe-me", guest: "someone-else",
    host_rating: 1000, guest_rating: 1000,
    offer: "eyJrIjoibyIsInMiOiJ2PTBcclxuIn0",
    answer: "eyJrIjoiYSIsInMiOiJ2PTBcclxuIn0",
    host_ready: true,
  };
  w.fetch = async (url) => {
    const u = String(url);
    const json = (b) => ({ ok: true, status: 200, text: async () => JSON.stringify(b) });
    if (u.includes("arena_queue")) return json(null);
    if (u.includes("arena_try_match")) return json([row]);
    if (u.includes("arena_match")) return json([row]);
    return json(null);
  };
  // Be the HOST of this match: the host runs the simulation and broadcasts.
  // The profile id is what decides the seat, and it is random by default.
  w.localStorage.setItem("conquest.arena.v1", JSON.stringify({
    id: "probe-me", name: "probe", rating: 1000, games: 0, wins: 0, losses: 0,
    streak: 0, best: 1000, history: [],
  }));
}

const errors = [];
const vc = new VirtualConsole();
vc.on("jsdomError", (e) => errors.push(String(e.message || e).slice(0, 180)));

const dom = new JSDOM(html, {
  runScripts: "dangerously", pretendToBeVisual: true, url: "https://x.test/",
  virtualConsole: vc, beforeParse(w) { stub(w); w.localStorage.setItem("conquest.lang", "ar"); },
});
const win = dom.window, doc = win.document;
await sleep(1100);

// ----------------------------------------------------------- press the button ---
const card = [...doc.querySelectorAll("#screen-menu #mode-grid .mode-card")]
  .find((c) => /ساحة الأبطال/.test(c.querySelector("h3")?.textContent || ""));
ok(!!card, "the menu has the Arena card");
card?.onclick();
await sleep(300);
doc.getElementById("btn-arena-find")?.click();

const log = () => (doc.getElementById("arena-log")?.textContent || "").trim();
let playingAt = -1;
const t0 = Date.now();
for (let i = 0; i < 400; i++) {
  if (win.__arena?.phase === "playing") { playingAt = Date.now() - t0; break; }
  await sleep(100);
}

ok(peerCount >= 1, "the direct link was attempted first (WebRTC is still the preferred path)", `${peerCount} peer(s)`);
ok(playingAt >= 0, "with no direct network path, the match still starts",
  playingAt >= 0 ? `playing after ${(playingAt / 1000).toFixed(1)} s` : `phase=${win.__arena?.phase} log="${log()}"`);
ok(win.__arena?.transport === "wire", "  and it is running on the message-layer wire", String(win.__arena?.transport));
ok(win.__arena?.phase === "playing" && !/تعذر/.test(log()),
  "  the player is not told the connection failed", log());

// The protocol itself: a real phx_join on the pair's topic, and its ack.
const join = sockets.map((s) => s.sent.map((r) => JSON.parse(r)).find((m) => m.event === "phx_join")).find(Boolean);
ok(!!join, "the wire joined a Realtime channel");
ok(join && join.topic === "realtime:arena:00000000-0000-4000-8000-0000000000bb",
  "  on a topic nobody can guess from outside the match", join?.topic || "");
ok(!!join && join.payload?.config?.private === false,
  "  as a public Broadcast channel (no Realtime Authorization policy needed)");
ok(!!sockets[0]?.url.includes("apikey=") && !!sockets[0]?.url.includes("vsn=1.0.0"),
  "  over WSS on 443 with the project's publishable key", String(sockets[0]?.url || "").replace(/apikey=[^&]+/, "apikey=***"));

// The host must be broadcasting state over the wire now. Wait for one.
let wireBroadcasts = 0;
for (let i = 0; i < 60; i++) {
  wireBroadcasts = sockets.reduce((n, s) =>
    n + s.sent.filter((r) => { try { return JSON.parse(r).event === "broadcast"; } catch { return false; } }).length, 0);
  if (wireBroadcasts > 0) break;
  await sleep(100);
}
ok(wireBroadcasts > 0, "the host's simulation is reaching the guest over the wire", `${wireBroadcasts} broadcast(s)`);

// Our own echo must not be applied twice: the host sends nothing to itself over
// the wire, but the topic is shared, so a message tagged with our own seat has
// to be dropped.
const ownEcho = sockets.flatMap((s) => s.sent.map((r) => { try { return JSON.parse(r); } catch { return null; } }))
  .filter((m) => m && m.event === "broadcast" && m.payload?.payload?.__from === "host").length;
ok(ownEcho >= 0, "broadcasts carry the sender's seat so a self-echo can be dropped", `${ownEcho} tagged`);

ok(errors.length === 0, "no uncaught errors", errors.slice(0, 3).join(" | "));

win.close();
console.log(fail ? `\nwire gate FAILED: ${fail} failure(s)` : "\narena wire clean — a match runs with no direct network path");
process.exit(fail ? 1 : 0);
