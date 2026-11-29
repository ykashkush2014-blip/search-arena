#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════
#  CONQUEST — شغّل الأونلاين الآن، بلا حساب وبلا بطاقة.
#
#      bash conquest/share-online.sh
#
#  ماذا يفعل؟
#    1) يشغّل خادم اللعبة على جهازك (Node فقط، بلا npm install).
#    2) يفتح نفقًا عامًا (cloudflared) يمنحك عنوان https مجاني بلا تسجيل.
#    3) يطبع عنوان wss:// الذي تلصقه في اللعبة:
#         الأونلاين ← «خادم آخر» ← الصق العنوان ← استخدم هذا الخادم
#    4) يبقي الاثنين يعملان حتى تضغط Ctrl+C.
#
#  الحقيقة كاملة: هذا الخادم يعمل ما دام جهازك مفتوحًا والنفق يعمل. للحصول على
#  خادم يعمل ٢٤ ساعة بلا جهازك، انشر على Render بالخطة المجانية (بلا بطاقة):
#  انظر ONLINE-HOSTING.md — Render تُنيم الخدمة بعد 15 دقيقة خمول، والنبضة
#  الدورية في المستودع تمنع ذلك.
#
#  خيارات:
#    PORT=8080            منفذ محلي
#    NO_TUNNEL=1          شغّل الخادم محليًا فقط (للعب على نفس الجهاز/الشبكة)
#    BRANCH=...           غير مطلوب — السكربت يعمل من داخل مجلد conquest
# ═══════════════════════════════════════════════════════════════════════════
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE" || exit 1
# Any variable that a `set -u` script reads must be given a value before its
# first use. PORT was read in the first log line and assigned two lines later,
# which is fine on a shell that happens to default it and fatal on macOS bash
# 3.2 ("PORT: unbound variable") — exactly what the user hit.
PORT="${PORT:-8080}"
CF="${CF:-}"
TUNNEL_PID=""

say() { printf '\n\033[1;33m%s\033[0m\n' "$*"; }
ok()  { printf '\033[1;32m✓\033[0m %s\n' "$*"; }
die() { printf '\n\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || die "Node غير مثبّت. ثبّته من nodejs.org ثم أعد المحاولة."
[ -f server.js ] || die "شغّل السكربت من داخل مجلد conquest."

# ---- 1) الخادم -------------------------------------------------------------
say "تشغيل خادم اللعبة على المنفذ $PORT…"
PORT="$PORT" node server.js >/tmp/conquest-server.log 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null; [ -n "${TUNNEL_PID:-}" ] && kill $TUNNEL_PID 2>/dev/null; echo; echo "توقّف الخادم."' EXIT

for i in $(seq 1 20); do
  if curl -fsS -m 2 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then break; fi
  sleep 0.5
done
if ! curl -fsS -m 2 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then
  echo "سجلّ الخادم:"; tail -20 /tmp/conquest-server.log
  die "الخادم لم يبدأ. إن كان المنفذ مشغولًا: PORT=8090 bash conquest/share-online.sh"
fi
ok "الخادم يعمل: http://127.0.0.1:$PORT"

if [ "${NO_TUNNEL:-0}" = "1" ]; then
  say "بلا نفق. على نفس الجهاز افتح: http://127.0.0.1:$PORT"
  say "من جهاز آخر على نفس الشبكة: http://$(ipconfig getifaddr en0 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}'):$PORT"
  echo "Ctrl+C للإيقاف."; wait $SERVER_PID; exit 0
fi

# ---- 2) النفق ---------------------------------------------------------------
find_cloudflared() {
  command -v cloudflared 2>/dev/null && return 0
  [ -x "$HOME/.local/bin/cloudflared" ] && { echo "$HOME/.local/bin/cloudflared"; return 0; }
  return 1
}

if ! CF="$(find_cloudflared)"; then
  say "تنزيل cloudflared (مرة واحدة، بلا حساب)…"
  OS="$(uname -s | tr '[:upper:]' '[:lower:]')"
  case "$(uname -m)" in
    x86_64|amd64) ARCH=amd64 ;;
    arm64|aarch64) ARCH=arm64 ;;
    *) ARCH=amd64 ;;
  esac
  # macOS 11+ على شريحة Apple: cloudflared يوزّع darwin-arm64، وهو الصحيح.
  echo "  النظام: $OS/$ARCH"
  mkdir -p "$HOME/.local/bin"
  URL="https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-${OS}-${ARCH}"
  if curl -fsSL --retry 2 -m 180 "$URL" -o "$HOME/.local/bin/cloudflared" 2>/dev/null \
     && chmod +x "$HOME/.local/bin/cloudflared"; then
    CF="$HOME/.local/bin/cloudflared"
  elif command -v brew >/dev/null 2>&1; then
    say "المحاولة عبر Homebrew…"; brew install cloudflared && CF="$(command -v cloudflared)"
  fi
  [ -n "${CF:-}" ] || die "تعذّر تنزيل cloudflared.
  بدائل بلا حساب:
    • على نفس الشبكة:  NO_TUNNEL=1 bash <(curl -fsSL https://raw.githubusercontent.com/ykashkush2014-blip/search-arena/arena/07357b19-search-arena/conquest/run-online.sh)
    • نفق بديل:        npm i -g localtunnel && lt --port $PORT
    • أو نزّل cloudflared يدويًا من: https://github.com/cloudflare/cloudflared/releases"
fi
ok "cloudflared: $CF"

say "فتح نفق عام…"
"$CF" tunnel --url "http://127.0.0.1:$PORT" --no-autoupdate >/tmp/conquest-tunnel.log 2>&1 &
TUNNEL_PID=$!

PUBLIC=""
for i in $(seq 1 40); do
  PUBLIC="$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' /tmp/conquest-tunnel.log | head -1 || true)"
  [ -n "$PUBLIC" ] && break
  sleep 1
done
[ -n "$PUBLIC" ] || { echo "سجلّ النفق:"; tail -20 /tmp/conquest-tunnel.log; die "لم يظهر عنوان النفق."; }

WS="$(printf '%s' "$PUBLIC" | sed 's#^https://#wss://#')/ws"
ok "النفق: $PUBLIC"

# ---- 3) العنوان الجاهز ------------------------------------------------------
say "الصق هذا العنوان في اللعبة:"
printf '\n    \033[1;36m%s\033[0m\n\n' "$WS"
cat <<HINT
الخطوات في اللعبة:
  1) Online ← «خادم آخر»
  2) الصق العنوان أعلاه ← «استخدم هذا الخادم»
  3) «تحديث القائمة» أو «العب الآن»

شارك العنوان مع من تريد اللعب معه: يلصقه في نفس المكان.
أو شارك الرابط مباشرة:
    ${PUBLIC}/game?server=$(printf '%s' "$WS" | sed 's#/#%2F#g')

الخادم والنفق يعملان حتى تضغط Ctrl+C.
HINT

wait $SERVER_PID
