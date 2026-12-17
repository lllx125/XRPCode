// Inline SVG marks of the supported agents. They only identify the provider next to its
// name (nominative use); they are not altered beyond the monochrome variant of OpenAI's.
import type { ProviderId } from "@xrpcode/core";

/** `<ProviderLogo>`: decorative (aria-hidden); a sibling text label carries the provider's name. */
export function ProviderLogo({ id, size = 20, className }: { id: ProviderId; size?: number; className?: string }) {
  const common = { width: size, height: size, "aria-hidden": true, focusable: false, className } as const;
  if (id === "codex") {
    // OpenAI blossom: six interlocking rounded loops, monochrome.
    return (
      <svg {...common} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" data-logo="codex">
        <path d="M12 2.6a4.4 4.4 0 0 1 3.6 1.9l.2.3 3 1.7a4.4 4.4 0 0 1 1.6 6l-.2.3v3.4a4.4 4.4 0 0 1-3.6 4.2l-.4.1-3 1.7a4.4 4.4 0 0 1-3.6-.2l-.3-.2-3-1.7A4.4 4.4 0 0 1 3 14.2l.2-.3V10.5a4.4 4.4 0 0 1 3.6-4.2l.4-.1 3-1.7A4.400 4.400 0 0 1 12 2.600Z" />
        <path d="m8.700 5.600 6.600 3.800v7.600M3.600 14l6.600-3.800 6.600 3.800M15.300 5 8.700 8.800v7.600M12 12v7.600M20.400 10l-6.600 3.800" />
      </svg>
    );
  }
  if (id === "claude") {
    // Claude spark: twelve irregular rays from the center, in Anthropic's coral.
    return (
      <svg {...common} viewBox="0 0 24 24" fill="#D97757" data-logo="claude">
        <path d="M12 1.5l1.6 7.200 5-5.400-3.200 6.600 7.300-.9-6.700 3.300 6.400 3.700-7.200-1.200 3.500 6.500-5.500-4.900-.4 7.300L11 17.300l-4.400 5.900 1-7.200L1.400 18l5.800-4.500L0 12.200l7.200-.9L2 5.800l6.300 3.600L9.700 2.200z" />
      </svg>
    );
  }
  // Google Antigravity: a rounded arch with an inner cut, in the Google palette.
  return (
    <svg {...common} viewBox="0 0 24 24" data-logo="antigravity">
      <path d="M12 2.500c-.9 0-1.700.5-2.200 1.300L2.700 17.200c-.9 1.600.3 3.500 2.100 3.500.6 0 1.100-.2 1.600-.6L12 15.800z" fill="#4285F4" />
      <path d="M12 2.500c.9 0 1.700.5 2.200 1.300l7.100 13.400c.9 1.600-.3 3.500-2.100 3.500-.6 0-1.100-.2-1.600-.6L12 15.800z" fill="#EA4335" />
      <path d="M6.400 20.100c.5.400 1 .6 1.600.6h8c.6 0 1.100-.2 1.600-.6L12 15.800z" fill="#34A853" />
      <path d="M12 8.200 9.300 13.300 12 15.800l2.700-2.500z" fill="#FBBC04" />
    </svg>
  );
}
