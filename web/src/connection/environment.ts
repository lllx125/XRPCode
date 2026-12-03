/**
 * Device / browser capability detection (see `specs/connection.md` ->
 * "environment.ts"). Pure functions of the navigator and window, so tests can
 * pass mocks.
 */
import type { TransportKind } from "@xrpcode/core";

export interface Environment {
  os: "windows" | "macos" | "linux" | "android" | "ios" | "chromeos" | "other";
  mobile: boolean;
  webSerial: boolean;
  webBluetooth: boolean;
  /** True when this page was served by the robot itself (`http://<robot>/`). */
  onRobotPage: boolean;
  /** True when the xrpVibe desktop app can be used from this device. */
  appSupported: boolean;
}

/** `navigator.userAgentData` (not in every TypeScript DOM lib). */
interface UserAgentData {
  platform?: string;
  mobile?: boolean;
}

/** Maps an `os` hint string (UA-data platform or user-agent) to our `os` value. */
function osFromHint(hint: string, nav: Navigator): Environment["os"] {
  const h = hint.toLowerCase();
  // Order matters: Android UAs contain "linux"; iPhone UAs contain "mac os".
  if (h.includes("android")) return "android";
  if (h.includes("iphone") || h.includes("ipad") || h.includes("ipod") || h === "ios") return "ios";
  if (h.includes("cros") || h.includes("chrome os")) return "chromeos";
  if (h.includes("win")) return "windows";
  if (h.includes("mac")) {
    // iPadOS reports "Macintosh"; a touch screen gives it away.
    return nav.maxTouchPoints > 1 ? "ios" : "macos";
  }
  if (h.includes("linux") || h.includes("x11")) return "linux";
  return "other";
}

export function detectEnvironment(nav: Navigator = navigator, win: Window = window): Environment {
  const uaData = (nav as Navigator & { userAgentData?: UserAgentData }).userAgentData;
  const os = osFromHint(uaData?.platform || nav.userAgent || "", nav);
  const mobile = typeof uaData?.mobile === "boolean" ? uaData.mobile : os === "android" || os === "ios";
  const onRobotPage = (win as Window & { __XRP_ROBOT__?: unknown }).__XRP_ROBOT__ !== undefined;
  return {
    os,
    mobile,
    webSerial: "serial" in nav,
    webBluetooth: "bluetooth" in nav,
    onRobotPage,
    appSupported: (os === "windows" || os === "macos") && !mobile && !onRobotPage,
  };
}

/** Web Bluetooth exists but the computer may have no (enabled) adapter. */
export async function checkBluetoothAvailable(nav: Navigator = navigator): Promise<boolean> {
  const bt = (nav as Navigator & { bluetooth?: { getAvailability?: () => Promise<boolean> } }).bluetooth;
  if (!bt) return false;
  try {
    return (await bt.getAvailability?.()) !== false;
  } catch {
    return false;
  }
}

/** Transports the browser can open without the app, in priority order. */
export function availableDirectTransports(env: Environment): TransportKind[] {
  const out: TransportKind[] = [];
  if (env.webSerial) out.push("usb");
  // Wi-Fi is only a transport on the robot's own page (see ConnectionPanel for the main site).
  if (env.onRobotPage) out.push("wifi");
  if (env.webBluetooth) out.push("bluetooth");
  return out;
}
