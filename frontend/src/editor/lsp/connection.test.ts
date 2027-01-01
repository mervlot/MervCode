import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The connection talks to the backend through Wails bindings and to a
// language server through a WebSocket. Both are mocked here so the lifecycle
// rules (docs/AUDIT_SUGGESTIONS.md B1/B2) can be asserted without spawning
// anything.
const bindings = vi.hoisted(() => ({
  createSession: vi.fn(
    async (_lang: string, _root: string) => "ws://127.0.0.1:9/lsp?token=test-token",
  ),
  getProfile: vi.fn(async () => null),
}));

vi.mock("../../../wailsjs/go/main/App", () => ({
  CreateLSPSession: bindings.createSession,
  GetLanguageProfile: bindings.getProfile,
}));

/** A WebSocket that refuses the handshake on the next tick, like a dead port. */
class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  readyState = FakeWebSocket.CONNECTING;
  closed = false;

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
    setTimeout(() => this.refuse(), 0);
  }

  private refuse() {
    if (this.closed) return;
    this.closed = true;
    this.readyState = FakeWebSocket.CLOSED;
    this.onerror?.();
    this.onclose?.({ code: 1006, reason: "connection refused" });
  }

  send(): void {}
  close(): void {
    this.closed = true;
    this.readyState = FakeWebSocket.CLOSED;
  }
}

async function flushMicrotasks(times = 6) {
  for (let i = 0; i < times; i += 1) await Promise.resolve();
}

async function failFirstHandshake() {
  // The fake socket refuses on a 0 ms timer; the connection then schedules its
  // first backoff retry (500 * 2^1 = 1000 ms).
  await vi.advanceTimersByTimeAsync(1);
  await flushMicrotasks();
}

describe("LSPConnection lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    bindings.createSession.mockClear();
    FakeWebSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeWebSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("spawns exactly one language server for the initial connect", async () => {
    const { LSPConnection } = await import("./connection");
    const connection = new LSPConnection("go", "/tmp/project");
    await failFirstHandshake();
    expect(bindings.createSession).toHaveBeenCalledTimes(1);
    connection.dispose();
  });

  it("does not spawn another server when disposed during backoff", async () => {
    // The bug: the backoff timer was never stored, so dispose() left it armed
    // and it called connect() -> CreateLSPSession() -> a real language server
    // process, for a connection nobody owned any more.
    const { LSPConnection } = await import("./connection");
    const connection = new LSPConnection("go", "/tmp/project");
    await failFirstHandshake();
    expect(bindings.createSession).toHaveBeenCalledTimes(1);

    connection.dispose();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(bindings.createSession).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances.length).toBe(1);
  });

  it("does not open a second session when reconnect() runs mid-flight", async () => {
    const { LSPConnection } = await import("./connection");
    const connection = new LSPConnection("go", "/tmp/project");
    // Reconnecting while the first connect is still in flight must reuse it:
    // a second transport would orphan the first session's language server.
    connection.reconnect();
    connection.reconnect();
    await flushMicrotasks();
    expect(bindings.createSession).toHaveBeenCalledTimes(1);
    connection.dispose();
  });

  it("cancels a pending backoff when reconnect() runs", async () => {
    const { LSPConnection } = await import("./connection");
    const connection = new LSPConnection("go", "/tmp/project");
    await failFirstHandshake();
    expect(bindings.createSession).toHaveBeenCalledTimes(1);

    connection.reconnect();
    connection.dispose();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(bindings.createSession).toHaveBeenCalledTimes(2);
  });
});
