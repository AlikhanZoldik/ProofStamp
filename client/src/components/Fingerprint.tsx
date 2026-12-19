/**
 * A SHA-256 digest shown two ways: as a 16 x 4 grid of tiles, one per hex
 * character, so two fingerprints can be compared at a glance, and as grouped
 * hex text for exact reading. With `compareTo`, tiles that differ are marked.
 */
export function Fingerprint({ value, label, compareTo }: { value: string; label: string; compareTo?: string }) {
  const chars = value.split("");
  const differs = compareTo !== undefined && compareTo !== value;
  const rows = value.match(/.{1,16}/g) ?? [];
  return (
    <figure className={`fingerprint${differs ? " fingerprint-differs" : ""}`}>
      <figcaption className="fingerprint-label">{label}</figcaption>
      <div className="fingerprint-grid" aria-hidden="true">
        {chars.map((c, i) => (
          <span
            key={i}
            className={`tile tile-${c}${compareTo !== undefined && compareTo[i] !== c ? " tile-off" : ""}`}
          />
        ))}
      </div>
      <code className="fingerprint-hex">
        <span className="sr-only">{value}</span>
        {rows.map((row, i) => (
          <span className="fingerprint-row" key={i} aria-hidden="true">
            {row.match(/.{1,4}/g)?.join(" ")}
          </span>
        ))}
      </code>
    </figure>
  );
}
