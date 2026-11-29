// Peer-to-peer transport: online play with no server at all.
//
// Why this exists
// ---------------
// Every earlier online attempt needed a machine to run server.js: Render
// (blueprint never deployed), Fly (needs a card), a Cloudflare tunnel (dies
// when the host sleeps). All of them failed for the same reason — there is no
// permanent address. This transport removes that dependency instead of moving
// it: the two browsers talk directly to each other through WebRTC.
//
// Nothing to install, nothing to pay for, nothing to keep awake. The browser's
// own STUN servers are used to find a path; a free public TURN relay carries the
// traffic when a network will not allow a direct one. The "room code" a player
// shares is still four characters — it is now the host's room tag plus the
// answer that makes the connection possible.
//
// The game logic is untouched. Spectator/host authority is NOT invented here:
// peer 0 (the host) runs the simulation with the same `Game` class the
// single-player mode uses, and broadcasts the same state shape `NetMirror`
// already consumes for the server transport. The guest renders a mirror and
// sends intents back. That means the existing online rules, HUD and lobby keep
// working, and only the wire changed.
//
// Wire: one RTCDataChannel per player, JSON, same message names as server.js
// ("hello", "create", "join", "pick", "ready", "start", "act", "chat", ...) so
// the two transports stay interchangeable.

const TAG = 4; // characters in the shared room tag

const ICE = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    // Public TURN relay. Without it, two players behind strict NATs cannot
    // connect; with it, a "quick tunnel" is not needed to play.
    {
      urls: ["turn:openrelay.metered.ca:80", "turn:openrelay.metered.ca:443"],
      username: "openrelayproject",
      credential: "openrelayproject",
    },
  ],
  // No iceCandidatePoolSize: it is not implemented by every WebRTC stack, and
  // pre-gathering extra candidates bought nothing here — the code is built once,
  // with all candidates in it, before it is ever shown to a player.
};

// A copy/paste-friendly string. JSON survives a chat app; base64 makes it
// shorter and stops the code from being mangled by link previews.
function pack(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unpack(text) {
  const s = String(text || "").trim().replace(/-/g, "+").replace(/_/g, "/");
  if (!s) return null;
  const bin = atob(s + "=".repeat((4 - (s.length % 4)) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(bytes));
}

// Four characters a human can read out loud, without the ones that look alike
// (0/O, 1/I). Uppercase so a code typed in lowercase still matches.
function makeTag() {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < TAG; i++) out += A[Math.floor(Math.random() * A.length)];
  return out;
}

export { pack, unpack, makeTag };

// Wait for ICE gathering to finish (or a short deadline) before handing the
// blob to the player. Trickle ICE would be faster, but it turns one paste into
// several messages between two people on a phone — the opposite of the point.
function gathered(pc, ms = 4000) {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      pc.removeEventListener("icegatheringstatechange", check);
      clearTimeout(timer);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === "complete") finish();
    };
    const timer = setTimeout(finish, ms);
    pc.addEventListener("icegatheringstatechange", check);
  });
}

// One side of the link. Both host and guest use this class; the only difference
// is who calls offer() and who calls answer().
export class Peer {
  constructor({ onOpen, onMessage, onClose } = {}) {
    this.onOpen = onOpen || (() => {});
    this.onMessage = onMessage || (() => {});
    this.onClose = onClose || (() => {});
    this.pc = new RTCPeerConnection(ICE);
    this.channel = null;
    this.remote = {};
    this.closed = false;
    this.pc.onconnectionstatechange = () => {
      const s = this.pc.connectionState;
      if (s === "failed" || s === "disconnected" || s === "closed") {
        if (!this.closed) {
          this.closed = true;
          this.onClose(s);
        }
      }
    };
  }

  // Host side: make a code for someone to answer.
  async offer() {
    const channel = this.pc.createDataChannel("conquest", { ordered: true });
    this.bind(channel);
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await gathered(this.pc);
    return pack({ k: "o", s: this.pc.localDescription.sdp });
  }

  // Host side: take the guest's answer blob.
  async accept(answerBlob) {
    const data = unpack(answerBlob);
    if (!data || !data.s) throw new Error("answer");
    await this.pc.setRemoteDescription({ type: "answer", sdp: data.s });
  }

  // Guest side: turn the host's code into the answer they paste back.
  async answer(offerBlob) {
    const data = unpack(offerBlob);
    if (!data || !data.s) throw new Error("offer");
    this.pc.ondatachannel = (ev) => this.bind(ev.channel);
    await this.pc.setRemoteDescription({ type: "offer", sdp: data.s });
    const ans = await this.pc.createAnswer();
    await this.pc.setLocalDescription(ans);
    await gathered(this.pc);
    return pack({ k: "a", s: this.pc.localDescription.sdp });
  }

  bind(channel) {
    this.channel = channel;
    this.incoming = new Map();
    channel.onopen = () => this.onOpen();
    channel.onclose = () => {
      if (!this.closed) {
        this.closed = true;
        this.onClose("channel");
      }
    };
    channel.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      // Part of a large message (see send()): collect until it is whole.
      if (msg && msg.__c != null) {
        const key = msg.__c;
        const buf = this.incoming.get(key) || { n: msg.n, parts: new Array(msg.n), got: 0 };
        if (buf.parts[msg.i] == null) {
          buf.parts[msg.i] = msg.d;
          buf.got++;
        }
        this.incoming.set(key, buf);
        if (buf.got < buf.n) return;
        this.incoming.delete(key);
        try {
          msg = JSON.parse(buf.parts.join(""));
        } catch {
          return;
        }
      }
      this.onMessage(msg);
    };
  }

  get open() {
    return !!this.channel && this.channel.readyState === "open";
  }

  // A data channel refuses any single message over 64 KiB, and a full world
  // grid is ~83 KB. Before this, the very first grid resend threw, the whole
  // broadcast was dropped, and the match froze for the guest a few seconds in
  // while the host kept playing. Split anything large and rebuild it on the
  // other side; the channel is ordered, so the pieces arrive in order.
  send(msg) {
    if (!this.open) return false;
    let raw;
    try {
      raw = JSON.stringify(msg);
    } catch {
      return false;
    }
    try {
      if (raw.length <= MAX_PAYLOAD) {
        this.channel.send(raw);
        return true;
      }
      const id = (this.chunkId = (this.chunkId || 0) + 1);
      const parts = Math.ceil(raw.length / MAX_PAYLOAD);
      for (let i = 0; i < parts; i++) {
        this.channel.send(
          JSON.stringify({ __c: id, i, n: parts, d: raw.slice(i * MAX_PAYLOAD, (i + 1) * MAX_PAYLOAD) }),
        );
      }
      return true;
    } catch {
      return false;
    }
  }

  close() {
    this.closed = true;
    try {
      this.channel && this.channel.close();
    } catch {
      /* ignore */
    }
    try {
      this.pc.close();
    } catch {
      /* ignore */
    }
  }
}

// Comfortably below the 64 KiB single-message limit every browser enforces.
const MAX_PAYLOAD = 16 * 1024;

// Is this browser able to do it at all? Every current browser can; the check is
// here so the UI can say so plainly instead of failing at the first click.
export function p2pSupported() {
  return typeof RTCPeerConnection === "function" && typeof btoa === "function";
}

// A room code in the shape players already know, plus a share of randomness so
// two hosts do not collide. The tag alone is what a friend types; the rest is
// carried in the paste-able blob.
export function newRoomCode() {
  return makeTag();
}
