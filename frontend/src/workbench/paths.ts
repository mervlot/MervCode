export interface RevealRequest {
  path: string;
  nonce: number;
}

export function relativePath(path: string, rootPath?: string | null): string {
  if (!rootPath) return path;
  const normalizedRoot = rootPath.replace(/[\\/]+$/, "");
  if (path.startsWith(normalizedRoot)) {
    const rel = path.slice(normalizedRoot.length).replace(/^[\\/]+/, "");
    if (rel) return rel;
  }
  return path;
}

export function workspaceNameFromPath(rootPath?: string | null): string | null {
  if (!rootPath) return null;
  const parts = rootPath.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? null;
}
