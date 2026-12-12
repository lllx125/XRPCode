// Modal backdrop closing rules (specs/site.md -> "tests/web/site/modal.test.tsx", bug #91).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Modal } from "../../../web/src/site/Modal";

afterEach(cleanup);

function setup() {
  const onClose = vi.fn();
  render(
    <Modal title="Set up Wi-Fi" onClose={onClose}>
      <input aria-label="Robot name" />
    </Modal>,
  );
  const backdrop = screen.getByRole("dialog").parentElement as HTMLElement;
  return { onClose, backdrop, input: screen.getByLabelText("Robot name") };
}

describe("Modal", () => {
  it("closes on a press that starts and ends on the backdrop", () => {
    const { onClose, backdrop } = setup();
    fireEvent.pointerDown(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays open when a drag starts in the input and ends on the backdrop", () => {
    const { onClose, backdrop, input } = setup();
    fireEvent.pointerDown(input);
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes from the X button", () => {
    const { onClose } = setup();
    const x = screen.getByRole("dialog").querySelector("button") as HTMLButtonElement;
    fireEvent.click(x);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
