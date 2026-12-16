// Keyboard and physical-gamepad driving on every robot subpage (XRPWeb parity), plus the
// sender that talks XPP to the robot. One InputState/ControlSender per session.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLease } from "@/connection/react";
import { openUpdatePrompt } from "@/robot-setup/UpdatePrompt";
import type { CurrentRobot } from "@/site/RobotContext";
import { attachGamepads, type GamepadHandle, type GamepadMap } from "./gamepad-api";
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
  /** The layout's physical `gamepad` map (issue #97); cleared on unmount. */
  setLayoutGamepad(map: GamepadMap): void;
  /** The named inputs (variable names without `$`) the shown layout uses; lets the sender ask the robot for missing definitions. */
  setWantedNames(names: Set<string>): void;
  /** Names of the writable custom variables the running program declared (re-renders on change). */
  definedNames: Set<string>;
}

// Outside a provider (e.g. isolated component tests) a harmless inert value is used.
const FALLBACK: ControlValue = {
  state: new InputState(),
  listening: false,
  gamepadName: null,
  setLayoutKeys() {},
  setLayoutGamepad() {},
  setWantedNames() {},
  definedNames: new Set(),
};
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
  const [definedNames, setDefinedNames] = useState<Set<string>>(() => new Set());
  // The layout's gamepad map and wanted names are remembered here so they reach a gamepad
  // handle / sender created later (or re-created for a new session).
  const gamepadRef = useRef<GamepadHandle | null>(null);
  const senderRef = useRef<ControlSender | null>(null);
  const mapRef = useRef<GamepadMap>(undefined);
  const wantedRef = useRef<Set<string>>(new Set());

  // A fresh InputState for every session, so no key stays "held" across robots.
  // `session` is the intended key here although the factory does not read it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const state = useMemo(() => new InputState(), [session]);
  // #131: without the robot's controller lease no driving input is captured at all.
  const { readOnly } = useLease(robotId);

  // Physical gamepads: attached while this session is the controller (#131).
  useEffect(() => {
    if (readOnly) return;
    const pads = attachGamepads(state, setGamepadName);
    pads.setMap(mapRef.current);
    gamepadRef.current = pads;
    return () => {
      pads.detach();
      gamepadRef.current = null;
      setGamepadName(null);
    };
  }, [state, readOnly]);

  // The sender lives as long as the session.
  useEffect(() => {
    let sender: ControlSender | null = null;
    const offs: Array<() => void> = [];
    if (session) {
      sender = new ControlSender(session, state);
      senderRef.current = sender;
      sender.setWantedNames(wantedRef.current);
      setListening(sender.listening);
      setDefinedNames(sender.definedNames());
      offs.push(sender.onDefs(() => setDefinedNames(sender!.definedNames())));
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
      senderRef.current = null;
      setListening(false);
      setDefinedNames(new Set());
    };
  }, [session, state, robotId]);

  // Keyboard: re-attached when the layout's key overrides change.
  // Detached while read-only (#131).
  useEffect(() => (readOnly ? undefined : attachKeyboard(state, buildKeyMap(layoutKeys))), [state, layoutKeys, readOnly]);

  const setLayoutGamepad = useCallback((map: GamepadMap) => {
    mapRef.current = map;
    gamepadRef.current?.setMap(map);
  }, []);
  const setWantedNames = useCallback((names: Set<string>) => {
    wantedRef.current = names;
    senderRef.current?.setWantedNames(names);
  }, []);

  const value = useMemo<ControlValue>(
    () => ({ state, listening, gamepadName, setLayoutKeys, setLayoutGamepad, setWantedNames, definedNames }),
    [state, listening, gamepadName, setLayoutGamepad, setWantedNames, definedNames],
  );
  return <ControlContext.Provider value={value}>{children}</ControlContext.Provider>;
}
