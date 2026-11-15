import { clsx } from "clsx";
import type { FileDiff } from "../../api/git";

/**
 * One file's changes as a unified diff with old/new line numbers (FR-025).
 * Each line is a single row element, so even a 5,000-line diff stays light.
 */
export function DiffViewer({ diff, loading, error }: { diff: FileDiff | null; loading?: boolean; error?: string | null }) {
  if (error) return <p className="p-3 text-sm text-status-danger">{error}</p>;
  if (loading) return <p className="p-3 text-sm text-text-muted">Loading changes…</p>;
  if (!diff) return <p className="p-3 text-sm text-text-muted">Select a file to see its changes.</p>;

  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-label={`Changes in ${diff.path}`}>
      <div className="flex items-center gap-2 border-b border-canvas-border px-3 py-1.5 font-mono text-xs text-text">
        {diff.origPath ? (
          <span>
            {diff.origPath} <span className="text-text-faint">→</span> {diff.path}
          </span>
        ) : (
          diff.path
        )}
      </div>
      {diff.truncated && (
        <p className="border-b border-canvas-border bg-status-warning/10 px-3 py-1 text-xs text-text">
          This diff is very large; only the beginning is shown.
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-auto font-mono text-xs leading-5">
        {diff.binary ? (
          <p className="p-3 text-text-muted">Binary file — its contents are not shown.</p>
        ) : diff.hunks.length === 0 ? (
          <p className="p-3 text-text-muted">No changes to show.</p>
        ) : (
          diff.hunks.map((hunk, h) => (
            <div key={h}>
              <div className="sticky top-0 bg-canvas-raised px-3 text-text-faint">{hunk.header}</div>
              {hunk.lines.map((line, i) => (
                <div
                  key={i}
                  className={clsx(
                    "flex whitespace-pre",
                    line.kind === "add" && "bg-status-success/10",
                    line.kind === "remove" && "bg-status-danger/10",
                  )}
                >
                  <span className="w-12 shrink-0 select-none pr-2 text-right text-text-faint">{line.oldNo ?? ""}</span>
                  <span className="w-12 shrink-0 select-none pr-2 text-right text-text-faint">{line.newNo ?? ""}</span>
                  <span
                    className={clsx(
                      "w-4 shrink-0 select-none text-center",
                      line.kind === "add" && "text-status-success",
                      line.kind === "remove" && "text-status-danger",
                    )}
                  >
                    {line.kind === "add" ? "+" : line.kind === "remove" ? "−" : " "}
                  </span>
                  <span className="pr-3 text-text">{line.text}</span>
                </div>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
