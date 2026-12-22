// Monaco editor for text files (specs/coding-panel.md -> "PythonEditor.tsx"); port of the
// editor part of XRPWeb `MonacoEditor.tsx` (Google Drive logic removed).
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTheme } from "@/site/theme";
import { pythonChecksUnavailable, subscribePythonChecks } from "./monaco/lsp-status";
import { setSelectionReader } from "./editor-selection";
import { ensureMonacoInitialized, monaco } from "./monaco/setup";
import { DEFAULT_FONT_SIZE, useCodingStore } from "./store";

export interface PythonEditorProps {
  /** Absolute robot path; the model URI is `file:///workspace<path>` so Pyright resolves imports between open files. */
  path: string;
  text: string;
  onChange: (text: string) => void;
  language?: "python" | "json" | "plaintext" | "markdown";
  fontSize: number;
  readOnly?: boolean;
  /** Ctrl/Cmd+S. */
  onSave?: () => void;
  /** F5. */
  onRun?: () => void;
}

export function PythonEditor({ path, text, onChange, language = "python", fontSize, readOnly, onSave, onRun }: PythonEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const { resolved } = useTheme();
  const [ready, setReady] = useState(false);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  // Set when the Pyright worker could not start (issue #87): editing works, checks do not.
  const checksUnavailable = useSyncExternalStore(subscribePythonChecks, pythonChecksUnavailable);
  // Latest callbacks for the long-lived editor actions.
  const cbs = useRef({ onChange, onSave, onRun });
  cbs.current = { onChange, onSave, onRun };

  useEffect(() => {
    let alive = true;
    ensureMonacoInitialized()
      .then(() => alive && setReady(true))
      .catch((e) => console.error("Monaco failed to initialize", e));
    return () => {
      alive = false;
    };
  }, []);

  // One editor + one model per open file; both are disposed when the tab closes.
  useEffect(() => {
    if (!ready || !host.current) return;
    const uri = monaco.Uri.parse(`file:///workspace${path}`);
    const model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(text, language, uri);
    if (model.getValue() !== text) model.setValue(text);
    const editor = monaco.editor.create(host.current, {
      model,
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize,
      readOnly,
      theme: resolved === "dark" ? "vs-dark" : "vs",
    });
    editorRef.current = editor;
    // The agent's page bridge may ask what is selected (#189).
    setSelectionReader(() => {
      const range = editor.getSelection();
      if (!range || range.isEmpty()) return null;
      return { text: model.getValueInRange(range), startLine: range.startLineNumber, endLine: range.endLineNumber };
    });
    const sub = model.onDidChangeContent(() => cbs.current.onChange(model.getValue()));
    editor.addAction({
      id: "xrpcode.save",
      label: "Save",
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
      contextMenuGroupId: "navigation",
      contextMenuOrder: 1.5,
      run: () => cbs.current.onSave?.(),
    });
    editor.addAction({
      id: "xrpcode.run",
      label: "Run",
      keybindings: [monaco.KeyCode.F5],
      run: () => cbs.current.onRun?.(),
    });
    // Font size keys (#159): the panel handles them too, but Monaco swallows key events while focused.
    const fonts = () => useCodingStore.getState();
    const mod = monaco.KeyMod.CtrlCmd;
    editor.addCommand(mod | monaco.KeyCode.Equal, () => fonts().setFontSize(fonts().fontSize + 1));
    editor.addCommand(mod | monaco.KeyMod.Shift | monaco.KeyCode.Equal, () => fonts().setFontSize(fonts().fontSize + 1));
    editor.addCommand(mod | monaco.KeyCode.NumpadAdd, () => fonts().setFontSize(fonts().fontSize + 1));
    editor.addCommand(mod | monaco.KeyCode.Minus, () => fonts().setFontSize(fonts().fontSize - 1));
    editor.addCommand(mod | monaco.KeyCode.NumpadSubtract, () => fonts().setFontSize(fonts().fontSize - 1));
    editor.addCommand(mod | monaco.KeyCode.Digit0, () => fonts().setFontSize(DEFAULT_FONT_SIZE));
    // XRPWeb's Ctrl+K organize-imports binding is registered by the Pyright extension (see setup.ts).
    return () => {
      setSelectionReader(null);
      sub.dispose();
      editor.dispose();
      model.dispose();
      editorRef.current = null;
    };
    // text / fontSize / theme are applied by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, path]);

  // External change (reload from robot, conflict resolution).
  useEffect(() => {
    const model = editorRef.current?.getModel();
    if (model && model.getValue() !== text) model.setValue(text);
  }, [text]);

  useEffect(() => {
    editorRef.current?.updateOptions({ fontSize, readOnly });
  }, [fontSize, readOnly]);

  useEffect(() => {
    monaco.editor?.setTheme(resolved === "dark" ? "vs-dark" : "vs");
  }, [resolved, ready]);

  return (
    <div className="relative h-full w-full">
      <div ref={host} className="h-full w-full" data-testid="python-editor" />
      {checksUnavailable && language === "python" && (
        <div className="pointer-events-none absolute bottom-1 right-3 rounded border border-line bg-surface px-2 py-0.5 text-xs text-muted" role="status">
          Python checks unavailable
        </div>
      )}
    </div>
  );
}

export default PythonEditor;
