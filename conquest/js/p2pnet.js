// Client for the serverless transport (js/p2p.js + js/hostroom.js).
//
// It subclasses NetClient so the entire rest of the game keeps working
// unchanged: same events (lobby/state/chat/end/...), same methods (createRoom,
// joinRoom, pick, ready, start, act, chat). Only the wire underneath differs —
// "the server" is now either a WebRTC data channel to the host's browser, or
// the host's own tab.
//
// This is what makes online play independent of hosting: no Render, no Fly, no
// tunnel, nothing to keep awake. Two browsers, one pasted code.
import { NetClient } from "./net.js";
import { Peer, pack, unpack, makeTag, p2pSupported } from "./p2p.js";
import { HostRoom } from "./hostroom.js";
import { t } from "./i18n.js";

export class P2PClient extends NetClient {
  constructor() {
    super();
    this.kind = "p2p";
    this.role = null; // "host" | "guest"
    this.peer = null;
    // NB: `room` is NetClient's room *code* (set from lobby messages). The
    // host's own HostRoom instance lives in `host` so the two cannot collide.
    this.hostRoom = null;
    this.code = ""; // the four letters players share
    // Exposed for the browser test harness (tests/_t-online3): the room/lobby
    // gap it covers only exists in this transport.
    if (typeof window !== "undefined") window.__p2p = this;
    this.offerBlob = ""; // host: paste this to the friend
    this.answerBlob = ""; // guest: paste this back to the host
    this.launched = false;
  }

  // main.js decides between transports with this. The P2P transport is chosen
  // whenever the page is static (a portal, a plain file, a CDN) and no explicit
  // server was configured — i.e. exactly the case that used to fail.
  get available() {
    return p2pSupported();
  }

  // A peer link is never "remote" in the failover sense; there is nothing to
  // fail over to, and the UI must not mention hosting or cold starts.
  get remote() {
    return false;
  }

  url() {
    return "p2p://direct";
  }

  // --------------------------------------------------------------- hosting ---

  // Be the host: create the room and the code a friend answers.
  async host(name, opts = {}) {
    if (!this.available) throw new Error("WebRTC is not available in this browser");
    this.role = "host";
    this.name = String(name || "").trim() || this.name;
    this.code = opts.code || makeTag();
    this.seat = 0;
    this.hostRoom = new HostRoom({
      code: this.code,
      send: (seat, msg) => this.deliver(seat, msg),
      broadcast: (msg) => this.deliver(-1, msg),
      onLog: () => {},
    });
    // The host is a player like any other, and its own UI is driven by the same
    // lobby/state messages the guests get — so the room must know about it
    // before the first broadcast.
    this.hostRoom.addPlayer(this.name, 0);
    this.peer = new Peer({
      onOpen: () => this.onLinkOpen(),
      onMessage: (msg) => this.onLinkMessage(msg),
      onClose: () => this.onLinkClose(),
    });
    this.offerBlob = await this.peer.offer();
    this.status = "connecting";
    this.emit("status", "connecting");
    return { code: this.code, offer: this.offerBlob };
  }

  // Host side, second step: take the friend's answer. The link opens right away.
  async accept(answerBlob) {
    if (this.role !== "host" || !this.peer) throw new Error("not hosting");
    await this.peer.accept(answerBlob);
    this.answerBlob = String(answerBlob);
    return true;
  }

  // --------------------------------------------------------------- joining ---

  // Be the guest: read the host's code and produce the answer to send back.
  async join(name, offerBlob) {
    if (!this.available) throw new Error("WebRTC is not available in this browser");
    const data = unpack(offerBlob);
    if (!data || !data.s) throw new Error("pickup code is not valid");
    this.role = "guest";
    this.name = String(name || "").trim() || this.name;
    this.peer = new Peer({
      onOpen: () => this.onLinkOpen(),
      onMessage: (msg) => this.onLinkMessage(msg),
      onClose: () => this.onLinkClose(),
    });
    this.answerBlob = await this.peer.answer(offerBlob);
    this.status = "connecting";
    this.emit("status", "connecting");
    return { answer: this.answerBlob };
  }

  // ------------------------------------------------------------- the wire ---

  onLinkOpen() {
    this.status = "online";
    this.reconnectTries = 0;
    this.emit("status", "online");
    if (this.role === "guest") {
      this.send({ t: "hello", name: this.name, proto: NetClient.PROTOCOL });
      return;
    }
    // The host's own seat has to be introduced the same way a guest's is,
    // otherwise its lobby row would have no name and no "you".
    this.hostRoom.handle(0, { t: "hello", name: this.name, proto: NetClient.PROTOCOL });
    // And the guest has to become a seat. Without this the room had exactly one
    // player and every message from the link was addressed to a seat that did
    // not exist, so it was dropped silently: the host sat in the lobby alone
    // while the guest's screen stayed on the code dialog.
    const guest = this.hostRoom.addPlayer(this.guestName || "Player", null);
    if (guest) {
      this.guestSeat = guest.seat;
      this.hostRoom.broadcastLobby();
    }
  }

  onLinkMessage(msg) {
    // Guest: messages from the room are ordinary net messages.
    if (this.role === "guest") return this.handle(msg);
    // Host: one guest per link in this first version, so seat 1. When several
    // guests join, each Peer carries its own seat instead of guessing here.
    if (this.hostRoom) this.hostRoom.handle(this.guestSeat ?? 1, msg);
  }

  onLinkClose() {
    const wasOnline = this.status === "online";
    this.status = "offline";
    this.emit("status", "offline");
    if (wasOnline) {
      this.emit("disconnected");
      this.emit("notice", {
        text: this.role === "host"
          ? t("انقطع اتصال اللاعب الآخر — يمكنك إعادة الكود له للعودة")
          : t("انقطع الاتصال بصاحب الغرفة"),
        bad: true,
      });
    }
  }

  // Deliver a room message to a seat. -1 means "everyone". The host's own
  // messages come back through the same path as the guest's, which is what keeps
  // the host and guest UI identical.
  deliver(seat, msg) {
    // A broadcast reaches everyone — including the host, because its own UI is
    // driven by exactly the same messages a guest receives.
    if (seat === -1 || seat === 0) {
      queueMicrotask(() => this.handle(msg));
    }
    // Anything meant for a seat other than the host's travels over the link.
    // (This is what was missing: the guest never got a single message, so its
    // screen stayed on the code dialog while the host sat in the lobby alone.)
    if (seat === -1 || seat > 0) {
      if (this.peer && this.peer.open) this.peer.send(msg);
    }
  }

  // Overridden so an order made by the host is applied to the room directly,
  // and an order made by the guest goes over the channel.
  send(msg) {
    if (this.role === "host") {
      if (!this.hostRoom) return;
      if (msg.t === "create" || msg.t === "join") return; // already in the room
      if (msg.t === "leave") {
        this.leaveP2P();
        return;
      }
      this.hostRoom.handle(0, msg);
      return;
    }
    if (this.peer && this.peer.open) this.peer.send(msg);
    else this.pending.push(msg);
  }

  connect(name) {
    // A direct link either exists or it does not; there is no handshake to
    // retry and no cold start to wait out.
    if (name) this.name = String(name).slice(0, 18);
    return Promise.resolve(this.status === "online");
  }

  ping() {
    // No round trip to measure against a machine that is not there.
  }

  leaveP2P() {
    if (this.hostRoom) this.hostRoom.destroy();
    if (this.peer) this.peer.close();
    this.hostRoom = null;
    this.peer = null;
    this.status = "offline";
    this.launched = false;
    this.room = null;
    this.seat = null;
    this.lobby = null;
    this.code = "";
    this.emit("left");
  }

  disconnect() {
    this.leaveP2P();
  }

  // The host's "Start" button goes through NetClient.start() -> send({t:"start"})
  // -> room.handle(0, ...). Doing it through the room keeps one code path, but
  // it means a start refused for any reason (not everyone ready, world not yet
  // built) is swallowed by the message bus. Run it directly on the host so the
  // result is visible, and only the guests get the broadcast.
  start() {
    if (this.role === "host" && this.hostRoom) {
      const err = this.hostRoom.start();
      if (err) this.emit("error", err);
      return !err;
    }
    return super.start();
  }

  // ------------------------------------------------------------ host actions ---

  // Host only: start the match. Same two-player rule as the server, and the
  // same message if it is not met.
  startMatch() {
    if (!this.hostRoom) return "لا توجد غرفة";
    const err = this.hostRoom.start();
    if (err) this.emit("error", err);
    return err || null;
  }
}

// Re-exported so the UI can import the code helpers from one place.
export { pack, unpack };
