// ============================================================================
// Shared JSON-RPC / LSP wire types used across the lsp/ module. Kept
// intentionally loose (many optional fields) since different servers
// populate different subsets - callers narrow what they need.
// ============================================================================

export type JSONValue = unknown;

export interface JSONRPCMessage {
  jsonrpc: "2.0";
  id?: number;
  method?: string;
  params?: JSONValue;
  result?: JSONValue;
  error?: { code: number; message: string; data?: unknown };
}

export interface LSPPosition {
  line: number;
  character: number;
}

export interface LSPRange {
  start: LSPPosition;
  end: LSPPosition;
}

/** LSP `TextDocumentContentChangeEvent`, incremental form. */
export interface IncrementalChange {
  range: LSPRange;
  rangeLength?: number;
  text: string;
}

/** LSP `TextDocumentContentChangeEvent`, whole-document form. */
export interface FullChange {
  text: string;
}

export type ContentChange = IncrementalChange | FullChange;

export enum TextDocumentSyncKind {
  None = 0,
  Full = 1,
  Incremental = 2,
}

export interface CompletionOptions {
  resolveProvider?: boolean;
  triggerCharacters?: string[];
  allCommitCharacters?: string[];
}

export interface SignatureHelpOptions {
  triggerCharacters?: string[];
  retriggerCharacters?: string[];
}

export interface CodeActionOptions {
  codeActionKinds?: string[];
  resolveProvider?: boolean;
}

export interface SemanticTokensLegend {
  tokenTypes: string[];
  tokenModifiers: string[];
}

export interface SemanticTokensOptions {
  legend?: SemanticTokensLegend;
  full?: boolean | Record<string, unknown>;
  range?: boolean | Record<string, unknown>;
}

export interface InlayHintOptions {
  resolveProvider?: boolean;
}

/** The subset of `ServerCapabilities` MervCode understands. */
export interface RawServerCapabilities {
  textDocumentSync?: number | { openClose?: boolean; change?: number; save?: unknown };
  hoverProvider?: boolean | Record<string, unknown>;
  completionProvider?: CompletionOptions;
  definitionProvider?: boolean | Record<string, unknown>;
  declarationProvider?: boolean | Record<string, unknown>;
  typeDefinitionProvider?: boolean | Record<string, unknown>;
  implementationProvider?: boolean | Record<string, unknown>;
  referencesProvider?: boolean | Record<string, unknown>;
  documentHighlightProvider?: boolean | Record<string, unknown>;
  documentSymbolProvider?: boolean | Record<string, unknown>;
  workspaceSymbolProvider?: boolean | Record<string, unknown>;
  codeActionProvider?: boolean | CodeActionOptions;
  codeLensProvider?: { resolveProvider?: boolean } | boolean;
  documentFormattingProvider?: boolean | Record<string, unknown>;
  documentRangeFormattingProvider?: boolean | Record<string, unknown>;
  renameProvider?: boolean | { prepareProvider?: boolean };
  foldingRangeProvider?: boolean | Record<string, unknown>;
  selectionRangeProvider?: boolean | Record<string, unknown>;
  signatureHelpProvider?: SignatureHelpOptions;
  semanticTokensProvider?: SemanticTokensOptions;
  inlayHintProvider?: boolean | InlayHintOptions;
  executeCommandProvider?: { commands?: string[] };
  workspace?: {
    workspaceFolders?: { supported?: boolean; changeNotifications?: boolean | string };
  };
  [key: string]: unknown;
}

export interface LSPDiagnostic {
  range: LSPRange;
  message: string;
  severity?: number;
  source?: string;
  code?: string | number;
  tags?: number[];
  relatedInformation?: Array<{ location: LSPLocation; message: string }>;
}

export interface PublishDiagnosticsParams {
  uri: string;
  version?: number;
  diagnostics: LSPDiagnostic[];
}

export interface LSPLocation {
  uri: string;
  range: LSPRange;
}

export interface TextEdit {
  range: LSPRange;
  newText: string;
}

export interface WorkspaceEdit {
  changes?: Record<string, TextEdit[]>;
  documentChanges?: Array<
    | { textDocument: { uri: string; version?: number | null }; edits: TextEdit[] }
    | { kind: string; [key: string]: unknown }
  >;
}

export interface Command {
  title: string;
  command: string;
  arguments?: unknown[];
}

export interface CodeAction {
  title: string;
  kind?: string;
  diagnostics?: LSPDiagnostic[];
  isPreferred?: boolean;
  edit?: WorkspaceEdit;
  command?: Command;
  data?: unknown;
  disabled?: { reason: string };
}

export interface DocumentSymbol {
  name: string;
  detail?: string;
  kind: number;
  range: LSPRange;
  selectionRange: LSPRange;
  children?: DocumentSymbol[];
}

export interface SymbolInformation {
  name: string;
  kind: number;
  location: LSPLocation;
  containerName?: string;
}

export interface SignatureHelp {
  signatures: Array<{
    label: string;
    documentation?: unknown;
    parameters?: Array<{ label: string | [number, number]; documentation?: unknown }>;
    activeParameter?: number;
  }>;
  activeSignature?: number;
  activeParameter?: number;
}

export interface FoldingRange {
  startLine: number;
  startCharacter?: number;
  endLine: number;
  endCharacter?: number;
  kind?: string;
  collapsedText?: string;
}

export interface DocumentHighlight {
  range: LSPRange;
  kind?: number;
}

export interface InlayHint {
  position: LSPPosition;
  label: string | Array<{ value: string; location?: LSPLocation }>;
  kind?: number;
  textEdits?: TextEdit[];
  tooltip?: unknown;
  paddingLeft?: boolean;
  paddingRight?: boolean;
}

export interface SemanticTokens {
  resultId?: string;
  data: number[];
}

export interface CompletionItem {
  label: string;
  kind?: number;
  detail?: string;
  documentation?: unknown;
  insertText?: string;
  insertTextFormat?: number;
  textEdit?: TextEdit | { range: LSPRange; newText: string };
  additionalTextEdits?: TextEdit[];
  commitCharacters?: string[];
  data?: unknown;
  filterText?: string;
  sortText?: string;
}
