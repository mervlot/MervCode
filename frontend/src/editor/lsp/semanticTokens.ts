import type * as monaco from "monaco-editor";
import type { SemanticTokensLegend } from "./protocol";

// ============================================================================
// Semantic tokens.
//
// LSP lets each server choose its own token-type ordering and legend. Monaco
// requires a fixed legend at provider-registration time, before any server
// has been contacted. To bridge that, MervCode advertises a canonical LSP
// legend during initialize (connection.ts) and maps each server's legend onto
// it by name. Unknown server token types are dropped rather than mis-colored.
// ============================================================================

/** Every standard LSP semantic token type (through 3.17). */
export const CANONICAL_TOKEN_TYPES = [
  "namespace",
  "type",
  "class",
  "enum",
  "interface",
  "struct",
  "typeParameter",
  "parameter",
  "variable",
  "property",
  "enumMember",
  "event",
  "function",
  "method",
  "macro",
  "keyword",
  "modifier",
  "comment",
  "string",
  "number",
  "regexp",
  "operator",
  "decorator",
] as const;

/** Every standard LSP semantic token modifier. */
export const CANONICAL_TOKEN_MODIFIERS = [
  "declaration",
  "definition",
  "readonly",
  "static",
  "deprecated",
  "abstract",
  "async",
  "modification",
  "documentation",
  "defaultLibrary",
] as const;

export function monacoSemanticLegend(): monaco.languages.SemanticTokensLegend {
  return {
    tokenTypes: [...CANONICAL_TOKEN_TYPES],
    tokenModifiers: [...CANONICAL_TOKEN_MODIFIERS],
  };
}

export interface SemanticLegendMapping {
  typeMap: number[];
  modifierMap: number[];
}

/** Maps a server legend (by name) onto the canonical legend indices. */
export function buildLegendMapping(legend: SemanticTokensLegend): SemanticLegendMapping {
  const typeMap = legend.tokenTypes.map((name) =>
    CANONICAL_TOKEN_TYPES.indexOf(name as (typeof CANONICAL_TOKEN_TYPES)[number]),
  );
  const modifierMap = legend.tokenModifiers.map((name) =>
    CANONICAL_TOKEN_MODIFIERS.indexOf(name as (typeof CANONICAL_TOKEN_MODIFIERS)[number]),
  );
  return { typeMap, modifierMap };
}

/**
 * Converts LSP's relative-encoded `data` (5 integers per token) into Monaco's
 * `Uint32Array` format, remapping token types/modifiers. Tokens whose type is
 * unknown to the canonical legend are skipped entirely.
 */
export function toMonacoSemanticTokens(
  data: number[],
  mapping: SemanticLegendMapping,
): Uint32Array {
  const out: number[] = [];
  let line = 0;
  let char = 0;

  for (let i = 0; i + 4 < data.length; i += 5) {
    const deltaLine = data[i] ?? 0;
    const deltaChar = data[i + 1] ?? 0;
    const length = data[i + 2] ?? 0;
    const typeIndex = data[i + 3] ?? 0;
    const modifierBits = data[i + 4] ?? 0;

    line += deltaLine;
    char = deltaLine === 0 ? char + deltaChar : deltaChar;

    const canonicalType = mapping.typeMap[typeIndex];
    if (canonicalType === undefined || canonicalType < 0) continue;

    // Remap modifier bits: server bit N -> canonical bit mapping[N].
    let canonicalModifiers = 0;
    for (let bit = 0; bit < mapping.modifierMap.length; bit++) {
      if ((modifierBits & (1 << bit)) === 0) continue;
      const target = mapping.modifierMap[bit];
      if (target !== undefined && target >= 0) {
        canonicalModifiers |= 1 << target;
      }
    }

    // Monaco uses 0-based line, 0-based character, length, type, modifiers.
    out.push(line, char, length, canonicalType, canonicalModifiers);
  }

  return new Uint32Array(out);
}
