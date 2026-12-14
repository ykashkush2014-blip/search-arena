// Draw with real pointer events on the built page: a closed loop must grow the
// country, and nothing may error while dragging. The editor's own gate.
//
//   node scripts/check-live-draw.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM, VirtualConsole } from "jsdom";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = fs.readFileSync(path.join(root, "dist/conquest.html"), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
const vc = new VirtualConsole();
vc.on("jsdomError", (e) => { const m = String(e.message || e); if (!/Not implemented|WebSocket|AudioContext|RTCPeer/i.test(m)) errors.push(m.slice(0, 200)); });
const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, url: "https://x.test/", virtualConsole: vc,
  beforeParse(win) {
    const ctx = () => new Proxy({}, { get: (t,k)=> k==="canvas"?{width:1200,height:700}: k==="measureText"?(x)=>({width:7*String(x).length}): k==="createImageData"?(w,h)=>({data:new Uint8ClampedArray(w*h*4),width:w,height:h}): k==="getImageData"?(x,y,w,h)=>({data:new Uint8ClampedArray(w*h*4),width:w,height:h}): (k in t? t[k] : ()=>undefined), set:(t,k,v)=>{t[k]=v;return true;} });
    win.HTMLCanvasElement.prototype.getContext = () => ctx();
    win.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 1200, height: 700, top: 0, left: 0 });
    win.requestAnimationFrame = (cb) => setTimeout(() => cb(16), 16);
    win.RTCPeerConnection = class {};
    win.localStorage.setItem("conquest.lang", "en");
  } });
await sleep(900);
const doc = dom.window.document, win = dom.window;
let fail = 0;
const ok = (c, m, x = "") => { console.log(`${c ? "OK  " : "FAIL"} ${m}${x ? " — " + x : ""}`); if (!c) fail++; };
[...doc.querySelectorAll("#mode-grid .mode-card")][2].click();
await sleep(150);
doc.getElementById("btn-play").click();
await sleep(1100);
const canvas = doc.getElementById("custom-canvas");
const ev = (type, x, y) => canvas.dispatchEvent(new win.MouseEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0 }));
const cx = 600, cy = 340, R = 10;
const before = doc.getElementById("custom-area").textContent;
ev("pointerdown", cx - R, cy - R);
for (const [tx, ty] of [[cx + R, cy - R], [cx + R, cy + R], [cx - R, cy + R], [cx - R, cy - R]]) {
  const from = [cx - R + (tx === cx + R ? 0 : 0), cy - R];
  for (let t = 1; t <= 10; t++) ev("pointermove", cx - R + ((tx - (cx - R)) * t) / 10, cy - R + ((ty - (cy - R)) * t) / 10);
}
ev("pointerup", cx - R, cy - R);
await sleep(500);
const after = doc.getElementById("custom-area").textContent;
ok(after !== before, "a closed stroke still grows the country", `${before.trim()} → ${after.trim()}`);
ok(errors.length === 0, "no errors while drawing", errors.slice(0,2).join(" | "));
console.log(fail ? `\n${fail} FAILED` : "\nlive drawing clean");
process.exit(fail ? 1 : 0);
