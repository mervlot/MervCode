import { useEffect, useState } from "react";

type PathValueProps = {
  label: string;
  value: string;
  className?: string;
  actionLabel?: string;
};

function defaultActionLabel(label: string): string {
  const lower = label.toLowerCase();
  if (lower.includes("path")) return "View path";
  if (lower.includes("command")) return "View command";
  if (lower.includes("description")) return "View description";
  if (lower.includes("module")) return "View module";
  return `View ${lower}`;
}

export default function PathValue({ label, value, className = "", actionLabel }: PathValueProps) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1200);
    return () => window.clearTimeout(t);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // ignore
    }
  };

  const buttonText = actionLabel ?? defaultActionLabel(label);

  return (
    <>
      <div className={`flex min-w-0 items-center ${className}`}>
        <button
          type="button"
          className="inline-flex h-6 min-w-0 max-w-full items-center gap-1.5 rounded border border-subtle-strong bg-surface-2 px-2 text-[10.5px] text-secondary transition-colors hover:bg-hover hover:text-primary"
          onClick={() => setOpen(true)}
          title={buttonText}
          aria-label={buttonText}
        >
          <i className="bi bi-box-arrow-up-right text-[9px] shrink-0" aria-hidden="true" />
          <span className="truncate">{buttonText}</span>
        </button>
      </div>

      {open && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={label}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="w-full max-w-lg rounded-lg border border-subtle bg-panel shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-subtle px-3 py-2">
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-primary">{label}</div>
              </div>
              <button
                type="button"
                className="flex h-6 w-6 items-center justify-center rounded text-tertiary transition-colors hover:bg-hover hover:text-primary"
                onClick={() => setOpen(false)}
                aria-label="Close"
                title="Close"
              >
                <i className="bi bi-x-lg text-[12px]" />
              </button>
            </div>
            <div className="space-y-3 p-3">
              <div className="max-h-48 overflow-auto rounded border border-subtle bg-canvas p-2">
                <pre className="whitespace-pre-wrap break-all font-mono text-[11px] leading-5 text-secondary">
                  {value}
                </pre>
              </div>
              <div className="flex items-center justify-end gap-2">
                <span className="mr-auto text-[10.5px] text-tertiary">
                  {copied ? "Copied" : `${value.length} chars`}
                </span>
                <button
                  type="button"
                  className="inline-flex h-7 items-center gap-1.5 rounded border border-subtle-strong bg-surface-2 px-2.5 text-[11.5px] text-secondary transition-colors hover:bg-hover hover:text-primary"
                  onClick={() => void copy()}
                >
                  <i className={`bi ${copied ? "bi-check2" : "bi-copy"} text-[11px]`} />
                  {copied ? "Copied" : "Copy"}
                </button>
                <button
                  type="button"
                  className="inline-flex h-7 items-center gap-1.5 rounded bg-accent px-2.5 text-[11.5px] font-medium text-white transition-colors hover:bg-accent-strong"
                  onClick={() => setOpen(false)}
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
