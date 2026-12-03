/**
 * Shown on a robot page that has no connection: the ways to connect from this
 * device (see `specs/connection.md` -> "ConnectPrompt.tsx").
 */
import { formatSlug, type RobotSummary } from "@xrpcode/core";
import { useState } from "react";
import { useNavigate } from "react-router";
import { launchApp, waitForApp } from "@/connection/app-client";
import { availableDirectTransports } from "@/connection/environment";
import { useConnection, useRobot } from "@/connection/react";
import { useTranslation } from "@/site/i18n";
import { RobotCard } from "./RobotCard";
import { robotHref } from "@/site/routes";

export function ConnectPrompt({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { mode, env, connect, browser, recheckApp } = useConnection();
  const { robots, robot } = useRobot(slug);
  const [error, setError] = useState<string | null>(null);
  const direct = availableDirectTransports(env);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      if ((e as { code?: string }).code !== "cancelled") setError(e instanceof Error ? e.message : String(e));
    }
  };

  const connectCard = (s: RobotSummary) =>
    run(async () => {
      const session = await connect(s);
      const info = await session.info();
      navigate(robotHref(formatSlug(info.name, info.shortId)));
    });

  return (
    <div className="flex flex-col gap-4 p-4 text-sm">
      {robots.length > 1 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {robots.map((s, i) => (
            <RobotCard key={s.id ?? i} summary={s} onClick={() => void connectCard(s)} />
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {robot && (robot.best || mode === "robotPage") && (
          <button className="btn btn-primary" onClick={() => void run(() => connect(robot).then(() => undefined))}>
            {t("xrpcode.connection.connectRobot", "Connect to {{name}}", { name: robot.name ?? "XRP" })}
          </button>
        )}
        {mode === "browser" && direct.includes("usb") && (
          <button className="btn btn-secondary" onClick={() => void run(() => browser!.searchUsb())}>
            {t("xrpcode.connection.searchUsb", "Search USB")}
          </button>
        )}
        {mode === "browser" && direct.includes("bluetooth") && (
          <button className="btn btn-secondary" onClick={() => void run(() => browser!.searchBluetooth())}>
            {t("xrpcode.connection.searchBluetooth", "Search Bluetooth")}
          </button>
        )}
        {mode === "browser" && env.appSupported && (
          <button
            className="btn btn-secondary"
            onClick={() =>
              void run(async () => {
                launchApp();
                if (await waitForApp()) await recheckApp?.();
              })
            }
          >
            {t("xrpcode.connection.launch", "Launch XRPCode")}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="banner banner-danger">
          {error}
        </p>
      )}
    </div>
  );
}
