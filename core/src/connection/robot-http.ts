/**
 * HTTP calls to the robot Wi-Fi service (see `specs/connection.md` →
 * "Robot Wi-Fi service protocol" and "robot-http.ts").
 */

import { fetchWithTimeout } from "./platform";
import type { RobotStatus } from "./types";
import { RobotError } from "./types";

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * Converts the snake_case JSON of `GET /xrp/status` to `RobotStatus`.
 * Returns `null` when required fields (`id`, `short_id`) are missing.
 */
export function parseRobotStatus(json: unknown): RobotStatus | null {
  if (!isObject(json)) return null;
  const id = str(json.id);
  const shortId = str(json.short_id);
  if (!id || !shortId) return null;
  const wifi = isObject(json.wifi) ? json.wifi : {};
  const controller = isObject(json.controller) ? json.controller : null;
  return {
    id: id.toLowerCase(),
    shortId: shortId.toLowerCase(),
    name: str(json.name) ?? "",
    model: str(json.model) ?? "",
    firmware: str(json.firmware) ?? "",
    xrplib: str(json.xrplib),
    service: str(json.service),
    wifi: { ssid: str(wifi.ssid), ip: str(wifi.ip), rssi: num(wifi.rssi) },
    controller:
      controller && str(controller.client_id) !== null
        ? {
            clientId: str(controller.client_id) as string,
            sinceMs: num(controller.since_ms) ?? 0,
            // Older services only reported Wi-Fi holders (#131).
            transport: controller.transport === "usb" || controller.transport === "bluetooth" ? controller.transport : "wifi",
          }
        : null,
    running: typeof json.running === "boolean" ? json.running : null,
    uptimeMs: num(json.uptime_ms) ?? 0,
  };
}

/** `GET http://<host>/xrp/status`; `null` on any error, timeout or invalid JSON. */
export async function fetchRobotStatus(host: string, timeoutMs = 2000): Promise<RobotStatus | null> {
  try {
    const res = await fetchWithTimeout("http://" + host + "/xrp/status", { method: "GET" }, timeoutMs);
    if (!res.ok) return null;
    return parseRobotStatus(await res.json());
  } catch {
    return null;
  }
}

/**
 * `POST http://<host>/xrp/identify`: the robot blinks its LED for 3 s (works
 * while a program runs). Throws `RobotError("identify_failed")` on failure.
 */
export async function postIdentify(host: string): Promise<void> {
  let ok = false;
  let detail: string;
  try {
    const res = await fetchWithTimeout("http://" + host + "/xrp/identify", { method: "POST" }, 2000);
    ok = res.ok;
    detail = "HTTP " + res.status;
  } catch (e) {
    detail = e instanceof Error ? e.message : String(e);
  }
  if (!ok) throw new RobotError("identify_failed", "Identify failed: " + detail);
}
