// Robot console (specs/coding-panel.md -> "Console.tsx"): xterm.js showing the store's
// console buffer. The store receives the robot's bytes (see `ensureConsoleSubscription`),
// so output continues to accumulate while this component is unmounted.
import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import type { RobotSession } from "@xrpcode/core";
import { useTranslation } from "@/site/i18n";
import { useTheme } from "@/site/theme";
import { useCodingStore } from "./store";

const encoder = new TextEncoder();
/** Ctrl-C as typed in the terminal. */
const CTRL_C = "\x03";

/** The buffer as one terminal string (lines end with CRLF; the last line may be unfinished). */
const toTerminalText = (lines: string[]) => lines.join("\r\n");

export function Console({ robotKey, session, readOnly = false }: { robotKey: string; session: RobotSession | null; readOnly?: boolean }) {
  const { t } = useTranslation();
  const { resolved } = useTheme();
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fontSize = useCodingStore((s) => s.fontSize);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;

  useEffect(() => {
    if (!host.current) return;
    const terminal = new Terminal({ fontSize, convertEol: true, cursorBlink: true, theme: themeFor(resolved) });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(host.current);
    try {
      fit.fit();
    } catch {
      /* hidden container: fitted by the observer later */
    }
    term.current = terminal;

    // Initial buffer, then only the new suffix of every later change.
    let written = toTerminalText(useCodingStore.getState().robots[robotKey]?.console ?? []);
    terminal.write(written);
    const unsub = useCodingStore.subscribe((s) => {
      const now = toTerminalText(s.robots[robotKey]?.console ?? []);
      if (now === written) return;
      if (now.startsWith(written)) terminal.write(now.slice(written.length));
      else {
        // The ring dropped old lines or the buffer was cleared: redraw everything.
        terminal.reset();
        terminal.write(now);
      }
      written = now;
    });

    // Keystrokes go to the robot; Ctrl-C stops the program (transport stop rule).
    const input = terminal.onData((data) => {
      const s = sessionRef.current;
      if (!s || readOnlyRef.current) return; // #131: no console input while read-only
      if (data === CTRL_C) void s.stop();
      else void s.consoleWrite(encoder.encode(data));
    });
    const observer = new ResizeObserver(() => {
      try {
        fit.fit();
      } catch {
        /* zero-size */
      }
    });
    observer.observe(host.current);
    return () => {
      observer.disconnect();
      input.dispose();
      unsub();
      terminal.dispose();
      term.current = null;
    };
    // fontSize and theme are applied by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [robotKey]);

  useEffect(() => {
    if (term.current) term.current.options.fontSize = fontSize;
  }, [fontSize]);
  useEffect(() => {
    if (term.current) term.current.options.disableStdin = readOnly;
  }, [readOnly]);
  useEffect(() => {
    if (term.current) term.current.options.theme = themeFor(resolved);
  }, [resolved]);

  const copyAll = () => {
    const lines = useCodingStore.getState().robots[robotKey]?.console ?? [];
    void navigator.clipboard?.writeText(lines.join("\n"));
  };

  return (
    <div className="flex h-full flex-col bg-surface">
      <div className="flex items-center gap-2 border-b border-line bg-surface px-3 py-1">
        <span className="section-title">{t("xrpcode.coding.console", "Console")}</span>
        <button className="btn btn-ghost btn-sm" onClick={() => useCodingStore.getState().clearConsole(robotKey)}>
          {t("xrpcode.coding.clear", "Clear")}
        </button>
        <button className="btn btn-ghost btn-sm" onClick={copyAll}>
          {t("xrpcode.coding.copyAll", "Copy all")}
        </button>
        {!session && <span className="chip chip-warning ml-auto">{t("xrpcode.coding.consoleOffline", "Not connected")}</span>}
      </div>
      <div ref={host} className="min-h-0 flex-1 px-2 py-1" data-testid="console" />
    </div>
  );
}

function themeFor(mode: "light" | "dark") {
  return mode === "dark" ? { background: "#1e1e1e", foreground: "#d4d4d4" } : { background: "#ffffff", foreground: "#1f2937", cursor: "#1f2937" };
}
