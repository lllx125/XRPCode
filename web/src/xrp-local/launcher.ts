/**
 * The robot's start file and its fixed `/main.py` launcher (specs/xrp-local.md ->
 * "web/src/xrp-local/launcher.ts", issue #156).
 *
 * When the robot turns on it always runs one fixed start file (`/start.py`, else
 * `/start.blocks`). Run in the Coding Panel never changes what boots.
 */
import { RobotError, utf8Encode, type RobotSession } from "@xrpcode/core";

/** The start file is `/start.py`, or `/start.blocks` when there is no `/start.py`. */
export const START_PATHS = ["/start.py", "/start.blocks"];
export const LAUNCHER_MARKER = "xrpcode-main";
export const LAUNCHER_VERSION = 1;
/** Content of a new `/start.py` on a robot that has no program yet. */
export const STARTER_FILE = [
  "# start.py - this program runs every time the robot turns on.",
  "#",
  "# Like an Arduino sketch: code at the top runs once at power-on (setup).",
  "# To keep doing something, end with a loop, for example:",
  "#",
  "#     while True:",
  "#         ...",
  "#",
  "# Run (in XRPCode) runs the file you have open; it does not change this file.",
  "# To run another program at power-on, import or call it from here.",
  "",
].join("\n");

/**
 * The `/main.py` content: the official XRPWeb launcher (Bluetooth REPL only when the
 * `dupterm` slot is free, `stopByReset` via `/lib/ble/isrunning`, XRPLib reset at the end)
 * except that it runs the start file instead of a fixed path. 3-space indentation like XRPWeb.
 */
export const MAIN_LAUNCHER: string =
  `# ${LAUNCHER_MARKER} ${LAUNCHER_VERSION}: XRPCode boot launcher. Do not edit: put the program to run at boot in /start.py.\n` +
  "import os\n" +
  "import sys\n" +
  "FILE_PATH = '/lib/ble/isrunning'\n" +
  "doNothing = False\n" +
  "x = os.dupterm(None, 0)\n" +
  "if(x == None):\n" +
  "   import ble.blerepl\n" +
  "else:\n" +
  "   os.dupterm(x,0)\n" +
  "try:\n" +
  "   try:\n" +
  "      with open(FILE_PATH, 'r+b') as file:\n" +
  "         byte = file.read(1)\n" +
  "         if byte == b'\\x01':\n" +
  "            file.seek(0)\n" +
  "            file.write(b'\\x00')\n" +
  "            doNothing = True\n" +
  "   except OSError:\n" +
  "      pass\n" +
  "   if(not doNothing):\n" +
  "      names = os.listdir('/')\n" +
  "      name = None\n" +
  "      if 'start.py' in names:\n" +
  "         name = 'start.py'\n" +
  "      elif 'start.blocks' in names:\n" +
  "         name = 'start.blocks'\n" +
  "      if name:\n" +
  "         with open('/' + name, mode='r') as exfile:\n" +
  "            code = exfile.read()\n" +
  "         execCode = compile(code, name, 'exec')\n" +
  "         exec(execCode)\n" +
  "except Exception as e:\n" +
  "   sys.print_exception(e)\n" +
  "finally:\n" +
  "   try:\n" +
  "      import gc\n" +
  "      gc.collect()\n" +
  "      if 'XRPLib.resetbot' in sys.modules:\n" +
  "         del sys.modules['XRPLib.resetbot']\n" +
  "      import XRPLib.resetbot\n" +
  "   except ImportError:\n" +
  "      pass\n";

/**
 * The program path an official XRPWeb launcher (or our former `buildMainLauncher`) runs,
 * or `null` when `text` is not such a launcher (or is already ours).
 */
export function parseOfficialLauncher(text: string): string | null {
  if (text.includes(LAUNCHER_MARKER)) return null;
  if (!text.includes("/lib/ble/isrunning") || !text.includes("exec(")) return null;
  const m = /open\(\s*('[^'\n]*'|"(?:[^"\\\n]|\\.)*")\s*,\s*mode='r'\s*\)\s*as\s+exfile/.exec(text);
  if (!m) return null;
  const quoted = m[1];
  let path: string;
  if (quoted.startsWith("'")) path = quoted.slice(1, -1);
  else {
    try {
      path = JSON.parse(quoted) as string;
    } catch {
      return null;
    }
  }
  return path.startsWith("/") ? path : "/" + path;
}

/** The `/start.py` written when converting an official launcher: it runs `target` as before. */
export function startFileFor(target: string): string {
  return (
    "# Runs when the robot turns on. Created by XRPCode from the official XRPCode's /main.py.\n" +
    `with open(${JSON.stringify(target)}) as f:\n` +
    `    exec(compile(f.read(), ${JSON.stringify(target.replace(/^\//, ""))}, 'exec'))\n`
  );
}

export interface LauncherResult {
  changed: boolean;
  message: string | null;
}

/**
 * Makes the robot boot its start file, converting whatever `/main.py` was there so the
 * robot keeps booting the same program. Reads only `/main.py` and one listing of `/`.
 * Errors propagate (the caller ignores them and retries on the next session).
 */
export async function ensureStartLauncher(session: RobotSession): Promise<LauncherResult> {
  const names = new Set((await session.listDir("/")).map((e) => e.name));
  let text: string | null = null;
  if (names.has("main.py")) {
    try {
      text = new TextDecoder().decode(await session.readFile("/main.py"));
    } catch (e) {
      if (!(e instanceof RobotError && e.code === "not_found")) throw e;
    }
  }

  if (text !== null && text.includes(`${LAUNCHER_MARKER} ${LAUNCHER_VERSION}`)) {
    return { changed: false, message: null };
  }

  const hasStart = names.has("start.py") || names.has("start.blocks");
  let message: string | null = null;
  const target = text === null ? null : parseOfficialLauncher(text);

  if (text !== null && text.includes(LAUNCHER_MARKER)) {
    // An older launcher of ours: only /main.py is rewritten.
  } else if (target !== null) {
    if (!hasStart && !START_PATHS.includes(target) && target !== "/main.py") {
      await session.writeFile("/start.py", utf8Encode(startFileFor(target)));
      message = `This robot now runs /start.py when it turns on. It was set up by the official XRPCode, so /start.py runs ${target} as before.`;
    }
  } else if (text !== null) {
    if (!hasStart) {
      await session.rename("/main.py", "/start.py");
      message = "Your /main.py is now /start.py: the robot runs /start.py when it turns on.";
    } else {
      let name = "main_old.py";
      for (let i = 2; names.has(name); i++) name = `main_old${i}.py`;
      await session.rename("/main.py", "/" + name);
      message = `Your old /main.py was kept as ${name}. The robot runs /start.py when it turns on.`;
    }
  } else if (!hasStart) {
    await session.writeFile("/start.py", utf8Encode(STARTER_FILE));
  }

  await session.writeFile("/main.py", utf8Encode(MAIN_LAUNCHER));
  return { changed: true, message };
}
