import { useId, useState, type DragEvent, type ReactNode } from "react";
import { formatBytes } from "../lib/hashFile";

interface Props {
  label: string;
  hint: ReactNode;
  accept?: string;
  file: File | null;
  status?: ReactNode;
  disabled?: boolean;
  onChoose: (file: File | null) => void;
}

/**
 * A native file input styled as a drop area. Dropping a file and choosing one
 * with the picker do the same thing. The input stays a real, focusable control.
 */
export function DropZone({ label, hint, accept, file, status, disabled, onChoose }: Props) {
  const id = useId();
  const [over, setOver] = useState(false);

  function onDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setOver(false);
    if (disabled) return;
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) onChoose(dropped);
  }

  return (
    <div className="drop">
      <label
        className={`drop-area${over ? " drop-over" : ""}${file ? " drop-filled" : ""}${disabled ? " drop-disabled" : ""}`}
        htmlFor={id}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        <span className="drop-label">{label}</span>
        {file ? (
          <span className="drop-file">
            <span className="drop-filename">{file.name}</span>
            <span className="drop-size">{formatBytes(file.size)}</span>
          </span>
        ) : (
          <span className="drop-prompt">Drop a file here or choose one</span>
        )}
        <input
          className="drop-input"
          id={id}
          type="file"
          accept={accept}
          disabled={disabled}
          aria-describedby={`${id}-hint`}
          onChange={(e) => onChoose(e.currentTarget.files?.[0] ?? null)}
        />
      </label>
      <p className="drop-hint" id={`${id}-hint`}>
        {hint}
      </p>
      {status}
    </div>
  );
}
