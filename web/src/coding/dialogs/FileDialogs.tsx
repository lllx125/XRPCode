// Dialogs that create, copy, upload or delete files and folders
// (specs/coding-panel.md -> "dialogs/"). XRPWeb equivalents: newfiledlg, saveasdlg,
// copyfiledlg, newfolderdlg, uploadfiledlg, deleteconfirmdlg.
import { useState, type ReactNode } from "react";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { serializeBlocks } from "../blocks-format";
import { copyFile, encodeText, exists, FileOpError, saveAs, uploadFromComputer, validateName, withExtension } from "../file-ops";
import { joinPath, parentOf, baseName, type FileSource } from "../file-source";
import { Actions, ErrorLine, Field, FolderPicker, inputClass } from "./common";

/** Runs `fn`, showing a failure in the dialog instead of closing it. */
function useAction(setError: (m: string | null) => void) {
  return async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
}

export function NewFileDialog({ source, folder, onCreated, onClose }: { source: FileSource; folder: string; onCreated: (path: string, text: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [type, setType] = useState<"python" | "blocks">("python");
  const [dir, setDir] = useState(folder);
  const [error, setError] = useState<string | null>(null);
  const run = useAction(setError);
  const create = () =>
    run(async () => {
      const bad = validateName(name);
      if (bad) throw new FileOpError("invalid_name", bad);
      const path = joinPath(dir, withExtension(name, type));
      if (await exists(source, path)) throw new FileOpError("exists", t("xrpcode.coding.exists", "{{path}} already exists", { path }));
      const text = type === "blocks" ? serializeBlocks("", "{}") : "";
      await source.write(path, encodeText(text));
      onCreated(path, text);
      onClose();
    });
  return (
    <Modal title={t("xrpcode.coding.newFile", "New File")} onClose={onClose}>
      <Field label={t("xrpcode.coding.name", "Name")}>
        <input autoFocus className={inputClass} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label={t("xrpcode.coding.type", "Type")}>
        <select className={inputClass} value={type} onChange={(e) => setType(e.target.value as "python" | "blocks")}>
          <option value="python">Python</option>
          <option value="blocks">Blockly</option>
        </select>
      </Field>
      <FolderPicker source={source} value={dir} onChange={setDir} />
      <ErrorLine message={error} />
      <Actions onClose={onClose} confirm={t("xrpcode.coding.create", "Create")} onConfirm={create} />
    </Modal>
  );
}

export function SaveAsDialog({ source, robotKey, tab, onClose }: { source: FileSource; robotKey: string; tab: { path: string; text: string }; onClose: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(baseName(tab.path));
  const [dir, setDir] = useState(parentOf(tab.path));
  const [error, setError] = useState<string | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const run = useAction(setError);
  const save = () =>
    run(async () => {
      const bad = validateName(name);
      if (bad) throw new FileOpError("invalid_name", bad);
      const dst = joinPath(dir, name);
      if (!confirmOverwrite && (await exists(source, dst))) {
        setConfirmOverwrite(true);
        throw new FileOpError("exists", t("xrpcode.coding.overwritePrompt", "{{path}} exists. Press Save again to overwrite.", { path: dst }));
      }
      await saveAs(source, robotKey, tab, dst, true);
      onClose();
    });
  return (
    <Modal title={t("xrpcode.coding.saveAs", "Save As")} onClose={onClose}>
      <Field label={t("xrpcode.coding.name", "Name")}>
        <input autoFocus className={inputClass} value={name} onChange={(e) => (setName(e.target.value), setConfirmOverwrite(false))} />
      </Field>
      <FolderPicker source={source} value={dir} onChange={(d) => (setDir(d), setConfirmOverwrite(false))} />
      <ErrorLine message={error} />
      <Actions onClose={onClose} confirm={t("xrpcode.coding.save", "Save")} onConfirm={save} />
    </Modal>
  );
}

export function CopyFileDialog({ source, src, onDone, onClose }: { source: FileSource; src: string; onDone: (dst: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(baseName(src));
  const [dir, setDir] = useState(parentOf(src));
  const [error, setError] = useState<string | null>(null);
  const run = useAction(setError);
  const copy = () =>
    run(async () => {
      const bad = validateName(name);
      if (bad) throw new FileOpError("invalid_name", bad);
      const dst = joinPath(dir, name);
      await copyFile(source, src, dst); // refuses an existing destination
      onDone(dst);
      onClose();
    });
  return (
    <Modal title={t("xrpcode.coding.copyFile", "Copy")} onClose={onClose}>
      <Field label={t("xrpcode.coding.name", "Name")}>
        <input autoFocus className={inputClass} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <FolderPicker source={source} value={dir} onChange={setDir} />
      <ErrorLine message={error} />
      <Actions onClose={onClose} confirm={t("xrpcode.coding.copy", "Copy")} onConfirm={copy} />
    </Modal>
  );
}

export function NewFolderDialog({ source, folder, onDone, onClose }: { source: FileSource; folder: string; onDone: (path: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const run = useAction(setError);
  const create = () =>
    run(async () => {
      const bad = validateName(name);
      if (bad) throw new FileOpError("invalid_name", bad);
      const path = joinPath(folder, name);
      if (await exists(source, path)) throw new FileOpError("exists", t("xrpcode.coding.exists", "{{path}} already exists", { path }));
      await source.mkdir(path);
      onDone(path);
      onClose();
    });
  return (
    <Modal title={t("xrpcode.coding.newFolder", "New Folder")} onClose={onClose}>
      <Field label={t("xrpcode.coding.name", "Name")}>
        <input autoFocus className={inputClass} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <ErrorLine message={error} />
      <Actions onClose={onClose} confirm={t("xrpcode.coding.create", "Create")} onConfirm={create} />
    </Modal>
  );
}

export function UploadFilesDialog({ source, folder, initialFiles = [], onDone, onClose }: { source: FileSource; folder: string; initialFiles?: File[]; onDone: (paths: string[]) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [files, setFiles] = useState<File[]>(initialFiles);
  const [error, setError] = useState<string | null>(null);
  const run = useAction(setError);
  const upload = () =>
    run(async () => {
      const written = await uploadFromComputer(source, folder, files, async (name) => window.confirm(t("xrpcode.coding.overwriteFile", "{{name}} exists. Overwrite?", { name })));
      onDone(written);
      onClose();
    });
  return (
    <Modal title={t("xrpcode.coding.uploadFiles", "Upload Files")} onClose={onClose}>
      <p className="mb-2 text-sm">{t("xrpcode.coding.uploadTo", "Files go to {{folder}} (1 MB maximum each).", { folder })}</p>
      <input type="file" multiple data-testid="upload-input" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
      <ErrorLine message={error} />
      <Actions onClose={onClose} confirm={t("xrpcode.coding.upload", "Upload")} disabled={files.length === 0} onConfirm={upload} />
    </Modal>
  );
}

export function ConfirmDialog({ title, children, confirm, onConfirm, onClose }: { title: string; children: ReactNode; confirm: string; onConfirm: () => Promise<void> | void; onClose: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const run = useAction(setError);
  return (
    <Modal title={title} onClose={onClose}>
      <div className="text-sm">{children}</div>
      <ErrorLine message={error} />
      <Actions
        onClose={onClose}
        confirm={confirm}
        onConfirm={() =>
          run(async () => {
            await onConfirm();
            onClose();
          })
        }
      />
    </Modal>
  );
}

export function ViewPythonDialog({ python, onClose }: { python: string; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal title={t("xrpcode.coding.viewPython", "View Python")} onClose={onClose}>
      <pre className="max-h-96 overflow-auto rounded bg-neutral-100 p-2 text-xs dark:bg-neutral-800" data-testid="python-view">
        {python}
      </pre>
      <div className="mt-3 flex justify-end gap-2">
        <button className="rounded border px-3 py-1 text-sm" onClick={() => void navigator.clipboard?.writeText(python)}>
          {t("xrpcode.coding.copyText", "Copy")}
        </button>
        <button className="rounded border px-3 py-1 text-sm" onClick={onClose}>
          {t("xrpcode.coding.close", "Close")}
        </button>
      </div>
    </Modal>
  );
}

