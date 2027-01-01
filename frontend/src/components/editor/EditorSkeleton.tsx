/**
 * A quiet placeholder for the editor column.
 *
 * Opening a file means a round-trip to the backend (`InspectAndReadFile`) and
 * restoring a workspace means reading every saved tab, so there is a moment
 * where the column has nothing to show. Instead of an empty pane or a
 * spinner, a few faint line hints hold the space; the real editor fades in
 * over them (`.merv-fade-in`) when the content lands.
 *
 * Deliberately static: no animation, no text, nothing that reads as a loader.
 */

// Line lengths (%) and indents (px) that suggest code without pretending to
// be it. Rows are built once at module scope so each one has a stable key.
const WIDTHS = [62, 48, 70, 38, 55, 66, 44, 58, 36, 64, 50, 42, 60, 46];
const INDENTS = [0, 0, 16, 16, 32, 16, 0, 24, 24, 40, 16, 0, 16, 32];
const ROWS = WIDTHS.map((width, index) => ({
  id: `skeleton-row-${index}`,
  width,
  indent: INDENTS[index % INDENTS.length] ?? 0,
}));

interface EditorSkeletonProps {
  /** Announced to screen readers; the placeholder itself draws no text. */
  label?: string;
  lines?: number;
}

export default function EditorSkeleton({
  label = "Loading file",
  lines = 14,
}: EditorSkeletonProps) {
  return (
    <div
      role="status"
      aria-label={label}
      className="merv-fade-in flex h-full w-full flex-col gap-3 overflow-hidden bg-canvas px-5 py-4"
    >
      {ROWS.slice(0, lines).map((row) => (
        <div
          key={row.id}
          aria-hidden
          className="flex h-1.5 items-center"
          style={{ paddingLeft: row.indent }}
        >
          <span className="h-1.5 rounded-full bg-subtle/70" style={{ width: `${row.width}%` }} />
        </div>
      ))}
    </div>
  );
}
