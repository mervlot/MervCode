import { describe, expect, it } from "vitest";
import { ServerCapabilities } from "./capabilities";
import { TextDocumentSyncKind } from "./protocol";

describe("ServerCapabilities", () => {
  it("reports nothing supported for an uninitialized server", () => {
    const caps = new ServerCapabilities(null);
    expect(caps.hover).toBe(false);
    expect(caps.definition).toBe(false);
    expect(caps.completion).toBe(false);
    expect(caps.semanticTokens).toBe(false);
    expect(caps.syncKind).toBe(TextDocumentSyncKind.Full);
    expect(caps.saveWanted).toBe(false);
  });

  it("treats `true` and `{}` as enabled, and absence as disabled", () => {
    expect(new ServerCapabilities({ hoverProvider: true }).hover).toBe(true);
    expect(new ServerCapabilities({ hoverProvider: {} }).hover).toBe(true);
    expect(new ServerCapabilities({}).hover).toBe(false);
  });

  it("reads object-shaped capabilities", () => {
    const caps = new ServerCapabilities({
      signatureHelpProvider: { triggerCharacters: ["(", ","] },
      completionProvider: { resolveProvider: true, triggerCharacters: ["."] },
      codeActionProvider: {
        codeActionKinds: ["quickfix", "refactor"],
        resolveProvider: true,
      },
      semanticTokensProvider: { legend: { tokenTypes: ["function"], tokenModifiers: [] } },
    });

    expect(caps.signatureHelp).toBe(true);
    expect(caps.signatureHelpTriggers).toEqual(["(", ","]);
    expect(caps.completion).toBe(true);
    expect(caps.completionResolve).toBe(true);
    expect(caps.completionTriggerCharacters).toEqual(["."]);
    expect(caps.codeActionKinds).toEqual(["quickfix", "refactor"]);
    expect(caps.codeActionResolve).toBe(true);
    expect(caps.semanticTokens).toBe(true);
    expect(caps.semanticTokensLegend.tokenTypes).toEqual(["function"]);
  });

  it("does not claim semantic tokens without a legend", () => {
    const caps = new ServerCapabilities({ semanticTokensProvider: {} });
    expect(caps.semanticTokens).toBe(false);
    expect(caps.semanticTokensLegend).toEqual({ tokenTypes: [], tokenModifiers: [] });
  });

  it("normalizes every textDocumentSync shape", () => {
    expect(new ServerCapabilities({ textDocumentSync: 2 }).syncKind).toBe(
      TextDocumentSyncKind.Incremental,
    );
    expect(new ServerCapabilities({ textDocumentSync: 0 }).syncKind).toBe(
      TextDocumentSyncKind.None,
    );
    expect(
      new ServerCapabilities({ textDocumentSync: { change: 1, openClose: true } }).syncKind,
    ).toBe(TextDocumentSyncKind.Full);
    expect(new ServerCapabilities({}).syncKind).toBe(TextDocumentSyncKind.Full);
  });

  it("only asks for save notifications when the server asks for them", () => {
    expect(new ServerCapabilities({ textDocumentSync: { save: true } }).saveWanted).toBe(true);
    expect(new ServerCapabilities({ textDocumentSync: { save: false } }).saveWanted).toBe(false);
    expect(new ServerCapabilities({ textDocumentSync: { change: 1 } }).saveWanted).toBe(false);
    expect(new ServerCapabilities({ textDocumentSync: 1 }).saveWanted).toBe(false);
  });
});
