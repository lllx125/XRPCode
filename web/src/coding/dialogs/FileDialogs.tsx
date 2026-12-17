// Dialogs that create, upload or delete files and folders
// (specs/coding-panel.md -> "dialogs/"). XRPWeb equivalents: newfiledlg,
// newfolderdlg, uploadfiledlg, deleteconfirmdlg.
import { useState, type ReactNode } from "react";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { serializeBlocks } from "../blocks-format";
import { encodeText, exists, FileOpError, uploadFromComputer, validateName, withExtension, type NewFileType } from "../file-ops";
import { joinPath, type FileSource } from "../file-source";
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
  const [type, setType] = useState<NewFileType>("python");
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
        <select className={inputClass} value={type} onChange={(e) => setType(e.target.value as NewFileType)}>
          <option value="python">Python</option>
          <option value="blocks">Blockly</option>
          <option value="markdown">Markdown</option>
        </select>
      </Field>
      <FolderPicker source={source} value={dir} onChange={setDir} />
      <ErrorLine message={error} />
      <Actions onClose={onClose} confirm={t("xrpcode.coding.create", "Create")} onConfirm={create} />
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
      <p className="mb-2 text-sm text-muted">{t("xrpcode.coding.uploadTo", "Files go to {{folder}} (1 MB maximum each).", { folder })}</p>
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
