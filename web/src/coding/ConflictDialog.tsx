// Local vs robot comparison for a sync conflict (specs/coding-panel.md -> "ConflictDialog").
import { useEffect, useRef, useState } from "react";
import type { RobotSession } from "@xrpcode/core";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { useTheme } from "@/site/theme";
import { Button } from "./dialogs/common";
import { ensureMonacoInitialized, monaco } from "./monaco/setup";

export interface ConflictDialogProps {
  path: string;
  /** The local (workspace) text. */
  localText: string;
  /** Used only to read the robot's version when the dialog opens. */
  session: RobotSession;
  onKeepMine: () => Promise<void> | void;
  onUseRobot: () => Promise<void> | void;
  onClose: () => void;
}

export function ConflictDialog({ path, localText, session, onKeepMine, onUseRobot, onClose }: ConflictDialogProps) {
  const { t } = useTranslation();
  const { resolved } = useTheme();
  const host = useRef<HTMLDivElement>(null);
  const [robotText, setRobotText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The robot's content is fetched only now, not when the conflict was detected.
  useEffect(() => {
    let alive = true;
    session
      .readFile(path)
      .then((d) => alive && setRobotText(new TextDecoder().decode(d)))
      .catch((e) => alive && setError(String(e.message ?? e)));
    return () => {
      alive = false;
    };
  }, [session, path]);

  useEffect(() => {
    if (robotText === null || !host.current) return;
    let dispose = () => {};
    void ensureMonacoInitialized().then(() => {
      if (!host.current) return;
      const diff = monaco.editor.createDiffEditor(host.current, { readOnly: true, automaticLayout: true, renderSideBySide: true, theme: resolved === "dark" ? "vs-dark" : "vs" });
      const original = monaco.editor.createModel(localText, "python");
      const modified = monaco.editor.createModel(robotText, "python");
      diff.setModel({ original, modified });
      dispose = () => {
        diff.dispose();
        original.dispose();
        modified.dispose();
      };
    });
    return () => dispose();
  }, [robotText, localText, resolved]);

  const act = async (fn: () => Promise<void> | void) => {
    try {
      await fn();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Modal title={t("xrpcode.coding.conflictTitle", "Conflict: {{path}}", { path })} onClose={onClose}>
      <p className="mb-2 text-sm text-muted">{t("xrpcode.coding.conflictHelp", "Left: your version. Right: the robot's version.")}</p>
      <div ref={host} className="h-72 w-full overflow-hidden rounded-lg border border-line" data-testid="conflict-diff" />
      {error && <p role="alert" className="banner banner-danger mt-2">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onClose}>{t("xrpcode.coding.cancel", "Cancel")}</Button>
        <Button onClick={() => void act(onUseRobot)}>{t("xrpcode.coding.useRobot", "Use robot version")}</Button>
        <Button primary onClick={() => void act(onKeepMine)}>
          {t("xrpcode.coding.keepMine", "Keep mine")}
        </Button>
      </div>
    </Modal>
  );
}
