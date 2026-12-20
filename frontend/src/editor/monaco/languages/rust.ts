import { FormatDocument } from "../../../../wailsjs/go/main/App";
import { registerLinter } from "../../lint";
import { openLSPDocument } from "../../lsp";
import type { MonacoLanguage } from "../types";

// Rust uses rust-analyzer through the shared LSP bridge, rustfmt over stdin
// through FormatDocument, and `cargo clippy --message-format=json` for lint
// markers. Clippy reads the Cargo manifest from disk, so its markers refresh
// when the file is saved rather than on every keystroke.
export const rust: MonacoLanguage = {
  id: "rust",

  lsp(editor, model, rootPath) {
    return openLSPDocument(editor, model, rootPath);
  },

  async formatter(model) {
    const formatted = await FormatDocument("rust", model.uri.fsPath, model.getValue());
    return [{ range: model.getFullModelRange(), text: formatted }];
  },

  linter(model) {
    return registerLinter("rust", model, { onSaveOnly: true });
  },
};
