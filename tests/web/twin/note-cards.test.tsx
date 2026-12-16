import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@react-three/drei", () => ({ Html: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@react-three/fiber", () => ({
  useThree: (sel: (s: unknown) => unknown) => sel({ camera: {}, gl: { domElement: document.createElement("canvas") } }),
}));
vi.mock("@/twin/Motors", async () => ({
  GlowingWire: () => null,
  wireCurve: () => ({}),
}));

import { kindColor } from "@/twin/Connectors";
import { NoteCards, shortPortLabel } from "@/twin/NoteCards";
import type { Connector } from "@/twin/board-map";

describe("NoteCards (#114)", () => {
  it("outlines the card in the port color and shows an upper-left port tab", () => {
    const servo: Connector = { id: "servo_1", ref: "J8", label: "Servo 1", kind: "servo", pins: [], position: [0, 0, 0], normal: [0, 1, 0] };
    const pin: Connector = { id: "exp_j7_3", ref: "J7", label: "GND", kind: "io", pin: "3", pins: [], position: [0, 0, 0], normal: [0, 1, 0] };
    expect(shortPortLabel(servo)).toBe("Servo 1");
    expect(shortPortLabel(pin)).toBe("J7 #3 · GND");

    render(
      <NoteCards
        notes={{ servo_1: { text: "Claw" } }}
        ports={new Map([["servo_1", { position: [0, 0, 0], direction: [0, 1, 0] }]])}
        connectors={new Map([["servo_1", servo]])}
        dark={false}
        readOnly={false}
        onSelect={() => {}}
        onMove={() => {}}
      />,
    );

    const btn = screen.getByRole("button", { name: "Note: Claw" });
    const header = screen.getByTestId("note-header");
    expect(within(header).getByText("Servo 1")).toBeInTheDocument();
    const card = screen.getByTestId("note-card");
    expect(card.style.borderColor).toBeTruthy();
    expect(card.className).not.toContain("rounded-tl-none");
    expect(header.style.backgroundColor).toContain("15%");
    const anchor = btn.querySelector("[data-testid=note-anchor]") as HTMLElement;
    expect(anchor).toBeInTheDocument();
    expect(anchor.style.backgroundColor).toBe(card.style.borderColor);
    expect(kindColor("servo")).toBe("#ffb020");
  });

  it("falls back to border-line with no header when there is no connector", () => {
    render(
      <NoteCards
        notes={{ servo_1: { text: "Plain" } }}
        ports={new Map([["servo_1", { position: [0, 0, 0], direction: [0, 1, 0] }]])}
        dark={false}
        readOnly={false}
        onSelect={() => {}}
        onMove={() => {}}
      />,
    );
    expect(screen.getByRole("button", { name: "Note: Plain" })).toBeInTheDocument();
    expect(screen.queryByTestId("note-header")).toBeNull();
    expect(screen.getByTestId("note-card").className).toContain("border-line");
  });
});
