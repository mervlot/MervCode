import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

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
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-6 min-w-0 max-w-full gap-1.5 px-2 text-[10.5px]"
          onClick={() => setOpen(true)}
          title={buttonText}
          aria-label={buttonText}
        >
          <i className="bi bi-box-arrow-up-right text-[9px] shrink-0" aria-hidden="true" />
          <span className="truncate">{buttonText}</span>
        </Button>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription className="sr-only">Value details</DialogDescription>
          </DialogHeader>
          <div className="max-h-48 overflow-auto rounded border border-subtle bg-canvas p-2">
            <pre className="whitespace-pre-wrap break-all font-mono text-[11px] leading-5 text-secondary">{value}</pre>
          </div>
          <DialogFooter className="items-center">
            <span className="mr-auto text-[10.5px] text-tertiary">{copied ? "Copied" : `${value.length} chars`}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
              <i className={`bi ${copied ? "bi-check2" : "bi-copy"} text-[11px]`} />
              {copied ? "Copied" : "Copy"}
            </Button>
            <Button type="button" variant="default" size="sm" onClick={() => setOpen(false)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
