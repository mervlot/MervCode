import * as monaco from "monaco-editor";
import type { LSPConnection } from "./connection";
import { getConnectionByKey } from "./connectionRegistry";
import type {
  CodeAction,
  CompletionItem,
  DocumentHighlight,
  DocumentSymbol,
  InlayHint,
  LSPDiagnostic,
  LSPLocation,
  LSPRange,
  SignatureHelp,
  SymbolInformation,
  TextEdit,
  WorkspaceEdit,
} from "./protocol";
import {
  monacoSemanticLegend,
  toMonacoSemanticTokens,
} from "./semanticTokens";

// ============================================================================
// Registers Monaco providers for a language. Providers are registered once
// per Monaco languageId, ever - Monaco's provider APIs are global per
// languageId, so registering more than once would just stack duplicate
// providers.
//
// TypeScript/TSX/JavaScript/JSX all share connections keyed by (server,
// root) - multiple different (root) connections can exist for the same
// languageId at once (different projects/workspaces open in the same
// session), and which one a given open file belongs to can change over
// time. So instead of a provider closing over one fixed LSPConnection
// captured at registration time, every provider call looks up the RIGHT
// connection for the specific model it's being asked about, via a
// per-document-URI registry that openLSPDocument (index.ts) keeps current.
// This also means restarting/reconnecting a session's connection object
// (crash recovery) doesn't leave providers pointing at a stale, dead one -
// they just always ask "what does this URI belong to right now".
//
// Cancellation: Monaco hands every provider a CancellationToken. It's wired
// straight to the underlying request's cancel() so moving the cursor away
// mid-hover (or typing past a completion trigger) sends `$/cancelRequest`
// and drops the response instead of letting stale results race the UI.
//
// Formatting is deliberately NOT registered here: full-document formatting
// is owned by the language modules (editor/monaco/apply.ts), which run the
// project's configured formatter (google-java-format, ktfmt, gofmt,
// Prettier). Registering an LSP formatting provider too would make Monaco's
// "first provider wins" behaviour nondeterministic. Range formatting has no
// such owner, so it is registered here.
// ============================================================================

const connectionsByUri = new Map<string, LSPConnection>();

/** Associates uri with the connection that currently owns it. Called once
 * openLSPDocument has resolved which project (and therefore which
 * connection) the file belongs to. */
export function setDocumentConnection(
  uri: string,
  connection: LSPConnection,
): void {
  connectionsByUri.set(uri, connection);
}

/** Removes uri's connection association (file closed). */
export function clearDocumentConnection(uri: string): void {
  connectionsByUri.delete(uri);
}

function connectionFor(
  model: monaco.editor.ITextModel | undefined,
): LSPConnection | undefined {
  if (!model) return undefined;
  return connectionsByUri.get(model.uri.toString());
}

const registeredLanguages = new Set<string>();

// A single command handler used for every server-side `workspace/executeCommand`
// exposed through a code action. The real command id + arguments travel in the
// command's arguments, together with the connection key so the handler can
// find the right session without capturing a possibly-stale connection.
const EXECUTE_COMMAND_ID = "mervcode.lsp.executeCommand";
let executeCommandRegistered = false;

function ensureExecuteCommandRegistered(): void {
  if (executeCommandRegistered) return;
  executeCommandRegistered = true;
  monaco.editor.registerCommand(
    EXECUTE_COMMAND_ID,
    (_accessor, connectionKey?: unknown, command?: unknown, args?: unknown) => {
      if (typeof connectionKey !== "string" || typeof command !== "string") return;
      const connection = getConnectionByKey(connectionKey);
      if (!connection) return;
      const commandArgs = Array.isArray(args) ? (args as unknown[]) : [];
      void connection.executeCommandRequest(command, commandArgs).promise;
    },
  );
}

export function registerProviders(languageId: string): void {
  if (registeredLanguages.has(languageId)) return;
  registeredLanguages.add(languageId);
  ensureExecuteCommandRegistered();

  registerCoreProviders(languageId);
  registerNavigationProviders(languageId);
  registerEditingProviders(languageId);
  registerPresentationProviders(languageId);
}

// ── core: hover, completion, signature help ──────────────────────────────

function registerCoreProviders(languageId: string): void {
  monaco.languages.registerHoverProvider(languageId, {
    async provideHover(model, position, token) {
      const connection = connectionFor(model);
      if (!connection) return null;
      await connection.waitUntilReady();
      if (!connection.capabilities.hover) return null;

      const { promise, cancel } = connection.hoverRequest(
        model.uri.toString(),
        position,
      );
      token.onCancellationRequested(cancel);
      const result = await promise;
      if (token.isCancellationRequested || !result) return null;

      const contents = extractHoverContents(
        (result as { contents: unknown }).contents,
      );
      if (!contents.length) return null;

      const hoverRange = (result as { range?: LSPRange }).range;
      // Monaco's Hover type is exactOptionalPropertyTypes-strict, so the
      // `range` key is only included when there actually is one.
      return hoverRange
        ? { contents, range: toRange(hoverRange) }
        : { contents };
    },
  });

  monaco.languages.registerCompletionItemProvider(languageId, {
    triggerCharacters: [".", '"', "'", "/", "@", "<", ":", "("],
    async provideCompletionItems(model, position, context, token) {
      const connection = connectionFor(model);
      if (!connection) return { suggestions: [] };
      await connection.waitUntilReady();
      if (!connection.capabilities.completion) return { suggestions: [] };

      const { promise, cancel } = connection.completionRequest(
        model.uri.toString(),
        position,
        context.triggerCharacter,
      );
      token.onCancellationRequested(cancel);
      const result = await promise;
      if (token.isCancellationRequested || !result) return { suggestions: [] };

      const rawItems = Array.isArray(result)
        ? result
        : ((result as { items?: unknown[] }).items ?? []);
      const items = rawItems as Array<Record<string, unknown>>;
      const word = model.getWordUntilPosition(position);
      const fallbackRange: monaco.IRange = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };

      return {
        suggestions: items.map((item) => {
          const suggestion = buildSuggestion(item, fallbackRange);
          // Stash the full LSP item and owning connection so
          // completionItem/resolve can be issued with the server's opaque
          // `data` payload intact, against the right session.
          Object.defineProperties(suggestion, {
            __lspItem: { value: item, enumerable: false },
            __lspConnectionKey: {
              value: connection.connectionId,
              enumerable: false,
            },
          });
          return suggestion;
        }),
      };
    },
    async resolveCompletionItem(item, token) {
      const connectionKey = (item as { __lspConnectionKey?: string })
        .__lspConnectionKey;
      const connection =
        typeof connectionKey === "string"
          ? getConnectionByKey(connectionKey)
          : undefined;
      const lspItem = (item as { __lspItem?: Record<string, unknown> }).__lspItem;
      if (!connection || !lspItem || !connection.capabilities.completionResolve) {
        return item;
      }
      const { promise, cancel } = connection.completionResolveRequest(
        lspItem as unknown as CompletionItem,
      );
      token.onCancellationRequested(cancel);
      const resolved = (await promise) as Record<string, unknown> | null;
      if (!resolved) return item;

      const documentation = extractDocumentation(resolved.documentation);
      if (documentation !== undefined) item.documentation = documentation;
      const detail = resolved.detail as string | undefined;
      if (detail !== undefined) item.detail = detail;
      if (Array.isArray(resolved.additionalTextEdits)) {
        item.additionalTextEdits = (resolved.additionalTextEdits as TextEdit[]).map(
          (edit) => ({ range: toRange(edit.range), text: edit.newText }),
        );
      }
      return item;
    },
  });

  monaco.languages.registerSignatureHelpProvider(languageId, {
    signatureHelpTriggerCharacters: ["(", ","],
    signatureHelpRetriggerCharacters: [")"],
    async provideSignatureHelp(model, position, token) {
      const connection = connectionFor(model);
      if (!connection) return null;
      await connection.waitUntilReady();
      if (!connection.capabilities.signatureHelp) return null;

      const { promise, cancel } = connection.signatureHelpRequest(
        model.uri.toString(),
        position,
      );
      token.onCancellationRequested(cancel);
      const result = await promise;
      if (token.isCancellationRequested || !result) return null;

      const help = toMonacoSignatureHelp(result as SignatureHelp);
      if (!help) return null;
      return { value: help, dispose: () => {} };
    },
  });
}

// ── navigation: definition family, references, highlights, symbols ───────

function registerNavigationProviders(languageId: string): void {
  monaco.languages.registerDefinitionProvider(languageId, {
    async provideDefinition(model, position, token) {
      return provideLocations(model, position, token, "definition");
    },
  });

  monaco.languages.registerDeclarationProvider(languageId, {
    async provideDeclaration(model, position, token) {
      return provideLocations(model, position, token, "declaration");
    },
  });

  monaco.languages.registerTypeDefinitionProvider(languageId, {
    async provideTypeDefinition(model, position, token) {
      return provideLocations(model, position, token, "typeDefinition");
    },
  });

  monaco.languages.registerImplementationProvider(languageId, {
    async provideImplementation(model, position, token) {
      return provideLocations(model, position, token, "implementation");
    },
  });

  monaco.languages.registerReferenceProvider(languageId, {
    async provideReferences(model, position, _context, token) {
      const connection = connectionFor(model);
      if (!connection) return null;
      await connection.waitUntilReady();
      if (!connection.capabilities.references) return null;

      const { promise, cancel } = connection.referencesRequest(
        model.uri.toString(),
        position,
      );
      token.onCancellationRequested(cancel);
      const result = await promise;
      if (token.isCancellationRequested) return null;
      return toLocations(result);
    },
  });

  monaco.languages.registerDocumentHighlightProvider(languageId, {
    async provideDocumentHighlights(model, position, token) {
      const connection = connectionFor(model);
      if (!connection) return null;
      await connection.waitUntilReady();
      if (!connection.capabilities.documentHighlight) return null;

      const { promise, cancel } = connection.documentHighlightRequest(
        model.uri.toString(),
        position,
      );
      token.onCancellationRequested(cancel);
      const result = await promise;
      if (token.isCancellationRequested || !Array.isArray(result)) return null;
      return (result as DocumentHighlight[]).map((highlight) => {
        const mapped: monaco.languages.DocumentHighlight = {
          range: toRange(highlight.range),
        };
        if (highlight.kind !== undefined) {
          mapped.kind = mapDocumentHighlightKind(highlight.kind);
        }
        return mapped;
      });
    },
  });

  monaco.languages.registerDocumentSymbolProvider(languageId, {
    async provideDocumentSymbols(model, token) {
      const connection = connectionFor(model);
      if (!connection) return null;
      await connection.waitUntilReady();
      if (!connection.capabilities.documentSymbol) return null;

      const { promise, cancel } = connection.documentSymbolRequest(
        model.uri.toString(),
      );
      token.onCancellationRequested(cancel);
      const result = await promise;
      if (token.isCancellationRequested || !Array.isArray(result)) return null;
      return toDocumentSymbols(result);
    },
  });
}

type NavigationMethod = "definition" | "declaration" | "typeDefinition" | "implementation";

async function provideLocations(
  model: monaco.editor.ITextModel,
  position: monaco.Position,
  token: monaco.CancellationToken,
  method: NavigationMethod,
): Promise<monaco.languages.Location[] | null> {
  const connection = connectionFor(model);
  if (!connection) return null;
  await connection.waitUntilReady();

  const capability =
    method === "definition"
      ? connection.capabilities.definition
      : method === "declaration"
        ? connection.capabilities.declaration
        : method === "typeDefinition"
          ? connection.capabilities.typeDefinition
          : connection.capabilities.implementation;
  if (!capability) return null;

  const uri = model.uri.toString();
  const { promise, cancel } =
    method === "definition"
      ? connection.definitionRequest(uri, position)
      : method === "declaration"
        ? connection.declarationRequest(uri, position)
        : method === "typeDefinition"
          ? connection.typeDefinitionRequest(uri, position)
          : connection.implementationRequest(uri, position);

  token.onCancellationRequested(cancel);
  const result = await promise;
  if (token.isCancellationRequested) return null;
  return toLocations(result);
}

// ── editing: code actions, rename, range formatting ──────────────────────

function registerEditingProviders(languageId: string): void {
  monaco.languages.registerCodeActionProvider(languageId, {
    async provideCodeActions(model, range, context, token) {
      const connection = connectionFor(model);
      if (!connection) return { actions: [], dispose: () => {} };
      await connection.waitUntilReady();
      if (!connection.capabilities.codeAction) {
        return { actions: [], dispose: () => {} };
      }

      const diagnostics = context.markers.map(markerToDiagnostic);
      const { promise, cancel } = connection.codeActionRequest(
        model.uri.toString(),
        range,
        diagnostics,
      );
      token.onCancellationRequested(cancel);
      const result = await promise;
      if (token.isCancellationRequested || !Array.isArray(result)) {
        return { actions: [], dispose: () => {} };
      }

      const actions = (result as Array<CodeAction | { title?: string; command?: string }>)
        .map((action) => toMonacoCodeAction(connection, action))
        .filter((action): action is monaco.languages.CodeAction => action !== null);
      return { actions, dispose: () => {} };
    },
    async resolveCodeAction(action, token) {
      const connectionKey = (action as { __lspConnectionKey?: string })
        .__lspConnectionKey;
      const connection =
        typeof connectionKey === "string"
          ? getConnectionByKey(connectionKey)
          : undefined;
      const lspAction = (action as { __lspAction?: CodeAction }).__lspAction;
      if (!connection || !lspAction || !connection.capabilities.codeActionResolve) {
        return action;
      }
      const { promise, cancel } = connection.resolveCodeAction(lspAction);
      token.onCancellationRequested(cancel);
      const resolved = (await promise) as CodeAction | null;
      if (!resolved) return action;
      return toMonacoCodeAction(connection, resolved) ?? action;
    },
  });

  monaco.languages.registerRenameProvider(languageId, {
    async provideRenameEdits(model, position, newName, token) {
      const connection = connectionFor(model);
      if (!connection) return null;
      await connection.waitUntilReady();
      if (!connection.capabilities.rename) return null;

      const { promise, cancel } = connection.renameRequest(
        model.uri.toString(),
        position,
        newName,
      );
      token.onCancellationRequested(cancel);
      const result = await promise;
      if (token.isCancellationRequested || !result) return null;
      return toMonacoWorkspaceEdit(result as WorkspaceEdit);
    },
    async resolveRenameLocation(model, position, token) {
      const connection = connectionFor(model);
      if (!connection) return null;
      await connection.waitUntilReady();
      if (!connection.capabilities.prepareRename) return null;

      const { promise, cancel } = connection.prepareRenameRequest(
        model.uri.toString(),
        position,
      );
      token.onCancellationRequested(cancel);
      const result = await promise;
      if (token.isCancellationRequested || !result) return null;

      const prepared = result as
        | { range: LSPRange; placeholder?: string }
        | LSPRange;
      const range = "range" in prepared ? prepared.range : prepared;
      const placeholder =
        "placeholder" in prepared && typeof prepared.placeholder === "string"
          ? prepared.placeholder
          : model.getWordAtPosition(position)?.word ?? "";
      return { range: toRange(range), text: placeholder };
    },
  });

  monaco.languages.registerDocumentRangeFormattingEditProvider(languageId, {
    async provideDocumentRangeFormattingEdits(model, range, options, token) {
      const connection = connectionFor(model);
      if (!connection) return null;
      await connection.waitUntilReady();
      if (!connection.capabilities.rangeFormatting) return null;

      const { promise, cancel } = connection.rangeFormattingRequest(
        model.uri.toString(),
        range,
        options,
      );
      token.onCancellationRequested(cancel);
      const result = await promise;
      if (token.isCancellationRequested || !Array.isArray(result)) return null;
      return (result as TextEdit[]).map((edit) => ({
        range: toRange(edit.range),
        text: edit.newText,
      }));
    },
  });
}

// ── presentation: folding, semantic tokens, inlay hints ──────────────────

function registerPresentationProviders(languageId: string): void {
  monaco.languages.registerFoldingRangeProvider(languageId, {
    async provideFoldingRanges(model, _context, token) {
      const connection = connectionFor(model);
      if (!connection) return null;
      await connection.waitUntilReady();
      if (!connection.capabilities.foldingRange) return null;

      const { promise, cancel } = connection.foldingRangeRequest(
        model.uri.toString(),
      );
      token.onCancellationRequested(cancel);
      const result = await promise;
      if (token.isCancellationRequested || !Array.isArray(result)) return null;

      return (
        result as Array<{
          startLine: number;
          endLine: number;
          kind?: string;
        }>
      ).map((range) => {
        const fold: monaco.languages.FoldingRange = {
          start: range.startLine + 1,
          end: range.endLine + 1,
        };
        if (range.kind) fold.kind = monaco.languages.FoldingRangeKind.fromValue(range.kind);
        return fold;
      });
    },
  });

  monaco.languages.registerDocumentSemanticTokensProvider(languageId, {
    getLegend: () => monacoSemanticLegend(),
    async provideDocumentSemanticTokens(model, _lastResultId, token) {
      const connection = connectionFor(model);
      if (!connection) return null;
      await connection.waitUntilReady();
      if (!connection.capabilities.semanticTokens) return null;

      const { promise, cancel } = connection.semanticTokensRequest(
        model.uri.toString(),
      );
      token.onCancellationRequested(cancel);
      const result = await promise;
      if (token.isCancellationRequested || !result) return null;

      const data = (result as { data?: number[] }).data;
      if (!Array.isArray(data)) return null;
      return {
        data: toMonacoSemanticTokens(data, connection.semanticLegendMapping),
      };
    },
    releaseDocumentSemanticTokens() {},
  });

  monaco.languages.registerInlayHintsProvider(languageId, {
    async provideInlayHints(model, range, token) {
      const connection = connectionFor(model);
      if (!connection) return null;
      await connection.waitUntilReady();
      if (!connection.capabilities.inlayHints) return null;

      const { promise, cancel } = connection.inlayHintsRequest(
        model.uri.toString(),
        new monaco.Range(
          range.startLineNumber,
          range.startColumn,
          range.endLineNumber,
          range.endColumn,
        ),
      );
      token.onCancellationRequested(cancel);
      const result = await promise;
      if (token.isCancellationRequested || !Array.isArray(result)) return null;

      return {
        hints: (result as InlayHint[]).map(toMonacoInlayHint),
        dispose: () => {},
      };
    },
  });
}

// ── conversions ─────────────────────────────────────────────────────────

function toRange(r: LSPRange): monaco.IRange {
  return {
    startLineNumber: r.start.line + 1,
    startColumn: r.start.character + 1,
    endLineNumber: r.end.line + 1,
    endColumn: r.end.character + 1,
  };
}

function toLocations(result: unknown): monaco.languages.Location[] {
  if (!result) return [];
  const arr = Array.isArray(result) ? result : [result];
  return (arr as LSPLocation[]).map((loc) => ({
    uri: monaco.Uri.parse(loc.uri),
    range: toRange(loc.range),
  }));
}

function toDocumentSymbols(result: unknown[]): monaco.languages.DocumentSymbol[] {
  // Servers may answer with flat `SymbolInformation[]` (LSP ≤ 3.14 style) or
  // hierarchical `DocumentSymbol[]`. Normalize both to Monaco's shape.
  if (!result.length) return [];
  const first = result[0] as Record<string, unknown>;
  if ("location" in first) {
    return (result as unknown as SymbolInformation[]).map((symbol) => ({
      name: symbol.name,
      detail: symbol.containerName ?? "",
      kind: mapSymbolKind(symbol.kind),
      tags: [],
      range: toRange(symbol.location.range),
      selectionRange: toRange(symbol.location.range),
    }));
  }
  return (result as unknown as DocumentSymbol[]).map(toDocumentSymbol);
}

function toDocumentSymbol(symbol: DocumentSymbol): monaco.languages.DocumentSymbol {
  const mapped: monaco.languages.DocumentSymbol = {
    name: symbol.name,
    detail: symbol.detail ?? "",
    kind: mapSymbolKind(symbol.kind),
    tags: [],
    range: toRange(symbol.range),
    selectionRange: toRange(symbol.selectionRange),
  };
  if (symbol.children?.length) {
    mapped.children = symbol.children.map(toDocumentSymbol);
  }
  return mapped;
}

function toMonacoSignatureHelp(help: SignatureHelp): monaco.languages.SignatureHelp | null {
  if (!help.signatures?.length) return null;
  return {
    signatures: help.signatures.map((signature) => {
      const mapped: monaco.languages.SignatureInformation = {
        label: signature.label,
        parameters: (signature.parameters ?? []).map((parameter) => {
          const info: monaco.languages.ParameterInformation = {
            label: parameter.label,
          };
          const docs = extractDocumentation(parameter.documentation);
          if (docs !== undefined) info.documentation = docs;
          return info;
        }),
      };
      const docs = extractDocumentation(signature.documentation);
      if (docs !== undefined) mapped.documentation = docs;
      return mapped;
    }),
    activeSignature: help.activeSignature ?? 0,
    activeParameter: help.activeParameter ?? 0,
  };
}

function markerToDiagnostic(marker: monaco.editor.IMarkerData): LSPDiagnostic {
  const diagnostic: LSPDiagnostic = {
    range: {
      start: {
        line: marker.startLineNumber - 1,
        character: marker.startColumn - 1,
      },
      end: {
        line: marker.endLineNumber - 1,
        character: marker.endColumn - 1,
      },
    },
    message: marker.message,
  };
  if (marker.severity !== undefined) {
    diagnostic.severity = markerToLspSeverity(marker.severity);
  }
  if (marker.source !== undefined) diagnostic.source = marker.source;
  if (marker.code !== undefined) {
    diagnostic.code =
      typeof marker.code === "string" || typeof marker.code === "number"
        ? marker.code
        : marker.code.value;
  }
  return diagnostic;
}

function markerToLspSeverity(severity: monaco.MarkerSeverity): number {
  switch (severity) {
    case monaco.MarkerSeverity.Error:
      return 1;
    case monaco.MarkerSeverity.Warning:
      return 2;
    case monaco.MarkerSeverity.Info:
      return 3;
    default:
      return 4;
  }
}

function toMonacoCodeAction(
  connection: LSPConnection,
  action: CodeAction | { title?: string; command?: string },
): monaco.languages.CodeAction | null {
  const title = typeof action.title === "string" ? action.title : "";
  if (!title) return null;

  const lspAction = action as CodeAction;
  const mapped: monaco.languages.CodeAction = { title };
  if (lspAction.kind) mapped.kind = lspAction.kind;
  if (lspAction.isPreferred !== undefined) mapped.isPreferred = lspAction.isPreferred;
  if (lspAction.disabled?.reason) mapped.disabled = lspAction.disabled.reason;
  if (lspAction.edit) mapped.edit = toMonacoWorkspaceEdit(lspAction.edit);

  if (lspAction.command) {
    mapped.command = {
      id: EXECUTE_COMMAND_ID,
      title,
      arguments: [
        connection.connectionId,
        lspAction.command.command,
        lspAction.command.arguments ?? [],
      ],
    };
  }

  // Keep the raw LSP action for codeAction/resolve. Non-enumerable so it
  // never leaks into Monaco internals that iterate own properties.
  Object.defineProperties(mapped, {
    __lspAction: { value: lspAction, enumerable: false },
    __lspConnectionKey: { value: connection.connectionId, enumerable: false },
  });
  return mapped;
}

function toMonacoWorkspaceEdit(edit: WorkspaceEdit): monaco.languages.WorkspaceEdit {
  const edits: Array<monaco.languages.IWorkspaceTextEdit> = [];
  const pushTextEdits = (uri: string, textEdits: TextEdit[]) => {
    const resource = monaco.Uri.parse(uri);
    const model = monaco.editor.getModel(resource);
    for (const textEdit of textEdits) {
      edits.push({
        resource,
        versionId: model?.getVersionId(),
        textEdit: {
          range: toRange(textEdit.range),
          text: textEdit.newText,
        },
      });
    }
  };

  if (edit.changes) {
    for (const [uri, textEdits] of Object.entries(edit.changes)) {
      pushTextEdits(uri, textEdits);
    }
  }
  for (const change of edit.documentChanges ?? []) {
    const textDocumentChange = change as {
      textDocument?: { uri?: string; version?: number | null };
      edits?: TextEdit[];
    };
    if (textDocumentChange.textDocument?.uri && Array.isArray(textDocumentChange.edits)) {
      pushTextEdits(textDocumentChange.textDocument.uri, textDocumentChange.edits);
    }
  }

  return { edits };
}

function toMonacoInlayHint(hint: InlayHint): monaco.languages.InlayHint {
  const label = Array.isArray(hint.label)
    ? hint.label.map((part) => ({ label: part.value }))
    : hint.label;

  const mapped: monaco.languages.InlayHint = {
    label,
    position: {
      lineNumber: hint.position.line + 1,
      column: hint.position.character + 1,
    },
  };
  if (hint.kind === 1) mapped.kind = monaco.languages.InlayHintKind.Type;
  if (hint.kind === 2) mapped.kind = monaco.languages.InlayHintKind.Parameter;
  if (hint.paddingLeft !== undefined) mapped.paddingLeft = hint.paddingLeft;
  if (hint.paddingRight !== undefined) mapped.paddingRight = hint.paddingRight;

  const tooltip = extractDocumentation(hint.tooltip);
  if (tooltip !== undefined) mapped.tooltip = tooltip;

  if (hint.textEdits?.length) {
    mapped.textEdits = hint.textEdits.map((edit) => ({
      range: toRange(edit.range),
      text: edit.newText,
    }));
  }
  return mapped;
}

function mapDocumentHighlightKind(kind: number): monaco.languages.DocumentHighlightKind {
  switch (kind) {
    case 2:
      return monaco.languages.DocumentHighlightKind.Read;
    case 3:
      return monaco.languages.DocumentHighlightKind.Write;
    default:
      return monaco.languages.DocumentHighlightKind.Text;
  }
}

function mapSymbolKind(kind: number): monaco.languages.SymbolKind {
  // LSP SymbolKind 1..26 and Monaco SymbolKind 1..26 share the same ordering.
  const clamped = Math.min(26, Math.max(1, kind || 1));
  return clamped as monaco.languages.SymbolKind;
}

// ── hover/completion helpers ────────────────────────────────────────────

function extractHoverContents(contents: unknown): monaco.IMarkdownString[] {
  if (!contents) return [];

  if (typeof contents === "string") {
    return [{ value: contents }];
  }
  if (Array.isArray(contents)) {
    return contents.map((c) => {
      if (typeof c === "string") return { value: c };
      const marked = c as { language?: string; value?: string };
      if (marked.value !== undefined) {
        return marked.language
          ? { value: `\`\`\`${marked.language}\n${marked.value}\n\`\`\`` }
          : { value: marked.value };
      }
      return { value: String(c) };
    });
  }

  const c = contents as { kind?: string; value?: string; language?: string };
  if (c.value !== undefined) {
    return c.language
      ? [{ value: `\`\`\`${c.language}\n${c.value}\n\`\`\`` }]
      : [{ value: c.value }];
  }
  return [];
}

function extractDocumentation(
  documentation: unknown,
): string | monaco.IMarkdownString | undefined {
  if (!documentation) return undefined;
  if (typeof documentation === "string") return documentation;
  const d = documentation as { value?: string };
  return d.value !== undefined ? { value: d.value } : undefined;
}

/** Builds a Monaco completion item, only setting `detail`/`documentation`
 * when the server actually provided them - Monaco's CompletionItem type is
 * exactOptionalPropertyTypes-strict, so an explicit `undefined` for either
 * key is a type error, not just a no-op. */
function buildSuggestion(
  item: Record<string, unknown>,
  fallbackRange: monaco.IRange,
): monaco.languages.CompletionItem {
  const textEdit = item.textEdit as
    | { range: LSPRange; newText: string }
    | { insert: LSPRange; replace: LSPRange; newText: string }
    | undefined;

  let range = fallbackRange;
  let insertText = String(item.insertText ?? item.label ?? "");
  if (textEdit && "range" in textEdit) {
    range = toRange(textEdit.range);
    insertText = textEdit.newText;
  } else if (textEdit && "replace" in textEdit) {
    range = toRange(textEdit.replace);
    insertText = textEdit.newText;
  }

  const suggestion: monaco.languages.CompletionItem = {
    label: String(item.label ?? ""),
    kind: mapCompletionKind(item.kind as number | undefined),
    insertText,
    range,
  };

  if (item.insertTextFormat === 2) {
    suggestion.insertTextRules =
      monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;
  }

  const detail = item.detail as string | undefined;
  if (detail !== undefined) suggestion.detail = detail;

  const documentation = extractDocumentation(item.documentation);
  if (documentation !== undefined) suggestion.documentation = documentation;

  if (Array.isArray(item.additionalTextEdits)) {
    suggestion.additionalTextEdits = (item.additionalTextEdits as TextEdit[]).map(
      (edit) => ({ range: toRange(edit.range), text: edit.newText }),
    );
  }
  if (Array.isArray(item.commitCharacters)) {
    suggestion.commitCharacters = item.commitCharacters as string[];
  }
  if (typeof item.filterText === "string") suggestion.filterText = item.filterText;
  if (typeof item.sortText === "string") suggestion.sortText = item.sortText;

  return suggestion;
}

function mapCompletionKind(kind?: number): monaco.languages.CompletionItemKind {
  const map: Record<number, monaco.languages.CompletionItemKind> = {
    1: monaco.languages.CompletionItemKind.Text,
    2: monaco.languages.CompletionItemKind.Method,
    3: monaco.languages.CompletionItemKind.Function,
    4: monaco.languages.CompletionItemKind.Constructor,
    5: monaco.languages.CompletionItemKind.Field,
    6: monaco.languages.CompletionItemKind.Variable,
    7: monaco.languages.CompletionItemKind.Class,
    8: monaco.languages.CompletionItemKind.Interface,
    9: monaco.languages.CompletionItemKind.Module,
    10: monaco.languages.CompletionItemKind.Property,
    11: monaco.languages.CompletionItemKind.Unit,
    12: monaco.languages.CompletionItemKind.Value,
    13: monaco.languages.CompletionItemKind.Enum,
    14: monaco.languages.CompletionItemKind.Keyword,
    15: monaco.languages.CompletionItemKind.Snippet,
    16: monaco.languages.CompletionItemKind.Color,
    17: monaco.languages.CompletionItemKind.File,
    18: monaco.languages.CompletionItemKind.Reference,
    19: monaco.languages.CompletionItemKind.Folder,
    20: monaco.languages.CompletionItemKind.EnumMember,
    21: monaco.languages.CompletionItemKind.Constant,
    22: monaco.languages.CompletionItemKind.Struct,
    23: monaco.languages.CompletionItemKind.Event,
    24: monaco.languages.CompletionItemKind.Operator,
    25: monaco.languages.CompletionItemKind.TypeParameter,
  };
  return map[kind ?? 1] ?? monaco.languages.CompletionItemKind.Text;
}
