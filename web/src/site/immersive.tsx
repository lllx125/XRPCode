// Immersive Control on a landscape phone (specs/site.md -> "web/src/app/routes/robot.tsx").
// The robot shell hides its bars; the Control Panel reads this to offer "Show navigation".
import { createContext, useContext } from "react";

export interface Immersive {
  /** True while the shell shows only the subpage (no top bar, tab bar or banners). */
  immersive: boolean;
  /** Brings the bars back until the subpage changes or the phone leaves landscape. */
  showNavigation(): void;
}

export const ImmersiveContext = createContext<Immersive>({ immersive: false, showNavigation: () => {} });

export function useImmersive(): Immersive {
  return useContext(ImmersiveContext);
}
