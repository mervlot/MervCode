# LSP Performance

No benchmark numbers are recorded here: the repository has no LSP benchmark
harness, and none were measured during the audit. The properties below are
verified from source; targets are stated as engineering goals, not results.

## Measured characteristics (from source)

| Property | Value | Source |
| --- | --- | --- |
| Max concurrent requests (frontend scheduler) | 6 | `frontend/src/editor/lsp/requestScheduler.ts` |
| Request priority tiers | interactive / navigation / bulk | `priorityForMethod` in `requestScheduler.ts` |
| Idle connection dispose timeout | 120 s (no open documents) | `IDLE_DISPOSE_MS` in `connectionRegistry.ts` |
| Max JSON-RPC frame size | 32 MiB | `lspMaxMessageSize` in `lsp_bridge.go` |
| Log truncation | document `text` preview 300 chars; payload/result summary 2000 bytes | `logJSONRPC` / `summarizeJSONRPCPayload` in `lsp_bridge.go` |
| Connection cache key | `(lang, root)` | `connectionRegistry.ts` |
| Document sync | incremental when the server advertises `Incremental`; whole-document otherwise | `documentSync.ts` |

## Engineering targets

- Warm server reuse: no additional process startup for repeated opens in the
  same `(lang, root)`; one connection per key (already enforced by the
  connection registry).
- Workspace initialization: no repeated initialization when the root and
  language are unchanged.
- Request handling: asynchronous and non-blocking to the UI (requests go
  through the connection's scheduler with a max of 6 concurrent requests).
- Document changes: debounced/batched incremental updates via
  `ContentChange` when the server supports it.
- Stale responses: superseded via `supersedeKey` cancellation
  (`hover:<uri>`, `completion:<uri>`).
- Memory: idle connections are disposed after 120 s; log ring buffer is
  capped at 1000 entries.
- Goroutines: server process exit, transport close, and stderr drain are
  bounded by context cancellation.

## Known gaps

- There is no benchmark suite; latency (p50/p95) for initialization,
  completion, hover, and diagnostics is unmeasured.
- No cancellation timeouts beyond the per-request default (10 s; 60 s for
  java/kotlin per the connection code).
