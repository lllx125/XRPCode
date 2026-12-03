// Shared setup for the `web` Vitest project: IndexedDB in jsdom and jest-dom matchers.
import "fake-indexeddb/auto";
import "@testing-library/jest-dom/vitest";

// Without Vitest globals Testing Library does not unmount between tests by itself.
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
afterEach(cleanup);

// React Router creates `new Request(url, { signal })` for navigations. Under jsdom the
// signal is jsdom's AbortSignal, which Node's Request rejects; drop it (tests never abort).
const NodeRequest = globalThis.Request;
globalThis.Request = class extends NodeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    if (init && "signal" in init) {
      const { signal: _signal, ...rest } = init;
      super(input, rest);
    } else {
      super(input, init);
    }
  }
} as typeof Request;
