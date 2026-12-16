// Save and Run flows (specs/coding-panel.md -> "run.ts" and "Save"); XRPWeb run flow.
// UI interaction (alerts, power dialog, conflict dialog) is injected through `RunUi`,
// so the flow itself is plain async code that tests can drive.
import { RobotBusyError, type RobotSession } from "@xrpcode/core";
import { checkPower } from "@/robot-setup/power";
import { deleteDraft } from "./drafts";
import { encodeText } from "./file-ops";
import type { FileSource } from "./file-source";
import { useCodingStore } from "./store";
import { workspaceClient } from "./workspace-client";

export interface RunUi {
  /** Shows a message (XRPWeb alerts: `no-editor-run`, `XRP-not-connected`, busy). */
  alert(message: string): void;
  /** Shows the power dialog; resolves `true` for "Run anyway", `false` for "Cancel". */
  confirmPower(state: "switch_off" | "battery_low"): Promise<boolean>;
  /** Opens the conflict dialog for these paths. */
  conflict(paths: string[]): void;
}

export interface PanelContext {
  robotKey: string;
  mode: "app" | "browser";
  /** Robot id in app mode (workspace API); null in browser mode. */
  robotId: string | null;
  session: RobotSession | null;
  source: FileSource;
  ui: RunUi;
}

const store = () => useCodingStore.getState();

/**
 * Saves one tab. Browser mode writes to the robot. App mode writes the local workspace,
 * then uploads that file when the robot is connected; a conflict opens the conflict dialog
 * (the local save is kept either way). Returns the conflicting paths.
 */
export async function saveTab(ctx: PanelContext, path: string): Promise<string[]> {
  const tab = store().robots[ctx.robotKey]?.tabs.find((t) => t.path === path);
  if (!tab || tab.kind === "binary") return [];
  await ctx.source.write(path, encodeText(tab.text));
  store().markSaved(ctx.robotKey, path, tab.text);
  await deleteDraft(ctx.robotKey, path).catch(() => undefined);
  if (ctx.mode === "app" && ctx.robotId && ctx.session) {
    const result = await workspaceClient.upload(ctx.robotId, [path]);
    if (result.conflicts.length) ctx.ui.conflict(result.conflicts);
    return result.conflicts;
  }
  return [];
}

/** Saves every dirty tab (XRPWeb `saveAllUnsavedEditors`). Returns all conflicting paths. */
export async function saveAll(ctx: PanelContext): Promise<string[]> {
  const conflicts: string[] = [];
  for (const tab of store().robots[ctx.robotKey]?.tabs ?? []) {
    if (tab.dirty) conflicts.push(...(await saveTab(ctx, tab.path)));
  }
  return conflicts;
}

/** The Run button / F5. `path` is the active tab (null: none). */
export async function runFile(ctx: PanelContext, path: string | null): Promise<void> {
  const { session, ui } = ctx;
  if (!path || !/\.(py|blocks)$/.test(path)) return ui.alert("no-editor-run");
  if (!session) return ui.alert("XRP-not-connected");
  if (session.running) return;

  // 2. Power check: the dialog decides whether to continue.
  const power = await checkPower(session);
  if (power !== "ok" && !(await ui.confirmPower(power))) return;

  // 3. Save all dirty tabs (their saving already uploads in app mode).
  if ((await saveAll(ctx)).length) return; // conflict dialog is open: user resolves, then runs again

  // 4. App mode: upload every locally changed file so imported modules are current.
  if (ctx.mode === "app" && ctx.robotId) {
    const result = await workspaceClient.upload(ctx.robotId);
    if (result.conflicts.length) return ui.conflict(result.conflicts);
  }

  // 5. Local marker line (dimmed, not sent to the robot), then run the open file only (#156:
  //    Run never touches /main.py; the boot launcher runs the start file).
  store().appendConsole(ctx.robotKey, `\r\n\x1b[2m[Run] ${path}\x1b[0m\r\n`);
  try {
    // A .blocks file runs as Python: the Python part precedes the comment block.
    await session.run(path, (bytes) => store().appendConsole(ctx.robotKey, bytes));
  } catch (e) {
    if (e instanceof RobotBusyError) ui.alert("The robot is busy (another device is controlling it)");
    else throw e;
  }
}
