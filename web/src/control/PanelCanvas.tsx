// Lays a layout's widgets out on a CSS grid with square cells, scaled to the available area.
import { useTranslation } from "@/site/i18n";
import { useEffect, useRef, useState } from "react";
import { Maximize } from "lucide-react";
import { isMobileDevice } from "./device";
import type { InputState } from "./input-state";
import type { PanelLayout, Widget } from "./layout";
import { Abxy } from "./widgets/Abxy";
import { Button } from "./widgets/Button";
import { Dpad } from "./widgets/Dpad";
import { Joystick } from "./widgets/Joystick";
import { Label } from "./widgets/Label";
import { Slider } from "./widgets/Slider";

/** Smallest comfortable thumb target (CSS px). */
export const MIN_CELL_PX = 44;
/** Largest cell on laptops (CSS px): a compact gamepad instead of one stretched over the window. */
export const MAX_DESKTOP_CELL_PX = 72;
/** Cell size used until the container could be measured (also in tests, where there is no layout). */
const FALLBACK_CELL_PX = 56;

/**
 * `onFullScreen`: offered when the cells would be smaller than a thumb (issue #76), e.g. a
 * landscape phone where the header and program row leave little height. Omitted when the
 * panel is already full screen.
 */
export function PanelCanvas({
  layout,
  state,
  values,
  disabled,
  onFullScreen,
}: {
  layout: PanelLayout;
  state: InputState;
  values: number[];
  disabled?: boolean;
  onFullScreen?: () => void;
}) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [cols, rows] = layout.grid;

  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setSize(r.width > 0 && r.height > 0 ? { w: r.width, h: r.height } : null);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const desktop = !isMobileDevice();
  // The card around the grid on laptops takes 2 x 16 px padding from the available area.
  const inset = desktop ? 32 : 0;
  const fit = size ? Math.floor(Math.min((size.w - inset) / cols, (size.h - inset) / rows)) : FALLBACK_CELL_PX;
  const cell = desktop ? Math.min(fit, MAX_DESKTOP_CELL_PX) : fit;
  const tooSmall = size !== null && cell < MIN_CELL_PX;

  return (
    <div ref={box} className="flex-1 min-h-0 flex items-center justify-center overflow-hidden touch-none p-2">
      {tooSmall ? (
        onFullScreen ? (
          <button type="button" className="btn btn-primary" onClick={onFullScreen}>
            <Maximize size={16} /> {t("xrpcode.control.fullScreen", "Full screen")}
          </button>
        ) : (
          <p className="text-muted text-sm">{t("xrpcode.control.enlarge", "Enlarge the window or rotate your phone")}</p>
        )
      ) : (
        <div
          data-testid="panel-canvas"
          className={
            "grid touch-none " +
            // Laptops: a controller-like card around the grid.
            (desktop ? "card rounded-3xl p-4 shadow-pop " : "") +
            (disabled ? "opacity-50 pointer-events-none" : "")
          }
          style={{ gridTemplateColumns: `repeat(${cols}, ${cell}px)`, gridTemplateRows: `repeat(${rows}, ${cell}px)` }}
        >
          {layout.widgets.map((w, i) => (
            <div
              key={i}
              className="p-1 min-w-0 min-h-0"
              style={{ gridColumn: `${w.x + 1} / span ${w.w}`, gridRow: `${w.y + 1} / span ${w.h}` }}
            >
              {renderWidget(w, state, values, disabled)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function renderWidget(w: Widget, state: InputState, values: number[], disabled?: boolean) {
  switch (w.type) {
    case "joystick":
      return <Joystick state={state} axes={w.axes} label={w.label} disabled={disabled} />;
    case "button":
      return <Button state={state} values={values} widget={w} disabled={disabled} />;
    case "slider":
      return <Slider state={state} input={w.input} label={w.label} range={w.range} orientation={w.orientation} spring={w.spring} aspect={w.w / w.h} disabled={disabled} />;
    case "dpad":
      return <Dpad state={state} inputs={w.inputs} values={values} disabled={disabled} />;
    case "abxy":
      return <Abxy state={state} values={values} disabled={disabled} />;
    case "label":
      return <Label text={w.text} />;
  }
}
