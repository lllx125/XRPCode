// Stand-ins for modules owned by other agents/modules (Connection, Control Panel, ...).
// Each test file registers them with
//   vi.mock("@/connection/react", async () => (await import("./mock-modules")).connectionReact);
// Tests drive the behavior through the exported `vi.fn()`s.
import { vi } from "vitest";
import type { ReactNode } from "react";

const passthrough = ({ children }: { children?: ReactNode }) => <>{children}</>;

export const useRobot = vi.fn();
export const useConnection = vi.fn(() => ({ mode: "browser", robots: [], connect: vi.fn() }));
export const useControl = vi.fn(() => ({ listening: false, gamepadName: null as string | null }));

/** Lease of the current robot (#131); tests set a read-only `control` to see the banner. */
export const useLease = vi.fn(() => ({
  control: null as null | { state: string; holder: string | null; reason: string | null },
  readOnly: false,
  takeOver: async () => undefined,
}));

export const connectionReact = { useRobot, useConnection, useLease, ConnectionProvider: passthrough };
export const controlBridge = { useControl, ControlBridge: passthrough };
export const controlPanel = { ControlPanel: () => <div>CONTROL-PANEL</div> };
export const codingPanel = { CodingPanel: () => <div>CODING-PANEL</div> };
export const digitalTwin = { DigitalTwin: () => <div>DIGITAL-TWIN</div> };
export const agentChat = { AgentChat: () => <div>AGENT-CHAT</div> };
export const thumbnailProvider = { TwinThumbnailProvider: passthrough };
export const updatePrompt = { UpdatePrompt: () => null };
export const connectPrompt = { ConnectPrompt: ({ slug }: { slug: string }) => <div>CONNECT-PROMPT {slug}</div> };
export const connectionTab = { ConnectionTab: ({ robotId }: { robotId: string }) => <div>CONNECTION-TAB {robotId}</div> };
export const connectionPanel = { ConnectionPanel: () => <div>CONNECTION-PANEL</div> };
export const robotCard = {
  RobotCard: ({ summary, onClick }: { summary: { name: string | null; shortId: string | null }; onClick: () => void }) => (
    <button onClick={onClick}>CARD {summary.name}-{summary.shortId}</button>
  ),
};
export const core = {
  formatSlug: (name: string, shortId: string) => `${name}-${shortId}`,
};
