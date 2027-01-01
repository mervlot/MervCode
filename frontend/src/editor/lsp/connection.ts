import * as monaco from "monaco-editor";
import { GetLanguageProfile } from "../../../wailsjs/go/main/App";
import { debugLog } from "../../lib/debug";
import { reportFrontend } from "../../lib/logging";
import { EMPTY_CAPABILITIES, ServerCapabilities } from "./capabilities";
import { toMarker } from "./diagnostics";
import { lspLogger } from "./logger";
import type {
  CodeAction,
  CompletionItem,
  ContentChange,
  DocumentSymbol,
  JSONRPCMessage,
  JSONValue,
  LSPDiagnostic,
  LSPLocation,
  LSPRange,
  PublishDiagnosticsParams,
  RawServerCapabilities,
  SemanticTokens,
  TextEdit,
  WorkspaceEdit,
} from "./protocol";
import { TextDocumentSyncKind } from "./protocol";
import { priorityForMethod, type RequestPriority, RequestScheduler } from "./requestScheduler";
import {
  buildLegendMapping,
  CANONICAL_TOKEN_MODIFIERS,
  CANONICAL_TOKEN_TYPES,
  type SemanticLegendMapping,
} from "./semanticTokens";
import { type Transport, WebSocketTransport } from "./transport";
import { toFileUri } from "./uri";

// ============================================================================
// LSPConnection: one per (language, project root) - the orchestrator that
// used to be the entire lspClient.ts. It now delegates to transport.ts
// (wire I/O), requestScheduler.ts (priority/concurrency), capabilities.ts
// (feature negotiation) and logger.ts (Dev Tools visibility), and only
// owns: request/notification bookkeeping, document lifecycle, and crash
// recovery.
// ============================================================================

export type ConnectionStatus = "connecting" | "ready" | "reconnecting" | "disabled" | "closed";

const MAX_RESTARTS = 5;
const DEFAULT_REQUEST_TIMEOUT_MS = 10000;

// JVM-based servers are legitimately much slower to respond than
// gopls/typescript-language-server, especially on early requests while
// they're still importing/indexing the project (Maven/Gradle dependency
// resolution can easily take longer than 10s on its own). Using the
// default timeout for them meant every hover/completion sent during that
// window silently resolved to null - looking exactly like "hover doesn't
// work at all" even though the server would have answered given more time.
const SLOW_SERVER_TIMEOUT_MS = 60000;
const SLOW_SERVER_LANGS = new Set(["java", "kotlin", "rust"]);

function requestTimeoutFor(lang: string): number {
  return SLOW_SERVER_LANGS.has(lang) ? SLOW_SERVER_TIMEOUT_MS : DEFAULT_REQUEST_TIMEOUT_MS;
}

export interface OpenDoc {
  languageId: string;
  model: monaco.editor.ITextModel;
  version: number;
  openedOnServer: boolean;
}

interface PendingEntry {
  complete: (status: "resolved" | "error", value: JSONValue, errorMessage?: string) => void;
}

export interface ConnectionSnapshot {
  key: string;
  lang: string;
  root: string;
  status: ConnectionStatus;
  sessionId: string | null;
  restartCount: number;
  openDocuments: string[];
  capabilities: ServerCapabilities;
}

export interface SemanticTokensResult {
  data: Uint32Array;
  resultId?: string;
}

/** Progress and status notifications surfaced to the editor UI. */
export interface LSPProgressEvent {
  kind: "begin" | "report" | "end" | "message" | "log";
  title?: string | undefined;
  message?: string | undefined;
  percentage?: number | undefined;
}

export class LSPConnection {
  private transport: Transport | null = null;
  private seq = 1;
  private pending = new Map<number, PendingEntry>();
  private inFlightByKey = new Map<string, { cancel: () => void }>();
  private scheduler = new RequestScheduler();
  private openDocs = new Map<string, OpenDoc>();
  private diagnosticsListeners = new Set<
    (uri: string, diagnostics: monaco.editor.IMarkerData[]) => void
  >();
  private progressListeners = new Set<(event: LSPProgressEvent) => void>();
  private restartCount = 0;
  private disposed = false;
  // Backoff retry handle. Stored so dispose()/reconnect() can cancel a retry
  // that has not fired yet - otherwise the timer outlives the connection and
  // still spawns a language server after teardown (docs/AUDIT_SUGGESTIONS.md B1).
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  // The connect() currently in flight, if any. Two concurrent connects would
  // mint two sessions and leave the older transport orphaned (B2).
  private connectInFlight: Promise<void> | undefined;
  private _status: ConnectionStatus = "connecting";
  private _capabilities: ServerCapabilities = EMPTY_CAPABILITIES;
  private readyPromise: Promise<void>;
  private initializationOptions: Record<string, unknown> = {};
  // Server-specific workspace settings (e.g. the Java settings map JDTLS
  // expects under `settings.java`). Kept separate from
  // `initializationOptions` so `workspace/didChangeConfiguration` and
  // `workspace/configuration` can send the exact shape each server expects.
  private workspaceSettings: Record<string, unknown> = {};
  private legendMapping: SemanticLegendMapping = { typeMap: [], modifierMap: [] };

  constructor(
    public readonly lang: string,
    public readonly root: string,
  ) {
    this.readyPromise = this.connect();
    // Prevent unhandled rejection when connect() fails before any waiter attaches.
    // waitUntilReady() still observes the real rejection/success.
    void this.readyPromise.catch(() => undefined);
  }

  get connectionId(): string {
    return `${this.lang}::${this.root}`;
  }

  get status(): ConnectionStatus {
    return this._status;
  }

  get capabilities(): ServerCapabilities {
    return this._capabilities;
  }

  get semanticLegendMapping(): SemanticLegendMapping {
    return this.legendMapping;
  }

  async waitUntilReady(): Promise<void> {
    return this.readyPromise;
  }

  snapshot(): ConnectionSnapshot {
    return {
      key: this.connectionId,
      lang: this.lang,
      root: this.root,
      status: this._status,
      sessionId: this.transport?.sessionId ?? null,
      restartCount: this.restartCount,
      openDocuments: Array.from(this.openDocs.keys()),
      capabilities: this._capabilities,
    };
  }

  /** Resets the crash counter and reconnects - used by the "Restart" action
   * in the LSP Inspector once a connection has auto-disabled itself. */
  reconnect(): void {
    if (this.disposed) return;
    this.clearReconnectTimer();
    this.restartCount = 0;
    this._status = "connecting";
    this.readyPromise = this.connect();
    // waitUntilReady() observes the real rejection; this only stops a failed
    // restart from surfacing as an unhandled rejection.
    void this.readyPromise.catch(() => undefined);
  }

  dispose(): void {
    this.disposed = true;
    this.clearReconnectTimer();
    this._status = "closed";
    this.transport?.close();
    this.pending.forEach((entry) => {
      entry.complete("error", null, "connection disposed");
    });
    this.pending.clear();
  }

  onProgress(fn: (event: LSPProgressEvent) => void): () => void {
    this.progressListeners.add(fn);
    return () => this.progressListeners.delete(fn);
  }

  private emitProgress(event: LSPProgressEvent) {
    this.progressListeners.forEach((fn) => {
      fn(event);
    });
  }

  // ── connection lifecycle ────────────────────────────────────────────

  /** Cancels a pending backoff retry, if any. Safe to call unconditionally. */
  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== undefined) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
  }

  private async connect(): Promise<void> {
    if (this.disposed) return;
    // A connect already running owns the session for this generation; a second
    // one would mint a second language server and orphan the first transport.
    if (this.connectInFlight) return this.connectInFlight;
    this.connectInFlight = this.connectOnce();
    try {
      await this.connectInFlight;
    } finally {
      this.connectInFlight = undefined;
    }
  }

  private async connectOnce(): Promise<void> {
    this._status = this.restartCount === 0 ? "connecting" : "reconnecting";
    lspLogger.lifecycle(this.connectionId, this.lang, this.root, this._status);
    debugLog(`[lsp] (${this.lang}) ${this._status} root=${this.root}`);

    try {
      const transport = await WebSocketTransport.connect(this.lang, this.root);
      if (this.disposed) {
        transport.close();
        return;
      }
      this.transport = transport;
      transport.onMessage((msg) => this.handleMessage(msg));
      transport.onClose((reason) => this.handleDisconnect(reason));

      await this.initialize();
      this._status = "ready";
      this.restartCount = 0;
      lspLogger.lifecycle(this.connectionId, this.lang, this.root, "ready");
      debugLog(`[lsp] (${this.lang}) ready`);

      // Replay documents that were open before a reconnect. Version resets
      // to 1: this is a brand new server process with no memory of the
      // old one, so there's nothing to reconcile against.
      for (const [uri, doc] of this.openDocs) {
        doc.version = 1;
        doc.openedOnServer = false;
        this.sendDidOpen(uri, doc.languageId, doc.model.getValue());
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      lspLogger.lifecycle(
        this.connectionId,
        this.lang,
        this.root,
        "connect-failed",
        "error",
        message,
      );
      console.error(`[lsp] (${this.lang}) connect failed: ${message}`);
      this.handleDisconnect(message);
      throw err;
    }
  }

  private handleDisconnect(reason: string) {
    if (this.disposed || this._status === "disabled") return;

    // Unblock anything still waiting on this generation of the connection.
    this.pending.forEach((entry) => {
      entry.complete("error", null, `connection lost: ${reason}`);
    });
    this.pending.clear();

    if (this.restartCount >= MAX_RESTARTS) {
      this._status = "disabled";
      lspLogger.lifecycle(
        this.connectionId,
        this.lang,
        this.root,
        "disabled",
        "error",
        `Gave up after ${MAX_RESTARTS} crashes (${reason}). Restart manually from the LSP Inspector.`,
      );
      console.error(`[lsp] (${this.lang}) disabled after ${MAX_RESTARTS} crashes: ${reason}`);
      reportFrontend(
        "error",
        "lsp",
        `LSP disabled after ${MAX_RESTARTS} crashes`,
        `${this.lang} @ ${this.root}: ${reason}`,
      );
      return;
    }

    this.restartCount++;
    this._status = "reconnecting";
    const backoffMs = Math.min(30000, 500 * 2 ** this.restartCount);
    lspLogger.lifecycle(
      this.connectionId,
      this.lang,
      this.root,
      "crashed",
      "warn",
      `${reason} - reconnecting in ${backoffMs}ms (attempt ${this.restartCount}/${MAX_RESTARTS})`,
    );
    reportFrontend(
      "warn",
      "lsp",
      `LSP crash, reconnecting (attempt ${this.restartCount}/${MAX_RESTARTS})`,
      `${this.lang} @ ${this.root}: ${reason}`,
    );
    console.warn(
      `[lsp] (${this.lang}) crashed: ${reason} - reconnecting in ${backoffMs}ms (attempt ${this.restartCount}/${MAX_RESTARTS})`,
    );

    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = undefined;
        // The connection may have been disposed (or manually restarted) while
        // the backoff timer was pending. Connecting anyway would mint a fresh
        // language-server session for a connection nobody owns any more.
        if (this.disposed) {
          resolve();
          return;
        }
        this.connect().then(resolve).catch(reject);
      }, backoffMs);
    });
    void this.readyPromise.catch(() => undefined);
  }

  private async initialize() {
    const rootUri = this.root ? toFileUri(this.root) : null;
    const profile = await GetLanguageProfile(this.lang, this.root).catch(() => null);
    this.initializationOptions = (profile?.initializationOptions ?? {}) as Record<string, unknown>;
    this.workspaceSettings = (profile?.settings ?? {}) as Record<string, unknown>;

    debugLog(
      `[lsp] (${this.lang}) initialize start root=${this.root} session=${this.transport?.sessionId ?? "?"}`,
    );
    const result = await this.request("initialize", {
      processId: null,
      rootUri,
      workspaceFolders: rootUri ? [{ uri: rootUri, name: this.root.split(/[\\/]/).pop() }] : null,
      initializationOptions: this.initializationOptions,
      capabilities: clientCapabilities(),
    });

    const capabilities = (result as { capabilities?: RawServerCapabilities } | null)?.capabilities;
    if (!capabilities) {
      // An initialize JSON-RPC error means the server rejected the session (for
      // TypeScript this commonly means no usable tsserver.js). Do not mark the
      // connection ready or send didOpen with empty capabilities; surface the
      // failure and let crash/reconnect handling make it visible in logs.
      throw new Error("LSP initialize failed: server returned no capabilities");
    }

    this._capabilities = new ServerCapabilities(capabilities);
    this.legendMapping = buildLegendMapping(this._capabilities.semanticTokensLegend);
    debugLog(
      `[lsp] (${this.lang}) initialize ok session=${this.transport?.sessionId ?? "?"} caps=${Object.keys((capabilities as Record<string, unknown>) ?? {}).length}`,
    );
    this.notify("initialized", {});

    // JDTLS reads Java preferences from `settings.java`; send the same map it
    // would get from `workspace/configuration` so import/formatting are
    // configured before the user opens any file.
    if (this.lang === "java") {
      this.notify("workspace/didChangeConfiguration", {
        settings: { java: this.workspaceSettings },
      });
    } else if (this.lang === "kotlin") {
      this.notify("workspace/didChangeConfiguration", {
        settings: this.initializationOptions,
      });
    }
  }

  // ── request / notification plumbing ─────────────────────────────────

  private sendRaw(msg: JSONRPCMessage) {
    this.transport?.send(msg);
  }

  private notify(method: string, params?: JSONValue) {
    if (this._status === "disabled") return;
    lspLogger.notification(this.connectionId, this.lang, "outgoing", method, params);
    this.sendRaw({ jsonrpc: "2.0", method, params });
  }

  /** Fire-and-forget-the-cancel-handle variant, for internal callers
   * (initialize, shutdown) that never need to cancel their own request. */
  private request(method: string, params?: JSONValue): Promise<JSONValue> {
    return this.requestCancellable(method, params).promise;
  }

  /**
   * Sends a request through the priority scheduler and returns both its
   * result promise and a `cancel()` handle. If `supersedeKey` is given,
   * any previous still-in-flight request registered under the same key is
   * cancelled first - this is what stops stale hover/completion responses
   * from a previous keystroke overwriting a newer one.
   */
  requestCancellable(
    method: string,
    params?: JSONValue,
    opts: { priority?: RequestPriority; supersedeKey?: string } = {},
  ): { promise: Promise<JSONValue>; cancel: () => void } {
    const priority = opts.priority ?? priorityForMethod(method);
    const logKey = lspLogger.beginRequest(this.connectionId, this.lang, method, params, priority);

    if (this._status === "disabled") {
      lspLogger.endRequest(logKey, "error", null, "connection disabled after repeated crashes");
      return { promise: Promise.resolve(null), cancel: () => {} };
    }

    // `initialize` is what *makes* the connection ready, so it (and the
    // shutdown pair) must bypass the readiness gate. Everything else waits.
    const bypassReadinessGate =
      method === "initialize" || method === "shutdown" || method === "exit";

    let settled = false;
    let scheduled = false;
    let id = -1;
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    let resolveOuter!: (value: JSONValue) => void;
    let resolveTask: ((value: JSONValue) => void) | undefined;
    let cancelQueued: (() => boolean) | undefined;

    const promise = new Promise<JSONValue>((resolve) => {
      resolveOuter = resolve;
    });

    // Single settlement path for resolved/error/cancelled/timed-out. Every
    // terminal transition (server response, JSON-RPC error, local cancel,
    // timeout, disconnect, dispose) funnels through here so the caller's
    // promise settles exactly once, the timeout is cleared, the pending id is
    // removed and the scheduler slot is always released.
    const finish = (
      status: "resolved" | "error" | "cancelled" | "timed-out",
      value: JSONValue,
      errorMessage?: string,
    ) => {
      if (settled) return false;
      settled = true;
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
        timeoutHandle = undefined;
      }
      if (id >= 0) this.pending.delete(id);
      if (opts.supersedeKey) {
        const current = this.inFlightByKey.get(opts.supersedeKey);
        if (current && current.cancel === cancel) this.inFlightByKey.delete(opts.supersedeKey);
      }
      lspLogger.endRequest(logKey, status, value, errorMessage);
      resolveOuter(value);
      resolveTask?.(value);
      return true;
    };

    const dispatch = () => {
      if (settled) return;
      id = this.seq++;
      this.pending.set(id, {
        complete: (status, value, errorMessage) => {
          finish(status, value, errorMessage);
        },
      });
      this.sendRaw({ jsonrpc: "2.0", id, method, params });
      timeoutHandle = setTimeout(() => {
        // Settle locally, then tell the server to stop. A late response for
        // this id arrives after the pending entry was removed and is ignored.
        this.sendRaw({ jsonrpc: "2.0", method: "$/cancelRequest", params: { id } });
        finish("timed-out", null, `no response within ${requestTimeoutFor(this.lang) / 1000}s`);
      }, requestTimeoutFor(this.lang));
    };

    const schedule = () => {
      if (settled) return;
      const scheduledRequest = this.scheduler.schedule<JSONValue>(priority, () => {
        return new Promise<JSONValue>((resolveScheduled) => {
          if (settled) {
            resolveScheduled(null);
            return;
          }
          resolveTask = resolveScheduled;
          dispatch();
        });
      });
      scheduled = true;
      cancelQueued = scheduledRequest.cancelQueued;
      // The scheduler result never settles for a task that was cancelled while
      // queued, so it is not the public promise; attach a handler so a
      // rejection can never surface as unhandled.
      void scheduledRequest.result.catch(() => undefined);
    };

    const cancel = () => {
      if (settled) return;
      if (!scheduled) {
        // Still waiting on readiness: settle now and never send the request,
        // even if the connection becomes ready afterwards.
        finish("cancelled", null, "cancelled before request was sent");
        return;
      }
      if (id < 0) {
        // Queued behind other requests and not yet transmitted.
        if (cancelQueued?.()) {
          finish("cancelled", null, "cancelled while queued");
        }
        return;
      }
      // In flight: ask the server to cancel, then settle immediately so a
      // superseded hover/completion call never hangs waiting for its response.
      this.sendRaw({ jsonrpc: "2.0", method: "$/cancelRequest", params: { id } });
      finish("cancelled", null, "cancelled");
    };

    if (opts.supersedeKey) {
      this.inFlightByKey.get(opts.supersedeKey)?.cancel();
      this.inFlightByKey.set(opts.supersedeKey, { cancel });
    }

    if (bypassReadinessGate || this._status === "ready") {
      schedule();
    } else {
      // Wait for the connection to become ready, then send. Cancelling before
      // that point settles the caller's promise and guarantees the request is
      // never transmitted - no recursive request chain is created.
      this.waitUntilReady()
        .then(() => {
          if (settled) return;
          if (this._status !== "ready") {
            finish("error", null, `connection not ready (${this._status})`);
            return;
          }
          schedule();
        })
        .catch((err) => {
          const message = err instanceof Error ? err.message : String(err);
          finish("error", null, `connection unavailable: ${message}`);
        });
    }

    return { promise, cancel };
  }

  private handleMessage(msg: JSONRPCMessage) {
    if (msg.id !== undefined && msg.method) {
      this.handleServerRequest(msg);
      return;
    }

    if (msg.id !== undefined) {
      const entry = this.pending.get(msg.id);
      if (entry) {
        this.pending.delete(msg.id);
        if (msg.error) {
          const message = `${msg.error.code}: ${msg.error.message}`;
          console.warn(`[lsp] (${this.lang}) request #${msg.id} failed from server: ${message}`);
          entry.complete("error", null, message);
        } else {
          entry.complete("resolved", msg.result ?? null);
        }
      } else {
        // This usually means the request timed out/cancelled locally and the
        // server answered later. LSP cancellation responses (-32800) are normal
        // during hover/completion churn, so keep those at debug level; anything
        // else remains a warning because it may indicate a protocol mismatch.
        const log = msg.error?.code === -32800 ? console.debug : console.warn;
        log(`[lsp] (${this.lang}) received response for unknown/stale request #${msg.id}`, msg);
      }
      return;
    }

    if (!msg.method) return;
    lspLogger.notification(this.connectionId, this.lang, "incoming", msg.method, msg.params);

    switch (msg.method) {
      case "textDocument/publishDiagnostics": {
        const params = msg.params as PublishDiagnosticsParams;
        const markers = params.diagnostics.map(toMarker);
        this.diagnosticsListeners.forEach((fn) => {
          fn(params.uri, markers);
        });
        break;
      }
      case "window/showMessage": {
        const params = msg.params as { type?: number; message?: string };
        if (params?.message) {
          this.emitProgress({ kind: "message", message: params.message });
          debugLog(`[lsp] (${this.lang}) message: ${params.message}`);
        }
        break;
      }
      case "window/logMessage": {
        const params = msg.params as { type?: number; message?: string };
        if (params?.message) {
          debugLog(`[lsp] (${this.lang}) log: ${params.message}`);
        }
        break;
      }
      case "$/progress": {
        const params = msg.params as {
          token?: string | number;
          value?: { kind?: string; title?: string; message?: string; percentage?: number };
        };
        const value = params?.value;
        if (value?.kind === "begin") {
          this.emitProgress({
            kind: "begin",
            title: value.title,
            message: value.message,
            percentage: value.percentage,
          });
        } else if (value?.kind === "report") {
          this.emitProgress({
            kind: "report",
            message: value.message,
            percentage: value.percentage,
          });
        } else if (value?.kind === "end") {
          this.emitProgress({ kind: "end", message: value.message });
        }
        break;
      }
      default:
        break;
    }
  }

  private handleServerRequest(msg: JSONRPCMessage) {
    let result: JSONValue = null;

    switch (msg.method) {
      case "workspace/configuration": {
        const params = msg.params as { items?: Array<{ section?: string }> };
        result = (params?.items ?? []).map((item) => this.configurationForSection(item?.section));
        break;
      }
      case "workspace/workspaceFolders": {
        result = this.root
          ? [{ uri: toFileUri(this.root), name: this.root.split(/[\\/]/).pop() }]
          : null;
        break;
      }
      case "workspace/applyEdit": {
        const params = msg.params as { edit?: WorkspaceEdit };
        result = this.applyWorkspaceEdit(params?.edit).then((applied) => ({
          applied,
        }));
        break;
      }
      case "window/workDoneProgress/create":
      case "client/registerCapability":
      case "client/unregisterCapability":
        result = null;
        break;
      case "window/showMessageRequest":
        result = null;
        break;
      case "window/showDocument":
        result = { success: false };
        break;
      case "workspace/codeLens/refresh":
      case "workspace/inlayHint/refresh":
      case "workspace/inlineValue/refresh":
      case "workspace/semanticTokens/refresh":
        result = null;
        break;
      default:
        break;
    }

    lspLogger.notification(
      this.connectionId,
      this.lang,
      "incoming",
      msg.method ?? "(request)",
      msg.params,
    );
    Promise.resolve(result)
      .then((resolved) => {
        this.sendRaw({ jsonrpc: "2.0", id: msg.id, result: resolved } as JSONRPCMessage);
      })
      .catch((err) => {
        this.sendRaw({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32603, message: String(err) },
        } as JSONRPCMessage);
      });
  }

  /** Resolves a `workspace/configuration` item from the server-specific
   * workspace settings. JDTLS asks for sections like "java" and
   * "java.import.gradle", so the Java settings map supplied by the backend is
   * the single source of truth for both `workspace/configuration` and
   * `workspace/didChangeConfiguration`. */
  private configurationForSection(section: string | undefined): unknown {
    if (!section) return {};

    if (this.lang === "java" && (section === "java" || section.startsWith("java."))) {
      const parts = section.split(".");
      if (parts[0] === "java") parts.shift();
      let value: unknown = this.workspaceSettings;
      for (const part of parts) {
        if (value && typeof value === "object" && part in (value as Record<string, unknown>)) {
          value = (value as Record<string, unknown>)[part];
        } else {
          return {};
        }
      }
      return value ?? {};
    }

    // Fall back to the initializationOptions shape for servers that ask for
    // their own top-level section.
    const parts = section.split(".");
    let value: unknown = this.initializationOptions;
    for (const part of parts) {
      if (value && typeof value === "object" && part in (value as Record<string, unknown>)) {
        value = (value as Record<string, unknown>)[part];
      } else {
        return {};
      }
    }
    return value ?? {};
  }

  /** Applies a server-initiated WorkspaceEdit to open Monaco models. Edits
   * for files that are not open are skipped (reported, not silently lost):
   * they will be reflected the next time the file is opened from disk. */
  private async applyWorkspaceEdit(edit: WorkspaceEdit | undefined): Promise<boolean> {
    if (!edit) return false;
    const byUri = new Map<string, TextEdit[]>();

    if (edit.changes) {
      for (const [uri, edits] of Object.entries(edit.changes)) {
        byUri.set(uri, [...(byUri.get(uri) ?? []), ...edits]);
      }
    }
    for (const change of edit.documentChanges ?? []) {
      const textDocumentChange = change as {
        textDocument?: { uri?: string; version?: number | null };
        edits?: TextEdit[];
      };
      if (textDocumentChange.textDocument?.uri && Array.isArray(textDocumentChange.edits)) {
        const uri = textDocumentChange.textDocument.uri;
        byUri.set(uri, [...(byUri.get(uri) ?? []), ...textDocumentChange.edits]);
      }
    }

    let appliedAny = false;
    for (const [uri, edits] of byUri) {
      const model = monaco.editor.getModel(monaco.Uri.parse(uri));
      if (!model) {
        console.warn(`[lsp] (${this.lang}) skipping edits for unopened document ${uri}`);
        continue;
      }
      const operations = edits.map((edit) => ({
        range: toMonacoRange(edit.range),
        text: edit.newText,
        forceMoveMarkers: true,
      }));
      model.pushEditOperations([], operations, () => null);
      appliedAny = true;
    }
    return appliedAny;
  }

  // ── document lifecycle ──────────────────────────────────────────────

  openDocument(uri: string, languageId: string, model: monaco.editor.ITextModel) {
    if (this.openDocs.has(uri)) return;
    this.openDocs.set(uri, { languageId, model, version: 1, openedOnServer: false });
    if (this._status === "ready") {
      this.sendDidOpen(uri, languageId, model.getValue());
    } else {
      debugLog(`[lsp] (${this.lang}) queued didOpen until ready uri=${uri}`);
    }
  }

  private sendDidOpen(uri: string, languageId: string, text: string) {
    const doc = this.openDocs.get(uri);
    if (!doc || doc.openedOnServer) return;
    this.notify("textDocument/didOpen", {
      textDocument: { uri, languageId, version: doc.version, text },
    });
    doc.openedOnServer = true;
    debugLog(`[lsp] (${this.lang}) didOpen sent uri=${uri} version=${doc.version}`);
  }

  changeDocument(uri: string, changes: ContentChange[]) {
    const doc = this.openDocs.get(uri);
    if (!doc) return;

    // TextDocumentSyncKind.None means this server does not accept content
    // changes at all; never send an empty didChange.
    if (this._capabilities.syncKind === TextDocumentSyncKind.None) return;
    if (changes.length === 0) return;

    if (!doc.openedOnServer) {
      // Edits made before the server saw the document are folded into the
      // eventual didOpen, which sends the model's current text. If the
      // connection is ready the didOpen was already queued, but catch up here
      // so an edit racing the queue is never lost.
      if (this._status === "ready") {
        this.sendDidOpen(uri, doc.languageId, doc.model.getValue());
      }
      return;
    }
    if (this._status !== "ready") {
      // On reconnect the server receives a fresh didOpen with the current
      // model text, so there is nothing to replay as an edit here.
      return;
    }

    doc.version += 1;
    this.notify("textDocument/didChange", {
      textDocument: { uri, version: doc.version },
      contentChanges: changes,
    });
  }

  saveDocument(uri: string) {
    const doc = this.openDocs.get(uri);
    if (!doc?.openedOnServer || this._status !== "ready") return;
    this.notify("textDocument/didSave", { textDocument: { uri } });
  }

  closeDocument(uri: string) {
    const doc = this.openDocs.get(uri);
    if (!doc) return;
    this.openDocs.delete(uri);
    if (!doc.openedOnServer || this._status !== "ready") return;
    this.notify("textDocument/didClose", { textDocument: { uri } });
  }

  onDiagnostics(fn: (uri: string, diagnostics: monaco.editor.IMarkerData[]) => void): () => void {
    this.diagnosticsListeners.add(fn);
    return () => this.diagnosticsListeners.delete(fn);
  }

  // ── feature requests (Monaco-flavored positions in, LSP positions out) ─

  hoverRequest(uri: string, position: monaco.Position) {
    return this.requestCancellable(
      "textDocument/hover",
      { textDocument: { uri }, position: toLspPosition(position) },
      { supersedeKey: `hover:${uri}` },
    );
  }

  completionRequest(uri: string, position: monaco.Position, trigger?: string) {
    return this.requestCancellable(
      "textDocument/completion",
      {
        textDocument: { uri },
        position: toLspPosition(position),
        context: trigger ? { triggerKind: 2, triggerCharacter: trigger } : { triggerKind: 1 },
      },
      { supersedeKey: `completion:${uri}` },
    );
  }

  completionResolveRequest(item: CompletionItem) {
    return this.requestCancellable("completionItem/resolve", item as JSONValue);
  }

  definitionRequest(uri: string, position: monaco.Position) {
    return this.requestPosition("textDocument/definition", uri, position);
  }

  declarationRequest(uri: string, position: monaco.Position) {
    return this.requestPosition("textDocument/declaration", uri, position);
  }

  typeDefinitionRequest(uri: string, position: monaco.Position) {
    return this.requestPosition("textDocument/typeDefinition", uri, position);
  }

  implementationRequest(uri: string, position: monaco.Position) {
    return this.requestPosition("textDocument/implementation", uri, position);
  }

  referencesRequest(uri: string, position: monaco.Position) {
    return this.requestCancellable("textDocument/references", {
      textDocument: { uri },
      position: toLspPosition(position),
      context: { includeDeclaration: true },
    });
  }

  documentHighlightRequest(uri: string, position: monaco.Position) {
    return this.requestPosition("textDocument/documentHighlight", uri, position);
  }

  signatureHelpRequest(uri: string, position: monaco.Position) {
    return this.requestPosition("textDocument/signatureHelp", uri, position);
  }

  documentSymbolRequest(uri: string) {
    return this.requestCancellable("textDocument/documentSymbol", {
      textDocument: { uri },
    });
  }

  workspaceSymbolRequest(query: string) {
    return this.requestCancellable("workspace/symbol", { query });
  }

  codeActionRequest(uri: string, range: monaco.IRange, diagnostics: LSPDiagnostic[]) {
    return this.requestCancellable("textDocument/codeAction", {
      textDocument: { uri },
      range: toLspRange(range),
      context: { diagnostics, only: undefined },
    });
  }

  resolveCodeAction(action: CodeAction) {
    return this.requestCancellable("codeAction/resolve", action as JSONValue);
  }

  formattingRequest(uri: string, options: monaco.languages.FormattingOptions) {
    return this.requestCancellable("textDocument/formatting", {
      textDocument: { uri },
      options: { tabSize: options.tabSize, insertSpaces: options.insertSpaces },
    });
  }

  rangeFormattingRequest(
    uri: string,
    range: monaco.IRange,
    options: monaco.languages.FormattingOptions,
  ) {
    return this.requestCancellable("textDocument/rangeFormatting", {
      textDocument: { uri },
      range: toLspRange(range),
      options: { tabSize: options.tabSize, insertSpaces: options.insertSpaces },
    });
  }

  prepareRenameRequest(uri: string, position: monaco.Position) {
    return this.requestPosition("textDocument/prepareRename", uri, position);
  }

  renameRequest(uri: string, position: monaco.Position, newName: string) {
    return this.requestCancellable("textDocument/rename", {
      textDocument: { uri },
      position: toLspPosition(position),
      newName,
    });
  }

  foldingRangeRequest(uri: string) {
    return this.requestCancellable("textDocument/foldingRange", {
      textDocument: { uri },
    });
  }

  semanticTokensRequest(uri: string) {
    return this.requestCancellable("textDocument/semanticTokens/full", {
      textDocument: { uri },
    });
  }

  inlayHintsRequest(uri: string, range: monaco.Range) {
    return this.requestCancellable("textDocument/inlayHint", {
      textDocument: { uri },
      range: toLspRange(range),
    });
  }

  executeCommandRequest(command: string, args?: unknown[]) {
    return this.requestCancellable("workspace/executeCommand", { command, arguments: args });
  }

  private requestPosition(method: string, uri: string, position: monaco.Position) {
    return this.requestCancellable(method, {
      textDocument: { uri },
      position: toLspPosition(position),
    });
  }
}

function toLspPosition(position: monaco.Position) {
  return { line: position.lineNumber - 1, character: position.column - 1 };
}

export function toMonacoRange(r: LSPRange): monaco.IRange {
  return {
    startLineNumber: r.start.line + 1,
    startColumn: r.start.character + 1,
    endLineNumber: r.end.line + 1,
    endColumn: r.end.character + 1,
  };
}

function toLspRange(r: monaco.IRange): LSPRange {
  return {
    start: { line: r.startLineNumber - 1, character: r.startColumn - 1 },
    end: { line: r.endLineNumber - 1, character: r.endColumn - 1 },
  };
}

/** Client capabilities advertised during initialize. These are the LSP
 * features MervCode's providers actually implement - do not advertise a
 * feature here before there is UI for it. */
function clientCapabilities() {
  const symbolKinds = [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26,
  ];
  return {
    workspace: {
      workspaceFolders: true,
      configuration: true,
      didChangeConfiguration: { dynamicRegistration: false },
      didChangeWatchedFiles: { dynamicRegistration: false },
      applyEdit: true,
      workspaceEdit: {
        documentChanges: true,
        resourceOperations: ["create", "rename", "delete"],
        failureHandling: "abort",
      },
      symbol: { symbolKind: { valueSet: symbolKinds } },
      executeCommand: { dynamicRegistration: false },
      semanticTokens: { refreshSupport: false },
      inlayHint: { refreshSupport: false },
    },
    textDocument: {
      synchronization: {
        dynamicRegistration: false,
        willSave: false,
        didSave: true,
        willSaveWaitUntil: false,
      },
      hover: { contentFormat: ["markdown", "plaintext"] },
      completion: {
        contextSupport: true,
        completionItem: {
          snippetSupport: true,
          commitCharactersSupport: true,
          documentationFormat: ["markdown", "plaintext"],
          deprecatedSupport: true,
          preselectSupport: true,
          insertReplaceSupport: false,
          resolveSupport: {
            properties: ["documentation", "detail", "additionalTextEdits"],
          },
          labelDetailsSupport: false,
        },
        completionItemKind: {
          valueSet: Array.from({ length: 25 }, (_, i) => i + 1),
        },
      },
      signatureHelp: {
        contextSupport: true,
        signatureInformation: {
          documentationFormat: ["markdown", "plaintext"],
          parameterInformation: { labelOffsetSupport: true },
          activeParameterSupport: true,
        },
      },
      declaration: { linkSupport: true },
      definition: { linkSupport: true },
      typeDefinition: { linkSupport: true },
      implementation: { linkSupport: true },
      references: {},
      documentHighlight: { dynamicRegistration: false },
      documentSymbol: {
        dynamicRegistration: false,
        hierarchicalDocumentSymbolSupport: true,
        symbolKind: { valueSet: symbolKinds },
        labelSupport: true,
      },
      codeAction: {
        dynamicRegistration: false,
        codeActionLiteralSupport: {
          codeActionKind: {
            valueSet: [
              "",
              "quickfix",
              "refactor",
              "refactor.extract",
              "refactor.inline",
              "refactor.rewrite",
              "source",
              "source.organizeImports",
              "source.fixAll",
            ],
          },
        },
        dataSupport: true,
        resolveSupport: { properties: ["edit"] },
        isPreferredSupport: true,
        disabledSupport: true,
        honorsChangeAnnotations: false,
      },
      formatting: { dynamicRegistration: false },
      rangeFormatting: { dynamicRegistration: false },
      rename: {
        dynamicRegistration: false,
        prepareSupport: true,
        honorsChangeAnnotations: false,
      },
      foldingRange: { dynamicRegistration: false, lineFoldingOnly: true },
      publishDiagnostics: {
        relatedInformation: true,
        versionSupport: true,
        tagSupport: { valueSet: [1, 2] },
      },
      semanticTokens: {
        dynamicRegistration: false,
        requests: { range: false, full: { delta: false } },
        tokenTypes: [...CANONICAL_TOKEN_TYPES],
        tokenModifiers: [...CANONICAL_TOKEN_MODIFIERS],
        formats: ["relative"],
        overlappingTokenSupport: false,
        multilineTokenSupport: false,
      },
      inlayHint: { dynamicRegistration: false },
    },
    window: {
      workDoneProgress: true,
      showMessage: { messageActionItem: { additionalPropertiesSupport: false } },
      showDocument: { support: false },
    },
    general: {
      positionEncodings: ["utf-16"],
    },
  };
}

export type { CodeAction, DocumentSymbol, LSPLocation, SemanticTokens };
