// Renders the cabinet and the empire strip with the real canvas + the real CSS,
// so there is a picture of the feature that does not need a browser to produce.
//   node scripts/make-proof.mjs   →  ../docs/cabinet-proof.png
import fs from "node:fs";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
// This box only has DejaVu; it carries Arabic glyphs and Arabic-Indic digits,
// which the default sans does not. The game itself ships its own font.
const FONT = fs.existsSync("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")
  ? "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
  : null;
if (FONT) GlobalFonts.registerFromPath(FONT, "Cairo");
const FF = FONT ? '"Cairo"' : "sans-serif";

const W = 1000, H = 620;
const c = createCanvas(W, H);
const g = c.getContext("2d");

// --- the panel chrome, the same numbers the CSS uses
const bg = g.createLinearGradient(0, 0, 0, H);
bg.addColorStop(0, "#0c1421"); bg.addColorStop(1, "#070c14");
g.fillStyle = bg; g.fillRect(0, 0, W, H);

const R = (x, y, w, h, r, fill, stroke, lw = 1) => {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
};
const txt = (s, x, y, { size = 13, color = "#e8eef7", align = "right", weight = "400" } = {}) => {
  s = String(s).replace(/\u200e\u200f/g, "");
  g.font = `${weight} ${size}px ${FF}`;
  g.textAlign = align; g.textBaseline = "middle";
  g.fillStyle = color; g.fillText(s, x, y);
  return g.measureText(s).width;
};

// --- tabs
const tabs = [["الإمبراطورية", false], ["الاقتصاد", false], ["الجيش", false], ["الأسطول", false], ["الضربات", false], ["البحث", false], ["الوزراء", true]];
let tx = W - 14;
for (const [label, active] of tabs.reverse()) {
  g.font = `600 13.5px ${FF}`;
  const w = g.measureText(label).width + 26;
  tx -= w;
  if (active) R(tx, 18, w, 30, 9, "rgba(244,210,122,0.10)", "rgba(244,210,122,0.32)");
  txt(label, tx + w / 2, 33, { color: active ? "#f4d27a" : "#93a6bd", align: "center", weight: "600", size: 13.5 });
  if (active) { g.beginPath(); g.arc(tx + w - 7, 23, 3, 0, 7); g.fillStyle = "#f4d27a"; g.fill(); }
  tx -= 6;
}

// --- header: treasury, wages, count
R(14, 60, W - 28, 56, 12, "rgba(255,255,255,0.035)", "rgba(255,255,255,0.10)");
const box = (x, label, value, color) => {
  g.textAlign = "right";
  txt(value, x, 80, { size: 16, weight: "700", color });
  txt(label, x, 100, { size: 11.5, color: "#8b9bb0" });
};
box(W - 40, "الخزينة", "2148", "#ffe9a8");
box(W - 150, "أجور/دقيقة", "550", "#ffb27a");
box(W - 260, "وزراء", "3", "#7ee0a8");
R(W - 470, 72, 150, 32, 9, "rgba(255,255,255,0.06)", "rgba(255,255,255,0.14)");
txt("ابحث عن وزراء", W - 395, 88, { align: "center", size: 12.5 });

// --- seats
const seats = [
  ["و", "عصام الرفاعي", "الوزير الشامل · خبرة %65", "يقوّي كل الوزراء +%8", "250", "ذهب/دقيقة"],
  ["ع", "سامي الأنصاري", "الوزير العسكري · خبرة %72", "الهجوم +%32 والدفاع +%18", "225", "ذهب/دقيقة"],
  ["ق", "مروان الفهد", "الوزير الاقتصادي · خبرة %48", "الدخل +%24 · السعادة −4", "180", "ذهب/دقيقة"],
  ["ب", "طلال العبدلي", "وزير البناء · خبرة %55", "البناء −%19 والتجنيد +%11", "145", "ذهب/دقيقة"],
];
let y = 128;
for (const [ico, name, sub, effect, pay] of seats) {
  R(14, y, W - 28, 74, 12, "rgba(255,205,110,0.07)", "rgba(255,233,168,0.28)");
  R(W - 66, y + 16, 40, 40, 10, "rgba(255,255,255,0.07)", "rgba(255,255,255,0.12)");
  txt(ico, W - 46, y + 37, { align: "center", size: 19 });
  txt(name, W - 80, y + 22, { size: 14, weight: "700" });
  txt(sub, W - 80, y + 42, { size: 12, color: "#8b9bb0" });
  txt(effect, W - 80, y + 60, { size: 12, color: "#9fd6b4" });
  txt(pay, 90, y + 28, { size: 15, weight: "700", color: "#ffe9a8" });
  txt("ذهب/دقيقة", 90, y + 48, { size: 11, color: "#8b9bb0" });
  R(16, y + 17, 74, 40, 9, "rgba(255,255,255,0.06)", "rgba(255,255,255,0.14)");
  txt("إقالة", 53, y + 37, { align: "center", size: 12.5 });
  y += 80;
}
txt("كل وزير يأخذ أجره من الخزينة كل دقيقة. لو ما فيش ذهب، بيستقيل أرخصهم أولًا.", W - 20, y + 14, { size: 12, color: "#8b9bb0" });

// --- the strip as it appears on the empire tab
y += 44;
R(14, y, W - 28, 46, 10, "rgba(126,224,168,0.08)", "rgba(126,224,168,0.42)");
txt("و", W - 34, y + 23, { align: "center", size: 16, color: "#7ee0a8", weight: "700" });
txt("الوزراء 3/4 · هجوم +%32 · دخل +%24 · بناء −%19 · −550 ذهب/دقيقة", W - 58, y + 23, { size: 12.5 });
R(20, y + 9, 120, 28, 8, "rgba(255,255,255,0.06)", "rgba(255,255,255,0.14)");
txt("مجلس الوزراء", 80, y + 23, { align: "center", size: 12 });

fs.mkdirSync("../docs", { recursive: true });
fs.writeFileSync("../docs/cabinet-proof.png", c.toBuffer("image/png"));
console.log("wrote docs/cabinet-proof.png", W + "x" + H);
