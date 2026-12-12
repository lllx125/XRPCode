// Note editor for one connector (a DOM panel; DigitalTwin positions it over the canvas).
import { useEffect, useState } from "react";
import { connectorTitle, type Connector } from "./board-map";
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
    <div role="dialog" aria-label={connectorTitle(connector)} className="card pointer-events-auto bg-surface/80 backdrop-blur-md w-72 max-w-full max-h-full overflow-auto animate-pop-in p-3 text-sm shadow-pop">
      <div className="flex items-start justify-between">
        <div>
          <div className="font-semibold">{connector.label}</div>
          <div className="text-xs text-muted">{connector.pin ? `${connector.group} · pin ${connector.pin}` : connector.kind}</div>
        </div>
        <button type="button" aria-label="Close" onClick={onClose} className="icon-btn h-7 w-7">
          x
        </button>
      </div>
      {connector.pins.length > 0 && !connector.pin && <div className="mt-1 text-xs text-muted">Pins: {connector.pins.join(", ")}</div>}
      {motor && <div className="mt-1 text-xs">Motor: {motor.label || motor.type}</div>}
      {hint && <code className="mt-2 block rounded-md bg-surface-2 px-2 py-1 font-mono text-xs">{hint}</code>}
      <label className="label mt-2 block">
        Note
        <textarea
          value={text}
          maxLength={MAX_NOTE_CHARS}
          disabled={readOnly}
          onChange={(e) => setText(e.target.value)}
          className="input mt-0.5"
          rows={3}
        />
        <span className="text-xs font-normal text-muted">{text.length}/{MAX_NOTE_CHARS}</span>
      </label>
      <label className="label mt-2 block">
        Link (https:// or /docs/...)
        <input
          value={link}
          disabled={readOnly}
          onChange={(e) => setLink(e.target.value)}
          className="input mt-0.5"
        />
      </label>
      {linkBad && <p className="text-xs text-danger">Use an https:// URL or a /docs/ path.</p>}
      {note?.link && isValidLink(note.link) && (
        <a
          href={note.link}
          className="mt-1 inline-block text-xs font-medium text-brand underline"
          // Site links stay in the tab; outside URLs open in a new one.
          {...(note.link.startsWith("/docs/") ? {} : { target: "_blank", rel: "noopener noreferrer" })}
        >
          Open link
        </a>
      )}
      {!readOnly && (
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            disabled={linkBad}
            className="btn btn-primary btn-sm"
            onClick={() => onSave(link.trim() ? { text, link: link.trim() } : { text })}
          >
            Save
          </button>
          {note && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onDelete}>
              Delete note
            </button>
          )}
        </div>
      )}
    </div>
  );
}
