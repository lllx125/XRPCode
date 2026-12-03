// Clickable connector markers. Rendered inside the board object, so positions from
// board-map.json (board-local coordinates) apply directly.
import { useState } from "react";
import { Html } from "@react-three/drei";
import type { Connector, ConnectorKind } from "./board-map";

const KIND_COLORS: Record<ConnectorKind, string> = {
  motor: "#e5484d",
  servo: "#f5a524",
  rangefinder: "#3b82f6",
  line: "#14b8a6",
  qwiic: "#a855f7",
  io: "#22c55e",
  power: "#f97316",
  button: "#ec4899",
  led: "#eab308",
};
export const kindColor = (k: ConnectorKind) => KIND_COLORS[k];

const MARKER_RADIUS = 0.002; // 4 mm diameter

interface Props {
  connectors: Connector[];
  /** Connector ids that have a note (they get a white dot). */
  noted: ReadonlySet<string>;
  selectedId: string | null;
  onSelect(id: string): void;
}

export function Connectors({ connectors, noted, selectedId, onSelect }: Props) {
  const [hover, setHover] = useState<string | null>(null);
  return (
    <group name="connector-markers" userData={{ helper: true }}>
      {connectors.map((c) => {
        const [x, y, z] = c.position;
        const [nx, ny, nz] = c.normal;
        return (
          <group key={c.id} position={[x + nx * 0.002, y + ny * 0.002, z + nz * 0.002]}>
            <mesh
              name={c.id}
              scale={selectedId === c.id || hover === c.id ? 1.6 : 1}
              onClick={(e) => {
                e.stopPropagation();
                onSelect(c.id);
              }}
              onPointerOver={(e) => {
                e.stopPropagation();
                setHover(c.id);
              }}
              onPointerOut={() => setHover((h) => (h === c.id ? null : h))}
            >
              <sphereGeometry args={[MARKER_RADIUS, 12, 12]} />
              <meshStandardMaterial color={kindColor(c.kind)} emissive={kindColor(c.kind)} emissiveIntensity={0.4} />
            </mesh>
            {noted.has(c.id) && (
              <mesh position={[nx * 0.004, ny * 0.004, nz * 0.004]}>
                <sphereGeometry args={[0.001, 8, 8]} />
                <meshBasicMaterial color="#ffffff" />
              </mesh>
            )}
            {hover === c.id && (
              <Html center distanceFactor={undefined} style={{ pointerEvents: "none" }} position={[0, 0.008, 0]}>
                <span className="whitespace-nowrap rounded bg-black/80 px-1.5 py-0.5 text-xs text-white">{c.label}</span>
              </Html>
            )}
          </group>
        );
      })}
    </group>
  );
}
