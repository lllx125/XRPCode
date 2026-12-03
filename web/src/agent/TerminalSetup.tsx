// "Use your own Codex or Claude Code in a terminal": register the XRPCode MCP server with the CLIs.
import { useCallback, useEffect, useState } from "react";
import type { IntegrationsInfo } from "@xrpcode/core";
import { agentClient } from "./agent-client";

const NAMES = { codex: "Codex", claude: "Claude Code" } as const;

/** `only` shows a single CLI (used inside ProviderSetup). */
export function TerminalSetup({ only, workspace }: { only?: "codex" | "claude"; workspace?: string }) {
  const [info, setInfo] = useState<IntegrationsInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    agentClient.integrations().then(setInfo, (e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const change = async (cli: "codex" | "claude", register: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await agentClient.setIntegration(cli, register);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const copy = (text: string) => void navigator.clipboard?.writeText(text).catch(() => undefined);

  if (!info) return error ? <p role="alert" className="text-red-600">{error}</p> : null;
  const clis = (only ? [only] : (["codex", "claude"] as const)).filter((c): c is "codex" | "claude" => !!c);
  return (
    <section className="space-y-3 border-t pt-3">
      <h3 className="font-semibold">Use your own Codex or Claude Code in a terminal</h3>
      {clis.map((cli) => (
        <div key={cli} className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <strong>{NAMES[cli]}</strong>
            <span className="text-sm text-gray-600 dark:text-gray-400">
              {!info[cli].installed ? "not installed" : info[cli].registered ? "XRPCode added" : "XRPCode not added"}
            </span>
            {info[cli].installed &&
              (info[cli].registered ? (
                <button className="rounded border px-2 py-0.5" disabled={busy} onClick={() => change(cli, false)}>
                  Remove
                </button>
              ) : (
                <button className="rounded border px-2 py-0.5" disabled={busy} onClick={() => change(cli, true)}>
                  Add XRPCode to {NAMES[cli]}
                </button>
              ))}
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 select-all overflow-x-auto rounded bg-gray-100 p-1 text-sm dark:bg-gray-800">{info.commands[cli]}</code>
            <button className="rounded border px-2 py-0.5" onClick={() => copy(info.commands[cli])}>
              Copy
            </button>
          </div>
        </div>
      ))}
      <p className="text-sm text-gray-600 dark:text-gray-400">
        The XRPCode app must be running while the tools are used. Start the CLI inside the robot's workspace folder
        {workspace ? (
          <>
            {" "}
            <code>{workspace}</code>{" "}
            <button className="underline" onClick={() => copy(workspace)}>
              (copy)
            </button>
          </>
        ) : (
          " (~/XRPCode/<robot name>/)"
        )}
        .
      </p>
      {error && <p role="alert" className="text-red-600">{error}</p>}
    </section>
  );
}
