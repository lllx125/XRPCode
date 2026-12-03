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
