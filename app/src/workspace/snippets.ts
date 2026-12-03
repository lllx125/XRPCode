/**
 * MicroPython snippets of the workspace sync (see `specs/coding-panel.md` ->
 * "app/src/workspace/snippets.ts").
 *
 * They follow the rules of Connection's snippets (`core/src/connection/snippets.ts`):
 * one compact line per item (< 160 characters, for Bluetooth), arguments passed
 * through `snippetCall` (JSON), one-space indentation. The fixed template before
 * the call line lets `FakeRobot` recognise them (`fake.handle(template, fn)`).
 */
import { SYSTEM_PATHS, snippetCall } from "@xrpcode/core";

/** Separator of path lists passed to a snippet as one string argument. */
const LIST_SEP = "\n";

/** Number of files hashed per `exec`, so one call stays short on slow links. */
export const HASH_BATCH = 20;

const WALK = String.raw`def _x(r,k):
 import os
 k=k.split('\n')
 def w(d):
  for e in os.ilistdir(d):
   p=d.rstrip('/')+'/'+e[0]
   if p in k:continue
   if e[1]==0x4000:w(p)
   else:print('%s\t%d'%(p,e[3] if len(e)>3 else 0))
 w(r)`;

/**
 * Prints `path\tsize` for every file below `root` (recursive `os.ilistdir`),
 * skipping the `skip` paths (files or whole folders; default: the system paths).
 */
export function snippetWalk(root = "/", skip: string[] = SYSTEM_PATHS): string {
  return snippetCall(WALK, [root, skip.join(LIST_SEP)]);
}

const HASH = String.raw`def _x(s):
 import hashlib,ubinascii
 for p in s.split('\n'):
  try:
   h=hashlib.sha256()
   with open(p,'rb') as f:
    while True:
     b=f.read(512)
     if not b:break
     h.update(b)
   print('%s\t%s'%(p,ubinascii.hexlify(h.digest()).decode()))
  except OSError:print('%s\t-'%p)`;

/**
 * For each path prints `path\t<sha256 hex>` (read in 512-byte chunks), or
 * `path\t-` if the file is missing. The caller hashes only files whose size
 * equals the base size (a size difference already proves a change).
 */
export function snippetHash(paths: string[]): string {
  return snippetCall(HASH, [paths.join(LIST_SEP)]);
}

/** Splits tab-separated output lines into `[first, second]` pairs (blank or malformed lines are dropped). */
export function parseLines(stdout: string): [string, string][] {
  const rows: [string, string][] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const tab = line.lastIndexOf("\t");
    if (tab > 0) rows.push([line.slice(0, tab), line.slice(tab + 1).trim()]);
  }
  return rows;
}
