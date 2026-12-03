// Tests for PowerDialogs, UpdatePrompt and FirmwareWizard (specs/robot-setup.md -> Tests -> dialogs.test.tsx).
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RobotSession } from "@xrpcode/core";

// Other modules' pieces are mocked: translations return the key, Connection is a stub.
vi.mock("@/site/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, o?: { defaultValue?: string }) => (key.startsWith("xrpcode.") ? (o?.defaultValue ?? key) : key),
  }),
}));
const connection = { mode: "browser" as "app" | "browser", reconnect: vi.fn(async () => ({}) as RobotSession) };
vi.mock("@/connection/react", () => ({ useConnection: () => connection }));
const appRequest = vi.fn(async () => undefined);
vi.mock("@/connection/app-client", () => ({ appRequest: (...a: unknown[]) => appRequest(...(a as [])) }));
vi.mock("@/coding/backup", () => ({ backupToZip: vi.fn() }));
vi.mock("@/coding/file-source", () => ({ RobotFileSource: class {} }));
const checkUpdates = vi.fn();
vi.mock("../../../web/src/robot-setup/updates", async (orig) => ({
  ...(await orig<object>()),
  checkUpdates: (...a: unknown[]) => checkUpdates(...a),
  enterBootsel: vi.fn(async () => {}),
}));

import { PowerDialogs } from "../../../web/src/robot-setup/PowerDialogs";
import { UpdatePrompt, resetUpdatePrompt } from "../../../web/src/robot-setup/UpdatePrompt";
import { FirmwareWizard } from "../../../web/src/robot-setup/FirmwareWizard";

const session = (kind: "usb" | "bluetooth") => ({ transportKind: kind }) as unknown as RobotSession;
const check = (mp: boolean, lib: boolean) => ({
  boardId: "xrp-2350",
  xrplib: { installed: "2.0.0", latest: "3.0.0", needed: lib },
  micropython: { installed: "1.25.0", latest: "1.28.0", needed: mp },
});

beforeEach(() => {
  resetUpdatePrompt();
  checkUpdates.mockReset();
  appRequest.mockClear();
  connection.mode = "browser";
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
});

describe("PowerDialogs", () => {
  it("Cancel reports false, Run anyway true", () => {
    const onResult = vi.fn();
    render(<PowerDialogs state="switch_off" onResult={onResult} />);
    fireEvent.click(screen.getByText("cancelButton"));
    expect(onResult).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByText("Run anyway"));
    expect(onResult).toHaveBeenLastCalledWith(true);
  });
  it("shows the low-battery text for battery_low", () => {
    render(<PowerDialogs state="battery_low" onResult={() => {}} />);
    expect(screen.getByText("sad-battery-desc")).toBeInTheDocument();
  });
});

describe("UpdatePrompt", () => {
  it("opens once per robot per session when an update is needed", async () => {
    checkUpdates.mockResolvedValue(check(false, true));
    const s = session("usb");
    const { unmount } = render(<UpdatePrompt session={s} robotId="r1" />);
    expect(await screen.findByText("Update now")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Later"));
    unmount();
    render(<UpdatePrompt session={s} robotId="r1" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("Update now")).toBeNull();
    expect(checkUpdates).toHaveBeenCalledTimes(1);
  });

  it("stays closed when nothing is needed", async () => {
    checkUpdates.mockResolvedValue(check(false, false));
    render(<UpdatePrompt session={session("usb")} robotId="r2" />);
    await waitFor(() => expect(checkUpdates).toHaveBeenCalled());
    expect(screen.queryByText("Update now")).toBeNull();
  });

  it("shows the need-USB text for a MicroPython update over Bluetooth", async () => {
    checkUpdates.mockResolvedValue(check(true, false));
    render(<UpdatePrompt session={session("bluetooth")} robotId="r3" />);
    expect(await screen.findByText("updateAvailableNeedUsb")).toBeInTheDocument();
    expect(screen.getByText("Update now")).toBeDisabled();
  });
});

describe("FirmwareWizard", () => {
  it("in app mode flashes through POST /api/setup/firmware (no directory picker)", async () => {
    connection.mode = "app";
    render(
      <FirmwareWizard
        boardId="xrp-2350"
        uf2Url="/firmware-loader/boards/xrp-2350/fw.uf2"
        libraryEntries={[]}
        onCancel={() => {}}
        onComplete={() => {}}
      />,
    );
    // Not connected: steps 1 and 2, then step 3 with the flash button.
    fireEvent.click(screen.getByText("firmwareWizardNext"));
    fireEvent.click(screen.getByText("firmwareWizardNext"));
    fireEvent.click(await screen.findByText("firmwareWizardStartFlash"));
    await waitFor(() => expect(appRequest).toHaveBeenCalledTimes(1));
    const [path, opts] = appRequest.mock.calls[0] as unknown as [string, { method: string; json: { uf2Url: string } }];
    expect(path).toBe("/api/setup/firmware");
    expect(opts.method).toBe("POST");
    expect(opts.json.uf2Url).toMatch(/^https?:\/\/.*\/firmware-loader\/boards\/xrp-2350\/fw\.uf2$/);
  });
});
