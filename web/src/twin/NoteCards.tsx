// Notes shown as floating 2D cards in the scene, each wired to its port like a motor, and
// movable by dragging. See specs/digital-twin.md -> NoteCards.tsx (issue #101).
import { useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Html } from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import { Link2 } from "lucide-react";
import type { Connector } from "./board-map";
import { kindColor } from "./Connectors";
import { GlowingWire, wireCurve, type WireEnd } from "./Motors";
import type { TwinFile, TwinNote, Vec3 } from "./twin-file";

/** Where a note's card floats until the user moves it: a little out from its port and above it. */
export function defaultNotePosition(port: WireEnd): Vec3 {
  const [px, py, pz] = port.position;
  const [dx, dy, dz] = port.direction;
  return [px + dx * 0.03, py + dy * 0.03 + 0.04, pz + dz * 0.03];
}

/** A press that moves less than this many pixels is a click, not a drag. */
const CLICK_SLOP_PX = 4;

interface NoteCardsProps {
  notes: TwinFile["notes"];
  /** World position and normal of every connector (only notes on known connectors are shown). */
  ports: Map<string, WireEnd>;
  /** Connector metadata (for port color and short name tab, #114). */
  connectors?: Map<string, Connector>;
  dark: boolean;
  readOnly: boolean;
  onSelect(connectorId: string): void;
  onMove(connectorId: string, position: Vec3): void;
}

export function NoteCards({ notes, ports, connectors, dark, readOnly, onSelect, onMove }: NoteCardsProps) {
  return (
    <>
      {Object.entries(notes).map(([id, note]) => {
        const port = ports.get(id);
        if (!port) return null;
        return (
          <NoteCard
            key={id}
            note={note}
            port={port}
            connector={connectors?.get(id)}
            dark={dark}
            readOnly={readOnly}
            onSelect={() => onSelect(id)}
            onMove={(p) => onMove(id, p)}
          />
        );
      })}
    </>
  );
}

interface NoteCardProps {
  note: TwinNote;
  port: WireEnd;
  connector?: Connector;
  dark: boolean;
  readOnly: boolean;
  onSelect(): void;
  onMove(position: Vec3): void;
}

export function shortPortLabel(c: Connector | undefined): string | null {
  if (!c) return null;
  return c.pin ? `${c.ref} #${c.pin} · ${c.label}` : c.label;
}

function NoteCard({ note, port, connector, dark, readOnly, onSelect, onMove }: NoteCardProps) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const saved = note.position ?? defaultNotePosition(port);
  // The position while the card is dragged (local, so the card and its wire follow the pointer);
  // null when not dragging.
  const [live, setLive] = useState<Vec3 | null>(null);
  const position = live ?? saved;
  /** The press in progress: where it started (client px) and the drag plane through the card. */
  const drag = useRef<{ x: number; y: number; moved: boolean; plane: THREE.Plane } | null>(null);

  // The note's position is the anchor dot under the card; the wire leaves the anchor toward the
  // port and enters the port along its normal, so it ends exactly at the dot.
  const curve = useMemo(() => {
    const from = new THREE.Vector3(...position);
    const to = new THREE.Vector3(...port.position);
    return wireCurve(from, to.clone().sub(from), to, new THREE.Vector3(...port.direction));
  }, [position, port]);

  /** The point where the ray through the pointer meets the drag plane, or null if it misses. */
  function pointOnPlane(e: React.PointerEvent, plane: THREE.Plane): Vec3 | null {
    const rect = gl.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, camera);
    const hit = ray.ray.intersectPlane(plane, new THREE.Vector3());
    return hit ? (hit.toArray() as Vec3) : null;
  }

  function onPointerDown(e: React.PointerEvent) {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    // The plane through the card that faces the camera: dragging moves the card across the screen.
    const normal = camera.getWorldDirection(new THREE.Vector3());
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, new THREE.Vector3(...saved));
    drag.current = { x: e.clientX, y: e.clientY, moved: false, plane };
  }

  function onPointerMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d || readOnly) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < CLICK_SLOP_PX) return;
    d.moved = true;
    const p = pointOnPlane(e, d.plane);
    if (p) setLive(p);
  }

  function onPointerUp(e: React.PointerEvent) {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    e.stopPropagation();
    if (!d.moved) onSelect();
    else if (live) onMove(live);
    setLive(null);
  }

  const color = connector ? kindColor(connector.kind) : undefined;
  const portLabel = shortPortLabel(connector);

  return (
    <>
      <GlowingWire curve={curve} dark={dark} />
      {/* Html (not centered) puts its origin at the anchor; the wrapper below lifts the card
          above it. It stays a flat 2D element that always faces the camera; the low z-index
          range keeps it under the page's toolbar and panels. */}
      <Html position={position} zIndexRange={[20, 0]}>
        <div
          role="button"
          tabIndex={0}
          aria-label={`Note: ${note.text}`}
          style={{ transform: "translate(-50%, calc(-100% - 6px))" }}
          className={"relative select-none " + (readOnly ? "cursor-pointer" : live ? "cursor-grabbing" : "cursor-grab")}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onSelect();
            }
          }}
        >
          <div
            data-testid="note-card"
            style={
              color
                ? { borderColor: color, boxShadow: `0 0 0 3px color-mix(in srgb, ${color} 18%, transparent)` }
                : undefined
            }
            className={
              "w-max min-w-[6rem] max-w-[14rem] overflow-hidden rounded-xl border-[1.5px] bg-surface/95 text-fg shadow-pop backdrop-blur-md " +
              (color ? "" : "border-line")
            }
          >
            {portLabel && color && (
              <div
                data-testid="note-header"
                className="flex items-center gap-1.5 px-2.5 py-1"
                style={{ backgroundColor: `color-mix(in srgb, ${color} 15%, transparent)` }}
              >
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />
                <span className="truncate text-[10px] font-semibold uppercase tracking-wide text-fg/80">{portLabel}</span>
              </div>
            )}
            <div className="whitespace-pre-wrap break-words px-2.5 py-1.5 text-xs leading-snug">
              {note.text}
              {note.link && <Link2 size={12} className="ml-1 inline align-[-2px] text-muted" aria-hidden />}
            </div>
          </div>
          {/* Stem and anchor dot: the dot's center is the note's position, where the wire ends. */}
          <span
            aria-hidden
            className="absolute left-1/2 top-full h-[6px] w-px -translate-x-1/2"
            style={{ backgroundColor: color ?? "var(--color-line, currentColor)" }}
          />
          <span
            data-testid="note-anchor"
            aria-hidden
            className={"absolute left-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface" + (color ? "" : " bg-line")}
            style={{ top: "calc(100% + 6px)", ...(color ? { backgroundColor: color } : {}) }}
          />
        </div>
      </Html>
    </>
  );
}
