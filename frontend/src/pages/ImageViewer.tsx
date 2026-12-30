import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";

interface ImageViewerProps {
  path: string;
  name: string;
  content?: string;
}

export default function ImageViewer({ name, content }: ImageViewerProps) {
  const [scale, setScale] = useState(1);

  const imgSrc = useMemo(() => {
    if (!content) return "";
    if (content.startsWith("data:")) return content;

    const trimmed = content.trim();
    if (trimmed.startsWith("<svg") || trimmed.startsWith("<?xml")) {
      return `data:image/svg+xml;utf8,${encodeURIComponent(trimmed)}`;
    }

    const ext = name.split(".").pop()?.toLowerCase() ?? "";

    if (ext === "svg") {
      return `data:image/svg+xml;base64,${content}`;
    } else if (["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico"].includes(ext)) {
      const mimeType = ext === "jpg" ? "jpeg" : ext;
      return `data:image/${mimeType};base64,${content}`;
    }

    return content;
  }, [content, name]);

  return (
    <div className="w-full h-full bg-canvas flex flex-col select-none">
      <div className="h-9 border-b border-subtle bg-panel flex items-center justify-between px-4 text-[11px] text-tertiary shrink-0">
        <span className="truncate max-w-62.5 font-mono text-secondary">{name}</span>

        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => setScale((s) => Math.max(0.1, s - 0.15))}
            className="text-tertiary hover:text-primary"
            title="Zoom Out"
          >
            <i className="bi bi-zoom-out text-[13px]" />
          </Button>

          <span className="font-mono min-w-11.25 text-center text-secondary">
            {Math.round(scale * 100)}%
          </span>

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => setScale((s) => Math.min(6, s + 0.15))}
            className="text-tertiary hover:text-primary"
            title="Zoom In"
          >
            <i className="bi bi-zoom-in text-[13px]" />
          </Button>

          <div className="w-px h-3 bg-subtle" />

          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => setScale(1)}
            className="text-[10px] uppercase tracking-wider font-semibold text-tertiary hover:text-primary"
          >
            Reset
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-auto flex items-center justify-center p-8 relative bg-canvas">
        {imgSrc && (
          <img
            src={imgSrc}
            alt={name}
            style={{ transform: `scale(${scale})` }}
            className="max-w-full max-h-full object-contain origin-center rounded"
          />
        )}
      </div>
    </div>
  );
}
