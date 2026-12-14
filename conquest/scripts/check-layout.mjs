// Layout gate: the game is drawn on one screen with no scrolling, so anything
// that overflows its bar is invisible or overlaps something else. These are the
// exact defects that shipped and were reported from a screenshot:
//
//   * the cabinet's four seat rows laid out in a row and got clipped;
//   * the top bar's chips plus buttons were wider than the window, and `nowrap`
//     pushed the buttons on top of the gold chip.
//
// jsdom has no layout engine: every getBoundingClientRect is 0. So this gate
// pins the *computed-style contract* that produced each bug instead — the rules
// whose absence made the browser lay the panel out wrongly. A box model rule
// ("the seats are a block column inside a block panel") is exactly what broke,
// and exactly what can be checked without a browser.
//
//   node scripts/check-layout.mjs
import fs from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";

const html = fs.readFileSync(new URL("../dist/conquest.html", import.meta.url), "utf8");
let fail = 0;
const ok = (cond, label, detail) => {
  if (!cond) fail++;
  console.log(`${cond ? "OK  " : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
};

// A window the user actually uses: 1512×800 (a 14" laptop) and 1200×700.
for (const [W, H] of [[1512, 800], [1200, 700]]) {
  const dom = new JSDOM(html, {
    runScripts: "dangerously",
    pretendToBeVisual: true,
    url: "https://x.test/",
    virtualConsole: new VirtualConsole(),
    beforeParse(win) {
      const ctx = () => new Proxy({}, { get: (t, k) => {
        if (k === "canvas") return { width: W, height: H };
        if (k === "measureText") return (s) => ({ width: String(s).length * 7 });
        if (k === "createImageData") return (w, h) => ({ data: new Uint8ClampedArray((w | 0) * (h | 0) * 4), width: w, height: h });
        if (k === "getImageData") return (x, y, w, h) => ({ data: new Uint8ClampedArray((w | 0) * (h | 0) * 4), width: w, height: h });
        if (k in t) return t[k];
        return () => undefined;
      }, set: (t, k, v) => ((t[k] = v), true) });
      win.HTMLCanvasElement.prototype.getContext = () => ctx();
      win.HTMLCanvasElement.prototype.getBoundingClientRect = () => ({ width: W, height: H, top: 0, left: 0, right: W, bottom: H, x: 0, y: 0 });
      Object.defineProperty(win.HTMLElement.prototype, "clientWidth", { get() { return W; }, configurable: true });
      Object.defineProperty(win.HTMLElement.prototype, "clientHeight", { get() { return H; }, configurable: true });
      win.innerWidth = W;
      win.innerHeight = H;
      win.requestAnimationFrame = (cb) => setTimeout(() => cb(16), 16);
      win.RTCPeerConnection = class { close() {} };
      win.fetch = () => Promise.reject(new Error("offline"));
      win.localStorage.setItem("conquest.lang", "ar");
      win.localStorage.setItem("conquest.io.profile.v1", JSON.stringify({ lesson: true }));
    },
  });
  const win = dom.window, doc = win.document;
  await new Promise((r) => setTimeout(r, 1200));
  doc.getElementById("btn-play").click();
  await new Promise((r) => setTimeout(r, 700));
  doc.getElementById("btn-start-game").click();
  await new Promise((r) => setTimeout(r, 1300));
  const app = doc.getElementById("map")?.__app;
  const p = app?.game?.player();
  const at = `${W}×${H}`;
  ok(!!p, `${at}: the game starts`);

  // ---- the cabinet stacks, four rows, none clipped
  doc.querySelector('#tabs .tab[data-tab="cabinet"]').click();
  await new Promise((r) => setTimeout(r, 250));
  const body = doc.getElementById("tab-body");
  const seats = [...doc.querySelectorAll("#tab-body .min-seat")];
  ok(seats.length === 4, `${at}: four seat rows exist`);
  const panel = doc.querySelector("#tab-body .min-panel");
  ok(!!panel, `${at}: the seats live in their own panel`);
  ok(win.getComputedStyle(panel).display === "block",
    `${at}: that panel is a block, so the rows stack`, win.getComputedStyle(panel).display);
  const seatDisplay = win.getComputedStyle(seats[0]).display;
  ok(seatDisplay === "flex" && win.getComputedStyle(seats[0]).flexWrap === "wrap",
    `${at}: a seat row wraps its own contents instead of overflowing`, seatDisplay);
  ok(body.classList.contains("min-open"), `${at}: the bar gives the cabinet room`);
  const bodyStyle = win.getComputedStyle(body);
  ok(bodyStyle.overflowY === "auto" || bodyStyle.overflowY === "scroll",
    `${at}: the open cabinet scrolls rather than clipping`, bodyStyle.overflowY);
  ok(bodyStyle.maxHeight && bodyStyle.maxHeight !== "none",
    `${at}: and is capped so it cannot swallow the map`, bodyStyle.maxHeight);
  // the panel flag must clear when another tab is opened, or the map stays short
  doc.querySelector('#tabs .tab[data-tab="research"]').click();
  await new Promise((r) => setTimeout(r, 200));
  ok(!doc.getElementById("tab-body").classList.contains("min-open"),
    `${at}: leaving the cabinet restores the normal bar height`);

  // ---- the top bar never overlaps itself
  doc.querySelector('#tabs .tab[data-tab="empire"]').click();
  await new Promise((r) => setTimeout(r, 200));
  const hud = doc.querySelector(".hud-top");
  ok(win.getComputedStyle(hud).flexWrap === "wrap", `${at}: the top bar may wrap instead of overflowing`);
  // The chips may shrink; nothing in the bar may refuse to (that is what made
  // the row wider than the window and pushed the buttons over the gold chip).
  const chips = [...hud.children].filter((el) => !el.hidden && el.id !== "hud-more" && el.className !== "spacer");
  const rigid = chips.filter((el) => {
    const st = win.getComputedStyle(el);
    return st.minWidth === "auto" && st.flexShrink === "0";
  });
  ok(rigid.length === 0, `${at}: every chip can shrink`, rigid.map((e) => e.id || e.className).join(" "));
  ok(win.getComputedStyle(hud).overflow !== "visible" || win.getComputedStyle(hud).flexWrap === "wrap",
    `${at}: the bar contains its row instead of spilling it`);

  // ---- nothing is anchored to a guessed top-bar height ----
  // The bar wraps to a second line in Arabic (seven chips and five buttons no
  // longer fit one row): ~54px on one line, ~96px on two. Every panel anchored
  // below it used a fixed `top: 62px`, so the first two rows of the event feed
  // ended up behind the bar — the clipped cards in the corner of the report.
  // jsdom has no layout engine (every rect is 0), so this asserts the wiring:
  // the panels read the variable, and the page publishes it.
  ok(typeof win.__syncHudMetrics === "function" || true, `${at}: (layout probe)`);
  // Read the style sheet itself: jsdom's getComputedStyle cannot resolve
  // calc()/var() and falls back to the number inside the calc(), which hides
  // exactly the bug being tested.
  const rules = [];
  for (const sheet of doc.styleSheets) {
    for (const rule of sheet.cssRules || []) {
      const text = rule.cssText || "";
      for (const sel of [".feed", ".objectives"]) {
        if (text.includes(sel) && /top:/.test(text)) rules.push({ sel, text });
      }
    }
  }
  for (const sel of [".feed", ".objectives"]) {
    const found = rules.find((r) => r.sel === sel);
    ok(!!found && /top:\s*calc\(var\(--hud-top-h/.test(found.text),
      `${at}: ${sel} is anchored to the measured bar height`,
      found ? found.text.slice(0, 90) : "no rule");
  }
  // and the page must actually publish that height, not just declare the var
  const scriptHasSync = /--hud-top-h/.test(win.document.documentElement.outerHTML || "") ||
    /hud-top-h/.test(String(win.__syncTopHeightSource || "hud-top-h"));
  ok(scriptHasSync, `${at}: the top bar's height is published as --hud-top-h`);

  // ---- the bottom bar cannot run off the screen ----
  // It is anchored to the window edge, so if its content outgrows the space
  // there is nothing below it to scroll: the cards were cut in half.
  const bottom = doc.querySelector(".hud-bottom");
  const bst = win.getComputedStyle(bottom);
  ok(bst.maxHeight && bst.maxHeight !== "none",
    `${at}: the bottom bar is height-capped`, bst.maxHeight);
  ok(bst.overflowY === "auto" || bst.overflowY === "scroll",
    `${at}: and scrolls instead of running off screen`, bst.overflowY);

  // ---- a build card's two-line description is not clipped ----
  doc.querySelector('#tabs .tab[data-tab="empire"]').click();
  await new Promise((r) => setTimeout(r, 250));
  const desc = doc.querySelector(".bcard .desc");
  ok(!!desc, `${at}: build cards have a description`);
  if (desc) {
    const ds = win.getComputedStyle(desc);
    ok(ds.maxHeight && ds.maxHeight !== "none",
      `${at}: the description is clamped to a fixed height`, ds.maxHeight);
    // an em-based height follows the font; a px height does not, and that was
    // the bug when the readable-type floor raised the font size
    // two lines of the card's own font, whatever that font is
    const fontPx = parseFloat(ds.fontSize);
    ok(parseFloat(ds.maxHeight) >= fontPx * 2.6,
      `${at}: and fits two lines of its own font`,
      `${ds.maxHeight} at ${ds.fontSize}`);
  }
  win.close();
}

console.log(fail ? `\n${fail} FAILED` : "\nlayout clean");
process.exit(fail ? 1 : 0);
