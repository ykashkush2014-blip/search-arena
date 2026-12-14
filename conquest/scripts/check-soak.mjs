// Regression gate: drives the real game through the UI and records every uncaught error, for
// both languages, clicking through every tab.
import fs from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";
const html = fs.readFileSync("dist/conquest.html", "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = [];
const vc = new VirtualConsole();
vc.on("jsdomError", (e) => errs.push("jsdom: " + (e.message || e).slice(0, 150)));
vc.on("error", (...a) => errs.push("console.error: " + String(a[0]).slice(0, 150)));

for (const lang of ["ar", "en"]) {
  const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, url: "https://x.test/", virtualConsole: vc,
    beforeParse(win) {
      const ctx = () => new Proxy({}, { get: (t, k) => {
        if (k === "canvas") return { width: 1512, height: 800 };
        if (k === "measureText") return (s) => ({ width: String(s).length * 7 });
        if (k === "createImageData") return (w, h) => ({ data: new Uint8ClampedArray((w|0)*(h|0)*4), width: w, height: h });
        if (k === "getImageData") return (x, y, w, h) => ({ data: new Uint8ClampedArray((w|0)*(h|0)*4), width: w, height: h });
        if (k in t) return t[k];
        return () => undefined;
      }, set: (t, k, v) => ((t[k] = v), true) });
      win.HTMLCanvasElement.prototype.getContext = () => ctx();
      win.requestAnimationFrame = (cb) => setTimeout(() => cb(16), 16);
      win.RTCPeerConnection = class { close() {} };
      win.fetch = () => Promise.reject(new Error("offline"));
      win.localStorage.setItem("conquest.lang", lang);
      win.localStorage.setItem("conquest.io.profile.v1", JSON.stringify({ lesson: true }));
      win.addEventListener("error", (e) => errs.push(`${lang} window.onerror: ${e.message}`));
      win.addEventListener("unhandledrejection", (e) => errs.push(`${lang} unhandled: ${e.reason}`));
    } });
  const win = dom.window, doc = win.document;
  await sleep(1200);
  doc.getElementById("btn-play").click(); await sleep(700);
  doc.getElementById("btn-start-game").click(); await sleep(1500);
  const app = doc.getElementById("map")?.__app;
  // click every tab twice, then a few map actions
  const tabs = [...doc.querySelectorAll("#tabs .tab")].map((t) => t.dataset.tab);
  for (const t of [...tabs, ...tabs]) {
    doc.querySelector(`#tabs .tab[data-tab="${t}"]`)?.click();
    await sleep(140);
  }
  // hire a minister, scout, dismiss
  const p = app.game.player();
  p.gold = 50000;
  doc.querySelector('#tabs .tab[data-tab="cabinet"]').click(); await sleep(200);
  doc.querySelector('#tab-body #btn-scout')?.click(); await sleep(300);
  for (const b of [...doc.querySelectorAll("#tab-body [data-take]")]) { b.disabled = false; b.click(); await sleep(120); }
  for (const b of [...doc.querySelectorAll("#tab-body [data-drop]")]) { b.click(); await sleep(120); }
  // let the simulation run, with the cabinet paying wages
  for (let i = 0; i < 200; i++) app.game.update(0.25);
  await sleep(300);
  console.log(lang, "tabs:", tabs.join("|"), "| ministers now:", Object.values(p.cabinet).filter((m) => m && m.hired).length);
  win.close();
}
console.log(errs.length ? `\n${errs.length} ERRORS:\n` + [...new Set(errs)].slice(0, 10).join("\n") : "\nno runtime errors in either language");
process.exit(errs.length ? 1 : 0);
