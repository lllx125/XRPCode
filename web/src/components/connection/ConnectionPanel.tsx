/**
 * Home-page robot selection: three rows (USB, Bluetooth, Wi-Fi) of robot cards
 * (see `specs/connection.md` -> "ConnectionPanel.tsx").
 */
import {
  RobotBusyError,
  TRANSPORT_PRIORITY,
  formatSlug,
  summaryKey,
  type RobotSession,
  type RobotSummary,
  type TransportKind,
} from "@xrpcode/core";
import { Bluetooth, Bot, Usb, Wifi, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { availableDirectTransports } from "@/connection/environment";
import { useConnection } from "@/connection/react";
import { useTranslation } from "@/site/i18n";
import { RobotCard } from "./RobotCard";
import { WifiSetupDialog, isWifiSetupDismissed } from "./WifiSetupDialog";
import { robotHref } from "@/site/routes";

const ROWS: TransportKind[] = ["usb", "bluetooth", "wifi"];

/** Icon of each transport row header. */
const ROW_ICONS: Record<TransportKind, LucideIcon> = { usb: Usb, bluetooth: Bluetooth, wifi: Wifi };

/** The row a robot is shown in: its best available transport, else the one it was last seen on. */
function rowOf(s: RobotSummary, robotPage: boolean): TransportKind | null {
  if (robotPage) return "wifi";
  if (s.best) return s.best;
  return TRANSPORT_PRIORITY.find((k) => s.transports[k]) ?? null;
}

export function ConnectionPanel() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { mode, env, robots, connect, browser } = useConnection();
  const [error, setError] = useState<string | null>(null);
  const [busyRobot, setBusyRobot] = useState<{ summary: RobotSummary; transport: TransportKind } | null>(null);
  const [setup, setSetup] = useState<{ session: RobotSession; to: string } | null>(null);
  const [address, setAddress] = useState("");

  const rowNames: Record<TransportKind, string> = {
    usb: t("xrpcode.connection.rowUsb", "Wire (USB)"),
    bluetooth: t("xrpcode.connection.rowBluetooth", "Bluetooth"),
    wifi: t("xrpcode.connection.rowWifi", "Wi-Fi"),
  };

  /** After a session exists: maybe show the Wi-Fi dialog, then open the robot's page. */
  const finish = async (session: RobotSession) => {
    const info = await session.info();
    const to = robotHref(formatSlug(info.name, info.shortId));
    if ((info.service === null || !info.wifi.configured) && !isWifiSetupDismissed(info.id)) setSetup({ session, to });
    else navigate(to);
  };

  const open = async (summary: RobotSummary, transport: TransportKind, takeover = false) => {
    setError(null);
    setBusyRobot(null);
    try {
      // App mode lets the app choose the best transport; browsers open the card's row.
      const opts = mode === "app" && !takeover ? {} : { transport, takeover };
      await finish(await connect(summary, opts));
    } catch (e) {
      if (e instanceof RobotBusyError) setBusyRobot({ summary, transport });
      else setError(e instanceof Error ? e.message : String(e));
    }
  };

  const search = async (kind: "usb" | "bluetooth") => {
    setError(null);
    try {
      if (!browser) return;
      await finish(kind === "usb" ? await browser.searchUsb() : await browser.searchBluetooth());
    } catch (e) {
      if ((e as { code?: string }).code !== "cancelled") setError(e instanceof Error ? e.message : String(e));
    }
  };

  const direct = availableDirectTransports(env);
  const robotPage = mode === "robotPage";

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-8">
      {error && (
        <p role="alert" className="banner banner-danger">
          {error}
        </p>
      )}
      {busyRobot && (
        <div role="alert" className="banner banner-warning items-center">
          <span>{t("xrpcode.connection.busy", "Controlled by another device")}</span>
          <button className="btn btn-secondary btn-sm ml-auto" onClick={() => void open(busyRobot.summary, busyRobot.transport, true)}>
            {t("xrpcode.connection.takeOver", "Take over")}
          </button>
        </div>
      )}
      {ROWS.filter((row) => !robotPage || row === "wifi").map((row) => {
        const inRow = robots.filter((s) => rowOf(s, robotPage) === row);
        const RowIcon = ROW_ICONS[row];
        return (
          <section key={row} aria-label={rowNames[row]}>
            <h2 className="section-title mb-3 flex items-center gap-2">
              <RowIcon aria-hidden className="size-4" />
              {rowNames[row]}
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {inRow.map((s) => (
                <RobotCard
                  key={summaryKey(s)}
                  summary={s}
                  controlledElsewhere={busyRobot?.summary === s}
                  onClick={() => void open(s, row)}
                />
              ))}
              {inRow.length === 0 && (
                // Empty state: a dashed placeholder instead of a blank row.
                <div aria-hidden className="flex items-center justify-center rounded-xl border border-dashed border-line py-6 text-muted sm:col-span-2">
                  <Bot className="size-5" />
                </div>
              )}
            </div>
            {mode !== "app" && row === "usb" && direct.includes("usb") && (
              <button className="btn btn-secondary mt-3" onClick={() => void search("usb")}>
                {t("xrpcode.connection.searchUsb", "Search USB")}
              </button>
            )}
            {mode !== "app" && row === "bluetooth" && direct.includes("bluetooth") && (
              <button className="btn btn-secondary mt-3" onClick={() => void search("bluetooth")}>
                {t("xrpcode.connection.searchBluetooth", "Search Bluetooth")}
              </button>
            )}
            {mode === "browser" && row === "wifi" && (
              <form
                className="card mt-3 flex flex-col gap-3 p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  try {
                    browser?.openRobotPage(address);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                <label className="label flex flex-col gap-1.5">
                  {t("xrpcode.connection.robotAddress", "Robot name or address")}
                  <input
                    className="input w-full max-w-sm"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="xrp-0c85e / 10.0.0.12"
                  />
                </label>
                <p className="text-xs text-muted">
                  {t("xrpcode.connection.openPageNote", "Opens the robot's own page, served by the robot over Wi-Fi.")}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="submit" className="btn btn-primary">
                    {t("xrpcode.connection.open", "Open")}
                  </button>
                  {browser?.recentRobotPages().map((r) => (
                    <button key={r} type="button" className="chip hover:bg-surface-2" onClick={() => browser.openRobotPage(r)}>
                      {r}
                    </button>
                  ))}
                </div>
              </form>
            )}
          </section>
        );
      })}
      {setup && (
        <WifiSetupDialog
          session={setup.session}
          onClose={() => {
            const to = setup.to;
            setSetup(null);
            navigate(to);
          }}
        />
      )}
    </div>
  );
}
