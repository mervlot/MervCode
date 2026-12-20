import { useEffect, useMemo, useRef, useState } from "react";

export interface Command {
  id: string;
  label: string;
  category?: string;
  shortcut?: string;
  icon?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  commands: Command[];
}

function fuzzyScore(query: string, target: string): number {
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  if (!q) return 1;
  if (t.includes(q)) return 100 - t.indexOf(q);
  let qi = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) qi++;
  }
  return qi === q.length ? 10 : -1;
}

export default function CommandPalette({ open, onClose, commands }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (open) {
      setQuery(">");
      setActiveIndex(0);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.setSelectionRange(1, 1);
      });
    }
  }, [open]);

  const searchQuery = query.startsWith(">") ? query.slice(1).trim() : query;

  const filtered = useMemo(() => {
    return commands
      .map((cmd) => ({ cmd, score: fuzzyScore(searchQuery, cmd.label) }))
      .filter((entry) => entry.score >= 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.cmd);
  }, [commands, searchQuery]);

  useEffect(() => {
    if (!open) return;
    itemRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  if (!open) return null;

  function runActive() {
    const target = filtered[activeIndex];
    if (target) {
      onClose();
      target.run();
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40">
      <button
        type="button"
        aria-label="Close command palette"
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />
      <div className="relative mx-auto mt-[12vh] w-[calc(100%-2rem)] max-w-xl">
        <div
          role="dialog"
          aria-label="Command Palette"
          className="overflow-hidden rounded-md border border-subtle-strong bg-surface shadow-app"
        >
          <div className="flex h-11 items-center gap-2.5 px-3.5">
            <i className="bi bi-search text-[13px] text-tertiary" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => {
                const val = e.target.value;
                setQuery(val.startsWith(">") ? val : `>${val.replace(/^>+/, "")}`);
                setActiveIndex(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActiveIndex((i) => Math.min(i + 1, Math.max(filtered.length - 1, 0)));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActiveIndex((i) => Math.max(i - 1, 0));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  runActive();
                } else if (e.key === "Escape") {
                  onClose();
                }
              }}
              placeholder="Type a command..."
              aria-label="Command search"
              className="flex-1 bg-transparent text-[13px] text-primary outline-none placeholder:text-faint"
            />
            <kbd className="rounded border border-subtle-strong bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-tertiary">
              Esc
            </kbd>
          </div>

          <div className="max-h-80 overflow-y-auto border-t border-subtle p-1.5">
            {filtered.length > 0 ? (
              filtered.map((cmd, idx) => (
                <button
                  type="button"
                  key={cmd.id}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  role="option"
                  aria-selected={idx === activeIndex}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    onClose();
                    cmd.run();
                  }}
                  className={`flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-left text-[12.5px] transition-colors ${
                    idx === activeIndex
                      ? "bg-accent-soft text-primary"
                      : "text-secondary hover:bg-hover"
                  }`}
                >
                  <i
                    className={`bi bi-${cmd.icon ?? "chevron-right"} w-4 shrink-0 text-center text-[12px] ${
                      idx === activeIndex ? "text-accent-fg" : "text-tertiary"
                    }`}
                  />
                  <span className="flex-1 truncate">{cmd.label}</span>
                  {cmd.category && (
                    <span className="shrink-0 text-[10px] uppercase tracking-wider text-faint">
                      {cmd.category}
                    </span>
                  )}
                  {cmd.shortcut && (
                    <kbd className="shrink-0 rounded border border-subtle-strong bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-tertiary">
                      {cmd.shortcut}
                    </kbd>
                  )}
                </button>
              ))
            ) : (
              <div className="px-3 py-6 text-center text-[12px] text-tertiary">
                No commands match &ldquo;{searchQuery}&rdquo;
              </div>
            )}
          </div>

          <div className="flex items-center gap-4 border-t border-subtle bg-panel px-3.5 py-2 text-[10.5px] text-faint">
            <span className="flex items-center gap-1.5">
              <kbd className="rounded border border-subtle-strong px-1 py-px font-mono text-[9.5px]">
                ↑↓
              </kbd>
              Navigate
            </span>
            <span className="flex items-center gap-1.5">
              <kbd className="rounded border border-subtle-strong px-1 py-px font-mono text-[9.5px]">
                ↵
              </kbd>
              Select
            </span>
            <span className="ml-auto">{filtered.length} commands</span>
          </div>
        </div>
      </div>
    </div>
  );
}
