// The Arena waiting room: the one thing two strangers cannot do without a
// meeting point.
//
// WebRTC connects two browsers directly, but it needs the two to swap a few
// kilobytes of setup text first ("signaling"). A friend room solves that by
// pasting a code; a ranked match has no friend to paste to, so the two players
// need somewhere both can reach. That is all Supabase is used for here:
//
//   1. "I am waiting" — one row per player in `arena_queue`.
//   2. Pairing — one atomic database function that takes the two oldest waiting
//      players and puts them in a match row. Doing it in SQL matters: two
//      browsers calling it at the same instant must not pair with each other
//      twice or pair one player into two matches.
//   3. The handoff — the offer/answer text, in `arena_match`. A couple of
//      kilobytes, once, before the match starts.
//
// After step 3 nothing about the match touches the server: the two browsers talk
// to each other and the host's tab runs the simulation.
//
// Failure is a first-class state here, not an exception: if Supabase is asleep,
// unreachable, or the keys are not configured, the UI must say so plainly and
// leave the player in single-player, never hang on a spinner forever.

// One request, one deadline. The waiting room lives in a Sydney region, so the
// first call from a cold phone (DNS + TLS + 4G wake-up) is the slowest request
// of the whole session; 8 s was short enough to fail it on a good line and show
// "could not reach the arena queue" on the very first press. 15 s covers a bad
// cold connection while still ending well inside a player's patience.
const TIMEOUT_MS = 15000;

// Configured at build time by scripts/bundle-single.mjs from the environment.
// Empty means "not configured": the Arena button then explains what is missing
// instead of pretending to search.
export const SUPABASE = (typeof window !== "undefined" && window.__SUPABASE__) || {
  url: "",
  key: "",
};

export function matchmakingReady() {
  return !!(SUPABASE.url && SUPABASE.key);
}

async function call(path, { method = "GET", body, headers = {}, timeout = TIMEOUT_MS } = {}) {
  if (!matchmakingReady()) throw new Error("no-config");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(SUPABASE.url.replace(/\/$/, "") + path, {
      method,
      headers: {
        apikey: SUPABASE.key,
        Authorization: `Bearer ${SUPABASE.key}`,
        "Content-Type": "application/json",
        ...headers,
      },
      body: body == null ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 120)}`);
    return text ? JSON.parse(text) : null;
  } finally {
    clearTimeout(timer);
  }
}

// Retry a request that failed for a reason that can fix itself: no signal yet,
// a dropped packet, a DNS lookup that timed out, a 5xx from the gateway. A 4xx
// is a real answer about this request (bad key, RLS denial) and retrying it
// only wastes the player's time, so those are thrown straight away.
//
// The first join used to be the one call in this module with no retry at all,
// while every poll and every handshake step after it tolerated a failed attempt
// — so a single blip at the moment of pressing the button ended the search with
// "could not reach the arena queue" and the player had to press it again.
function retriable(err) {
  const m = String((err && err.message) || err || "");
  if (/^no-config$/.test(m)) return false;
  const status = /^(\d{3})\b/.exec(m);
  if (status) {
    const code = Number(status[1]);
    return code >= 500 || code === 408 || code === 429;
  }
  return true; // network level: offline, DNS, TLS, abort, CORS preflight hiccup
}

export async function withRetry(fn, { tries = 3, every = 900 } = {}) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (!retriable(err) || i === tries - 1) throw err;
      await new Promise((r) => setTimeout(r, every * (i + 1)));
    }
  }
  throw last;
}

// --------------------------------------------------------------- the queue ---

export function isOnline() {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

export function tabId() {
  // A tab-scoped id: the queue row belongs to this browser session, and a second
  // tab of the same player must be a *different* waiting player, or the player
  // would be matched with himself. Exported because the match row records it
  // too — the player id alone cannot tell two tabs apart.
  //
  // `globalThis` rather than `window` so the module can be loaded outside a
  // browser (the gate does exactly that to test the pairing rules).
  const scope = typeof window !== "undefined" ? window : globalThis;
  if (!scope.__arenaTab) {
    scope.__arenaTab = Math.random().toString(36).slice(2, 10);
  }
  return scope.__arenaTab;
}

// Join the queue and return a handle the caller can poll/cancel.
//
// The pairing itself is a single SQL call that returns the match row when the
// database managed to pair this player, or nothing when there is still nobody
// waiting. Polling is therefore cheap (one request, no reads of other players'
// rows) and cannot race: the database decides, once.
export async function joinQueue({ playerId, name, rating }) {
  const row = {
    player_id: playerId,
    tab_id: tabId(),
    name: String(name || "").slice(0, 18),
    rating: Math.round(rating || 1000),
    at: new Date().toISOString(),
  };
  // Upsert our own row (a player who retried must not be in the queue twice).
  // Retried: this is the one request the player is waiting on with nothing else
  // happening, and the only one that previously had no second chance.
  await withRetry(() =>
    call("/rest/v1/arena_queue?on_conflict=player_id,tab_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: [row],
    }),
  );
  return {
    playerId,
    async poll() {
      const res = await call("/rest/v1/rpc/arena_try_match", {
        method: "POST",
        body: { p_player: playerId, p_tab: tabId() },
      });
      // The RPC returns a set: [] while waiting, one row once paired.
      const r = Array.isArray(res) ? res[0] : res;
      return r || null;
    },
    async leave() {
      try {
        await call(
          `/rest/v1/arena_queue?player_id=eq.${encodeURIComponent(playerId)}&tab_id=eq.${encodeURIComponent(tabId())}`,
          { method: "DELETE" },
        );
      } catch {
        /* leaving must never throw in the player's face */
      }
    },
  };
}

// The match row, as the database handed it to us.
//   { id, host, guest, host_rating, guest_rating, offer, answer, host_ready }
export async function getMatch(matchId) {
  const rows = await call(`/rest/v1/arena_match?id=eq.${encodeURIComponent(matchId)}&select=*`);
  return (rows && rows[0]) || null;
}

export async function postOffer(matchId, offer) {
  await call(`/rest/v1/arena_match?id=eq.${encodeURIComponent(matchId)}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: { offer, host_ready: true },
  });
}

export async function postAnswer(matchId, answer) {
  await call(`/rest/v1/arena_match?id=eq.${encodeURIComponent(matchId)}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: { answer },
  });
}

// Which side of a reused match this tab is, or null if this tab is not in it.
// Needed because the pairing function decides host/guest, and a player polling
// from a tab that lost the race may be the *guest* of a match his other tab
// hosts.
export function sideOf(match, playerId, tab = tabId()) {
  if (!match) return null;
  if (match.host === playerId && match.host_tab === tab) return "host";
  if (match.guest === playerId && match.guest_tab === tab) return "guest";
  return null;
}

// Wait for a column to be filled by the other side. Polling, not Realtime, on
// purpose: one short request every second for the ten seconds a handshake takes
// is cheaper and far more predictable than holding a websocket open for it.
export async function waitFor(matchId, field, { tries = 25, every = 700 } = {}) {
  for (let i = 0; i < tries; i++) {
    const m = await getMatch(matchId);
    if (m && m[field]) return m;
    await new Promise((r) => setTimeout(r, every));
  }
  return null;
}

// Cleanly drop a match that never connected, so the other player is not left
// waiting on a row that will never fill.
export async function dropMatch(matchId) {
  try {
    await call(`/rest/v1/arena_match?id=eq.${encodeURIComponent(matchId)}`, { method: "DELETE" });
  } catch {
    /* best effort */
  }
}
