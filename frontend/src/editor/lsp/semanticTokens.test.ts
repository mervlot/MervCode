import { describe, expect, it } from "vitest";
import {
  buildLegendMapping,
  CANONICAL_TOKEN_MODIFIERS,
  CANONICAL_TOKEN_TYPES,
  toMonacoSemanticTokens,
} from "./semanticTokens";

describe("semantic token legend mapping", () => {
  it("maps a server legend onto the canonical indices by name", () => {
    // A server that orders its legend differently must still land on the
    // canonical index for each name.
    const serverLegend = {
      tokenTypes: ["function", "variable", "unknownType", "class"],
      tokenModifiers: ["static", "declaration", "nope"],
    };
    const mapping = buildLegendMapping(serverLegend);

    expect(mapping.typeMap).toEqual([
      CANONICAL_TOKEN_TYPES.indexOf("function"),
      CANONICAL_TOKEN_TYPES.indexOf("variable"),
      -1,
      CANONICAL_TOKEN_TYPES.indexOf("class"),
    ]);
    expect(mapping.modifierMap).toEqual([
      CANONICAL_TOKEN_MODIFIERS.indexOf("static"),
      CANONICAL_TOKEN_MODIFIERS.indexOf("declaration"),
      -1,
    ]);
  });

  it("maps the canonical legend onto itself", () => {
    const mapping = buildLegendMapping({
      tokenTypes: [...CANONICAL_TOKEN_TYPES],
      tokenModifiers: [...CANONICAL_TOKEN_MODIFIERS],
    });
    expect(mapping.typeMap).toEqual(CANONICAL_TOKEN_TYPES.map((_, i) => i));
    expect(mapping.modifierMap).toEqual(CANONICAL_TOKEN_MODIFIERS.map((_, i) => i));
  });
});

describe("toMonacoSemanticTokens", () => {
  const mapping = buildLegendMapping({
    tokenTypes: ["variable", "function", "class"],
    tokenModifiers: ["static"],
  });

  it("decodes the LSP relative encoding into absolute positions", () => {
    // deltaLine, deltaChar/start, length, typeIndex, modifierBits
    const data = [
      0,
      0,
      4,
      0,
      0, // line 0, char 0, "abcd", variable
      0,
      6,
      3,
      1,
      0, // same line, char 6, "foo", function
      2,
      2,
      5,
      2,
      1, // two lines down, char 2, "Bar", class + static
    ];
    const tokens = toMonacoSemanticTokens(data, mapping);

    expect(Array.from(tokens)).toEqual([
      0,
      0,
      4,
      mapping.typeMap[0] ?? 0,
      0,
      0,
      6,
      3,
      mapping.typeMap[1] ?? 0,
      0,
      2,
      2,
      5,
      mapping.typeMap[2] ?? 0,
      1 << (mapping.modifierMap[0] ?? 0),
    ]);
  });

  it("drops tokens whose type the canonical legend does not know", () => {
    const data = [
      0,
      0,
      4,
      1,
      0, // known: function
      0,
      0,
      4,
      0,
      0, // known: variable
      0,
      0,
      4,
      5,
      0, // out of range for this legend -> dropped
    ];
    const tokens = toMonacoSemanticTokens(data, mapping);
    expect(tokens.length).toBe(10); // two tokens x 5 ints
  });

  it("ignores a trailing partial token instead of emitting garbage", () => {
    const tokens = toMonacoSemanticTokens([0, 0, 4, 1, 0, 3], mapping);
    expect(tokens.length).toBe(5);
  });

  it("returns an empty array for empty input", () => {
    expect(toMonacoSemanticTokens([], mapping).length).toBe(0);
  });
});
