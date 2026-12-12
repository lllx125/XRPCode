// Clickable connector markers, drawn as small glowing lights. Rendered inside the board
// object, so positions from board-map.json (board-local coordinates) apply directly.
// See specs/digital-twin.md -> Connectors.tsx.
import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { Html } from "@react-three/drei";
import type { Connector, ConnectorKind } from "./board-map";

const KIND_COLORS: Record<ConnectorKind, string> = {
  motor: "#ff5a5f",
  servo: "#ffb020",
  rangefinder: "#4c9bff",
  line: "#2ee6c8",
  qwiic: "#b86bff",
  io: "#3ddc84",
  power: "#ff8a3d",
  button: "#ff5fb0",
  led: "#ffe14d",
};
export const kindColor = (k: ConnectorKind) => KIND_COLORS[k];

/** Marker sizes in meters. Header pins sit 2.54 mm apart, so they get smaller lights. */
const SIZES = {
  connector: { core: 0.0012, halo: 0.007 },
  pin: { core: 0.00045, halo: 0.0024 },
};
/** Gap between the connector's top surface and the light. */
const LIFT = 0.001;
/** Halo opacity at rest and when hovered or selected. (No pulsing: the canvas renders on demand to save power.) */
const HALO_OPACITY = { rest: 0.7, active: 1 };

/**
 * A soft radial gradient (white center fading to transparent), shared by every halo.
 * The halo's material color tints it per connector kind.
 */
let haloTexture: THREE.CanvasTexture | null = null;
function getHaloTexture(): THREE.CanvasTexture | null {
  if (haloTexture) return haloTexture;
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null; // test environments without a 2D canvas: plain sprite
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,0.6)");
  g.addColorStop(0.6, "rgba(255,255,255,0.15)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  haloTexture = new THREE.CanvasTexture(canvas);
  return haloTexture;
}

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
      {connectors.map((c) => (
        <Marker
          key={c.id}
          connector={c}
          active={selectedId === c.id || hover === c.id}
          hovered={hover === c.id}
          noted={noted.has(c.id)}
          onSelect={onSelect}
          onHover={(on) => setHover((h) => (on ? c.id : h === c.id ? null : h))}
        />
      ))}
    </group>
  );
}

interface MarkerProps {
  connector: Connector;
  /** Hovered or selected: bigger, brighter halo. */
  active: boolean;
  hovered: boolean;
  noted: boolean;
  onSelect(id: string): void;
  onHover(on: boolean): void;
}

function Marker({ connector: c, active, hovered, noted, onSelect, onHover }: MarkerProps) {
  const size = c.pin ? SIZES.pin : SIZES.connector;
  const color = kindColor(c.kind);
  const [x, y, z] = c.position;
  const [nx, ny, nz] = c.normal;

  const haloMaterial = useMemo(
    () =>
      new THREE.SpriteMaterial({
        map: getHaloTexture(),
        color,
        transparent: true,
        blending: THREE.NormalBlending, // additive vanishes on the light theme background
        depthWrite: false,
        toneMapped: false,
      }),
    [color],
  );

  // Hovered or selected: fully bright (the sprite also grows, below).
  useEffect(() => {
    haloMaterial.opacity = active ? HALO_OPACITY.active : HALO_OPACITY.rest;
  }, [haloMaterial, active]);
  useEffect(() => () => haloMaterial.dispose(), [haloMaterial]);

  return (
    <group position={[x + nx * LIFT, y + ny * LIFT, z + nz * LIFT]}>
      {/* The bright core is the only clickable part. */}
      <mesh
        name={c.id}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(c.id);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          onHover(true);
        }}
        onPointerOut={() => onHover(false)}
      >
        <sphereGeometry args={[size.core * (active ? 1.3 : 1), 12, 12]} />
        <meshBasicMaterial color={color} toneMapped={false} />
      </mesh>
      {/* The halo never takes clicks, so neighbouring header pins stay separately clickable. */}
      <sprite material={haloMaterial} scale={size.halo * (active ? 1.6 : 1)} raycast={() => null} />
      {noted && (
        <mesh position={[nx * size.core * 2.5, ny * size.core * 2.5, nz * size.core * 2.5]} raycast={() => null}>
          <sphereGeometry args={[size.core * 0.6, 8, 8]} />
          <meshBasicMaterial color="#ffffff" toneMapped={false} />
        </mesh>
      )}
      {hovered && (
        <Html center style={{ pointerEvents: "none" }} position={[0, size.halo, 0]}>
          <div className="whitespace-nowrap rounded-md bg-black/80 px-2 py-1 text-xs text-white shadow">
            <div className="font-medium">{c.label}</div>
            {c.pin && (
              <div className="text-[10px] text-white/70">
                {c.group} · pin {c.pin}
              </div>
            )}
          </div>
        </Html>
      )}
    </group>
  );
}
