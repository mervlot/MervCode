import type * as monaco from "monaco-editor";
import { debugLog } from "../../lib/debug";
import type { LSPConnection } from "./connection";
import { type ContentChange, TextDocumentSyncKind } from "./protocol";

// ============================================================================
// Bridges Monaco's own change-tracking to LSP's `didChange` notifications.
//
// Monaco already computes exact edit ranges for every keystroke via
// `onDidChangeModelContent` - `event.changes` gives ranges ordered so they
// can be applied sequentially without adjusting for earlier edits in the
// same batch, which is exactly what LSP's incremental
// `TextDocumentContentChangeEvent[]` expects. So incremental sync here is
// just a coordinate-space conversion (Monaco is 1-based, LSP is 0-based),
// not a diffing algorithm.
//
// Falls back to whole-document sync automatically for servers that only
// declared `TextDocumentSyncKind.Full` (or omitted it) during capability
// negotiation.
// ============================================================================

export function wireDocumentSync(
  connection: LSPConnection,
  model: monaco.editor.ITextModel,
  uri: string,
  languageId: string,
): () => void {
  debugLog(
    `[lsp-sync] didOpen queued uri=${uri} documentLanguage=${languageId} connection=${connection.connectionId}`,
  );
  connection.openDocument(uri, languageId, model);

  const subscription = model.onDidChangeContent((event) => {
    const changes = toContentChanges(connection, model, event);
    debugLog(
      `[lsp-sync] didChange queued uri=${uri} version+1 changes=${changes.length} syncKind=${connection.capabilities.syncKind}`,
    );
    connection.changeDocument(uri, changes);
  });

  return () => {
    debugLog(`[lsp-sync] sync disposed uri=${uri} connection=${connection.connectionId}`);
    subscription.dispose();
  };
}

function toContentChanges(
  connection: LSPConnection,
  model: monaco.editor.ITextModel,
  event: monaco.editor.IModelContentChangedEvent,
): ContentChange[] {
  const syncKind = connection.capabilities.syncKind;

  // None: the server does not accept content changes. Returning no changes
  // also stops an empty `contentChanges` array from ever being sent.
  if (syncKind === TextDocumentSyncKind.None) {
    return [];
  }

  if (syncKind === TextDocumentSyncKind.Full) {
    return [{ text: model.getValue() }];
  }

  // Incremental: Monaco orders `event.changes` from the end of the document to
  // the beginning so applying them in order is safe - exactly the order LSP
  // applies `contentChanges`. Each range is still in the pre-event coordinate
  // space, so this is a coordinate conversion, not a diff.
  return event.changes.map((change) => ({
    range: {
      start: {
        line: change.range.startLineNumber - 1,
        character: change.range.startColumn - 1,
      },
      end: {
        line: change.range.endLineNumber - 1,
        character: change.range.endColumn - 1,
      },
    },
    rangeLength: change.rangeLength,
    text: change.text,
  }));
}
