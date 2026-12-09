// Browser-side entry bundled by playwright.config / the spec (esbuild) and injected with
// `page.addInitScript`: installs a fake `navigator.serial` whose single, already-granted XRP
// port is wired to the `FakeRobot` of tests/core/connection (a simulated MicroPython REPL).
// This is how the e2e test "mocks the connection" without touching the site's source.
import { FakeRobot } from "../core/connection/fake-robot";

const fake = new FakeRobot({
  id: "0000000000000000", // short id "00000" -> robot name/slug `xrp-00000`
  kind: "usb",
  files: { "/main.py": "print('hello')\n" },
});

/** A Web Serial port whose bytes go to / come from the fake robot's console. */
const port = {
  readable: null as ReadableStream<Uint8Array> | null,
  writable: null as WritableStream<Uint8Array> | null,
  async open() {
    await fake.transport.open();
    let off: (() => void) | null = null;
    // Each open() gets fresh streams, like a real port.
    this.readable = new ReadableStream<Uint8Array>({
      start(controller) {
        off = fake.transport.onData((d) => controller.enqueue(d));
      },
      cancel() {
        off?.();
      },
    });
    this.writable = new WritableStream<Uint8Array>({
      write: (chunk) => fake.transport.write(chunk),
    });
  },
  async close() {
    this.readable = null;
    this.writable = null;
    await fake.transport.close();
  },
  getInfo: () => ({ usbVendorId: 0x1b4f, usbProductId: 0x0046 }),
};

Object.defineProperty(navigator, "serial", {
  configurable: true,
  value: Object.assign(new EventTarget(), {
    getPorts: async () => [port],
    requestPort: async () => port,
  }),
});
(window as unknown as { __fakeRobot: FakeRobot }).__fakeRobot = fake;
