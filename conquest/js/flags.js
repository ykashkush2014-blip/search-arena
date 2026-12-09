// Real country flags and the player's uploaded flag, shared by every module
// that has to paint one (the renderer, the picker, the HUD and the editor).
//
// Flags are data, not code: a real country's flag is a tile in the sheet baked
// by scripts/gen-flags.mjs, and a player-created nation's flag is either
// designed from the built-in patterns or uploaded as an image, which is
// downscaled once to a small PNG data URL so a save file never carries a
// multi-megabyte photograph.
// One import, re-exported by hand: a bundle that rewrites `export … from` into
// its own binding would otherwise declare FLAG_SHEET_SIZE twice.
import { FLAG_SHEET, FLAG_SHEET_SIZE, FLAG_TILE, FLAG_INDEX } from "../data/flags-data.js";
export { FLAG_SHEET, FLAG_SHEET_SIZE, FLAG_TILE, FLAG_INDEX };

// The sheet ships as RGB565, deflated (see scripts/gen-flags.mjs). Inflate and
// expand it once into a canvas: 175 KB of base64 becomes ~1M pixels, a few
// milliseconds of work that happens while the menu is already on screen.
export async function unpackFlags(b64, size = FLAG_SHEET_SIZE) {
  const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const { w, h } = size;
  if (raw.length < w * h * 2) throw new Error("flag sheet is truncated");
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let i = 0, p = 0, q = 0; i < w * h; i++, p += 4, q += 2) {
    const v = (raw[q] << 8) | raw[q + 1];
    d[p] = (((v >> 11) & 31) * 255) / 31;
    d[p + 1] = (((v >> 5) & 63) * 255) / 63;
    d[p + 2] = ((v & 31) * 255) / 31;
    d[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// An uploaded flag: how big it may be on disk (a save is JSON), and the size it
// is re-encoded at. 96×64 keeps a flag crisp in the HUD, the capital banner and
// the country card while costing a few kilobytes.
export const UPLOAD_LIMIT_BYTES = 4 * 1024 * 1024;
export const UPLOAD_W = 96;
export const UPLOAD_H = 64;

// Is this something the flag painter can draw from an uploaded image?
export function isFlagDataUrl(v) {
  return typeof v === "string" && /^data:image\/(png|jpeg|webp|gif);base64,/.test(v);
}

// Re-encode a picked image into a small PNG. Centre-cropped to the flag aspect
// so a tall picture does not end up squashed into a letterbox.
export function shrinkFlagImage(img) {
  const c = document.createElement("canvas");
  c.width = UPLOAD_W;
  c.height = UPLOAD_H;
  const ctx = c.getContext("2d");
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const k = Math.max(UPLOAD_W / srcW, UPLOAD_H / srcH);
  const dw = srcW * k;
  const dh = srcH * k;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, (UPLOAD_W - dw) / 2, (UPLOAD_H - dh) / 2, dw, dh);
  return c.toDataURL("image/png");
}

// Read a File/Blob into an <img>, with the size limit checked before decoding.
export function readFlagFile(file) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error("no file"));
    if (file.size > UPLOAD_LIMIT_BYTES) return reject(new Error("too large"));
    if (!/^image\//.test(file.type)) return reject(new Error("not an image"));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("read failed"));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(shrinkFlagImage(img));
      img.onerror = () => reject(new Error("decode failed"));
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
