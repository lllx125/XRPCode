// Gives Connection's robot cards the twin thumbnails (see specs/digital-twin.md).
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ThumbnailContext } from "@/connection/react";
import { modelStore } from "./model-store";

/** Window event fired by thumbnail.ts after a thumbnail was stored, so the cards refresh. */
export const THUMBNAIL_SAVED_EVENT = "xrpcode:twin-thumbnail-saved";

export function TwinThumbnailProvider({ children }: { children: ReactNode }) {
  const [urls, setUrls] = useState<Record<string, string>>({});

  const reload = useCallback(() => {
    modelStore.listThumbnails().then(setUrls, () => setUrls({}));
  }, []);

  useEffect(() => {
    reload(); // once on mount, again whenever a thumbnail is saved
    window.addEventListener(THUMBNAIL_SAVED_EVENT, reload);
    return () => window.removeEventListener(THUMBNAIL_SAVED_EVENT, reload);
  }, [reload]);

  const lookup = useMemo(() => (robotId: string): string | null => urls[robotId] ?? null, [urls]);
  return <ThumbnailContext.Provider value={lookup}>{children}</ThumbnailContext.Provider>;
}
