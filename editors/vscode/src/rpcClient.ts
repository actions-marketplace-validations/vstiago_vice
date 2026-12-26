/**
 * Persistent NDJSON JSON-RPC 2.0 stdio client for `vice serve`.
 * Never uses shell=true; frames requests/responses on UTF-8 `\n` boundaries.
 */

import { ChildProcessWithoutNullStreams, spawn } from "node:child_process";

/** Maximum bytes allowed in the pending NDJSON stdout line buffer (16 MiB). */
export const MAX_RX_BUFFER_BYTES = 16 * 1024 * 1024;
/** Number of quick consecutive crashes before backoff kicks in (matches rpc.vim). */
export const CRASH_BACKOFF_THRESHOLD = 3;
/** Initial backoff delay in milliseconds once threshold is reached. */
export const CRASH_BACKOFF_BASE_MS = 1_000;
/** Maximum backoff delay cap in milliseconds. */
export const CRASH_BACKOFF_MAX_MS = 30_000;
/** Minimum uptime (ms) for an exit not to count as an immediate crash (matches rpc.vim 2s). */
export const CRASH_STABLE_UPTIME_MS = 2_000;

const MAX_STDERR_TAIL_LINES = 50;
const MAX_STDERR_LINE_CHARS = 512;

/** Compute exponential crash backoff delay in milliseconds (0 until threshold). */
export function computeCrashBackoffMs(
  consecutiveCrashes: number,
  baseMs: number = CRASH_BACKOFF_BASE_MS,
  maxMs: number = CRASH_BACKOFF_MAX_MS,
  threshold: number = CRASH_BACKOFF_THRESHOLD,
): number {
  if (consecutiveCrashes < threshold || baseMs <= 0 || maxMs <= 0) {
    return 0;
  }
  const exponent = consecutiveCrashes - threshold;
  return Math.min(maxMs, baseMs * Math.pow(2, exponent));
}

export interface RpcError {
  code: number;
  message: string;
  data?: unknown;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer?: NodeJS.Timeout;
}

export interface RpcClientOptions {
  /** Executable to spawn (default: `vice`, or python interpreter with `args: ["-m", "vice_core", "serve"]`). */
  command: string;
  args: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  requestTimeoutMs?: number;
  /** Optional callback receiving drained UTF-8 stderr chunks from the worker process. */
  onStderr?: (chunk: string) => void;
  /** Override maximum RX NDJSON buffer size in bytes (default: 16 MiB). */
  maxRxBufferBytes?: number;
  /** Override crash backoff base delay in milliseconds (default: 1000). */
  backoffBaseMs?: number;
  /** Override crash backoff maximum delay cap in milliseconds (default: 30000). */
  backoffMaxMs?: number;
  /** Override consecutive quick-crash count before backoff begins (default: 3). */
  backoffThreshold?: number;
  /** Override uptime threshold (ms) after which crash count resets on exit (default: 2000). */
  stableUptimeMs?: number;
}

export class ViceRpcClient {
  private readonly opts: RpcClientOptions;
  private readonly maxRxBufferBytes: number;
  private readonly backoffBaseMs: number;
  private readonly backoffMaxMs: number;
  private readonly backoffThreshold: number;
  private readonly stableUptimeMs: number;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private buffer = "";
  private bufferBytes = 0;
  private stderrTail: string[] = [];
  private startedAtMs = 0;
  private consecutiveCrashes = 0;
  private backoffUntilMs = 0;
  private readonly pending = new Map<number, PendingRequest>();
  private disposed = false;

  constructor(opts: RpcClientOptions) {
    this.opts = opts;
    this.maxRxBufferBytes = opts.maxRxBufferBytes ?? MAX_RX_BUFFER_BYTES;
    this.backoffBaseMs = opts.backoffBaseMs ?? CRASH_BACKOFF_BASE_MS;
    this.backoffMaxMs = opts.backoffMaxMs ?? CRASH_BACKOFF_MAX_MS;
    this.backoffThreshold = opts.backoffThreshold ?? CRASH_BACKOFF_THRESHOLD;
    this.stableUptimeMs = opts.stableUptimeMs ?? CRASH_STABLE_UPTIME_MS;
  }

  public isRunning(): boolean {
    return this.proc !== null && this.proc.exitCode === null && !this.proc.killed;
  }

  public getBackoffRemainingMs(): number {
    return Math.min(this.backoffMaxMs, Math.max(0, this.backoffUntilMs - Date.now()));
  }

  public getConsecutiveCrashes(): number {
    return this.consecutiveCrashes;
  }

  public getLastStderr(): string[] {
    return [...this.stderrTail];
  }

  public start(): void {
    if (this.isRunning() || this.disposed) {
      return;
    }
    const remaining = this.getBackoffRemainingMs();
    if (remaining > 0) {
      throw new Error(`vice serve crashed repeatedly; backing off for ${remaining}ms`);
    }
    this.resetBuffer();
    this.stderrTail = [];
    this.startedAtMs = Date.now();

    const child = spawn(this.opts.command, this.opts.args, {
      cwd: this.opts.cwd,
      env: this.opts.env ?? process.env,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.proc = child;

    // Prevent unhandled 'error' events (e.g. EPIPE) when writing to a closing worker stdin.
    child.stdin.on("error", () => {
      // Handled per-write via callbacks and worker close/error lifecycle.
    });

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (this.proc === child) {
        this.onStdoutChunk(chunk);
      }
    });

    // Always drain stderr so a chatty worker can never block on a full OS pipe buffer.
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      if (this.proc === child) {
        this.onStderrChunk(chunk);
      }
    });

    child.on("error", (err: Error) => {
      if (this.proc !== child) {
        return;
      }
      this.proc = null;
      this.resetBuffer();
      this.recordCrash(true);
      this.rejectAll(new Error(`vice serve spawn error: ${err.message}`));
    });

    // Wait for 'close' rather than 'exit' so trailing stderr chunks are flushed into stderrTail.
    child.on("close", (code: number | null, signal: NodeJS.Signals | null) => {
      if (this.proc !== child) {
        return;
      }
      this.proc = null;
      this.resetBuffer();
      const crashed = !this.disposed && (code !== 0 || signal !== null);
      const uptimeMs = Date.now() - this.startedAtMs;
      if (crashed && uptimeMs <= this.stableUptimeMs) {
        this.recordCrash(true);
      } else {
        this.recordCrash(false);
      }
      const lastErr =
        crashed && this.stderrTail.length > 0 ? `: ${this.stderrTail[this.stderrTail.length - 1]}` : "";
      this.rejectAll(
        new Error(
          `vice serve exited unexpectedly (code=${String(code)}, signal=${String(signal)})${lastErr}`,
        ),
      );
    });
  }

  public notify(method: string, params: Record<string, unknown> = {}): boolean {
    if (this.disposed || !this.isRunning()) {
      return false;
    }
    const child = this.proc;
    if (!child || !child.stdin.writable || child.stdin.destroyed) {
      return false;
    }
    try {
      const payload = JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n";
      child.stdin.write(payload, "utf8", () => {
        // Ignore async write errors (e.g. EPIPE) on best-effort notifications.
      });
      return true;
    } catch {
      return false;
    }
  }

  public async request<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs?: number,
  ): Promise<T> {
    if (this.disposed) {
      throw new Error("ViceRpcClient has been disposed");
    }
    if (!this.isRunning()) {
      this.start();
    }
    const child = this.proc;
    if (!child || !child.stdin.writable) {
      throw new Error("vice serve process is not writable");
    }

    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";
    const effectiveTimeout = timeoutMs ?? this.opts.requestTimeoutMs ?? 15_000;

    return new Promise<T>((resolve, reject) => {
      const entry: PendingRequest = {
        resolve: (val) => resolve(val as T),
        reject,
      };
      if (effectiveTimeout > 0) {
        entry.timer = setTimeout(() => {
          this.pending.delete(id);
          this.notify("cancel", { request_id: id });
          reject(new Error(`RPC timeout after ${effectiveTimeout}ms for method '${method}'`));
        }, effectiveTimeout);
      }
      this.pending.set(id, entry);
      try {
        child.stdin.write(payload, "utf8", (err) => {
          if (err) {
            this.pending.delete(id);
            if (entry.timer) {
              clearTimeout(entry.timer);
            }
            reject(err);
          }
        });
      } catch (err) {
        this.pending.delete(id);
        if (entry.timer) {
          clearTimeout(entry.timer);
        }
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  public async shutdown(): Promise<void> {
    this.disposed = true;
    const child = this.proc;
    this.proc = null;
    this.resetBuffer();
    if (!child || child.exitCode !== null || child.pid === undefined) {
      this.rejectAll(new Error("ViceRpcClient shut down"));
      return;
    }
    try {
      const payload =
        JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method: "shutdown", params: {} }) + "\n";
      child.stdin.write(payload, "utf8");
      child.stdin.end();
    } catch {
      // Ignore write errors during shutdown
    }
    await new Promise<void>((resolve) => {
      const killTimer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // ignore
        }
        resolve();
      }, 1500);
      child.once("exit", () => {
        clearTimeout(killTimer);
        resolve();
      });
    });
    this.rejectAll(new Error("ViceRpcClient shut down"));
  }

  private resetBuffer(): void {
    this.buffer = "";
    this.bufferBytes = 0;
  }

  private recordCrash(crashed: boolean): void {
    if (!crashed) {
      this.consecutiveCrashes = 0;
      this.backoffUntilMs = 0;
      return;
    }
    this.consecutiveCrashes += 1;
    const delayMs = computeCrashBackoffMs(
      this.consecutiveCrashes,
      this.backoffBaseMs,
      this.backoffMaxMs,
      this.backoffThreshold,
    );
    this.backoffUntilMs = delayMs > 0 ? Date.now() + delayMs : 0;
  }

  private onStderrChunk(chunk: string): void {
    const tailSlice =
      chunk.length > MAX_STDERR_LINE_CHARS * 2 ? chunk.slice(-MAX_STDERR_LINE_CHARS * 2) : chunk;
    const lines = tailSlice.split(/\r?\n/);
    for (const raw of lines) {
      const trimmed = raw.trim();
      if (!trimmed) {
        continue;
      }
      this.stderrTail.push(
        trimmed.length > MAX_STDERR_LINE_CHARS ? trimmed.slice(-MAX_STDERR_LINE_CHARS) : trimmed,
      );
      if (this.stderrTail.length > MAX_STDERR_TAIL_LINES) {
        this.stderrTail.shift();
      }
    }
    if (this.opts.onStderr) {
      try {
        this.opts.onStderr(chunk);
      } catch {
        // Isolate stderr callback errors from IPC lifecycle.
      }
    }
  }

  private handleRxOverflow(): void {
    const child = this.proc;
    this.proc = null;
    this.resetBuffer();
    this.recordCrash(true);
    if (child) {
      try {
        child.kill();
      } catch {
        // ignore
      }
    }
    this.rejectAll(
      new Error(`vice serve RPC response exceeded ${this.maxRxBufferBytes} byte buffer limit`),
    );
  }

  private onStdoutChunk(chunk: string): void {
    let start = 0;
    while (start < chunk.length) {
      const nlIdx = chunk.indexOf("\n", start);
      if (nlIdx === -1) {
        const tail = chunk.slice(start);
        const tailBytes = Buffer.byteLength(tail, "utf8");
        if (this.bufferBytes + tailBytes > this.maxRxBufferBytes) {
          this.handleRxOverflow();
          return;
        }
        this.buffer += tail;
        this.bufferBytes += tailBytes;
        return;
      }
      const part = chunk.slice(start, nlIdx);
      const partBytes = Buffer.byteLength(part, "utf8");
      if (this.bufferBytes + partBytes > this.maxRxBufferBytes) {
        this.handleRxOverflow();
        return;
      }
      const rawLine = (this.buffer + part).trim();
      this.resetBuffer();
      start = nlIdx + 1;
      if (rawLine.length > 0) {
        this.handleResponseLine(rawLine);
        if (this.proc === null) {
          return;
        }
      }
    }
  }

  private handleResponseLine(rawLine: string): void {
    let msg: { id?: number; result?: unknown; error?: RpcError };
    try {
      msg = JSON.parse(rawLine) as { id?: number; result?: unknown; error?: RpcError };
    } catch {
      return;
    }
    if (typeof msg.id !== "number") {
      return;
    }
    // A valid response from the server resets crash backoff (matches rpc.vim).
    this.consecutiveCrashes = 0;
    this.backoffUntilMs = 0;

    const entry = this.pending.get(msg.id);
    if (!entry) {
      return;
    }
    this.pending.delete(msg.id);
    if (entry.timer) {
      clearTimeout(entry.timer);
    }
    if (msg.error) {
      entry.reject(new Error(`RPC error (${msg.error.code}): ${msg.error.message}`));
    } else {
      entry.resolve(msg.result);
    }
  }

  private rejectAll(err: Error): void {
    for (const [id, entry] of this.pending.entries()) {
      if (entry.timer) {
        clearTimeout(entry.timer);
      }
      this.pending.delete(id);
      entry.reject(err);
    }
  }
}
