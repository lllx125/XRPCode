// What is selected in the open code editor, for the agent's page bridge (#189).
// Kept apart from PythonEditor so that reading it does not load Monaco.

export interface EditorSelection {
  text: string;
  startLine: number;
  endLine: number;
}

let reader: (() => EditorSelection | null) | null = null;

/** The mounted editor registers its reader here and clears it (`null`) when it closes. */
export function setSelectionReader(fn: (() => EditorSelection | null) | null): void {
  reader = fn;
}

/** The selected code, or `null` without an editor or with an empty selection. */
export function editorSelection(): EditorSelection | null {
  return reader?.() ?? null;
}
