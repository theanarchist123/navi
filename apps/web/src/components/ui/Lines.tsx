/** What was asked for or issued, by name: "20 × Safety gloves". */
export function Lines({ lines }: { lines: { id: string; name: string; sku: string; quantity: number }[] }) {
  if (lines.length === 0) return <span className="text-muted">—</span>;
  return (
    <ul>
      {lines.map((l) => (
        <li key={l.id} title={l.sku}>
          {l.quantity} × {l.name}
        </li>
      ))}
    </ul>
  );
}
