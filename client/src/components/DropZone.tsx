import { useId, useState, type DragEvent, type ReactNode } from "react";
import { formatBytes } from "../lib/hashFile";

interface Props {
  label: string;
  hint: ReactNode;
  accept?: string;
  /** The chosen files; empty when none. */
  files: File[];
  status?: ReactNode;
  disabled?: boolean;
  /** Allow choosing or dropping several files at once. */
  multiple?: boolean;
  onChoose: (files: File[]) => void;
}

/**
 * A native file input styled as a drop area. Dropping a file and choosing one
 * with the picker do the same thing. The input stays a real, focusable control.
 */
export function DropZone({ label, hint, accept, files, status, disabled, multiple, onChoose }: Props) {
  const id = useId();
  const [over, setOver] = useState(false);

  function onDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setOver(false);
    if (disabled) return;
    const dropped = Array.from(e.dataTransfer.files ?? []);
    if (dropped.length > 0) onChoose(multiple ? dropped : dropped.slice(0, 1));
  }

  return (
    <div className="drop">
      <label
        className={`drop-area${over ? " drop-over" : ""}${files.length > 0 ? " drop-filled" : ""}${disabled ? " drop-disabled" : ""}`}
        htmlFor={id}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        <span className="drop-label">{label}</span>
        {files.length === 1 ? (
          <span className="drop-file">
            <span className="drop-filename">{files[0]!.name}</span>
            <span className="drop-size">{formatBytes(files[0]!.size)}</span>
          </span>
        ) : files.length > 1 ? (
          <span className="drop-file">
            <span className="drop-filename">{files.length} files</span>
            <span className="drop-size">{formatBytes(files.reduce((n, f) => n + f.size, 0))} in total</span>
          </span>
        ) : (
          <span className="drop-prompt">{multiple ? "Drop files here or choose them" : "Drop a file here or choose one"}</span>
        )}
        <input
          className="drop-input"
          id={id}
          type="file"
          accept={accept}
          multiple={multiple}
          disabled={disabled}
          aria-describedby={`${id}-hint`}
          onChange={(e) => onChoose(Array.from(e.currentTarget.files ?? []))}
        />
      </label>
      <p className="drop-hint" id={`${id}-hint`}>
        {hint}
      </p>
      {status}
    </div>
  );
}
