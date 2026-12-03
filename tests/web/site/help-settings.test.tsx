import { act, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/docs/pages", async () => (await import("./mock-modules")).docsPages);
vi.mock("@/vendor/xrpweb/locales/en/en.json", () => ({ default: {} }));
vi.mock("@/vendor/xrpweb/locales/es/es.json", () => ({ default: {} }));
vi.mock("@/vendor/xrpweb/locales/en/blockly.json", () => ({ default: {} }));
vi.mock("@/vendor/xrpweb/locales/es/blockly.json", () => ({ default: {} }));
// The changelog text is swapped per test through this getter.
const changelogText = vi.hoisted(() => ({ value: "" }));
vi.mock("../../../web/CHANGELOG.md?raw", () => ({
  get default() {
    return changelogText.value;
  },
}));

import { HelpMenu } from "../../../web/src/site/HelpMenu";
import i18n from "../../../web/src/site/i18n";
import { SettingsDialog } from "../../../web/src/site/SettingsDialog";
import { ThemeProvider } from "../../../web/src/site/theme";
import { docsPageExists } from "./mock-modules";

const wrap = (ui: React.ReactNode) => render(<ThemeProvider>{ui}</ThemeProvider>);

beforeEach(async () => {
  localStorage.clear();
  changelogText.value = "";
  docsPageExists.mockReturnValue(true);
  vi.stubEnv("VITE_SITE_VERSION", "1.0.0");
  await i18n.changeLanguage("en");
});

describe("Help menu", () => {
  it("lists the entries in order with their URLs", async () => {
    wrap(<HelpMenu />);
    await act(async () => screen.getByLabelText("Help").click());
    const items = screen.getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual([
      "User Guide", "API Reference", "Curriculum", "User Help Forum", "XRPCode docs", "Submit a bug", "Change Log", "Privacy Policy",
    ]);
    const hrefs = items.map((i) => i.getAttribute("href"));
    expect(hrefs).toEqual([
      "https://xrpusersguide.readthedocs.io/en/latest/course/introduction.html",
      "https://open-stem.github.io/XRP_MicroPython/",
      "https://introtoroboticsv2.readthedocs.io/en/latest/",
      "https://xrp.discourse.group/",
      "/docs",
      "https://github.com/lllx125/XRPCode/issues",
      null,
      "/docs/privacy",
    ]);
  });

  it("hides Privacy when the docs page does not exist", async () => {
    docsPageExists.mockReturnValue(false);
    wrap(<HelpMenu />);
    await act(async () => screen.getByLabelText("Help").click());
    expect(screen.queryByText("Privacy Policy")).toBeNull();
  });
});

describe("Settings dialog", () => {
  it("saves language and theme", async () => {
    const onClose = vi.fn();
    wrap(<SettingsDialog onClose={onClose} />);
    const dialog = screen.getByRole("dialog");
    await act(async () => {
      const lang = within(dialog).getByLabelText("Language") as HTMLSelectElement;
      lang.value = "es";
      lang.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      const theme = within(dialog).getByLabelText("Theme") as HTMLSelectElement;
      theme.value = "dark";
      theme.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => within(dialog).getByText("Save").click());
    expect(i18n.language).toBe("es");
    expect(localStorage.getItem("xrpcode.theme")).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(onClose).toHaveBeenCalled();
  });
});

describe("Changelog popup", () => {
  it("opens once when the stored version differs, and stores the new version", async () => {
    changelogText.value = "# Notes";
    localStorage.setItem("xrpcode.seenVersion", "0.9.0");
    const { unmount } = wrap(<HelpMenu />);
    expect(await screen.findByRole("dialog", { name: "What's new" })).toBeInTheDocument();
    expect(localStorage.getItem("xrpcode.seenVersion")).toBe("1.0.0");
    unmount();
    wrap(<HelpMenu />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("only stores the version on the very first visit", () => {
    changelogText.value = "# Notes";
    wrap(<HelpMenu />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(localStorage.getItem("xrpcode.seenVersion")).toBe("1.0.0");
  });

  it("never opens when the changelog is empty", () => {
    localStorage.setItem("xrpcode.seenVersion", "0.9.0");
    wrap(<HelpMenu />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
