/** A SHA-256 digest set as four lines of sixteen characters, grouped in fours for comparing by eye. */
export function Digest({ value, label }: { value: string; label: string }) {
  const rows = value.match(/.{1,16}/g) ?? [];
  return (
    <figure className="digest">
      <figcaption className="digest-label">{label}</figcaption>
      <code className="digest-value">
        <span className="sr-only">{value}</span>
        {rows.map((row, i) => (
          <span className="digest-row" key={i} aria-hidden="true">
            {row.match(/.{1,4}/g)?.join(" ")}
          </span>
        ))}
      </code>
    </figure>
  );
}
