// In-memory FileSource used by the coding tests.
import type { DirEntry } from "@xrpcode/core";
import type { FileSource } from "@/coding/file-source";

export class MemorySource implements FileSource {
  readonly kind = "robot" as const;
  files = new Map<string, Uint8Array>();
  dirs = new Set<string>(["/"]);

  constructor(init: Record<string, string> = {}) {
    for (const [p, t] of Object.entries(init)) this.put(p, t);
  }
  put(path: string, text: string) {
    this.files.set(path, Uint8Array.from(new TextEncoder().encode(text)));
    for (let d = path.slice(0, path.lastIndexOf("/")); d; d = d.slice(0, d.lastIndexOf("/"))) this.dirs.add(d);
  }
  text(path: string) {
    return new TextDecoder().decode(this.files.get(path));
  }
  async list(path: string): Promise<DirEntry[]> {
    if (!this.dirs.has(path)) throw new Error("ENOENT");
    const prefix = path === "/" ? "/" : path + "/";
    const out = new Map<string, DirEntry>();
    for (const [p, d] of this.files)
      if (p.startsWith(prefix)) {
        const rest = p.slice(prefix.length);
        const i = rest.indexOf("/");
        if (i < 0) out.set(rest, { name: rest, type: "file", size: d.length });
        else out.set(rest.slice(0, i), { name: rest.slice(0, i), type: "dir", size: 0 });
      }
    for (const d of this.dirs) if (d !== path && d.startsWith(prefix) && !d.slice(prefix.length).includes("/")) out.set(d.slice(prefix.length), { name: d.slice(prefix.length), type: "dir", size: 0 });
    return [...out.values()];
  }
  async read(path: string) {
    const d = this.files.get(path);
    if (!d) throw new Error("ENOENT");
    return d;
  }
  async write(path: string, data: Uint8Array) {
    this.put(path, "");
    this.files.set(path, data);
  }
  async rename(a: string, b: string) {
    this.files.set(b, this.files.get(a)!);
    this.files.delete(a);
  }
  async remove(path: string) {
    this.files.delete(path);
  }
  async mkdir(path: string) {
    this.dirs.add(path);
  }
}
