// The robot page's side of the app's PageBridge (#189, #191): answers what agent tools ask
// about the page (open tab, file, selection, picture) and opens tabs and dialogs for them.
import type { AppToPage, ExternalApproval, PageToApp } from "@xrpcode/core";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { editorSelection } from "@/coding/editor-selection";
import type { GitSetup } from "@/coding/repo/RepoDialogs";
import { useCodingStore } from "@/coding/store";
import { workspaceClient } from "@/coding/workspace-client";
import { loadSavedNetworks, rememberChoice, rememberNetwork } from "@/components/connection/saved-networks";
import { appSocket } from "@/connection/app-client";
import { useConnection } from "@/connection/react";
import { restart } from "@/robot-setup/updates";
import { useCurrentRobot } from "@/site/RobotContext";
import { subpageHref, type SubpageId } from "@/site/routes";
import { requestTwinReload } from "@/twin/reload";
import { readConfig, setName, wirelessMode } from "@/xrp-local/robot-config";
import { setupWifi, wifiFailureReason, type WifiFailedError } from "@/xrp-local/wifi";
import { ExternalApprovals } from "./ExternalApprovals";
import { takeScreenshot } from "./screenshot";

const CommitPushDialog = lazy(() => import("@/coding/repo/RepoDialogs").then((m) => ({ default: m.CommitPushDialog })));

/** Why the robot could not join, for the agent (the dialog has its own translated texts). */
const WIFI_FAILURES: Record<ReturnType<typeof wifiFailureReason>, string> = {
  wrong_password: "Wrong Wi-Fi password.",
  not_found: "Network not found. The robot only sees 2.4 GHz networks; check the name and move closer.",
  no_ip: "The robot reached the network but got no address. Networks with a login page or device registration may block it.",
  failed: "The robot could not join the network. Enterprise networks such as eduroam are not supported.",
};

export interface PageBridgeProps {
  robotId: string;
  slug: string;
  /** The open subpage's route segment. */
  subpage: string;
}

type PageRequest = Extract<AppToPage, { type: "request" }>;

/** The dialog an unfinished `commit_and_push` opens. */
interface PushDialog {
  setup: GitSetup;
  message: string;
  folder: string;
  remote: string | null;
}

export function PageBridge({ robotId, slug, subpage }: PageBridgeProps) {
  const navigate = useNavigate();
  const { session } = useCurrentRobot();
  const { reconnect } = useConnection();
  const [push, setPush] = useState<PushDialog | null>(null);

  /** What agents outside the website wait for (#180). */
  const [approvals, setApprovals] = useState<ExternalApproval[]>([]);

  const requireSession = () => {
    if (!session) throw new Error("The robot is disconnected; ask the student to reconnect it.");
    return session;
  };

  /** The Wi-Fi dialog's path (#190): test and save on the robot, then restart it onto the network. */
  const configureWifi = async (ssid: string, typed?: string): Promise<{ ip: string }> => {
    const robot = requireSession();
    const password = typed ?? loadSavedNetworks().find((n) => n.ssid === ssid)?.password;
    if (password === undefined) {
      throw new Error(`This browser does not remember "${ssid}". Ask the student to use Set up Wi-Fi on the Connection page and type the password there.`);
    }
    let ip: string;
    try {
      ({ ip } = await setupWifi(robot, { ssid, password }));
    } catch (e) {
      const { code, status } = e as WifiFailedError;
      throw code === "wifi_failed" ? new Error(WIFI_FAILURES[wifiFailureReason(status)]) : e;
    }
    if (typed !== undefined && rememberChoice()) rememberNetwork(ssid, typed);
    await restart(robot, async () => {
      await reconnect(robotId);
    });
    return { ip };
  };

  const answer = async ({ action, args }: PageRequest): Promise<unknown> => {
    switch (action) {
      case "current_page": {
        const onCode = subpage === "code";
        return {
          robot: slug,
          // The route is still called "twin"; the tab and the tools say "robot".
          subpage: subpage === "twin" ? "robot" : subpage,
          openFile: onCode ? (useCodingStore.getState().robots[robotId]?.activePath ?? null) : null,
          selection: onCode ? editorSelection() : null,
        };
      }
      case "open_page": {
        const id = (args.subpage === "robot" ? "twin" : args.subpage) as SubpageId;
        const query = typeof args.file === "string" ? `?open=${encodeURIComponent(args.file)}` : "";
        navigate(subpageHref(slug, id) + query);
        return null;
      }
      case "screenshot":
        return takeScreenshot(args.target === "twin" ? "twin" : "page");
      case "git_setup": {
        const [info, git] = await Promise.all([workspaceClient.info(robotId), workspaceClient.gitStatus(robotId)]);
        setPush({
          setup: args.setup as GitSetup,
          message: String(args.message),
          folder: info.syncRoot === "." ? info.path : `${info.path}/${info.syncRoot}`,
          remote: git.remote,
        });
        return null;
      }
      case "configure_wifi":
        return configureWifi(String(args.ssid), typeof args.password === "string" ? args.password : undefined);
      case "robot_settings": {
        const robot = requireSession();
        if (typeof args.name === "string") await setName(robot, args.name);
        const config = await readConfig(robot);
        return { name: config.name, wirelessMode: wirelessMode(config), wifiNetwork: config.wifi?.ssid ?? null };
      }
      case "twin_reload":
        requestTwinReload(robotId);
        return true;
      default:
        throw new Error("This page does not know that request; reload it.");
    }
  };
  // The socket outlives renders; it always calls the latest closure.
  const latest = useRef(answer);
  latest.current = answer;

  useEffect(() => {
    const send = (message: PageToApp) => socket.send(JSON.stringify(message));
    const active = () => send({ type: "active" });
    const socket = appSocket(`/api/agent/pages/${robotId}`, {
      onOpen: () => {
        setApprovals([]); // the app sends the current list, if any, after every (re)connect
        active();
      },
      onMessage: (data) => {
        const request = JSON.parse(String(data)) as AppToPage;
        if (request.type === "approvals") setApprovals(request.pending);
        if (request.type !== "request") return;
        latest.current(request).then(
          (result) => send({ type: "reply", id: request.id, result }),
          (e: unknown) => send({ type: "reply", id: request.id, error: e instanceof Error ? e.message : String(e) }),
        );
      },
    });
    window.addEventListener("focus", active);
    return () => {
      window.removeEventListener("focus", active);
      socket.close();
    };
  }, [robotId]);

  const banners = <ExternalApprovals pending={approvals} />;
  if (!push) return banners;
  const close = () => setPush(null);
  return (
    <>
      {banners}
      <Suspense fallback={null}>
        <CommitPushDialog
          robotId={robotId}
          folder={push.folder}
          remote={push.remote}
          initialSetup={push.setup}
          initialMessage={push.message}
          onDone={close}
          onClose={close}
        />
      </Suspense>
    </>
  );
}
