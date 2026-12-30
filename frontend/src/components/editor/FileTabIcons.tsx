import { Settings } from "lucide-react";
import { useState } from "react";
import { defaultFileIconUrl, resolveExplorerIconUrl } from "../../editor/explorerIcons";

function SafeIcon({ src, className }: { src: string; className: string }) {
  const [failed, setFailed] = useState(false);
  const resolved = failed || !src ? defaultFileIconUrl : src;

  if (!resolved) {
    return <i className={`bi bi-file-earmark text-tertiary ${className}`} />;
  }

  return (
    <img
      src={resolved}
      className={className}
      alt=""
      onError={() => setFailed(true)}
      loading="lazy"
      draggable={false}
    />
  );
}

export function FileTabIcon({ name }: { name: string }) {
  if (name === "Settings") {
    return <Settings size={14} className="shrink-0 text-tertiary" />;
  }

  const iconSrc = resolveExplorerIconUrl({ name, isDir: false });
  return <SafeIcon src={iconSrc} className="h-3.5 w-3.5 shrink-0" />;
}
