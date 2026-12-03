// Stand-in for the `electron` module in Vitest (aliased in vitest.config.ts).
// Every function is a spy; tests set return values / handlers as needed.
import { vi } from "vitest";

type Handler = (...args: any[]) => void;

/** Tiny event emitter so tests can fire `second-instance`, `before-quit`, ... */
const handlers = new Map<string, Handler[]>();

export const app = {
  isPackaged: true,
  requestSingleInstanceLock: vi.fn(() => true),
  setAsDefaultProtocolClient: vi.fn(),
  setLoginItemSettings: vi.fn(),
  whenReady: vi.fn(() => Promise.resolve()),
  quit: vi.fn(),
  exit: vi.fn(),
  getPath: vi.fn((name: string) => `/tmp/electron-mock/${name}`),
  setPath: vi.fn(),
  on: vi.fn((event: string, cb: Handler) => {
    handlers.set(event, [...(handlers.get(event) ?? []), cb]);
    return app;
  }),
  /** Test helper: call every handler registered for `event`. */
  emit: (event: string, ...args: unknown[]) => (handlers.get(event) ?? []).forEach((h) => h(...args)),
  /** Test helper: forget registered handlers. */
  removeAllTestHandlers: () => handlers.clear(),
};

export const dialog = { showErrorBox: vi.fn() };
export const shell = { openExternal: vi.fn(() => Promise.resolve()), openPath: vi.fn(() => Promise.resolve("")) };
export const nativeImage = { createFromPath: vi.fn(() => ({ setTemplateImage: vi.fn() })) };
export const Menu = { buildFromTemplate: vi.fn((t: unknown) => t) };
export const Tray = vi.fn(() => ({ setToolTip: vi.fn(), setContextMenu: vi.fn() }));

/** Restores the default behaviour of every spy (call in `beforeEach`). */
export function resetElectronMock(): void {
  handlers.clear();
  app.isPackaged = true;
  for (const fn of [app.quit, app.exit, app.setAsDefaultProtocolClient, app.setLoginItemSettings, dialog.showErrorBox, shell.openExternal, shell.openPath]) {
    fn.mockClear();
  }
  app.requestSingleInstanceLock.mockReset().mockReturnValue(true);
}
