import type * as monaco from "monaco-editor";

interface CustomActionDefinition {
  id: string;
  label: string;
  keybindings: number[];
  contextMenuGroupId?: string;
  contextMenuOrder?: number;
  run: (editor: monaco.editor.IStandaloneCodeEditor) => void | Promise<void>;
}

// Factory container for all custom Monaco shortcuts
export const getCustomActions = (handlers: {
  onSave: (content: string) => void | Promise<void>;
}): CustomActionDefinition[] => [
  // Ctrl+S is bound once, globally, in Home (capture phase) so it works even
  // when focus is outside the editor and never runs twice. This action stays
  // for the editor context menu / command palette.
  {
    id: "merv-save-file",
    label: "Save File Changes",
    keybindings: [],
    contextMenuGroupId: "navigation",
    contextMenuOrder: 1.0,
    run: async (editor) => {
      await handlers.onSave(editor.getValue());
    },
  },
  // You can easily drop in extra keys here later (e.g., Run code, Format code...)
];
