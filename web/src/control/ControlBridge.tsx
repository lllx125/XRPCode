// Keyboard and physical-gamepad driving on every robot subpage (XRPWeb parity), plus the
// sender that talks XPP to the robot. One InputState/ControlSender per session.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { openUpdatePrompt } from "@/robot-setup/UpdatePrompt";
import type { CurrentRobot } from "@/site/RobotContext";
import { attachGamepads } from "./gamepad-api";
import { InputState } from "./input-state";
import { attachKeyboard, buildKeyMap } from "./keyboard";
import type { KeyBinding } from "./layout";
import { ControlSender } from "./sender";

export interface ControlValue {
  state: InputState;
  /** True while a robot program reads the gamepad. */
  listening: boolean;
  gamepadName: string | null;
  /** The Control Panel passes its layout's `keys` here (and clears them on unmount). */
  setLayoutKeys(keys: Record<string, KeyBinding> | undefined): void;
}

// Outside a provider (e.g. isolated component tests) a harmless inert value is used.
const FALLBACK: ControlValue = { state: new InputState(), listening: false, gamepadName: null, setLayoutKeys() {} };
const ControlContext = createContext<ControlValue>(FALLBACK);

export function useControl(): ControlValue {
  return useContext(ControlContext);
}

/** Robots already asked about an old XRPLib in this browser session. */
const promptedRobots = new Set<string>();

export function ControlBridge({ robot, children }: { robot: CurrentRobot; children?: ReactNode }) {
  const session = robot.session;
  const robotId = robot.robotId;
  const [layoutKeys, setLayoutKeys] = useState<Record<string, KeyBinding> | undefined>();
  const [listening, setListening] = useState(false);
  const [gamepadName, setGamepadName] = useState<string | null>(null);

  // A fresh InputState for every session, so no key stays "held" across robots.
  // `session` is the intended key here although the factory does not read it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const state = useMemo(() => new InputState(), [session]);

  // Sender and physical gamepads live as long as the session.
  useEffect(() => {
    const detachPads = attachGamepads(state, setGamepadName);
    let sender: ControlSender | null = null;
    const offs: Array<() => void> = [];
    if (session) {
      sender = new ControlSender(session, state);
      setListening(sender.listening);
      offs.push(sender.onListening(setListening));
      offs.push(
        sender.onOldLibrary(() => {
          const id = robotId ?? "";
          if (promptedRobots.has(id)) return;
          promptedRobots.add(id);
          openUpdatePrompt(id, "xpp");
        }),
      );
    }
    return () => {
      offs.forEach((f) => f());
      sender?.dispose();
      detachPads();
      setListening(false);
    };
  }, [session, state, robotId]);

  // Keyboard: re-attached when the layout's key overrides change.
  useEffect(() => attachKeyboard(state, buildKeyMap(layoutKeys)), [state, layoutKeys]);

  const value = useMemo<ControlValue>(
    () => ({ state, listening, gamepadName, setLayoutKeys }),
    [state, listening, gamepadName],
  );
  return <ControlContext.Provider value={value}>{children}</ControlContext.Provider>;
}
