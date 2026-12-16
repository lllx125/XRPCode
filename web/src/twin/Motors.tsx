// Motor models, their placement gizmo, their port lights and the wires to the board's motor
// ports. See specs/digital-twin.md -> Motors.tsx.
import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { useGLTF, TransformControls, Html } from "@react-three/drei";
import type { ThreeEvent } from "@react-three/fiber";
import { siteAssetUrl } from "@/site/asset-url";
import { Glow, kindColor } from "./Connectors";
import type { TwinMotor, MotorType, Vec3 } from "./twin-file";

export const MOTOR_MODEL_URLS: Record<MotorType, string> = {
  "xrp-motor": "/models/motors/xrp-motor.glb",
  n20: "/models/motors/n20.glb",
};

/** Motor port lights use the board's motor color, so a wire visibly joins two matching lights. */
export const MOTOR_COLOR = kindColor("motor");
/** Same light size as a board connector: 8 mm glow, 1.5 mm click target. */
const PORT_GLOW = 0.008;
const PORT_HIT = 0.0015;
/** Radius of the wire's white core and of the soft halo around it (m). */
const WIRE_RADIUS = 0.0006;
const WIRE_HALO_RADIUS = 0.002;

/** A point on a wire end and the direction the wire leaves it in (world coordinates). */
export interface WireEnd {
  position: Vec3;
  direction: Vec3;
}

/**
 * Wire = cubic Bezier: it leaves `from` along `fromDir` and enters `to` along `toDir`
 * (both pointing away from their end). The handles grow with the distance so long wires
 * arc gently and short ones stay tight.
 */
export function wireCurve(from: THREE.Vector3, fromDir: THREE.Vector3, to: THREE.Vector3, toDir: THREE.Vector3): THREE.CubicBezierCurve3 {
  const k = Math.max(0.015, 0.35 * from.distanceTo(to));
  const c1 = from.clone().add(fromDir.clone().normalize().multiplyScalar(k));
  const c2 = to.clone().add(toDir.clone().normalize().multiplyScalar(k));
  return new THREE.CubicBezierCurve3(from.clone(), c1, c2, to.clone());
}

/** Tube geometry along a wire curve (the caller disposes it). */
export function wireGeometry(curve: THREE.Curve<THREE.Vector3>, radius = WIRE_RADIUS): THREE.TubeGeometry {
  return new THREE.TubeGeometry(curve, 32, radius, 6, false);
}

/** Rotations snap to a multiple of 90° when the gizmo leaves them within this angle of one. */
const SNAP_WITHIN = THREE.MathUtils.degToRad(8);

/** The nearest multiple of 90° (π/2) when `a` is within `within` of it, otherwise `a` unchanged. */
export function snapAngle(a: number, within = SNAP_WITHIN): number {
  const nearest = Math.round(a / (Math.PI / 2)) * (Math.PI / 2);
  return Math.abs(a - nearest) <= within ? nearest : a;
}

/** Snaps each Euler component of `object` (used after every rotate-gizmo step, issue #101). */
export function snapRotation(object: THREE.Object3D): void {
  const r = object.rotation;
  r.set(snapAngle(r.x), snapAngle(r.y), snapAngle(r.z));
}

/** World position of the motor's wire start: the `connector` node placed by the motor's position and rotation. */
export function wireStart(connectorLocal: THREE.Vector3, position: Vec3, rotation: Vec3): THREE.Vector3 {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(...position),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)),
    new THREE.Vector3(1, 1, 1),
  );
  return connectorLocal.clone().applyMatrix4(m);
}

/**
 * Local direction (motor frame, shaft along +X) in which each motor type's wire leaves (#137):
 * "xrp-motor": out of the connector housing's -X end face (#101); "n20": out of the back of
 * the can, opposite the shaft. Both are -X.
 */
export const MOTOR_WIRE_DIR: Record<MotorType, Vec3> = {
  "xrp-motor": [-1, 0, 0],
  n20: [-1, 0, 0],
};

/** World direction a motor's wire leaves in: its type's local wire direction rotated by the motor's rotation. */
export function wireDirection(type: MotorType, rotation: Vec3): THREE.Vector3 {
  return new THREE.Vector3(...MOTOR_WIRE_DIR[type]).applyEuler(new THREE.Euler(...rotation));
}

interface MotorProps {
  motor: TwinMotor;
  selected: boolean;
  gizmoMode: "translate" | "rotate";
  /** True while this motor's wire is being (re)connected: its saved wire is hidden. */
  wiring: boolean;
  /** Dark theme: glowing white wire; light theme: black wire. */
  dark: boolean;
  /** The connected port's world position and normal (for the wire), or null. */
  port: WireEnd | null;
  portLabel: string | null;
  onSelect(): void;
  onContextMenu(clientX: number, clientY: number): void;
  onStartWire(): void;
  /** Called on gizmo release with the new placement. */
  onPlaced(position: Vec3, rotation: Vec3): void;
  /** Reports where this motor's wire starts (for the live wire while connecting). */
  onConnector(end: WireEnd): void;
}

function MotorModel(props: MotorProps) {
  const { motor, selected, gizmoMode, wiring, dark, port, portLabel, onSelect, onContextMenu, onStartWire, onPlaced, onConnector } = props;
  const gltf = useGLTF(siteAssetUrl(MOTOR_MODEL_URLS[motor.type]));
  const scene = useMemo(() => gltf.scene.clone(true), [gltf.scene]);
  const group = useMemo(() => new THREE.Group(), []);
  // TransformControls gets a ref object, not the group itself: drei attaches a bare object only if
  // it passes `instanceof THREE.Object3D` against drei's own copy of three, which fails when the dev
  // server loads two copies, leaving the gizmo detached at the origin (issue #100).
  const groupRef = useMemo(() => ({ current: group }), [group]);
  const connectorLocal = useMemo(() => scene.getObjectByName("connector")?.position.clone() ?? new THREE.Vector3(), [scene]);
  const [hover, setHover] = useState(false);

  // The placement while the gizmo is dragged, so the wire follows the motor live (issue #44).
  // Cleared when the saved placement changes (after release); saving still waits for release.
  const [live, setLive] = useState<{ position: Vec3; rotation: Vec3 } | null>(null);
  useEffect(() => setLive(null), [motor.position, motor.rotation]);
  const position = live?.position ?? motor.position;
  const rotation = live?.rotation ?? motor.rotation;

  const start = useMemo(() => wireStart(connectorLocal, position, rotation), [connectorLocal, position, rotation]);
  const startDir = useMemo(() => wireDirection(motor.type, rotation), [motor.type, rotation]);
  useEffect(() => {
    onConnector({ position: start.toArray() as Vec3, direction: startDir.toArray() as Vec3 });
  }, [start, startDir]); // eslint-disable-line react-hooks/exhaustive-deps

  const wire = useMemo(() => {
    if (!port || wiring) return null;
    return wireCurve(start, startDir, new THREE.Vector3(...port.position), new THREE.Vector3(...port.direction));
  }, [port, wiring, start, startDir]);

  // A right click opens the menu only if the pointer barely moved (a right drag pans the view).
  const [downAt, setDownAt] = useState<[number, number] | null>(null);

  return (
    <>
      <primitive
        object={group}
        position={motor.position}
        rotation={motor.rotation}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          onSelect();
        }}
        onPointerDown={(e: ThreeEvent<PointerEvent>) => {
          if (e.button === 2) setDownAt([e.clientX, e.clientY]);
        }}
        onContextMenu={(e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          e.nativeEvent.preventDefault();
          const moved = downAt ? Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) : 0;
          setDownAt(null);
          if (moved < 4) onContextMenu(e.clientX, e.clientY);
        }}
      >
        <primitive object={scene} />
        {/* Port light at the back of the motor, where the wire starts. */}
        <group position={connectorLocal} userData={{ helper: true }}>
          <mesh
            name={`${motor.id}-port`}
            onClick={(e) => {
              e.stopPropagation();
              onStartWire();
            }}
            onPointerOver={(e) => {
              e.stopPropagation();
              setHover(true);
            }}
            onPointerOut={() => setHover(false)}
          >
            <sphereGeometry args={[PORT_HIT, 10, 10]} />
            <meshBasicMaterial visible={false} />
          </mesh>
          <Glow color={MOTOR_COLOR} size={PORT_GLOW} active={hover || wiring} />
          {hover && (
            <Html center style={{ pointerEvents: "none" }} position={[0, PORT_GLOW, 0]}>
              <div className="whitespace-nowrap rounded-md bg-black/80 px-2 py-1 text-xs text-white shadow">
                <div className="font-medium">
                  {motor.label} · {portLabel ?? "not connected"}
                </div>
                <div className="text-[10px] text-white/70">Click to connect</div>
              </div>
            </Html>
          )}
        </group>
      </primitive>
      {selected && (
        <TransformControls
          object={groupRef}
          mode={gizmoMode}
          userData={{ helper: true }}
          onObjectChange={() => {
            if (gizmoMode === "rotate") snapRotation(group);
            setLive({ position: group.position.toArray() as Vec3, rotation: [group.rotation.x, group.rotation.y, group.rotation.z] });
          }}
          onMouseUp={() => onPlaced(group.position.toArray() as Vec3, [group.rotation.x, group.rotation.y, group.rotation.z])}
        />
      )}
      {wire && <GlowingWire curve={wire} dark={dark} />}
    </>
  );
}

/** Light theme: a plain black wire (white would vanish on the light background). */
const LIGHT_WIRE_COLOR = "#111111";

/**
 * A wire along `curve`. Dark theme: a bright white core inside a soft additive halo, so it glows;
 * light theme: just a black core (issue #101).
 */
export function GlowingWire({ curve, dark }: { curve: THREE.Curve<THREE.Vector3>; dark: boolean }) {
  const core = useMemo(() => wireGeometry(curve), [curve]);
  const halo = useMemo(() => (dark ? wireGeometry(curve, WIRE_HALO_RADIUS) : null), [curve, dark]);
  // Free the previous tubes' GPU buffers (new ones are built on every drag step).
  useEffect(() => () => core.dispose(), [core]);
  useEffect(() => () => halo?.dispose(), [halo]);
  return (
    <group userData={{ helper: true }}>
      <mesh geometry={core} raycast={() => null}>
        <meshBasicMaterial color={dark ? "#ffffff" : LIGHT_WIRE_COLOR} toneMapped={false} />
      </mesh>
      {halo && (
        <mesh geometry={halo} raycast={() => null}>
          <meshBasicMaterial color="#ffffff" transparent opacity={0.3} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

/** The wire that follows the pointer while a motor is being connected. */
export function LiveWire({ from, to, dark }: { from: WireEnd; to: Vec3; dark: boolean }) {
  const curve = useMemo(
    () => wireCurve(new THREE.Vector3(...from.position), new THREE.Vector3(...from.direction), new THREE.Vector3(...to), new THREE.Vector3(0, 1, 0)),
    [from, to],
  );
  return <GlowingWire curve={curve} dark={dark} />;
}

interface MotorsProps {
  motors: TwinMotor[];
  selectedId: string | null;
  gizmoMode: "translate" | "rotate";
  /** The motor whose wire is being connected, or null. */
  wiringId: string | null;
  dark: boolean;
  port(portId: string | null): WireEnd | null;
  portLabel(portId: string | null): string | null;
  onSelect(id: string): void;
  onContextMenu(id: string, clientX: number, clientY: number): void;
  onStartWire(id: string): void;
  onPlaced(id: string, position: Vec3, rotation: Vec3): void;
  onConnector(id: string, end: WireEnd): void;
}

export function Motors(props: MotorsProps) {
  return (
    <>
      {props.motors.map((m) => (
        <MotorModel
          key={m.id}
          motor={m}
          selected={props.selectedId === m.id}
          gizmoMode={props.gizmoMode}
          wiring={props.wiringId === m.id}
          dark={props.dark}
          port={props.port(m.port)}
          portLabel={props.portLabel(m.port)}
          onSelect={() => props.onSelect(m.id)}
          onContextMenu={(x, y) => props.onContextMenu(m.id, x, y)}
          onStartWire={() => props.onStartWire(m.id)}
          onPlaced={(p, r) => props.onPlaced(m.id, p, r)}
          onConnector={(end) => props.onConnector(m.id, end)}
        />
      ))}
    </>
  );
}
