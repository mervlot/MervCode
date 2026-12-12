import {
  type InlayHintOptions,
  type RawServerCapabilities,
  type SemanticTokensLegend,
  TextDocumentSyncKind,
} from "./protocol";

// ============================================================================
// Normalizes the `ServerCapabilities` object returned from `initialize` so
// the rest of the client can ask simple yes/no questions instead of
// re-deriving them from LSP's slightly awkward "boolean | options object"
// unions everywhere. Providers are gated on these instead of being
// registered (and silently failing forever) unconditionally.
// ============================================================================

function optionOn(value: unknown): boolean {
  if (value === true) return true;
  if (value && typeof value === "object") return true;
  return false;
}

export class ServerCapabilities {
  readonly raw: RawServerCapabilities;

  readonly hover: boolean;
  readonly definition: boolean;
  readonly declaration: boolean;
  readonly typeDefinition: boolean;
  readonly implementation: boolean;
  readonly references: boolean;
  readonly documentHighlight: boolean;
  readonly documentSymbol: boolean;
  readonly workspaceSymbol: boolean;
  readonly codeAction: boolean;
  readonly codeActionKinds: string[];
  readonly codeActionResolve: boolean;
  readonly formatting: boolean;
  readonly rangeFormatting: boolean;
  readonly rename: boolean;
  readonly prepareRename: boolean;
  readonly foldingRange: boolean;
  readonly signatureHelp: boolean;
  readonly signatureHelpTriggers: string[];
  readonly semanticTokens: boolean;
  readonly semanticTokensLegend: SemanticTokensLegend;
  readonly inlayHints: boolean;
  readonly completion: boolean;
  readonly completionResolve: boolean;
  readonly completionTriggerCharacters: string[];
  readonly syncKind: TextDocumentSyncKind;
  readonly saveWanted: boolean;

  constructor(raw: RawServerCapabilities | null | undefined) {
    this.raw = raw ?? {};

    this.hover = optionOn(this.raw.hoverProvider);
    this.definition = optionOn(this.raw.definitionProvider);
    this.declaration = optionOn(this.raw.declarationProvider);
    this.typeDefinition = optionOn(this.raw.typeDefinitionProvider);
    this.implementation = optionOn(this.raw.implementationProvider);
    this.references = optionOn(this.raw.referencesProvider);
    this.documentHighlight = optionOn(this.raw.documentHighlightProvider);
    this.documentSymbol = optionOn(this.raw.documentSymbolProvider);
    this.workspaceSymbol = optionOn(this.raw.workspaceSymbolProvider);

    const codeActions = this.raw.codeActionProvider;
    this.codeAction = optionOn(codeActions);
    this.codeActionKinds =
      codeActions && typeof codeActions === "object"
        ? (codeActions.codeActionKinds ?? [])
        : [];
    this.codeActionResolve =
      !!codeActions && typeof codeActions === "object" && !!codeActions.resolveProvider;

    this.formatting = optionOn(this.raw.documentFormattingProvider);
    this.rangeFormatting = optionOn(this.raw.documentRangeFormattingProvider);

    const rename = this.raw.renameProvider;
    this.rename = optionOn(rename);
    this.prepareRename =
      !!rename && typeof rename === "object" && !!rename.prepareProvider;

    this.foldingRange = optionOn(this.raw.foldingRangeProvider);

    this.signatureHelp = optionOn(this.raw.signatureHelpProvider);
    this.signatureHelpTriggers =
      this.raw.signatureHelpProvider?.triggerCharacters ?? [];

    const semantic = this.raw.semanticTokensProvider;
    this.semanticTokens = !!semantic && !!semantic.legend;
    this.semanticTokensLegend = semantic?.legend ?? { tokenTypes: [], tokenModifiers: [] };

    const inlay = this.raw.inlayHintProvider;
    this.inlayHints =
      !!inlay &&
      (inlay === true || (typeof inlay === "object" && Object.keys(inlay as InlayHintOptions).length >= 0));

    this.completion = !!this.raw.completionProvider;
    this.completionResolve = !!this.raw.completionProvider?.resolveProvider;
    this.completionTriggerCharacters =
      this.raw.completionProvider?.triggerCharacters ?? [];

    this.syncKind = normalizeSyncKind(this.raw.textDocumentSync);
    this.saveWanted =
      typeof this.raw.textDocumentSync === "object" &&
      this.raw.textDocumentSync !== null &&
      this.raw.textDocumentSync.save !== undefined &&
      this.raw.textDocumentSync.save !== false;
  }
}

function normalizeSyncKind(
  sync: RawServerCapabilities["textDocumentSync"],
): TextDocumentSyncKind {
  if (typeof sync === "number") return sync;
  if (sync && typeof sync === "object" && typeof sync.change === "number") {
    return sync.change;
  }
  // Servers that omit textDocumentSync entirely still expect at least
  // full-document sync per the LSP spec's implied default.
  return TextDocumentSyncKind.Full;
}

/** Capabilities for a connection that hasn't finished initializing yet -
 * nothing is supported, so no provider ever fires a doomed request. */
export const EMPTY_CAPABILITIES = new ServerCapabilities(null);
