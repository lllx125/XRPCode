// detectEnvironment / availableDirectTransports with mocked navigators (specs/connection.md).
import { describe, expect, it } from "vitest";
import { availableDirectTransports, detectEnvironment } from "@/connection/environment";

const nav = (o: Record<string, unknown>) => ({ maxTouchPoints: 0, userAgent: "", ...o }) as unknown as Navigator;
const win = (o: Record<string, unknown> = {}) => o as unknown as Window;

const windowsChrome = nav({ userAgentData: { platform: "Windows", mobile: false }, serial: {}, bluetooth: {} });
const macSafari = nav({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605 Safari/605" });
const androidChrome = nav({ userAgentData: { platform: "Android", mobile: true }, bluetooth: {} });
const iphone = nav({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605 Safari/604" });
const ipadAsMac = nav({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 5 });

describe("detectEnvironment", () => {
  it("Windows Chrome: app supported, Web Serial and Web Bluetooth", () => {
    const env = detectEnvironment(windowsChrome, win());
    expect(env).toMatchObject({ os: "windows", mobile: false, webSerial: true, webBluetooth: true, appSupported: true });
    expect(availableDirectTransports(env)).toEqual(["usb", "bluetooth"]);
  });

  it("macOS Safari: app supported, nothing direct", () => {
    const env = detectEnvironment(macSafari, win());
    expect(env).toMatchObject({ os: "macos", webSerial: false, webBluetooth: false, appSupported: true });
    expect(availableDirectTransports(env)).toEqual([]);
  });

  it("Android Chrome: mobile, Web Bluetooth, no app", () => {
    const env = detectEnvironment(androidChrome, win());
    expect(env).toMatchObject({ os: "android", mobile: true, webBluetooth: true, appSupported: false });
    expect(availableDirectTransports(env)).toEqual(["bluetooth"]);
  });

  it("iPhone Safari: ios, nothing direct", () => {
    const env = detectEnvironment(iphone, win());
    expect(env).toMatchObject({ os: "ios", mobile: true, appSupported: false });
    expect(availableDirectTransports(env)).toEqual([]);
  });

  it("iPad reporting Macintosh with touch counts as ios", () => {
    const env = detectEnvironment(ipadAsMac, win());
    expect(env.os).toBe("ios");
    expect(env.appSupported).toBe(false);
  });

  it("window.__XRP_ROBOT__ marks the robot page: Wi-Fi is direct, no app", () => {
    const env = detectEnvironment(windowsChrome, win({ __XRP_ROBOT__: { robotPageVersion: 1 } }));
    expect(env.onRobotPage).toBe(true);
    expect(env.appSupported).toBe(false);
    expect(availableDirectTransports(env)).toEqual(["usb", "wifi", "bluetooth"]);
  });
});
