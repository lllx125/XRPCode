// Pick and run a program from the panel (for phones, where the Code page is not used).
import { useCallback, useEffect, useState } from "react";
import { RefreshCw, Play, Square } from "lucide-react";
import { utf8Decode, type RobotSession } from "@xrpcode/core";
import { useTranslation } from "@/site/i18n";

const storageKey = (robotId: string | null) => "xrpcode.control.program." + (robotId ?? "");

export function ProgramBar({ session, robotId }: { session: RobotSession | null; robotId: string | null }) {
  const { t } = useTranslation();
  const [files, setFiles] = useState<string[]>([]);
  const [selected, setSelected] = useState<string>(() => {
    try {
      return localStorage.getItem(storageKey(robotId)) ?? "";
    } catch {
      return "";
    }
  });
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState<string[]>([]);

  /** One `listDir("/")`; also run again by the refresh button. */
  const refresh = useCallback(async () => {
    if (!session || session.running) return; // commands are refused while a program runs
    try {
      const entries = await session.listDir("/");
      setFiles(entries.filter((e) => e.type === "file" && /\.(py|blocks)$/.test(e.name)).map((e) => "/" + e.name).sort());
    } catch {
      setFiles([]);
    }
  }, [session]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const choose = (path: string) => {
    setSelected(path);
    try {
      localStorage.setItem(storageKey(robotId), path);
    } catch {
      /* ignore */
    }
  };

  const run = async () => {
    if (!session || !selected) return;
    setOutput([]);
    setRunning(true);
    let text = "";
    try {
      await session.run(selected, (data) => {
        text += utf8Decode(data);
        setOutput(text.split(/\r?\n/).filter(Boolean).slice(-3)); // last 3 lines
      });
    } catch (e) {
      setOutput([(e as Error).message]);
    } finally {
      setRunning(false);
    }
  };

  const disabled = !session;
  return (
    <div className="border-b border-line bg-surface/60 px-3 py-2 text-sm">
      <div className="flex items-center gap-2">
        <select
          aria-label={t("xrpcode.control.program", "Program")}
          className="input min-w-0 flex-1"
          disabled={disabled || running}
          value={selected}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">{t("xrpcode.control.selectProgram", "Select a program")}</option>
          {/* keep a remembered program selectable before the list loads */}
          {selected && !files.includes(selected) && <option value={selected}>{selected}</option>}
          {files.map((f) => (
            <option key={f} value={f}>{f}</option>
          ))}
        </select>
        <button type="button" aria-label={t("xrpcode.control.refreshPrograms", "Refresh programs")} className="icon-btn border border-line bg-surface" disabled={disabled || running} onClick={() => void refresh()}>
          <RefreshCw size={16} />
        </button>
        {running ? (
          <button type="button" className="btn btn-danger" onClick={() => void session?.stop()}>
            <Square size={14} /> {t("xrpcode.control.stop", "Stop")}
          </button>
        ) : (
          <button type="button" className="btn btn-primary" disabled={disabled || !selected} onClick={() => void run()}>
            <Play size={14} /> {t("xrpcode.control.run", "Run")}
          </button>
        )}
      </div>
      {output.length > 0 && <pre className="mt-2 rounded-lg bg-surface-2 px-3 py-2 font-mono text-xs text-muted whitespace-pre-wrap">{output.join("\n")}</pre>}
    </div>
  );
}
