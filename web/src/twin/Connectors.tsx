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

/**
 * Marker sizes in meters: `hit` is the radius of the invisible click target, `halo` the
 * glow's diameter. Header pins sit 2.54 mm apart, so they get smaller lights.
 */
const SIZES = {
  connector: { hit: 0.0015, halo: 0.008 },
  pin: { hit: 0.0009, halo: 0.0026 },
};
/** Draw the glows after the board so they are never hidden inside the part they sit on. */
const GLOW_RENDER_ORDER = 10;
/** Halo opacity at rest and when hovered or selected. (No pulsing: the canvas renders on demand to save power.) */
const HALO_OPACITY = { rest: 1, active: 1 };

/**
 * Glow textures, one per color: white-hot in the middle, fading into the connector's color,
 * then to transparent. The white center makes the light read as very bright; there is no
 * hard edge and no solid core.
 */
const glowTextures = new Map<string, THREE.CanvasTexture | null>();
export function getGlowTexture(color: string): THREE.CanvasTexture | null {
  if (glowTextures.has(color)) return glowTextures.get(color)!;
  let texture: THREE.CanvasTexture | null = null;
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const c = new THREE.Color(color);
      const rgb = `${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)}`;
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.12, "rgba(255,255,255,1)");
      g.addColorStop(0.3, `rgba(${rgb},1)`);
      g.addColorStop(0.55, `rgba(${rgb},0.55)`);
      g.addColorStop(0.8, `rgba(${rgb},0.15)`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);
      texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
    }
  }
  glowTextures.set(color, texture); // null in test environments without a 2D canvas
  return texture;
}

/**
 * One soft ball of light (camera-facing sprite, white-hot center fading into `color`).
 * It never takes clicks; callers put an invisible hit sphere next to it. Reused by the
 * motor port lights (Motors.tsx).
 */
export function Glow({ color, size, active = false }: { color: string; size: number; active?: boolean }) {
  const material = useMemo(
    () =>
      new THREE.SpriteMaterial({
        map: getGlowTexture(color),
        // The texture carries the color; without one (tests) fall back to a tinted sprite.
        color: getGlowTexture(color) ? "#ffffff" : color,
        transparent: true,
        blending: THREE.NormalBlending, // additive vanishes on the light theme background
        depthWrite: false,
        // At the port itself the glow overlaps the part's body; skipping the depth test
        // keeps the whole ball of light visible.
        depthTest: false,
        toneMapped: false,
      }),
    [color],
  );
  useEffect(() => () => material.dispose(), [material]);
  return <sprite material={material} scale={size * (active ? 1.5 : 1)} renderOrder={GLOW_RENDER_ORDER} raycast={() => null} />;
}

interface Props {
  connectors: Connector[];
  /** Markers drawn active as well (the free motor ports while a wire is being connected). */
  highlighted?: ReadonlySet<string>;
  selectedId: string | null;
  onSelect(id: string): void;
}

export function Connectors({ connectors, highlighted, selectedId, onSelect }: Props) {
  const [hover, setHover] = useState<string | null>(null);
  return (
    <group name="connector-markers" userData={{ helper: true }}>
      {connectors.map((c) => (
        <Marker
          key={c.id}
          connector={c}
          active={selectedId === c.id || hover === c.id || !!highlighted?.has(c.id)}
          hovered={hover === c.id}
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
  onSelect(id: string): void;
  onHover(on: boolean): void;
}

function Marker({ connector: c, active, hovered, onSelect, onHover }: MarkerProps) {
  const size = c.pin ? SIZES.pin : SIZES.connector;
  const color = kindColor(c.kind);
  const [x, y, z] = c.position;

  const haloMaterial = useMemo(
    () =>
      new THREE.SpriteMaterial({
        map: getGlowTexture(color),
        // The texture carries the color; without one (tests) fall back to a tinted sprite.
        color: getGlowTexture(color) ? "#ffffff" : color,
        transparent: true,
        blending: THREE.NormalBlending, // additive vanishes on the light theme background
        depthWrite: false,
        // At the port itself the glow overlaps the connector's body; skipping the depth
        // test keeps the whole ball of light visible.
        depthTest: false,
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
    <group position={[x, y, z]}>
      {/* Invisible click target (a hidden material is not drawn but is still raycast). */}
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
        <sphereGeometry args={[size.hit, 10, 10]} />
        <meshBasicMaterial visible={false} />
      </mesh>
      {/* The glow is the whole marker; it never takes clicks, so neighbouring header pins
          stay separately clickable. */}
      <sprite
        material={haloMaterial}
        scale={size.halo * (active ? 1.5 : 1)}
        renderOrder={GLOW_RENDER_ORDER}
        raycast={() => null}
      />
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
