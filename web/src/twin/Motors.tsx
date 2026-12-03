// Motor models, their placement gizmo and the wires to the board's motor ports.
import { useMemo } from "react";
import * as THREE from "three";
import { useGLTF, TransformControls } from "@react-three/drei";
import type { TwinMotor, MotorType, Vec3 } from "./twin-file";

export const MOTOR_MODEL_URLS: Record<MotorType, string> = {
  "xrp-motor": "/models/motors/xrp-motor.glb",
  n20: "/models/motors/n20.glb",
};

interface MotorProps {
  motor: TwinMotor;
  selected: boolean;
  gizmoMode: "translate" | "rotate";
  /** World position of the connected port (for the wire), or null. */
  portWorld: Vec3 | null;
  onSelect(): void;
  /** Called on gizmo release with the new placement. */
  onPlaced(position: Vec3, rotation: Vec3): void;
}

/** Wire = tube along a quadratic curve from the motor's `connector` node to the port. */
export function wireCurve(from: THREE.Vector3, to: THREE.Vector3): THREE.QuadraticBezierCurve3 {
  // Control point above the midpoint so the wire sags upward instead of cutting through the robot.
  const mid = from.clone().add(to).multiplyScalar(0.5);
  mid.y += 0.02 + from.distanceTo(to) * 0.25;
  return new THREE.QuadraticBezierCurve3(from, mid, to);
}

function MotorModel({ motor, selected, gizmoMode, portWorld, onSelect, onPlaced }: MotorProps) {
  const gltf = useGLTF(MOTOR_MODEL_URLS[motor.type]);
  const scene = useMemo(() => gltf.scene.clone(true), [gltf.scene]);
  const group = useMemo(() => new THREE.Group(), []);
  const connectorLocal = useMemo(() => scene.getObjectByName("connector")?.position.clone() ?? new THREE.Vector3(), [scene]);

  // Wire geometry follows the saved placement (the gizmo updates it on release).
  const wire = useMemo(() => {
    if (!portWorld) return null;
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(...motor.position),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...motor.rotation)),
      new THREE.Vector3(1, 1, 1),
    );
    const start = connectorLocal.clone().applyMatrix4(m);
    return new THREE.TubeGeometry(wireCurve(start, new THREE.Vector3(...portWorld)), 24, 0.0008, 6, false);
  }, [portWorld, motor.position, motor.rotation, connectorLocal]);

  return (
    <>
      <primitive
        object={group}
        position={motor.position}
        rotation={motor.rotation}
        onClick={(e: { stopPropagation(): void }) => {
          e.stopPropagation();
          onSelect();
        }}
      >
        <primitive object={scene} />
      </primitive>
      {selected && (
        <TransformControls
          object={group}
          mode={gizmoMode}
          onMouseUp={() =>
            onPlaced(group.position.toArray() as Vec3, [group.rotation.x, group.rotation.y, group.rotation.z])
          }
        />
      )}
      {wire && (
        <mesh geometry={wire} userData={{ helper: false }}>
          <meshStandardMaterial color="#222" />
        </mesh>
      )}
    </>
  );
}

interface MotorsProps {
  motors: TwinMotor[];
  selectedId: string | null;
  gizmoMode: "translate" | "rotate";
  portWorld(portId: string | null): Vec3 | null;
  onSelect(id: string): void;
  onPlaced(id: string, position: Vec3, rotation: Vec3): void;
}

export function Motors({ motors, selectedId, gizmoMode, portWorld, onSelect, onPlaced }: MotorsProps) {
  return (
    <>
      {motors.map((m) => (
        <MotorModel
          key={m.id}
          motor={m}
          selected={selectedId === m.id}
          gizmoMode={gizmoMode}
          portWorld={portWorld(m.port)}
          onSelect={() => onSelect(m.id)}
          onPlaced={(p, r) => onPlaced(m.id, p, r)}
        />
      ))}
    </>
  );
}
