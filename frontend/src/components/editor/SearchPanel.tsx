import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { SearchInWorkspace } from "../../../wailsjs/go/main/App";
import { FileTabIcon } from "./FileTabIcons";

interface SearchMatch {
  path: string;
  line: number;
  column: number;
  preview: string;
}

interface SearchPanelProps {
  rootPath?: string | null;
  onResultOpen: (path: string, line: number) => void;
}

function relativeDir(path: string, rootPath?: string | null): string {
  const normalized = path.replace(/\\/g, "/");
  const root = (rootPath ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
  let rel = normalized;
  if (root && normalized.startsWith(`${root}/`)) {
    rel = normalized.slice(root.length + 1);
  }
  const slash = rel.lastIndexOf("/");
  return slash >= 0 ? rel.slice(0, slash) : "";
}

function HighlightedPreview({ text, query }: { text: string; query: string }) {
  const needle = query.trim();
  if (!needle) return <>{text}</>;

  const lowerText = text.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let match = lowerText.indexOf(lowerNeedle);

  while (match !== -1) {
    if (match > cursor) parts.push(text.slice(cursor, match));
    parts.push(
      <mark key={`${match}-${cursor}`} className="rounded-[2px] bg-accent-soft px-0.5 text-primary">
        {text.slice(match, match + needle.length)}
      </mark>,
    );
    cursor = match + needle.length;
    match = lowerText.indexOf(lowerNeedle, cursor);
  }

  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

export default function SearchPanel({ rootPath, onResultOpen }: SearchPanelProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchMatch[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const requestId = ++requestIdRef.current;
    if (!query.trim() || !rootPath) {
      setResults([]);
      setError(null);
      setLoading(false);
      return;
    }
    // Drop results from the previous query immediately so stale matches are
    // never shown under the new query text or highlight offsets.
    setResults([]);
    setError(null);
    setLoading(true);
    debounceRef.current = setTimeout(async () => {
      try {
        const matches = await SearchInWorkspace(rootPath, query);
        if (requestId !== requestIdRef.current) return;
        setResults(matches ?? []);
      } catch {
        if (requestId !== requestIdRef.current) return;
        setError("Search failed.");
      } finally {
        if (requestId === requestIdRef.current) setLoading(false);
      }
    }, 250);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      requestIdRef.current += 1;
    };
  }, [query, rootPath]);

  const grouped = useMemo(
    () =>
      results.reduce<Record<string, SearchMatch[]>>((acc, match) => {
        const list = acc[match.path] ?? [];
        list.push(match);
        acc[match.path] = list;
        return acc;
      }, {}),
    [results],
  );

  const groups = Object.entries(grouped);
  const hasQuery = query.trim().length > 0;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-panel">
      <div className="flex h-9 shrink-0 select-none items-center justify-between border-b border-subtle bg-panel pl-3 pr-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-tertiary">
          Search
        </span>
        {hasQuery && (
          <button
            type="button"
            onClick={() => setQuery("")}
            title="Clear search"
            aria-label="Clear search"
            className="flex h-6 w-6 items-center justify-center rounded text-tertiary transition-colors hover:bg-hover hover:text-primary"
          >
            <i className="bi bi-x-lg text-[11px]" />
          </button>
        )}
      </div>

      <div className="shrink-0 border-b border-subtle p-2">
        <div className="relative flex items-center">
          <i className="bi bi-search pointer-events-none absolute left-2.5 text-[12px] text-tertiary" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={rootPath ? "Search in workspace" : "Open a folder to search"}
            aria-label="Search in workspace"
            spellCheck={false}
            disabled={!rootPath}
            className="h-7 w-full rounded border border-subtle-strong bg-surface-2 pl-7 pr-7 text-[12px] text-primary outline-none transition-colors placeholder:text-faint hover:border-(--border-strong) focus:border-(--border-focus) disabled:cursor-not-allowed disabled:opacity-50"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute right-1.5 flex h-5 w-5 items-center justify-center rounded text-tertiary transition-colors hover:bg-hover hover:text-primary"
            >
              <i className="bi bi-x text-[12px]" />
            </button>
          )}
        </div>
        {hasQuery && rootPath && !loading && !error && (
          <p className="mt-1.5 px-0.5 text-[10.5px] text-tertiary">
            {results.length === 0
              ? "No matches"
              : `${results.length} ${results.length === 1 ? "result" : "results"} in ${
                  groups.length
                } ${groups.length === 1 ? "file" : "files"}`}
          </p>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto py-1">
        {loading && (
          <div className="flex items-center gap-2 px-3 py-2 text-[11.5px] text-tertiary">
            <i className="bi bi-arrow-repeat animate-spin text-[11px]" />
            Searching...
          </div>
        )}

        {error && (
          <div className="mx-2 my-2 rounded border border-danger/30 bg-danger-soft px-2.5 py-2 text-[11.5px] text-danger">
            {error}
          </div>
        )}

        {!loading && !error && hasQuery && results.length === 0 && rootPath && (
          <div className="px-3 py-6 text-center text-[11.5px] text-tertiary">
            No results for &ldquo;{query.trim()}&rdquo;
          </div>
        )}

        {hasQuery &&
          groups.map(([path, matches]) => {
            const name = path.split(/[\\/]/).pop() ?? path;
            const dir = relativeDir(path, rootPath);
            return (
              <div key={path} className="mb-1">
                <div className="flex h-6 items-center gap-1.5 px-2.5 text-[11.5px]">
                  <FileTabIcon name={name} />
                  <span className="min-w-0 truncate font-medium text-secondary">{name}</span>
                  {dir && <span className="min-w-0 truncate text-[10.5px] text-faint">{dir}</span>}
                  <span className="ml-auto shrink-0 rounded bg-chip px-1 text-[10px] leading-4 tabular-nums text-tertiary">
                    {matches.length}
                  </span>
                </div>
                {matches.map((m) => (
                  <button
                    type="button"
                    key={`${path}-${m.line}-${m.preview}`}
                    onClick={() => onResultOpen(path, m.line)}
                    title={`${path}:${m.line}`}
                    className="flex h-6 w-full items-center gap-2 px-3 text-left text-[11.5px] transition-colors hover:bg-hover"
                  >
                    <span className="w-7 shrink-0 text-right font-mono text-[10.5px] tabular-nums text-faint">
                      {m.line}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono text-secondary">
                      <HighlightedPreview text={m.preview} query={query} />
                    </span>
                  </button>
                ))}
              </div>
            );
          })}

        {!hasQuery && rootPath && (
          <div className="flex flex-col items-center gap-1.5 px-4 py-8 text-center text-[11.5px] text-tertiary">
            <i className="bi bi-search text-[18px] text-faint" />
            Type to search file contents across the workspace.
          </div>
        )}

        {!rootPath && (
          <div className="flex flex-col items-center gap-1.5 px-4 py-8 text-center text-[11.5px] text-tertiary">
            <i className="bi bi-folder2-open text-[18px] text-faint" />
            Open a folder to search its files.
          </div>
        )}
      </div>
    </div>
  );
}
