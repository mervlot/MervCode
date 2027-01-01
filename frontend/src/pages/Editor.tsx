import * as monaco from "monaco-editor";
import { useEffect, useRef } from "react";
import { useTheme } from "../contexts/ThemeContext";
import { getCustomActions } from "../editor/keybinding";
import { lintOnSave } from "../editor/lint";
import { applyLanguageFeatures } from "../editor/monaco/apply";
import { setupMonaco } from "../editor/monaco/setup";
import { toModelOptions, toMonacoOptions } from "../editor/monaco/toMonacoOptions";
import {
  applyCursorState,
  applyScrollState,
  captureViewState,
  type EditorViewState,
  sameViewState,
} from "../editor/viewState";
import { debugLog } from "../lib/debug";
import type { EditorSettings } from "../types";

// Logs Monaco's view of a file without leaking a full buffer. These are the
// tags used everywhere in the dev console: `[monaco]` = what Monaco itself
// sees, `[backend →/←]` = calls that reach Go (lib/backendLog.ts).
function mlog(message: string, ...args: unknown[]): void {
  debugLog(`[monaco] ${message}`, ...args);
}

interface EditorProps {
  doc?: string;
  langKey?: string;
  path?: string;
  settings?: EditorSettings;
  onCursorChange?: (pos: { line: number; column: number }) => void;
  onReady?: (editor: monaco.editor.IStandaloneCodeEditor) => void;
  onSave?: (content: string) => void | Promise<void>;
  onChange?: (content: string) => void;
  /** Current live buffer, read once when the editor mounts. Keeps unsaved
   *  edits intact if this editor is remounted (e.g. restoring the terminal
   *  panel after maximizing it) instead of rolling back to `doc`. */
  getInitialContent?: () => string | undefined;
  rootPath?: string | undefined;
  active?: boolean | undefined;
  /** Cursor/selection/scroll saved for this path in a previous session. Read
   *  once at mount; a file opened later in the same session keeps whatever
   *  the live editor already has. */
  initialViewState?: EditorViewState | undefined;
  /** Called (debounced) whenever the cursor or viewport moves, and once more
   *  when this editor unmounts so closing a tab does not lose the position. */
  onViewStateChange?: ((state: EditorViewState) => void) | undefined;
}

// Cursor and scroll events arrive per keystroke / per wheel tick; the
// workspace registry is a JSON file, so a burst is coalesced into one write.
const VIEW_STATE_SAVE_DEBOUNCE_MS = 250;

export default function Editor({
  doc = "",
  langKey = "plaintext",
  path = "active_file.txt",
  settings,
  onCursorChange,
  onReady,
  onSave,
  onChange,
  getInitialContent,
  rootPath,
  active,
  initialViewState,
  onViewStateChange,
}: EditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const modelRef = useRef<monaco.editor.ITextModel | null>(null);
  const onSaveRef = useRef(onSave);
  const onChangeRef = useRef(onChange);
  const settingsRef = useRef(settings);
  const rootPathRef = useRef(rootPath);
  const getInitialContentRef = useRef(getInitialContent);
  getInitialContentRef.current = getInitialContent;
  const initialContentRef = useRef<string | undefined>(undefined);
  const lastDocRef = useRef<string | undefined>(undefined);
  // Captured once: the saved position belongs to the moment this editor was
  // created, not to whatever the latest render happens to pass down.
  const initialViewStateRef = useRef<EditorViewState | undefined>(initialViewState);
  const lastViewStateRef = useRef<EditorViewState | undefined>(initialViewState);
  // Scroll can only be applied once the container has been laid out, so a
  // restored viewport waits for the first frame this tab is visible.
  const pendingScrollRef = useRef<EditorViewState | undefined>(undefined);
  const viewStateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onViewStateChangeRef = useRef(onViewStateChange);
  // Tracks which feature wiring is active for this editor. LSP/lint providers
  // are intentionally attached only while a tab is active; hidden tabs keep
  // their Monaco model but do not spawn/hold language-server documents. This
  // prevents Java/Kotlin projects from starting several JDTLS/Kotlin LSP
  // processes for the same root when restored tabs render in the background.
  const appliedRootPathRef = useRef<string | undefined>(undefined);
  const appliedLangRef = useRef<string | null>(null);
  const lspCleanupRef = useRef<(() => void) | null>(null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { theme } = useTheme();

  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    onViewStateChangeRef.current = onViewStateChange;
  }, [onViewStateChange]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: one editor instance per path; langKey/doc/theme/rootPath apply through their own effects below
  useEffect(() => {
    if (!containerRef.current) return;

    try {
      mlog(
        `mount: path=${path} langKey=${langKey} docBytes=${doc.length} rootPath=${
          rootPathRef.current ?? "(none)"
        } active=${active}`,
      );
      setupMonaco();

      const uri = monaco.Uri.file(path);

      const initialContent = getInitialContentRef.current?.() ?? doc;
      initialContentRef.current = initialContent;
      lastDocRef.current = doc;

      const existingModel = monaco.editor.getModel(uri);
      const ownedModel = !existingModel;
      const model = existingModel ?? monaco.editor.createModel(initialContent, langKey, uri);

      modelRef.current = model;

      mlog(
        `model ${existingModel ? "reused" : "created"} for ${uri.toString()}: languageId=${model.getLanguageId()} valueBytes=${model.getValue().length}`,
      );

      const editor = monaco.editor.create(containerRef.current, {
        model,
        automaticLayout: true,
        theme: theme === "light" ? "merv-light" : "merv-dark",
        ...(settingsRef.current ? toMonacoOptions(settingsRef.current) : {}),
      });

      editorRef.current = editor;
      mlog(`editor instance created for ${path}`);

      const restoredView = initialViewStateRef.current;
      if (restoredView) {
        applyCursorState(editor, restoredView);
        pendingScrollRef.current = restoredView;
        mlog(`restored view state for ${path}: ${restoredView.line}:${restoredView.column}`);
      }

      // Cursor/scroll -> workspace state. Coalesced, and skipped when nothing
      // actually moved (a save, a tab switch or a re-render must not rewrite
      // the registry).
      const reportViewState = () => {
        const next = captureViewState(editor);
        if (sameViewState(next, lastViewStateRef.current)) return;
        lastViewStateRef.current = next;
        onViewStateChangeRef.current?.(next);
      };
      const scheduleViewState = () => {
        if (viewStateTimerRef.current !== null) return;
        viewStateTimerRef.current = setTimeout(() => {
          viewStateTimerRef.current = null;
          reportViewState();
        }, VIEW_STATE_SAVE_DEBOUNCE_MS);
      };

      // Save paths are the only moment file-on-disk linters (Checkstyle)
      // can see the user's latest edits, so nudge them once the write has
      // actually completed. Doing this per keystroke instead spawned a
      // multi-second JVM against stale content.
      const saveAndLint = async (content: string) => {
        await onSaveRef.current?.(content);
        lintOnSave(model);
      };

      const customActions = getCustomActions({
        onSave: async (content) => {
          const s = settingsRef.current;
          if (s?.formatOnSave) {
            await editor.getAction("editor.action.formatDocument")?.run();
            content = model.getValue();
          }
          if (onSaveRef.current) {
            mlog(`save requested for ${path}, bytes=${content.length}`);
            await saveAndLint(content);
          }
        },
      });

      customActions.forEach((action) => {
        const descriptor: monaco.editor.IActionDescriptor = {
          id: action.id,
          label: action.label,
          keybindings: action.keybindings,
          run: action.run,
        };

        if (action.contextMenuGroupId !== undefined) {
          descriptor.contextMenuGroupId = action.contextMenuGroupId;
        }
        if (action.contextMenuOrder !== undefined) {
          descriptor.contextMenuOrder = action.contextMenuOrder;
        }

        editor.addAction(descriptor);
      });

      editor.onDidChangeCursorPosition((e) => {
        onCursorChange?.({
          line: e.position.lineNumber,
          column: e.position.column,
        });
        scheduleViewState();
      });

      const scrollSub = editor.onDidScrollChange(scheduleViewState);

      const changeSub = model.onDidChangeContent(() => {
        // Keep this handler allocation-free: it runs on every keystroke, so
        // no per-edit logging or repeated full-document reads.
        onChangeRef.current?.(model.getValue());

        const s = settingsRef.current;
        if (s?.autoSave === "afterDelay") {
          if (autoSaveTimerRef.current) {
            clearTimeout(autoSaveTimerRef.current);
          }
          autoSaveTimerRef.current = setTimeout(async () => {
            mlog(`auto-save firing for ${path}`);
            if (s?.formatOnSave) {
              await editor.getAction("editor.action.formatDocument")?.run();
            }
            await saveAndLint(model.getValue());
          }, s.autoSaveDelay);
        }
      });

      editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.KeyF, () => {
        editor.getAction("editor.action.formatDocument")?.run();
      });

      const blurSub = editor.onDidBlurEditorWidget(() => {
        const s = settingsRef.current;
        if (s?.autoSave !== "onFocusChange") return;
        void saveAndLint(model.getValue());
      });

      const windowBlurHandler = () => {
        const s = settingsRef.current;
        if (s?.autoSave !== "onWindowChange") return;
        void saveAndLint(model.getValue());
      };
      window.addEventListener("blur", windowBlurHandler);

      onReady?.(editor);

      return () => {
        mlog(`unmount: disposing editor/model for ${path}`);
        lspCleanupRef.current?.();
        lspCleanupRef.current = null;
        appliedLangRef.current = null;
        appliedRootPathRef.current = undefined;
        if (autoSaveTimerRef.current) {
          clearTimeout(autoSaveTimerRef.current);
        }
        // Closing a tab is the last chance to record where the cursor was.
        if (viewStateTimerRef.current !== null) {
          clearTimeout(viewStateTimerRef.current);
          viewStateTimerRef.current = null;
          reportViewState();
        }
        changeSub.dispose();
        scrollSub.dispose();
        blurSub.dispose();
        window.removeEventListener("blur", windowBlurHandler);
        editor.dispose();
        // Only dispose models this mount created; a reused model may still be
        // attached to another editor instance (e.g. duplicate tab).
        if (ownedModel && monaco.editor.getModel(uri) === model) {
          model.dispose();
        }
      };
    } catch (error) {
      console.error("[MervCode] Failed to initialize Monaco editor:", error);
      console.error("[monaco] init failed for", { path, langKey });
      return undefined;
    }
  }, [path]);

  useEffect(() => {
    rootPathRef.current = rootPath;

    const model = modelRef.current;
    const editor = editorRef.current;
    if (!model || !editor) return;

    if (model.getLanguageId() !== langKey) {
      mlog(`language change: ${model.getLanguageId()} -> ${langKey} for ${path}`);
      monaco.editor.setModelLanguage(model, langKey);
      mlog(`monaco now sees languageId=${model.getLanguageId()} for ${path}`);
    }

    if (!active) {
      if (lspCleanupRef.current) {
        mlog(`language features suspended for inactive tab: ${path}`);
        lspCleanupRef.current();
        lspCleanupRef.current = null;
      }
      appliedRootPathRef.current = undefined;
      appliedLangRef.current = null;
      return;
    }

    const sameRoot = appliedRootPathRef.current === rootPath;
    const sameLang = appliedLangRef.current === langKey;
    if (lspCleanupRef.current && sameRoot && sameLang) return;

    lspCleanupRef.current?.();
    appliedRootPathRef.current = rootPath;
    appliedLangRef.current = langKey;
    lspCleanupRef.current = applyLanguageFeatures(langKey, editor, model, rootPath) ?? null;
    mlog(`language features active: lang=${langKey} root=${rootPath ?? "(auto)"} path=${path}`);
  }, [active, langKey, rootPath, path]);

  useEffect(() => {
    const model = modelRef.current;
    if (!model) return;
    // Only an intentional, external change to `doc` (file opened, workspace
    // restored, file reloaded from disk) should touch the model. At mount the
    // model was already seeded with the live buffer, which can be newer than
    // the persisted snapshot.
    if (lastDocRef.current === doc) return;
    lastDocRef.current = doc;

    if (model.getValue() !== doc) {
      mlog(
        `syncing model content for ${path} (model=${model.getValue().length}B, doc prop=${doc.length}B)`,
      );
      model.setValue(doc);
      // A full-buffer replace drops the cursor back to the top of the file;
      // put it back where the user was reading.
      const editor = editorRef.current;
      const last = lastViewStateRef.current;
      if (editor && last) applyCursorState(editor, last);
    }
  }, [doc, path]);

  useEffect(() => {
    monaco.editor.setTheme(theme === "light" ? "merv-light" : "merv-dark");
  }, [theme]);

  useEffect(() => {
    const editor = editorRef.current;
    const model = modelRef.current;
    if (!editor || !settings) return;

    editor.updateOptions(toMonacoOptions(settings));
    model?.updateOptions(toModelOptions(settings));
    // updateOptions can change values that affect the editor's pixel
    // dimensions (padding, lineHeight, minimap, scrollbar sizes) without
    // Monaco's automaticLayout ResizeObserver ever firing, since the
    // container element itself doesn't resize - only its internal layout
    // does. Forcing a layout() keeps the viewport/scroll metrics in sync.
    editor.layout();
  }, [settings]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !active) return;
    // Wait a frame so the container's display:none -> block transition
    // has actually taken effect before measuring it.
    const raf = requestAnimationFrame(() => {
      editor.layout();
      const pending = pendingScrollRef.current;
      if (pending) {
        pendingScrollRef.current = undefined;
        applyScrollState(editor, pending);
      }
      editor.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [active]);

  return <div ref={containerRef} className="w-full h-full min-h-0" />;
}
