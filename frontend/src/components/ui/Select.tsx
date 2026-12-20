import { useEffect, useRef, useState } from "react";

interface Option {
  value: string;
  label: string;
}

interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  options: Option[];
  label?: string;
  desc?: string;
}

export default function Select({ value, onChange, options, label, desc }: SelectProps) {
  const [open, setOpen] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function openMenu() {
    const el = ref.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      setOpenUp(spaceBelow < 260 && rect.top > 260);
    }
    setHighlighted(selectedIndex >= 0 ? selectedIndex : 0);
    setOpen(true);
  }

  function choose(opt: Option) {
    onChange(opt.value);
    setOpen(false);
  }

  function handleButtonKeyDown(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        openMenu();
        return;
      }
      const dir = e.key === "ArrowDown" ? 1 : -1;
      setHighlighted((i) => {
        if (options.length === 0) return 0;
        return (i + dir + options.length) % options.length;
      });
    } else if (e.key === "Enter" || e.key === " ") {
      if (open) {
        e.preventDefault();
        const opt = options[highlighted];
        if (opt) choose(opt);
      } else {
        e.preventDefault();
        openMenu();
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  }

  return (
    <div className="flex items-center justify-between gap-6 px-4 py-2.5">
      {(label || desc) && (
        <div className="min-w-0 flex-1">
          {label && <p className="text-[12.5px] font-medium leading-snug text-primary">{label}</p>}
          {desc && <p className="mt-0.5 text-[11.5px] leading-snug text-tertiary">{desc}</p>}
        </div>
      )}
      <div ref={ref} className="relative shrink-0">
        <button
          type="button"
          onClick={() => (open ? setOpen(false) : openMenu())}
          onKeyDown={handleButtonKeyDown}
          aria-haspopup="listbox"
          aria-expanded={open}
          className="flex h-8 min-w-40 max-w-60 items-center gap-2 rounded border border-subtle-strong bg-surface-2 px-2.5 text-[12px] text-primary transition-colors hover:border-(--border-strong) hover:bg-hover"
        >
          <span className="flex-1 truncate text-left">{selected?.label ?? value}</span>
          <i
            className={`bi bi-chevron-down text-[10px] text-tertiary transition-transform duration-100 ${open ? "rotate-180" : ""}`}
          />
        </button>
        {open && (
          <div
            role="listbox"
            className={`absolute right-0 z-50 max-h-72 min-w-full w-max max-w-80 overflow-y-auto rounded border border-subtle-strong bg-surface p-1 shadow-app ${
              openUp ? "bottom-full mb-1" : "top-full mt-1"
            }`}
          >
            {options.map((opt, idx) => {
              const active = opt.value === value;
              const highlightedOpt = idx === highlighted;
              return (
                <button
                  type="button"
                  key={opt.value}
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setHighlighted(idx)}
                  onClick={() => choose(opt)}
                  className={`flex w-full items-center justify-between gap-3 rounded-[3px] px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                    highlightedOpt
                      ? "bg-hover text-primary"
                      : active
                        ? "bg-accent-soft text-primary"
                        : "text-secondary hover:bg-hover hover:text-primary"
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {active && <i className="bi bi-check2 shrink-0 text-[12px] text-accent-fg" />}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
