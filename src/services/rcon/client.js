import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { createLogger } from '../../core/logger.js';

/**
 * WebRCON client (Rust / Rust Console Edition).
 *
 * Protocol: wss://host:port/<password>, JSON frames
 *   -> { Identifier, Message, Name: "WebRcon" }
 *   <- { Identifier, Message, Type: "Welcome" | "Generic" | "Chat" }
 */
export class RconConnection extends EventEmitter {
  constructor({ guildId, serverId, label, host, port, password, secure = false, reconnectMs = 15_000 }) {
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
  }

  get url() {
    const host = String(this.host).replace(/^wss?:\/\//, '');
    return `${this.secure ? 'wss' : 'ws'}://${host}:${this.port}/${encodeURIComponent(this.password)}`;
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
      this.rejectPending(`RCON ${this.label} ended before it answered.`);
      this.emit('disconnected', { code, reason: reason?.toString?.() ?? '' });
      if (!this.closedByUser) this.scheduleReconnect();
    });

    socket.on('error', (error) => {
      this.log.error(`socket error: ${error.message}`);
      this.rejectPending(`RCON ${this.label} ended before it answered.`);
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

  /** Sends a command and resolves with the matching response message. */
  request(command, timeoutMs = 5000) {
    if (!this.connected || this.socket?.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`RCON ${this.label} is not connected.`));
    }

    const identifier = (this.identifier += 1);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(identifier);
        reject(new Error(`RCON ${this.label} did not answer ${command}.`));
      }, timeoutMs);

      this.pending.set(identifier, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });

      const payload = JSON.stringify({ Identifier: identifier, Message: String(command), Name: 'WebRcon' });
      this.socket.send(payload, (error) => {
        if (!error) return;
        clearTimeout(timer);
        this.pending.delete(identifier);
        reject(error);
      });
    });
  }

  /** Sends a console command. Resolves once the frame is flushed. */
  send(command) {
    if (!this.connected || this.socket?.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`RCON ${this.label} is not connected.`));
    }

    const payload = JSON.stringify({
      Identifier: (this.identifier += 1),
      Message: String(command),
      Name: 'WebRcon',
    });

    return new Promise((resolve, reject) => {
      this.socket.send(payload, (error) => (error ? reject(error) : resolve(true)));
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
    this.socket?.removeAllListeners();
    this.socket?.close();
    this.socket = null;
  }
}
