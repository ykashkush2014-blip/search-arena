#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════
#  CONQUEST — أمر واحد من أي مكان على الجهاز.
#
#      bash <(curl -fsSL https://raw.githubusercontent.com/ykashkush2014-blip/search-arena/arena/07357b19-search-arena/conquest/run-online.sh)
#
#  لا تحتاج أن تكون داخل أي مجلد، ولا git، ولا حسابًا، ولا بطاقة.
#  ينزّل اللعبة إلى ~/conquest-online ثم يشغّل الخادم والنفق.
#
#  للتشغيل لاحقًا:   bash ~/conquest-online/share-online.sh
#  تحديث النسخة:    FRESH=1 bash <(curl -fsSL .../run-online.sh)
#  بلا نفق (شبكة محلية): NO_TUNNEL=1 bash <(curl -fsSL .../run-online.sh)
# ═══════════════════════════════════════════════════════════════════════════
set -uo pipefail

# سطر النسخة: الملف يُجلب من الشبكة في كل مرة، والنسخة المخزّنة تحمل نسختها
# في .conquest-version. اختلافهما يعني «نزّل من جديد» تلقائيًا، بلا FRESH=1.
VERSION="2026-11-22.3"
STAMP=".conquest-version"

REPO="${REPO:-ykashkush2014-blip/search-arena}"
BRANCH="${BRANCH:-arena/07357b19-search-arena}"
DEST="${DEST:-$HOME/conquest-online}"
BIN="${DEST}/bin"

say() { printf '\n\033[1;33m%s\033[0m\n' "$*"; }
ok()  { printf '\033[1;32m✓\033[0m %s\n' "$*"; }
die() { printf '\n\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

plausible_server() {
  [ -f "$1/server.js" ] && grep -q "CONQUEST server" "$1/server.js" 2>/dev/null
}

# ---- الحالة: هل النسخة موجودة أصلًا؟ --------------------------------------
if [ "${FRESH:-0}" != "1" ]; then
  for cand in "$BIN" "$DEST" "$DEST/conquest" "$HOME/conquest-online/conquest"; do
    if plausible_server "$cand"; then
      HAVE="$(cat "$DEST/$STAMP" 2>/dev/null || echo "")"
      if [ "$HAVE" = "$VERSION" ]; then
        ok "النسخة موجودة ومحدّثة: $cand"
        exec bash "$cand/share-online.sh"
      fi
      say "النسخة القديمة ($HAVE) — أنزّل الجديدة ($VERSION)…"
      break
    fi
  done
fi

command -v node >/dev/null 2>&1 || die "Node غير مثبّت. حمّله من https://nodejs.org (نسخة LTS) ثم أعد الأمر."

# ---- التنزيل: نطابق مجلد conquest بدقة ثم ننقل الملفات ----------------
say "تنزيل اللعبة (مرة واحدة)…"
mkdir -p "$BIN" || die "تعذّر إنشاء $BIN"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
URL="https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH"
curl -fSL --retry 3 --connect-timeout 20 -m 600 -o "$TMP/src.tgz" "$URL" \
  || die "تعذّر التنزيل — تحقّق من الإنترنت."
ok "نُزّل ($(du -h "$TMP/src.tgz" | cut -f1))"

mkdir -p "$TMP/x"
tar xzf "$TMP/src.tgz" -C "$TMP/x" || die "تعذّر فك الضغط."

# نبحث عن مجلد فيه server.js يحمل بصمة اللعبة، لا عن أي مجلد اسمه conquest.
SRC=""
for dir in "$TMP"/x/*/conquest; do
  if plausible_server "$dir"; then SRC="$dir"; break; fi
done
if [ -z "$SRC" ]; then
  # احتياط: أول server.js يحمل البصمة داخل الشجرة.
  FOUND="$(grep -rl "CONQUEST server" "$TMP/x" --include=server.js 2>/dev/null | head -1)"
  [ -n "$FOUND" ] && SRC="$(dirname "$FOUND")"
fi
[ -n "$SRC" ] || die "لم أجد ملفات اللعبة في الأرشيف — أبلغني بهذا السطر."

# ننقل محتوى مجلد اللعبة إلى $BIN مباشرة (فتعمل المسارات الداخلية نفسها).
( shopt -s dotglob 2>/dev/null || setopt dotglob 2>/dev/null; cp -R "$SRC"/* "$BIN"/ ) 2>/dev/null \
  || cp -R "$SRC"/. "$BIN"/ 2>/dev/null \
  || die "تعذّر نسخ الملفات."
plausible_server "$BIN" || die "النسخ ناقص (server.js غير سليم)."
[ -d "$BIN/js" ] && [ -d "$BIN/data" ] || die "النسخ ناقص (js أو data مفقود)."
[ -f "$BIN/dist/conquest.html" ] || die "النسخ ناقص (الصفحة المبنية مفقودة)."
printf '%s\n' "$VERSION" > "$DEST/$STAMP"
ok "اللعبة في: $BIN"

# عنوان ثابت للتشغيل لاحقًا (الملفات خارج المجلد الحالي).
cat > "$DEST/README.txt" <<TXT
CONQUEST — تشغيل الأونلاين
  bash $DEST/bin/share-online.sh
  تحديث النسخة:  FRESH=1 bash <(curl -fsSL https://raw.githubusercontent.com/$REPO/$BRANCH/conquest/run-online.sh)
TXT

exec bash "$BIN/share-online.sh"
