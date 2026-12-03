// Note editor for one connector (a DOM panel; DigitalTwin positions it over the canvas).
import { useEffect, useState } from "react";
import type { Connector } from "./board-map";
import { isValidLink, MAX_NOTE_CHARS, type TwinMotor, type TwinNote } from "./twin-file";

/** The code a student would write to use this connector, for motor and servo ports. */
export function codeHint(c: Connector): string | null {
  if (c.kind === "motor" && c.motorIndex) return `EncodedMotor.get_default_encoded_motor(${c.motorIndex})`;
  if (c.kind === "servo" && c.servoIndex) return `Servo.get_default_servo(${c.servoIndex})`;
  return null;
}

interface Props {
  connector: Connector;
  note: TwinNote | undefined;
  /** The motor connected to this connector, if any. */
  motor?: TwinMotor;
  readOnly?: boolean;
  onSave(note: TwinNote): void;
  onDelete(): void;
  onClose(): void;
}

export function ConnectorPopover({ connector, note, motor, readOnly, onSave, onDelete, onClose }: Props) {
  const [text, setText] = useState(note?.text ?? "");
  const [link, setLink] = useState(note?.link ?? "");
  // Reset the form when another connector is selected.
  useEffect(() => {
    setText(note?.text ?? "");
    setLink(note?.link ?? "");
  }, [connector.id, note?.text, note?.link]);

  const linkBad = link.trim() !== "" && !isValidLink(link.trim());
  const hint = codeHint(connector);

  return (
    <div role="dialog" aria-label={connector.label} className="w-72 rounded-lg border bg-white p-3 text-sm shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
      <div className="flex items-start justify-between">
        <div>
          <div className="font-semibold">{connector.label}</div>
          <div className="text-xs text-neutral-500">{connector.kind}</div>
        </div>
        <button type="button" aria-label="Close" onClick={onClose} className="px-1">
          x
        </button>
      </div>
      {connector.pins.length > 0 && <div className="mt-1 text-xs text-neutral-500">Pins: {connector.pins.join(", ")}</div>}
      {motor && <div className="mt-1 text-xs">Motor: {motor.label || motor.type}</div>}
      {hint && <code className="mt-1 block rounded bg-neutral-100 p-1 text-xs dark:bg-neutral-800">{hint}</code>}
      <label className="mt-2 block text-xs">
        Note
        <textarea
          value={text}
          maxLength={MAX_NOTE_CHARS}
          disabled={readOnly}
          onChange={(e) => setText(e.target.value)}
          className="mt-0.5 w-full rounded border p-1 dark:border-neutral-700 dark:bg-neutral-800"
          rows={3}
        />
        <span className="text-neutral-500">{text.length}/{MAX_NOTE_CHARS}</span>
      </label>
      <label className="mt-1 block text-xs">
        Link (https:// or /docs/...)
        <input
          value={link}
          disabled={readOnly}
          onChange={(e) => setLink(e.target.value)}
          className="mt-0.5 w-full rounded border p-1 dark:border-neutral-700 dark:bg-neutral-800"
        />
      </label>
      {linkBad && <p className="text-xs text-red-600">Use an https:// URL or a /docs/ path.</p>}
      {note?.link && isValidLink(note.link) && (
        <a
          href={note.link}
          className="text-xs underline"
          // Site links stay in the tab; outside URLs open in a new one.
          {...(note.link.startsWith("/docs/") ? {} : { target: "_blank", rel: "noopener noreferrer" })}
        >
          Open link
        </a>
      )}
      {!readOnly && (
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            disabled={linkBad}
            className="rounded bg-blue-600 px-2 py-1 text-white disabled:opacity-50"
            onClick={() => onSave(link.trim() ? { text, link: link.trim() } : { text })}
          >
            Save
          </button>
          {note && (
            <button type="button" className="rounded border px-2 py-1" onClick={onDelete}>
              Delete note
            </button>
          )}
        </div>
      )}
    </div>
  );
}
