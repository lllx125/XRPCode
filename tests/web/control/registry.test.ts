import { beforeEach, describe, expect, it, vi } from "vitest";
import { RobotError, utf8Decode, utf8Encode } from "@xrpcode/core";
import {
  cachedPanels, createPanel, getSelection, loadPanels, PanelExistsError, panelPathFor, resolveSelection, setSelection,
} from "../../../web/src/control/registry";
import { DEFAULT_LAYOUT } from "../../../web/src/control/default-layout";

const lay = (title: string) => JSON.stringify({ version: 1, title, widgets: [{ type: "label", x: 0, y: 0, w: 1, h: 1, text: title }] });
function session(files: Record<string, string>, dir: string[] | null = Object.keys(files).filter((p) => p.startsWith("/panels/")).map((p) => p.slice(8))): any {
  return {
    listDir: vi.fn(async () => {
      if (dir === null) throw new RobotError("not_found");
      return dir.map((name) => ({ name, type: "file", size: 1 }));
    }),
    readFile: vi.fn(async (p: string) => {
      if (!(p in files)) throw new RobotError("not_found");
      return utf8Encode(files[p]);
    }),
    writeFile: vi.fn(async () => {}),
    mkdir: vi.fn(async () => {}),
  };
}

beforeEach(() => localStorage.clear());

describe("registry", () => {
  it("lists /panels/*.json plus the legacy file, sorted by title, and caches them", async () => {
    const s = session({ "/panels/b.json": lay("Zed"), "/panels/a.json": lay("Alpha"), "/control_panel.json": lay("Old") });
    const entries = await loadPanels(s, "rid");
    expect(entries.map((e) => e.title)).toEqual(["Alpha", "Old", "Zed"]);
    expect(cachedPanels("rid")?.map((e) => e.path)).toEqual(entries.map((e) => e.path));
  });

  it("treats a missing /panels folder as no panels and lists broken files with their error", async () => {
    expect(await loadPanels(session({}, null))).toEqual([]);
    const [bad] = await loadPanels(session({ "/panels/x.json": "{nope" }));
    expect(bad.layout).toBeNull();
    expect(bad.error).toBeTruthy();
  });

  it("resolves the selection", () => {
    const e = [{ path: "/control_panel.json", title: "t", layout: null, warnings: [] }];
    expect(resolveSelection("none", e)).toBe("/control_panel.json");
    expect(resolveSelection("none", [])).toBe("default");
    expect(resolveSelection("/panels/gone.json", e)).toBe("/control_panel.json");
    expect(resolveSelection(null, [])).toBe("default");
  });

  it("remembers the selection per robot and drops the old preference", () => {
    localStorage.setItem("xrpcode.control.default", "none");
    setSelection("rid", "/panels/a.json");
    expect(getSelection("rid")).toBe("/panels/a.json");
    expect(localStorage.getItem("xrpcode.control.default")).toBeNull();
  });

  it("createPanel slugs the name, writes the default layout and refuses to overwrite silently", async () => {
    expect(panelPathFor("My Arm Panel!")).toBe("/panels/my-arm-panel.json");
    const s = session({});
    const path = await createPanel(s, "My Arm", DEFAULT_LAYOUT);
    expect(path).toBe("/panels/my-arm.json");
    expect(s.mkdir).toHaveBeenCalledWith("/panels");
    expect(JSON.parse(utf8Decode(s.writeFile.mock.calls[0][1])).title).toBe("My Arm");
    const s2 = session({ "/panels/my-arm.json": lay("x") });
    await expect(createPanel(s2, "My Arm", DEFAULT_LAYOUT)).rejects.toBeInstanceOf(PanelExistsError);
    await createPanel(s2, "My Arm", DEFAULT_LAYOUT, { overwrite: true });
    expect(s2.writeFile).toHaveBeenCalled();
  });
});
