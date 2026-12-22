// The robot page's side of the app's PageBridge (#189, #191): answers what agent tools ask
// about the page (open tab, file, selection, picture) and opens tabs and dialogs for them.
import type { AppToPage, PageToApp } from "@xrpcode/core";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { editorSelection } from "@/coding/editor-selection";
import type { GitSetup } from "@/coding/repo/RepoDialogs";
import { useCodingStore } from "@/coding/store";
import { workspaceClient } from "@/coding/workspace-client";
import { appSocket } from "@/connection/app-client";
import { subpageHref, type SubpageId } from "@/site/routes";
import { takeScreenshot } from "./screenshot";

const CommitPushDialog = lazy(() => import("@/coding/repo/RepoDialogs").then((m) => ({ default: m.CommitPushDialog })));

export interface PageBridgeProps {
  robotId: string;
  slug: string;
  /** The open subpage's route segment. */
  subpage: string;
}

/** The dialog an unfinished `commit_and_push` opens. */
interface PushDialog {
  setup: GitSetup;
  message: string;
  folder: string;
  remote: string | null;
}

export function PageBridge({ robotId, slug, subpage }: PageBridgeProps) {
  const navigate = useNavigate();
  const [push, setPush] = useState<PushDialog | null>(null);

  const answer = async ({ action, args }: AppToPage): Promise<unknown> => {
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
      onOpen: active,
      onMessage: (data) => {
        const request = JSON.parse(String(data)) as AppToPage;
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

  if (!push) return null;
  const close = () => setPush(null);
  return (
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
  );
}
