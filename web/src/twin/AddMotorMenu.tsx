// Motor picker: the two motor pictures; clicking one adds that motor to the scene.
// See specs/digital-twin.md -> AddMotorMenu.tsx.
import { useEffect, useRef } from "react";
import { siteAssetUrl } from "@/site/asset-url";
import type { MotorType } from "./twin-file";

const CHOICES: { type: MotorType; name: string; picture: string }[] = [
  { type: "xrp-motor", name: "XRP motor", picture: "/models/motors/xrp-motor.png" },
  { type: "n20", name: "N20 motor", picture: "/models/motors/n20.png" },
];

interface Props {
  onPick(type: MotorType): void;
  onClose(): void;
}

export function AddMotorMenu({ onPick, onClose }: Props) {
  const root = useRef<HTMLDivElement>(null);

  // Close on Escape or on a click anywhere outside the menu.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [onClose]);

  return (
    <div ref={root} role="menu" aria-label="Add motor" className="card absolute right-0 top-full z-20 mt-2 flex gap-2 bg-surface/95 p-2 shadow-pop backdrop-blur-md animate-pop-in">
      {CHOICES.map((c) => (
        <button
          key={c.type}
          type="button"
          role="menuitem"
          className="flex w-36 flex-col items-center gap-1 rounded-lg p-2 text-sm font-medium hover:bg-surface-2 focus-visible:bg-surface-2"
          onClick={() => {
            onPick(c.type);
            onClose();
          }}
        >
          <img src={siteAssetUrl(c.picture)} alt="" width={128} height={96} className="h-24 w-32 object-contain" />
          {c.name}
        </button>
      ))}
    </div>
  );
}
