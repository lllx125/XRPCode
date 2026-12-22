/**
 * MicroPython source strings sent to the robot by `ReplRobotSession`
 * (see `specs/connection.md` → "snippets.ts").
 *
 * Rules (also followed by other modules' snippets):
 *  - Each snippet prints compact JSON or plain lines, small enough for the
 *    Bluetooth output limit (< 160 characters per line, see the spec).
 *  - String arguments are embedded with `JSON.stringify`, which yields valid
 *    Python string literals.
 *  - Snippets with arguments are written as a function `_x` followed by one
 *    call line `_x(*<JSON array of arguments>)` (see `snippetCall`). The text
 *    before the call line is a fixed template, so tests (`FakeRobot`) can
 *    recognise a snippet and read its arguments without running Python, and
 *    the user's global namespace is not polluted.
 *  - Indentation is one space to keep uploads small (Bluetooth is slow).
 */

import { RobotError } from "./types";

/** Separator between a snippet's fixed template and its argument call. */
export const SNIPPET_CALL_MARKER = "\n_x(*";

/** Values that can be passed to a snippet (JSON strings and integers are valid Python). */
export type SnippetArg = string | number;

/**
 * Appends the call `_x(*[args...])` to a body that defines `def _x(...)`.
 * Arguments must be strings or finite numbers.
 */
export function snippetCall(body: string, args: SnippetArg[]): string {
  for (const a of args) {
    if (typeof a === "number" && !Number.isFinite(a)) throw new Error("Snippet arguments must be finite numbers");
  }
  return body + SNIPPET_CALL_MARKER + JSON.stringify(args) + ")";
}

/**
 * Inverse of `snippetCall`: splits a snippet into its template (everything
 * before the call line) and its arguments. `null` if `code` has no call line.
 */
export function parseSnippetCall(code: string): { template: string; args: SnippetArg[] } | null {
  const idx = code.lastIndexOf(SNIPPET_CALL_MARKER);
  if (idx < 0 || !code.endsWith(")")) return null;
  try {
    const args = JSON.parse(code.slice(idx + SNIPPET_CALL_MARKER.length, -1));
    if (!Array.isArray(args)) return null;
    return { template: code.slice(0, idx), args };
  } catch {
    return null;
  }
}

/**
 * Robot information, printed as **two** lines of compact JSON (one line
 * would exceed the 160-character Bluetooth limit with a long name, model and
 * SSID; `parseInfoOutput` merges them):
 *
 *   {"id","name","model","fw"}
 *   {"lib","svc","cfg","ssid","conn","ip"}   (`cfg`…`ip` are the `wifi` part)
 *
 * - `id`: hex of `machine.unique_id()`. `model`: `sys.implementation._machine`.
 * - `fw`: first three version numbers, plus `-preview` when the 4th part is set.
 * - `lib`: text between the first pair of quotes of `/lib/XRPLib/version.py`
 *   (read as text, not imported, so XRPLib is not loaded), or `null`.
 * - `svc`: `/lib/xrpcode/VERSION`, or `null`. `name`: from the config file, or `null`.
 * - `cfg`/`ssid`: from the config file; `conn`/`ip` from `network.WLAN(STA_IF)`
 *   only if the interface is already active (never turns Wi-Fi on).
 */
export const SNIPPET_INFO = String.raw`def _x():
 import sys,json,machine,ubinascii
 def r(p):
  try:
   with open(p) as f:return f.read()
  except OSError:return None
 def q(s):
  for i in range(len(s or '')):
   if s[i] in '"\'':
    j=s.find(s[i],i+1)
    return s[i+1:j] if j>i else None
 c=r('/lib/xrpcode/config.json')
 try:c=json.loads(c) if c else {}
 except ValueError:c={}
 if not isinstance(c,dict):c={}
 w=c.get('wifi')
 if not isinstance(w,dict):w={}
 s=r('/lib/xrpcode/VERSION')
 v=sys.implementation.version
 n=False;ip=None
 try:
  import network
  x=network.WLAN(network.STA_IF)
  if x.active():
   n=x.isconnected()
   if n:ip=x.ifconfig()[0]
 except Exception:pass
 d=lambda o:print(json.dumps(o,separators=(',',':')))
 d({'id':ubinascii.hexlify(machine.unique_id()).decode(),'name':c.get('name'),'model':sys.implementation._machine,'fw':'.'.join(map(str,v[:3]))+('-preview' if len(v)>3 and v[3] else '')})
 d({'lib':q(r('/lib/XRPLib/version.py')),'svc':s.strip() if s else None,'cfg':bool(w.get('ssid')),'ssid':w.get('ssid'),'conn':n,'ip':ip})
_x()`;

const LIST_DIR = String.raw`def _x(p):
 import os
 for e in os.ilistdir(p):
  print('%s\t%s\t%d'%(e[0],'d' if e[1]==0x4000 else 'f',e[3] if len(e)>3 else 0))`;

/** Prints one line per entry: `name\ttype\tsize` (type `f` or `d`). */
export function snippetListDir(path: string): string {
  return snippetCall(LIST_DIR, [path]);
}

const STAT = String.raw`def _x(p):
 import os
 try:print(os.stat(p)[6])
 except OSError:print(-1)`;

/** Prints the size of `path`, or `-1` if it does not exist. */
export function snippetStat(path: string): string {
  return snippetCall(STAT, [path]);
}

const READ_CHUNK = String.raw`def _x(p,o,n):
 import ubinascii
 with open(p,'rb') as f:
  f.seek(o)
  print(ubinascii.b2a_base64(f.read(n)).decode().strip())`;

/** Prints base64 of `size` bytes of `path` starting at `offset`. */
export function snippetReadFileChunk(path: string, offset: number, size: number): string {
  return snippetCall(READ_CHUNK, [path, offset, size]);
}

const WRITE_CHUNK = String.raw`def _x(p,o,d):
 import ubinascii
 with open(p,'wb' if o==0 else 'ab') as f:f.write(ubinascii.a2b_base64(d))`;

/**
 * Writes the base64-decoded bytes to `path`: mode `"wb"` (truncate) when
 * `offset == 0`, else `"ab"` (append). No output.
 */
export function snippetWriteFileChunk(path: string, offset: number, b64: string): string {
  return snippetCall(WRITE_CHUNK, [path, offset, b64]);
}

const RENAME = String.raw`def _x(a,b):
 import os
 os.rename(a,b)`;

/** Renames (moves) `src` to `dst`, replacing an existing file at `dst` (littlefs). */
export function snippetRename(src: string, dst: string): string {
  return snippetCall(RENAME, [src, dst]);
}

const REMOVE = String.raw`def _x(p):
 import os
 if os.stat(p)[0]&0x4000:os.rmdir(p)
 else:os.remove(p)`;

/** Removes a file or an empty directory. */
export function snippetRemove(path: string): string {
  return snippetCall(REMOVE, [path]);
}

const MKDIR = String.raw`def _x(p):
 import os
 try:os.mkdir(p)
 except OSError as e:
  if e.args[0]!=17:raise`;

/** Creates a directory; no error if it already exists (EEXIST = 17). */
export function snippetMkdir(path: string): string {
  return snippetCall(MKDIR, [path]);
}

/**
 * Resets motors and servos like the official `main.py` `finally` block:
 * re-imports `XRPLib.resetbot`. No output; ignores a missing XRPLib.
 */
export const SNIPPET_RESET_BOT = String.raw`import sys
if 'XRPLib.resetbot' in sys.modules:del sys.modules['XRPLib.resetbot']
try:import XRPLib.resetbot
except ImportError:pass`;

/** Indented copy of `SNIPPET_RESET_BOT` for the `finally` block of `snippetRun`. */
const RESET_BOT_IN_FINALLY = SNIPPET_RESET_BOT.split("\n")
  .map((line) => "  " + line)
  .join("\n");

/** Body lines (one space deep) of the official memory clean-up before a program; `g` = the globals. */
const CLEAN_UP = String.raw` import sys
 for k in list(sys.modules):
  if not(k=='ble' or k.startswith('ble.') or k.startswith('XRPLib') or k.startswith('xrpcode')):del sys.modules[k]
 g=globals()
 for k in list(g):
  if not k.startswith('__'):del g[k]
 import gc
 gc.collect()`;

/** Only the clean-up of `snippetRun`: sent before source code that is not a file on the robot (#186). */
export const SNIPPET_PREPARE_RUN = `def _x():\n${CLEAN_UP}\n_x()`;

const RUN = String.raw`def _x(p):
${CLEAN_UP}
 try:
  exec(compile(open(p).read(),p,'exec'),g)
 finally:
${RESET_BOT_IN_FINALLY}`;

/**
 * Runs the program at `path` in the REPL's global namespace:
 *  1. The official memory clean-up (XRPWeb `executeLines`): deletes every
 *     module from `sys.modules` except `ble`, `ble.*`, `XRPLib*` and
 *     `xrpcode*` (our robot service), deletes user globals, `gc.collect()`,
 *     so a second run does not run out of memory and edited imported files
 *     are reloaded.
 *  2. `exec(compile(open(path).read(), path, "exec"))` in `try`/`finally`
 *     that runs the reset-bot code.
 */
export function snippetRun(path: string): string {
  return snippetCall(RUN, [path]);
}

/** Blinks the on-board LED 6 times over 3 s. */
export const SNIPPET_IDENTIFY = String.raw`def _x():
 import time
 from machine import Pin
 l=Pin('LED',Pin.OUT)
 for i in range(12):
  l.toggle()
  time.sleep_ms(250)
 l.off()
_x()`;

const LEASE_CLAIM = String.raw`def _x(i,t,k):
 try:
  from xrpcode import console as _c
  print(_c.claim(i,t,k))
 except (ImportError,AttributeError):print('{"r":"none","t":null}')`;

/**
 * Claims the controller lease of the robot service (#131). Prints one JSON
 * line `{"r": "granted" | "replaced_same" | "taken_over" | "busy" | "none",
 * "t": <holder transport> | null}`; `none` when XRP local is not installed.
 */
export function SNIPPET_LEASE_CLAIM(clientId: string, transport: "usb" | "bluetooth", takeover: boolean): string {
  return snippetCall(LEASE_CLAIM, [clientId, transport, takeover ? 1 : 0]);
}

/** Result of `SNIPPET_LEASE_CLAIM`. */
export interface LeaseClaim {
  r: "granted" | "replaced_same" | "taken_over" | "busy" | "none";
  t: "usb" | "wifi" | "bluetooth" | null;
}

/** Parses the output of `SNIPPET_LEASE_CLAIM`; anything else throws `RobotError("protocol")`. */
export function parseLeaseClaim(stdout: string): LeaseClaim {
  try {
    const v = JSON.parse(stdout.trim().split(/\r?\n/).pop() ?? "");
    const results = ["granted", "replaced_same", "taken_over", "busy", "none"];
    const kinds = ["usb", "wifi", "bluetooth"];
    if (v && results.includes(v.r) && (v.t === null || kinds.includes(v.t))) return { r: v.r, t: v.t };
  } catch {
    // fall through
  }
  throw new RobotError("protocol", "Invalid lease claim reply: " + stdout.slice(0, 200));
}

const LEASE_RELEASE = String.raw`def _x(i):
 try:
  from xrpcode import console as _c
  _c.release(i)
 except (ImportError,AttributeError):pass`;

/** Releases the controller lease if `clientId` holds it; prints nothing (#131). */
export function SNIPPET_LEASE_RELEASE(clientId: string): string {
  return snippetCall(LEASE_RELEASE, [clientId]);
}
