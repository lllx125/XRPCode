// Dialog to add a motor and connect it to a free motor port.
import { useState } from "react";
import { Modal } from "@/site/Modal";
import type { Connector } from "./board-map";
import type { MotorType } from "./twin-file";

interface Props {
  /** Motor connectors that no motor is using yet. */
  freePorts: Connector[];
  onAdd(m: { type: MotorType; label: string; port: string | null }): void;
  onClose(): void;
}

export function AddMotorDialog({ freePorts, onAdd, onClose }: Props) {
  const [type, setType] = useState<MotorType>("xrp-motor");
  const [label, setLabel] = useState("");
  const [port, setPort] = useState<string>(freePorts[0]?.id ?? "");

  return (
    <Modal title="Add motor" onClose={onClose}>
      <label className="block text-sm">
        Type
        <select value={type} onChange={(e) => setType(e.target.value as MotorType)} className="mt-1 w-full rounded border p-1 dark:bg-neutral-800">
          <option value="xrp-motor">XRP motor</option>
          <option value="n20">N20</option>
        </select>
      </label>
      <label className="mt-2 block text-sm">
        Label
        <input value={label} onChange={(e) => setLabel(e.target.value)} className="mt-1 w-full rounded border p-1 dark:bg-neutral-800" />
      </label>
      <label className="mt-2 block text-sm">
        Port
        <select value={port} onChange={(e) => setPort(e.target.value)} className="mt-1 w-full rounded border p-1 dark:bg-neutral-800">
          {freePorts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
          <option value="">Not connected</option>
        </select>
      </label>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="rounded border px-3 py-1" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="rounded bg-blue-600 px-3 py-1 text-white" onClick={() => onAdd({ type, label, port: port || null })}>
          Add
        </button>
      </div>
    </Modal>
  );
}
