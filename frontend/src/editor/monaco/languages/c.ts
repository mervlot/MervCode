import { FormatDocument } from "../../../../wailsjs/go/main/App";
import { registerLinter } from "../../lint";
import { openLSPDocument } from "../../lsp";
import type { MonacoLanguage } from "../types";

export const c: MonacoLanguage = {
  id: "c",

  lsp(editor, model, rootPath) {
    return openLSPDocument(editor, model, rootPath, "cpp");
  },

  async formatter(model) {
    const formatted = await FormatDocument("cpp", model.uri.fsPath, model.getValue());
    return [{ range: model.getFullModelRange(), text: formatted }];
  },

  linter(model) {
    return registerLinter("cpp", model, { onSaveOnly: true });
  },
};
