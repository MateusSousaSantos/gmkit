/** A row of boxes to fill. A click fills up to there; on the last filled one it empties it. */
export function Boxes({ now, max, label, onChange }: { now: number; max: number; label: string; onChange(now: number): void }) {
  return (
    <span className="boxes" data-control title={`${label}: ${now} of ${max}`}>
      {Array.from({ length: max }, (_, i) => (
        <button key={i} className={i < now ? "full" : ""} aria-label={`${label}: ${i + 1}`} onClick={() => onChange(i + 1 === now ? i : i + 1)} />
      ))}
    </span>
  );
}
