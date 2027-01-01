import {
  type Command,
  decodeMesh,
  type FoldDocument,
  type FrameState,
  type Mesh,
  VERSION,
} from './protocol';

/** Sessions cannot accept edits against the visible sheet during replay. */
export type ReplayStatus = 'opening' | 'restoring' | 'offline' | 'failed' | 'incompatible';

/** Transport notifications, including the same-clock start time of each request. */
export interface Listeners {
  ready: (on: boolean) => void;
  pressure?: (pending: boolean) => void;
  replay?: (status: ReplayStatus | null, steps?: number) => void;
  frame: (state: FrameState, mesh: Mesh, start: number) => void;
  error: (message: string, rejected?: 'move') => void;
}

/** A single in-flight preview bounds backlog. Durable operations bypass that queue. */
export class StudioClient {
  private socket: WebSocket | null = null;
  private next = 1;
  private previewId = 0;

  private queued: {
    command: Extract<Command, { type: 'preview' }>;
    start: number;
  } | null = null;
  private barrier = 0;
  private acknowledged: FoldDocument | null = null;
  private readonly times = new Map<number, number>();
  private readonly afterReply: Array<() => void> = [];
  private retry = 0;
  private open = false;
  private pressureId: number | undefined;
  private moveId: number | undefined;
  private loadId: number | undefined;
  // After reconnect, the server owns a blank sheet until it acknowledges
  // the restored document. A rejected load must leave edits suspended.
  private restoring = false;

  /** Open an isolated studio session, restoring the most recently acknowledged document on reconnect. */
  constructor(private readonly listeners: Listeners) {
    this.connect();
  }
  private connect() {
    const ws = new WebSocket(
      `${(location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host}/ws`,
    );
    this.socket = ws;
    ws.binaryType = 'arraybuffer';
    let hello = false;
    let incompatible = false;
    let pending: FrameState | null = null;
    ws.onmessage = ({ data }) => {
      if (ws !== this.socket) return;
      try {
        if (typeof data === 'string') {
          if (pending) throw new Error('Missing mesh');
          const message = JSON.parse(data);
          if (message.type === 'hello' && message.version === VERSION && !hello) {
            hello = true;
            return;
          }
          if (!hello) {
            incompatible = message.type === 'hello';
            throw new Error('Incompatible studio version');
          }
          if (message.type === 'error') {
            this.times.delete(message.id);
            this.finishPressure(message.id);
            if (message.id === this.loadId && this.loadId !== undefined) {
              this.loadId = undefined;
              this.listeners.replay?.(this.restoring ? 'failed' : null);
            }
            if (message.id === this.barrier) this.afterReply.length = 0;
            // A stroke may cross flat patches. Report errors only when it ends.
            const skipped = this.previewId !== 0 && message.id === this.previewId;
            this.finishPreview(message.id);
            if (this.moveId !== undefined && message.id === this.moveId) {
              this.moveId = undefined;
              this.listeners.error(message.message, 'move');
            } else if (!skipped) this.listeners.error(message.message);
            return;
          }
          if (message.type !== 'state') throw new Error('Unexpected event');
          pending = message;
          return;
        }
        const mesh = decodeMesh(data);
        if (!pending || pending.id !== mesh.id) throw new Error('Unmatched mesh');
        const state = pending;
        pending = null;
        const start = this.times.get(mesh.id) ?? performance.now();
        this.times.delete(mesh.id);
        if (mesh.id === this.moveId) this.moveId = undefined;
        this.finishPressure(mesh.id);
        if (mesh.id === 0) {
          this.open = true;
          if (this.acknowledged) {
            this.restoring = true;
            this.retryRestore();
            return;
          }
          this.listeners.ready(true);
          this.listeners.replay?.(null);
        }
        if (mesh.id === this.loadId) {
          if (state.preview || !state.document) throw new Error('Missing replayed document');
          this.loadId = undefined;
          if (this.restoring) this.listeners.ready(true);
          this.restoring = false;
          this.listeners.replay?.(null);
        }
        if (state.document) this.acknowledged = state.document;
        if (!state.preview || mesh.id >= this.barrier) this.listeners.frame(state, mesh, start);
        this.finishPreview(mesh.id);
        if (mesh.id === this.barrier) {
          for (const callback of this.afterReply.splice(0)) callback();
        }
      } catch (err) {
        this.listeners.error(err instanceof Error ? err.message : 'Invalid server message');
        ws.close();
      }
    };
    ws.onclose = () => {
      if (this.socket !== ws) return;
      this.open = false;
      this.finishPressure(this.pressureId);
      this.moveId = undefined;
      this.loadId = undefined;
      this.queued = null;
      this.previewId = 0;
      this.times.clear();
      this.afterReply.length = 0;
      this.listeners.ready(false);
      this.listeners.replay?.(incompatible ? 'incompatible' : 'offline');
      if (incompatible) return;
      this.retry = window.setTimeout(() => this.connect(), 1500);
    };
  }
  private finishPressure(id: number | undefined) {
    if (id === undefined || id !== this.pressureId) return;
    this.pressureId = undefined;
    this.listeners.pressure?.(false);
  }
  private finishPreview(id: number) {
    if (!id || id !== this.previewId) return;
    this.previewId = 0;
    const item = this.queued;
    this.queued = null;
    if (item) this.send(item.command, item.start);
  }
  /** Retry only the last acknowledged document on a fresh session. */
  retryRestore() {
    return (
      !!this.acknowledged &&
      this.restoring &&
      this.send({ type: 'load', document: this.acknowledged })
    );
  }
  /** Send a complete command. Return false if the connection has closed. */
  send(command: Command, start = performance.now()): boolean {
    if (!this.open || this.socket?.readyState !== WebSocket.OPEN) return false;
    if (this.loadId !== undefined || (this.restoring && command.type !== 'load')) return false;
    // A second tap would pick stale UVs from the previous pose.
    const pressing =
      command.type === 'commit' &&
      (command.op.op === 'iron' ||
        ((command.op.op === 'dab' || command.op.op === 'press') && command.op.balanced));
    if (pressing && this.pressureId !== undefined) return false;
    // A second set of relative targets cannot use the old pickup positions.
    const moving = command.type === 'commit' && command.op.op === 'move';
    if (moving && this.moveId !== undefined) return false;
    const preview = command.type === 'preview';
    if (preview && this.previewId) {
      this.queued = { command, start };
      return true;
    }
    const id = this.next++;
    if (moving) this.moveId = id;
    if (preview) {
      this.previewId = id;
    } else {
      this.queued = null;
      this.barrier = id;
    }
    if (pressing) {
      this.pressureId = id;
      this.listeners.pressure?.(true);
    }
    if (command.type === 'load') {
      this.loadId = id;
      this.listeners.replay?.(
        this.restoring ? 'restoring' : 'opening',
        command.document.ops?.length,
      );
    }
    this.times.set(id, start);
    this.socket.send(JSON.stringify({ ...command, id }));
    return true;
  }
  /** Defer document reads until all preceding edits are acknowledged. */
  afterEdits(callback: () => void) {
    if (this.times.has(this.barrier)) this.afterReply.push(callback);
    else callback();
  }
  /** Stop reconnect attempts and release the connection. */
  dispose() {
    clearTimeout(this.retry);
    const ws = this.socket;
    this.socket = null;
    ws?.close();
  }
}
