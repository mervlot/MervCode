import { FormatDocument } from "../../../../wailsjs/go/main/App";
import { debugLog } from "../../../lib/debug";
import { languageLabel, type TypeScriptFamilyLanguageId } from "../../languageIds";
import { registerLinter } from "../../lint";
import { openLSPDocument } from "../../lsp";
import type { MonacoLanguage } from "../types";

// TypeScript, TSX, JavaScript, and JSX all share one "typescript" backend
// toolchain entry (see toolchain.go) - one typescript-language-server LSP
// connection, one Prettier formatter, one ESLint linter - regardless of
// which of the four concrete Monaco language IDs the open file actually
// is. That's why `lsp`/`formatter`/`linter` below all explicitly pass
// "typescript" rather than using Monaco's own language id.
const BACKEND_TOOLCHAIN = "typescript";

function createTypeScriptLanguage(id: TypeScriptFamilyLanguageId): MonacoLanguage {
  return {
    id,

    lsp(editor, model, rootPath) {
      debugLog(
        `[ts-family] LSP attach ${languageLabel(id)}: monacoLanguage=${model.getLanguageId()} backendToolchain=${BACKEND_TOOLCHAIN} uri=${model.uri.toString()} root=${rootPath ?? "(auto)"}`,
      );
      return openLSPDocument(editor, model, rootPath, BACKEND_TOOLCHAIN);
    },

    async formatter(model) {
      const formatted = await FormatDocument(BACKEND_TOOLCHAIN, model.uri.fsPath, model.getValue());

      return [
        {
          range: model.getFullModelRange(),
          text: formatted,
        },
      ];
    },

    linter(model) {
      debugLog(
        `[ts-family] ESLint attach ${languageLabel(id)}: backendToolchain=${BACKEND_TOOLCHAIN} uri=${model.uri.toString()}`,
      );
      return registerLinter(BACKEND_TOOLCHAIN, model);
    },
  };
}

export const typescript = createTypeScriptLanguage("typescript");

export const typescriptreact = createTypeScriptLanguage("typescriptreact");

export const javascript = createTypeScriptLanguage("javascript");

export const javascriptreact = createTypeScriptLanguage("javascriptreact");
