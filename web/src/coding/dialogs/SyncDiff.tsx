// Read-only Monaco diff of one file: folder version (left) vs robot version (right).
// Split out of SyncDialog so Monaco loads only when a file name is clicked.
import { useEffect, useRef } from "react";
import type { RobotSession } from "@xrpcode/core";
import { useTheme } from "@/site/theme";
import { ensureMonacoInitialized, monaco } from "../monaco/setup";
import { workspaceClient } from "../workspace-client";

const decode = (d: Uint8Array) => new TextDecoder().decode(d);

export function SyncDiff({ robotId, session, path }: { robotId: string; session: RobotSession | null; path: string }) {
  const { resolved } = useTheme();
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    let dispose = () => {};
    // A side that is missing (or the robot being offline) is shown as empty.
    const local = workspaceClient.read(robotId, path).then(decode, () => "");
    const robot = session ? session.readFile(path).then(decode, () => "") : Promise.resolve("");
    void Promise.all([local, robot, ensureMonacoInitialized()]).then(([l, r]) => {
      if (!alive || !host.current) return;
      const diff = monaco.editor.createDiffEditor(host.current, { readOnly: true, automaticLayout: true, renderSideBySide: true, theme: resolved === "dark" ? "vs-dark" : "vs" });
      const original = monaco.editor.createModel(l, "python");
      const modified = monaco.editor.createModel(r, "python");
      diff.setModel({ original, modified });
      dispose = () => {
        diff.dispose();
        original.dispose();
        modified.dispose();
      };
    });
    return () => {
      alive = false;
      dispose();
    };
  }, [robotId, session, path, resolved]);

  return <div ref={host} className="mt-3 h-56 w-full overflow-hidden rounded-lg border border-line" data-testid="sync-diff" />;
}
