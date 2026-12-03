/**
 * Hardware tests for XRP local (specs/xrp-local.md -> Tests -> tests/hardware/xrp-local.test.ts).
 *
 * Needs a robot over USB and Wi-Fi credentials in XRP_WIFI_SSID / XRP_WIFI_PASSWORD.
 * Installs and configures the robot with `setupWifi` over a `ReplRobotSession`
 * on the app's `SerialTransport`, resets it, then checks it over Wi-Fi.
 * Tests that need extra rigs (Bluetooth scan, firmware 1.28, XPP gamepad) are
 * `it.todo` until the matching helper exists.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ReplRobotSession } from "@xrpcode/core";
import { SerialTransport, listXrpPorts } from "../../app/src/connection/transports/serial";
import { setupWifi } from "../../web/src/xrp-local/wifi";

const SSID = process.env.XRP_WIFI_SSID;
const PASSWORD = process.env.XRP_WIFI_PASSWORD ?? "";
const configured = Boolean(SSID);

let session: ReplRobotSession | undefined;
let host = "";

beforeAll(async () => {
  if (!configured) return;
  const ports = await listXrpPorts();
  if (ports.length === 0) throw new Error("No XRP found on USB");
  const transport = new SerialTransport(ports[0]);
  await transport.open();
  session = new ReplRobotSession(transport);
  const { ip } = await setupWifi(session, { ssid: SSID!, password: PASSWORD, name: "hw-test" });
  host = ip;
  // A reset starts the service (see the spec: it only runs after a restart).
  await session.exec("import machine\nmachine.reset()").catch(() => undefined);
}, 180_000);

afterAll(async () => {
  await session?.close().catch(() => undefined);
});

describe.skipIf(!configured)("xrp-local on hardware", () => {
  it("test_status_and_identify", async () => {
    const status = await fetch(`http://${host}/xrp/status`).then((r) => r.json());
    expect(status).toMatchObject({ name: "hw-test" });
    const res = await fetch(`http://${host}/xrp/identify`, { method: "POST" });
    expect(res.status).toBe(204);
  });

  it.todo("test_boot_with_broken_service");
  it.todo("test_main_py_skips_ble");
  it.todo("test_status_while_running");
  it.todo("test_interrupt_over_wifi");
  it.todo("test_running_with_xpp");
  it.todo("test_lease");
  it.todo("test_gamepad_over_wifi");
  it.todo("test_gamepad_over_usb");
  it.todo("test_firmware_1_28");
  it.todo("test_idle_memory");
  it.todo("test_output_flood");
});
