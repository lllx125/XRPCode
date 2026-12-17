// Provider logo marks for the Agent page (#173). They only identify each provider next to its
// name (nominative use) and are used unaltered.
//
// Source: Lobe Icons (`@lobehub/icons-static-svg` 1.107.0, MIT license,
// https://github.com/lobehub/lobe-icons), vendored in ./logos/ so the page needs no network.
// Changes: the fixed 1em size became 100% (the wrapper sets the size) and the <title> was
// removed (the logo is decorative; the visible name sits next to it).
import type { ProviderId } from "@xrpcode/core";
import antigravitySvg from "./logos/antigravity-color.svg?raw";
import claudeSvg from "./logos/claude-color.svg?raw";
import openaiSvg from "./logos/openai.svg?raw";

/**
 * The SVG markup per provider. OpenAI's mark uses `currentColor`, so it follows the text color
 * (dark or light theme); Claude and Antigravity use their own brand colors.
 */
const SVG: Record<ProviderId, string> = {
  codex: openaiSvg,
  claude: claudeSvg,
  antigravity: antigravitySvg,
};

/** `<ProviderLogo>`: decorative (aria-hidden); a sibling text label carries the provider's name. */
export function ProviderLogo({ id, size = 20, className }: { id: ProviderId; size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      data-logo={id}
      className={`inline-flex shrink-0 ${className ?? ""}`}
      style={{ width: size, height: size }}
      // Trusted, vendored files (not user input), so inserting the markup is safe.
      dangerouslySetInnerHTML={{ __html: SVG[id] }}
    />
  );
}
