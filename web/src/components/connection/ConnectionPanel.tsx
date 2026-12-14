/**
 * Home-page robot selection (redesigned in #88, #116, #122): up to four panels (USB,
 * Bluetooth, Wi-Fi, My robots) of robot cards
 * (see `specs/connection.md` -> "ConnectionPanel.tsx").
 */
import {
  RobotBusyError,
  RobotError,
  TRANSPORT_PRIORITY,
  formatSlug,
  normalizeName,
  summaryKey,
  type RobotSession,
  type RobotSummary,
  type TransportKind,
  defaultName,
} from "@xrpcode/core";
import { Bluetooth, History, LoaderCircle, Search, Trash2, Usb, Wifi, type LucideIcon } from "lucide-react";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { openRobotPageOverWifi, type WifiOpenResult } from "@/connection/open-wifi";
import { useConnection } from "@/connection/react";
import { Modal } from "@/site/Modal";
import { useTranslation } from "@/site/i18n";
import { robotHref } from "@/site/routes";
import { OpenWifiDialog } from "./OpenWifiDialog";
import { RobotCard } from "./RobotCard";
import { RenameDialog, WifiRecommendDialog } from "./FirstConnectDialogs";
import { dismissWifiSetup, isWifiSetupDismissed } from "./WifiSetupDialog";

const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/;
/** Forces Search-by-name input to lowercase and drops illegal characters (#133; `.` kept for IPv4). */
const sanitizeSearchInput = (s: string) => s.toLowerCase().replace(/[^a-z0-9.-]/g, "");

/** Transport panels, in display order. */
const SECTIONS: TransportKind[] = ["usb", "bluetooth", "wifi"];

/** Icon of each transport panel header. */
const SECTION_ICONS: Record<TransportKind, LucideIcon> = { usb: Usb, bluetooth: Bluetooth, wifi: Wifi };

/** Whether the robot can be reached over some transport right now. */
const isFound = (s: RobotSummary) => Object.values(s.transports).some((x) => x?.available);

/**
 * The transport panel a found robot is shown in: its best transport (always Wi-Fi
 * on the robot page), else the first available one. `null` for a robot not found.
 */
function sectionOf(s: RobotSummary, robotPage: boolean): TransportKind | null {
  if (robotPage) return "wifi";
  if (!isFound(s)) return null;
  return s.best ?? TRANSPORT_PRIORITY.find((k) => s.transports[k]?.available) ?? null;
}

/** An "Open over Wi-Fi" attempt shown in `<OpenWifiDialog>`. */
interface WifiAttempt {
  /** Increases with every attempt; used as the dialog's React key (fresh state per attempt). */
  n: number;
  target: { id: string | null; name: string; lastIp: string | null };
  handle: { result: Promise<WifiOpenResult>; cancel(): void };
}

/**
 * One panel: header (icon tile, title, description, count chip, action button)
 * and a body with the robot cards or an empty hint.
 */
function Section({
  label,
  icon: Icon,
  description,
  count,
  action,
  children,
}: {
  label: string;
  icon: LucideIcon;
  description: string;
  count: number;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={label} className="card p-4 sm:p-5">
      {/* flex-wrap: below 640 px the action moves under the title (indented to line up with it). */}
      <header className="flex flex-wrap items-center gap-x-3 gap-y-3">
        <div aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand">
          <Icon className="size-[18px]" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            {label}
            {count > 0 && <span className="chip px-2 py-0 tabular-nums">{count}</span>}
          </h2>
          <p className="truncate text-xs text-muted">{description}</p>
        </div>
        {action && <div className="basis-full pl-12 sm:basis-auto sm:pl-0">{action}</div>}
      </header>
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** Muted hint shown inside an empty panel. */
function EmptyHint({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed border-line bg-surface-2/60 px-4 py-5 text-center text-sm text-muted">
      {children}
    </p>
  );
}

export function ConnectionPanel() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { mode, env, robots, connect, browser } = useConnection();
  const [error, setError] = useState<string | null>(null);
  const [busyRobot, setBusyRobot] = useState<{ summary: RobotSummary; transport: TransportKind } | null>(null);
  // First-connection prompt in progress (issue #89): Rename first, then the Wi-Fi recommendation.
  const [prompt, setPrompt] = useState<{ session: RobotSession; link: TransportKind | null; step: "rename" | "wifi"; name: string } | null>(null);
  const [searching, setSearching] = useState<"usb" | "bluetooth" | null>(null);
  const [address, setAddress] = useState("");
  const [wifiSearchOpen, setWifiSearchOpen] = useState(false);
  const [wifiAttempt, setWifiAttempt] = useState<WifiAttempt | null>(null);
  const [wifiTrying, setWifiTrying] = useState<string | null>(null);
  /** Number of the current Wi-Fi attempt, so a late `onTry` of an older one is ignored. */
  const attemptCounter = useRef(0);

  const robotPage = mode === "robotPage";
  const browserMode = mode === "browser";

  const labels: Record<TransportKind, string> = {
    usb: t("xrpcode.transport.usb", "USB"),
    bluetooth: t("xrpcode.transport.bluetooth", "Bluetooth"),
    wifi: t("xrpcode.transport.wifi", "Wi-Fi"),
  };
  const descriptions: Record<TransportKind, string> = {
    usb: t("xrpcode.connection.usbDescription", "Robots plugged in with a cable"),
    bluetooth: t("xrpcode.connection.bluetoothDescription", "Wireless, up to a few meters"),
    wifi: t("xrpcode.connection.wifiDescription", "Robots on the same network"),
  };
  const emptyHints: Record<TransportKind, string> =
    mode === "app"
      ? {
          usb: t("xrpcode.connection.emptyUsbApp", "Plug in your XRP with a USB cable."),
          bluetooth: t("xrpcode.connection.emptyBluetoothApp", "Turn on your XRP nearby."),
          wifi: t("xrpcode.connection.emptyWifiApp", "Turn on your XRP on the same Wi-Fi network."),
        }
      : {
          usb: t("xrpcode.connection.emptyUsb", "Plug in your XRP, then click Search USB."),
          bluetooth: !env.webBluetooth
            ? t("xrpcode.connection.bluetoothUnsupported", "Bluetooth isn't supported in this browser.")
            : t("xrpcode.connection.emptyBluetooth", "Turn on your XRP, then click Search Bluetooth."),
          wifi: t("xrpcode.connection.emptyWifi", "Connect your XRP to Wi-Fi, then click Search by name."),
        };

  /** Robot ids already asked to pick a name (once per robot per browser). */
  const NAME_PROMPTED_KEY = "xrpcode.namePrompted";
  const readNamePrompted = (): string[] => {
    try {
      const raw = JSON.parse(localStorage.getItem(NAME_PROMPTED_KEY) ?? "[]");
      return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  };
  const markNamePrompted = (id: string) => {
    try {
      localStorage.setItem(NAME_PROMPTED_KEY, JSON.stringify([...new Set([...readNamePrompted(), id])]));
    } catch {
      /* storage blocked: the prompt may show again */
    }
  };

  /** Opens the robot's page; the slug is read now so it reflects a rename. */
  const goToRobot = async (session: RobotSession, suffix = "") => {
    const info = await session.info();
    navigate(robotHref(formatSlug(info.name, info.shortId)) + suffix);
  };

  /** The Wi-Fi recommendation applies when the robot is not on Wi-Fi and has none set up. */
  const needsWifiPrompt = async (session: RobotSession, link: TransportKind | null): Promise<boolean> => {
    const info = await session.info();
    return (
      link !== "wifi" &&
      (info.service === null || !info.wifi.configured) &&
      !isWifiSetupDismissed(info.id)
    );
  };

  /** After a session exists: first-connection prompts (rename, Wi-Fi), then open the robot's page. */
  const finish = async (session: RobotSession, link: TransportKind | null) => {
    const info = await session.info();
    if (!robotPage && info.name === defaultName(info.shortId) && !readNamePrompted().includes(info.id)) {
      setPrompt({ session, link, step: "rename", name: info.name });
    } else if (!robotPage && (await needsWifiPrompt(session, link))) {
      setPrompt({ session, link, step: "wifi", name: info.name });
    } else {
      await goToRobot(session);
    }
  };

  const friendlyError = (e: unknown): string => {
    if (e instanceof RobotError && e.code === "port_busy") {
      return t(
        "xrpcode.connection.portBusyError",
        "This USB port is in use by another tab or program. Close it, or unplug and replug the robot, then try again.",
      );
    }
    return e instanceof Error ? e.message : String(e);
  };

  /** Click on a found card: connect over the card's panel (app mode lets the app choose). */
  const open = async (summary: RobotSummary, transport: TransportKind, takeover = false) => {
    setError(null);
    setBusyRobot(null);
    try {
      const opts = mode === "app" && !takeover ? {} : { transport, takeover };
      // The link kind: the card's panel, or the app's choice (its best transport).
      await finish(await connect(summary, opts), mode === "app" && !takeover ? summary.best : transport);
    } catch (e) {
      if (e instanceof RobotBusyError) setBusyRobot({ summary, transport });
      else setError(friendlyError(e));
    }
  };

  /** Search USB / Search Bluetooth: the browser's device chooser, then connect. */
  const search = async (kind: "usb" | "bluetooth") => {
    if (!browser) return;
    setError(null);
    setSearching(kind);
    try {
      await finish(kind === "usb" ? await browser.searchUsb() : await browser.searchBluetooth(), kind);
    } catch (e) {
      // Closing the chooser is not an error.
      if ((e as { code?: string }).code !== "cancelled") setError(friendlyError(e));
    } finally {
      setSearching(null);
    }
  };

  /**
   * Opens a remembered robot's own page over Wi-Fi. Must run synchronously inside a
   * click handler: pop-up blockers only allow `window.open` there.
   */
  const startWifiOpen = (target: WifiAttempt["target"]) => {
    wifiAttempt?.handle.cancel();
    const n = ++attemptCounter.current;
    // Reset first: `onTry` reports the first URL synchronously inside the call below.
    setWifiTrying(null);
    const handle = openRobotPageOverWifi(target, {
      onTry: (url) => {
        if (attemptCounter.current === n) setWifiTrying(url);
      },
    });
    void handle.result.then((r) => {
      if (!r.ok || !r.id) return;
      let lastIp: string | null = null;
      try {
        const host = new URL(r.url).hostname;
        if (IPV4.test(host)) lastIp = host;
      } catch {
        /* non-URL candidate */
      }
      browser?.rememberWifiRobot?.({ id: r.id, name: r.name, model: r.model, lastIp });
    });
    setWifiAttempt({ n, target, handle });
  };

  // Stable, so the dialog's "close after success" timer is not restarted on re-render.
  const closeWifiDialog = useCallback(() => setWifiAttempt(null), []);

  /** The robot behind an offline card in browser mode (name and last IP for Wi-Fi). */
  const wifiTargetOf = (s: RobotSummary): { id: string; name: string; lastIp: string | null } | null => {
    if (!s.id) return null;
    const known = browser?.rememberedRobot(s.id) ?? null;
    return {
      id: s.id,
      name: known?.name ?? s.name ?? (s.shortId ? `xrp-${s.shortId}` : "xrp"),
      lastIp: known?.lastIp ?? null,
    };
  };

  // Which transport panels exist in this mode (#116, #122).
  const visibleSections = SECTIONS.filter((kind) => {
    if (robotPage) return kind === "wifi";
    if (browserMode) {
      if (kind === "usb") return !env.mobile && env.webSerial;
      if (kind === "bluetooth") return env.webBluetooth || env.mobile;
      return true;
    }
    return true; // app mode: the app discovers all three
  });
  const offlineRobots = robotPage ? [] : robots.filter((s) => !isFound(s));

  /** The panel's header button (browser mode only): Search USB / Search Bluetooth / Search by name. */
  const searchButton = (kind: TransportKind) => {
    if (!browserMode) return undefined;
    if (kind === "wifi") {
      return (
        <button className="btn btn-secondary btn-sm" onClick={() => setWifiSearchOpen(true)}>
          <Search aria-hidden className="size-3.5" />
          {t("xrpcode.connection.searchByName", "Search by name")}
        </button>
      );
    }
    const text = kind === "usb" ? t("xrpcode.connection.searchUsb", "Search USB") : t("xrpcode.connection.searchBluetooth", "Search Bluetooth");
    const busy = searching === kind;
    const unsupported = kind === "bluetooth" && !env.webBluetooth;
    const tip = unsupported ? t("xrpcode.connection.bluetoothUnsupported", "Bluetooth isn't supported in this browser.") : undefined;
    return (
      <span title={tip} className="inline-flex">
        <button className={"btn btn-secondary btn-sm" + (unsupported ? " pointer-events-none" : "")} disabled={searching !== null || unsupported} onClick={() => void search(kind)}>
          {busy ? <LoaderCircle aria-hidden className="size-3.5 animate-spin" /> : <Search aria-hidden className="size-3.5" />}
          {text}
        </button>
      </span>
    );
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      {error && (
        <p role="alert" className="banner banner-danger rounded-xl border">
          {error}
        </p>
      )}
      {busyRobot && (
        <div role="alert" className="banner banner-warning flex items-center gap-3 rounded-xl border">
          <span>{t("xrpcode.connection.busy", "Controlled by another device")}</span>
          <button className="btn btn-secondary btn-sm ml-auto" onClick={() => void open(busyRobot.summary, busyRobot.transport, true)}>
            {t("xrpcode.connection.takeOver", "Take over")}
          </button>
        </div>
      )}

      {visibleSections.map((kind) => {
        const found = robots.filter((s) => sectionOf(s, robotPage) === kind);
        return (
          <Section
            key={kind}
            label={labels[kind]}
            icon={SECTION_ICONS[kind]}
            description={descriptions[kind]}
            count={found.length}
            action={searchButton(kind)}
          >
            {found.length > 0 ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {found.map((s) => (
                  <RobotCard
                    key={summaryKey(s)}
                    summary={s}
                    controlledElsewhere={busyRobot?.summary === s}
                    onClick={() => void open(s, kind)}
                  />
                ))}
              </div>
            ) : (
              <EmptyHint>{emptyHints[kind]}</EmptyHint>
            )}
          </Section>
        );
      })}

      {wifiSearchOpen && (
        <Modal title={t("xrpcode.connection.searchByName", "Search by name")} onClose={() => setWifiSearchOpen(false)}>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const raw = sanitizeSearchInput(address);
              if (!raw) return;
              if (IPV4.test(raw)) {
                setWifiSearchOpen(false);
                startWifiOpen({ id: null, name: raw, lastIp: null });
                return;
              }
              const norm = normalizeName(raw.replace(/\.local$/i, ""));
              if (!norm) return;
              setWifiSearchOpen(false);
              const match = robots.find((r) => r.id && r.name && normalizeName(r.name) === norm);
              const known = match?.id ? (browser?.rememberedRobot(match.id) ?? null) : null;
              startWifiOpen({
                id: match?.id ?? null,
                name: known?.name ?? match?.name ?? norm,
                lastIp: known?.lastIp ?? null,
              });
            }}
          >
            <p className="text-sm text-muted">
              {t("xrpcode.connection.openPageNote", "Opens the robot's own page, served by the robot over Wi-Fi.")}
            </p>
            <input
              autoFocus
              className="input"
              aria-label={t("xrpcode.connection.robotAddress", "Robot name or address")}
              value={address}
              onChange={(e) => setAddress(sanitizeSearchInput(e.target.value))}
              placeholder="xrp-0c85e / 10.0.0.12"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-secondary" onClick={() => setWifiSearchOpen(false)}>
                {t("xrpcode.connection.cancel", "Cancel")}
              </button>
              <button type="submit" className="btn btn-primary" disabled={address.trim() === ""}>
                {t("xrpcode.connection.open", "Open")}
              </button>
            </div>
          </form>
        </Modal>
      )}

      <Section
        label={t("xrpcode.connection.myRobots", "My robots")}
        icon={History}
        description={t("xrpcode.connection.myRobotsDescription", "Robots this browser has connected to before")}
        count={offlineRobots.length}
      >
        {offlineRobots.length === 0 ? (
          <EmptyHint>{t("xrpcode.connection.emptyMyRobots", "Robots you connect to will appear here.")}</EmptyHint>
        ) : (
          /* One column: these cards carry action buttons and need the width. */
          <div className="grid gap-3">
            {offlineRobots.map((s) => {
              // App mode: no actions (the app finds these robots again by itself).
              const target = browserMode ? wifiTargetOf(s) : null;
              return (
                <RobotCard
                  key={summaryKey(s)}
                  summary={s}
                  actions={
                    target && (
                      <>
                        <button className="btn btn-secondary btn-sm" onClick={() => startWifiOpen(target)}>
                          <Wifi aria-hidden className="size-3.5" />
                          {t("xrpcode.connection.openOverWifi", "Open over Wi-Fi")}
                        </button>
                        <button
                          className="icon-btn h-8 w-8 hover:text-danger"
                          aria-label={t("xrpcode.connection.forget", "Forget {{name}}", { name: target.name })}
                          title={t("xrpcode.connection.forget", "Forget {{name}}", { name: target.name })}
                          onClick={() => browser?.forget(target.id)}
                        >
                          <Trash2 aria-hidden className="size-4" />
                        </button>
                      </>
                    )
                  }
                />
              );
            })}
          </div>
        )}
      </Section>

      {wifiAttempt && (
        <OpenWifiDialog
          key={wifiAttempt.n}
          name={wifiAttempt.target.name}
          handle={wifiAttempt.handle}
          trying={wifiTrying}
          onRetry={() => startWifiOpen(wifiAttempt.target)}
          onClose={closeWifiDialog}
        />
      )}
      {prompt?.step === "rename" && (
        <RenameDialog
          session={prompt.session}
          onDone={() => {
            const { session, link } = prompt;
            void (async () => {
              // Closing the dialog in any way (Save or Skip) counts as asked.
              markNamePrompted((await session.info()).id);
              if (await needsWifiPrompt(session, link)) setPrompt({ session, link, step: "wifi", name: (await session.info()).name });
              else {
                setPrompt(null);
                await goToRobot(session);
              }
            })();
          }}
        />
      )}
      {prompt?.step === "wifi" && (
        <WifiRecommendDialog
          name={prompt.name}
          onConnectWifi={() => {
            const session = prompt.session;
            setPrompt(null);
            void goToRobot(session, "/connection?setup=wifi");
          }}
          onNotNow={() => {
            const session = prompt.session;
            void (async () => {
              dismissWifiSetup((await session.info()).id);
              setPrompt(null);
              await goToRobot(session);
            })();
          }}
        />
      )}
    </div>
  );
}
