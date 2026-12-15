import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { createLogger } from '../../core/logger.js';

/** RCE drops packets when commands arrive too close together. */
export const RCON_COMMAND_DELAY_MS = 200;

/**
 * Serializes RCON sends and enforces a minimum gap between consecutive command
 * starts. It does not wait for a response before scheduling the next send, so
 * one slow console answer cannot stall the whole queue, but consecutive sends
 * always have `delayMs` between them.
 */
export class CommandScheduler {
  constructor({ delayMs = RCON_COMMAND_DELAY_MS, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
    this.delayMs = Math.max(0, Number(delayMs) || 0);
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.items = [];
    this.timer = null;
    this.running = false;
    this.lastStartedAt = 0;
  }

  get pending() {
    return this.items.length + (this.running ? 1 : 0);
  }

  schedule(work) {
    return new Promise((resolve, reject) => {
      this.items.push({ work, resolve, reject });
      this.pump();
    });
  }

  pump() {
    if (this.timer || this.running || this.items.length === 0) return;
    const wait = Math.max(0, this.lastStartedAt + this.delayMs - this.now());
    if (wait > 0) {
      this.timer = this.setTimer(() => {
        this.timer = null;
        this.pump();
      }, wait);
      this.timer?.unref?.();
      return;
    }

    const item = this.items.shift();
    this.lastStartedAt = this.now();
    this.running = true;
    Promise.resolve()
      .then(item.work)
      .then(item.resolve, item.reject)
      .finally(() => {
        this.running = false;
        this.pump();
      });
  }

  clear(reason = 'RCON queue cleared.') {
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
    const queued = this.items.splice(0);
    for (const item of queued) item.reject(new Error(reason));
    return queued.length;
  }
}

/**
 * WebRCON client (Rust / Rust Console Edition).
 *
 * Protocol: wss://host:port/<password>, JSON frames
 *   -> { Identifier, Message, Name: "WebRcon" }
 *   <- { Identifier, Message, Type: "Welcome" | "Generic" | "Chat" }
 *
 * Every request/send goes through CommandScheduler with a strict 200ms gap.
 */
export class RconConnection extends EventEmitter {
  constructor({
    guildId,
    serverId,
    label,
    host,
    port,
    password,
    secure = false,
    reconnectMs = 15_000,
    commandDelayMs = RCON_COMMAND_DELAY_MS,
  }) {
    super();
    this.guildId = guildId;
    this.serverId = serverId;
    this.label = label;
    this.host = host;
    this.port = port;
    this.password = password;
    this.secure = secure || String(host).startsWith('wss://');
    this.reconnectMs = reconnectMs;
    this.log = createLogger(`rcon:${label}`);

    this.socket = null;
    this.identifier = 0;
    this.connected = false;
    this.connectedAt = null;
    this.closedByUser = false;
    this.attempts = 0;
    this.reconnectTimer = null;
    this.keepaliveTimer = null;
    this.pending = new Map();
    this.queue = new CommandScheduler({ delayMs: commandDelayMs });
  }

  get url() {
    const host = String(this.host).replace(/^wss?:\/\//, '');
    return `${this.secure ? 'wss' : 'ws'}://${host}:${this.port}/${encodeURIComponent(this.password)}`;
  }

  get queuedCommands() {
    return this.queue.pending;
  }

  connect() {
    if (
      this.socket &&
      (this.connected ||
        this.socket.readyState === WebSocket.OPEN ||
        this.socket.readyState === WebSocket.CONNECTING)
    ) {
      return this;
    }
    this.closedByUser = false;

    // Rust Console Edition answers 501 to an upgrade that offers the
    // permessage-deflate extension, so keep the handshake plain.
    const socket = new WebSocket(this.url, { handshakeTimeout: 10_000, perMessageDeflate: false });
    this.socket = socket;

    socket.on('open', () => this.markConnected({ Type: 'Open' }));

    socket.on('message', (raw) => this.handleFrame(raw));

    socket.on('close', (code, reason) => {
      this.connected = false;
      this.connectedAt = null;
      this.stopKeepalive();
      const reasonText = `RCON ${this.label} ended before it answered.`;
      this.rejectPending(reasonText);
      this.queue.clear(reasonText);
      this.emit('disconnected', { code, reason: reason?.toString?.() ?? '' });
      if (!this.closedByUser) this.scheduleReconnect();
    });

    socket.on('error', (error) => {
      this.log.error(`socket error: ${error.message}`);
      const reasonText = `RCON ${this.label} ended before it answered.`;
      this.rejectPending(reasonText);
      this.queue.clear(reasonText);
      this.emit('error', error);
    });

    return this;
  }

  handleFrame(raw) {
    let frame;
    try {
      frame = JSON.parse(raw.toString());
    } catch {
      this.emit('raw', raw.toString());
      return;
    }

    // A frame proves the handshake: reset the reconnect backoff here, not on
    // open, so a server that accepts and then closes still backs off.
    this.attempts = 0;

    if (frame.Type === 'Welcome') {
      this.markConnected(frame);
      return;
    }

    if (frame.Type === 'Chat') {
      // Rust Console sends the speaker in `Username`; without it the manager
      // could not attribute a message and in-game commands never fired.
      this.emit('message', {
        type: 'chat',
        message: String(frame.Message ?? ''),
        username: String(frame.Username ?? frame.Name ?? '').trim(),
        raw: frame,
      });
      return;
    }

    // Console responses echo the request identifier, so a `serverinfo` reply can
    // be matched without confusing it with unsolicited console output.
    const identifier = frame.Identifier ?? frame.identifier;
    const pending = identifier != null ? this.pending.get(identifier) : null;
    if (pending) {
      this.pending.delete(identifier);
      pending.resolve(String(frame.Message ?? ''));
      return;
    }

    this.emit('message', { type: 'console', message: String(frame.Message ?? ''), raw: frame });
  }

  /**
   * Marks the socket usable. Auth is the URL path, so a live socket is enough;
   * a Welcome frame may come later and only repeats it. Emits `connected` once.
   */
  markConnected(frame) {
    const first = !this.connected;
    this.connected = true;
    this.connectedAt ??= Date.now();
    this.startKeepalive();
    if (!first) return;
    this.log.info('connected');
    this.emit('connected', frame);
  }

  /** Fails requests that are waiting, so callers do not wait for the timeout. */
  rejectPending(reason) {
    for (const [identifier, entry] of this.pending) {
      this.pending.delete(identifier);
      entry.reject(new Error(reason));
    }
  }

  /** Sends a command through the 200ms queue and resolves with its response. */
  request(command, timeoutMs = 5000) {
    if (!this.connected || this.socket?.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`RCON ${this.label} is not connected.`));
    }

    const identifier = (this.identifier += 1);
    const text = String(command);
    let timer = null;

    return new Promise((resolve, reject) => {
      const send = () => {
        if (!this.connected || this.socket?.readyState !== WebSocket.OPEN) {
          throw new Error(`RCON ${this.label} is not connected.`);
        }
        return new Promise((resolveSend, rejectSend) => {
          let settled = false;
          const finish = (fn, value) => {
            if (settled) return;
            settled = true;
            fn(value);
          };

          this.pending.set(identifier, {
            resolve: (value) => {
              if (timer) clearTimeout(timer);
              finish(resolve, value);
            },
            reject: (error) => {
              if (timer) clearTimeout(timer);
              finish(reject, error);
            },
          });

          // The timeout starts when the command is actually sent, not while it
          // waits in the 200ms queue.
          timer = setTimeout(() => {
            if (!this.pending.has(identifier)) return;
            this.pending.delete(identifier);
            finish(reject, new Error(`RCON ${this.label} did not answer ${text}.`));
          }, timeoutMs);
          timer.unref?.();

          const payload = JSON.stringify({ Identifier: identifier, Message: text, Name: 'WebRcon' });
          this.socket.send(payload, (error) => {
            if (error) {
              this.pending.delete(identifier);
              if (timer) clearTimeout(timer);
              finish(reject, error);
              rejectSend(error);
              return;
            }
            resolveSend(true);
          });
        });
      };

      this.queue
        .schedule(send)
        .then(() => {
          // The frame was flushed; the response promise settles on the reply.
        })
        .catch((error) => {
          this.pending.delete(identifier);
          if (timer) clearTimeout(timer);
          reject(error);
        });
    });
  }

  /** Sends a console command through the 200ms queue. Resolves once flushed. */
  send(command) {
    if (!this.connected || this.socket?.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`RCON ${this.label} is not connected.`));
    }

    const text = String(command);
    const identifier = (this.identifier += 1);

    return this.queue.schedule(() => {
      if (!this.connected || this.socket?.readyState !== WebSocket.OPEN) {
        throw new Error(`RCON ${this.label} is not connected.`);
      }
      const payload = JSON.stringify({ Identifier: identifier, Message: text, Name: 'WebRcon' });
      return new Promise((resolve, reject) => {
        this.socket.send(payload, (error) => (error ? reject(error) : resolve(true)));
      });
    });
  }

  startKeepalive() {
    this.stopKeepalive();
    this.keepaliveTimer = setInterval(() => {
      if (this.socket?.readyState === WebSocket.OPEN) this.socket.ping();
    }, 30_000);
    this.keepaliveTimer.unref?.();
  }

  stopKeepalive() {
    if (this.keepaliveTimer) clearInterval(this.keepaliveTimer);
    this.keepaliveTimer = null;
  }

  scheduleReconnect() {
    if (this.reconnectTimer || this.closedByUser) return;

    this.attempts += 1;
    const backoff = Math.min(this.reconnectMs * 2 ** Math.min(5, this.attempts - 1), 5 * 60_000);
    const delay = backoff + Math.floor(Math.random() * 2000);

    this.log.warn(`reconnecting in ${Math.round(delay / 1000)}s (attempt ${this.attempts})`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
    this.reconnectTimer.unref?.();
  }

  destroy() {
    this.closedByUser = true;
    this.connected = false;
    this.stopKeepalive();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    const reason = `RCON ${this.label} was closed.`;
    this.rejectPending(reason);
    this.queue.clear(reason);
    this.socket?.removeAllListeners();
    this.socket?.close();
    this.socket = null;
  }
}
