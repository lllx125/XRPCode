// Constants of the local server (re-exported by `server.ts`). They live in their
// own file so `security.ts` and `updates.ts` can use them without an import cycle.

export const HOST = "127.0.0.1";
export const PORT = 47823;
export const APP_NAME = "xrpcode";
export const WEBSITE_ORIGIN = "https://xrpcode.cornellcuprobotics.com";
/** Vite dev server and `vite preview`; only allowed in dev mode (see `security.ts`). */
export const DEV_ORIGINS = ["http://localhost:5173", "http://localhost:4173"];
export const RELEASES_URL = "https://api.github.com/repos/lllx125/XRPCode/releases/latest";
/** Human-facing release page opened from the tray. */
export const RELEASES_PAGE_URL = "https://github.com/lllx125/XRPCode/releases/latest";
