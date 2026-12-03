import { Outlet } from "react-router";
import { ConnectionProvider } from "@/connection/react";
import { TwinThumbnailProvider } from "@/twin/ThumbnailProvider";

/** Pathless layout: robot providers for `/` and `/:slug/*`; connections survive navigation. */
export default function AppProviders() {
  return (
    <ConnectionProvider>
      <TwinThumbnailProvider>
        <Outlet />
      </TwinThumbnailProvider>
    </ConnectionProvider>
  );
}

// The robot providers use browser-only APIs (navigator, window, Web Serial, IndexedDB).
// A clientLoader makes React Router render HydrateFallback when it prerenders `/` in Node,
// and the real tree only in the browser (React Router SPA-mode pattern).
export async function clientLoader() {
  return null;
}

export function HydrateFallback() {
  return <div className="p-8 text-center text-sm text-neutral-500">Loading…</div>;
}
