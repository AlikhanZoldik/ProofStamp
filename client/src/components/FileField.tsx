import { useId, type ReactNode } from "react";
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

/** A labelled native file input with the chosen file's name and size. */
export function FileField({ label, hint, accept, file, status, disabled, onChoose }: Props) {
  const id = useId();
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <p className="field-hint" id={`${id}-hint`}>
        {hint}
      </p>
      <input
        className="field-input"
        id={id}
        type="file"
        accept={accept}
        disabled={disabled}
        aria-describedby={`${id}-hint`}
        onChange={(e) => onChoose(e.currentTarget.files?.[0] ?? null)}
      />
      {file && (
        <p className="field-file">
          <span className="field-filename">{file.name}</span> <span className="field-size">{formatBytes(file.size)}</span>
        </p>
      )}
      {status}
    </div>
  );
}
