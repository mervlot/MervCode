import iconRegistry from "../vars/icon.json";

// ============================================================================
// Explorer / tab icon resolution.
//
// The icon set ships as SVGs inside the `material-icon-theme` npm package.
// `src/vars/icon.json` is that theme's registry (fileNames, fileExtensions,
// folderNames, iconDefinitions, ...). Previously these icons were referenced
// as `/icons/<name>.svg`, but nothing ever served that URL (there is no
// `public/icons` directory), so every explorer row and tab rendered a broken
// image (and fell back to another missing `/icons/file.svg`).
//
// The icons are now bundled through Vite: every SVG in the package is
// imported as a URL asset (`?url&no-inline` keeps them as real files instead
// of base64 blobs), and the registry is resolved against that map. That works
// identically in `vite dev`, `vite build` and the Wails embedded build.
// ============================================================================

const modules = import.meta.glob("/node_modules/material-icon-theme/icons/*.svg", {
  eager: true,
  query: "?url&no-inline",
  import: "default",
}) as Record<string, string>;

function iconNameFromPath(path: string): string {
  const base = path.split("/").pop() ?? path;
  return base.replace(/\.svg$/i, "").toLowerCase();
}

const iconUrlByName: Record<string, string> = {};
for (const [key, url] of Object.entries(modules)) {
  iconUrlByName[iconNameFromPath(key)] = url;
}

interface IconRegistryLike {
  folderNames?: Record<string, string>;
  folderNamesExpanded?: Record<string, string>;
  fileNames?: Record<string, string>;
  fileExtensions?: Record<string, string>;
  iconDefinitions?: Record<string, { iconPath?: string }>;
  folder?: string;
  folderExpanded?: string;
  file?: string;
}

const registry = iconRegistry as unknown as IconRegistryLike;
const folderNames = registry.folderNames ?? {};
const folderNamesExpanded = registry.folderNamesExpanded ?? {};
const fileNames = registry.fileNames ?? {};
const fileExtensions = registry.fileExtensions ?? {};
const iconDefinitions = registry.iconDefinitions ?? {};
const defaultFolder = registry.folder || "folder";
const defaultFolderExpanded = registry.folderExpanded || "folder-open";
const defaultFile = registry.file || "file";

function urlForIconName(iconName: string | undefined): string | null {
  if (!iconName) return null;
  const definition = iconDefinitions[iconName];
  const candidates = [definition?.iconPath, iconName];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const url = iconUrlByName[iconNameFromPath(candidate)];
    if (url) return url;
  }
  return null;
}

export const defaultFileIconUrl = urlForIconName(defaultFile) ?? iconUrlByName.file ?? "";
export const defaultFolderIconUrl = urlForIconName(defaultFolder) ?? iconUrlByName.folder ?? "";
export const defaultFolderOpenIconUrl =
  urlForIconName(defaultFolderExpanded) ?? iconUrlByName["folder-open"] ?? defaultFolderIconUrl;

/** Resolves the bundled URL for an explorer row or tab icon. */
export function resolveExplorerIconUrl(item: {
  name: string;
  isDir: boolean;
  isOpen?: boolean;
}): string {
  const normalizedName = item.name.toLowerCase();

  if (item.isDir) {
    if (item.isOpen) {
      const expanded =
        folderNamesExpanded[normalizedName] ||
        folderNamesExpanded[item.name] ||
        folderNames[normalizedName] ||
        folderNames[item.name];
      const url = urlForIconName(expanded) ?? urlForIconName(defaultFolderExpanded);
      if (url) return url;
    } else {
      const closed = folderNames[normalizedName] || folderNames[item.name];
      const url = urlForIconName(closed) ?? urlForIconName(defaultFolder);
      if (url) return url;
    }
    return defaultFolderIconUrl;
  }

  const byName = fileNames[normalizedName] || fileNames[item.name];
  if (byName) {
    const url = urlForIconName(byName);
    if (url) return url;
  }

  const dotIndex = item.name.lastIndexOf(".");
  if (dotIndex > 0 && dotIndex < item.name.length - 1) {
    const ext = item.name.slice(dotIndex + 1).toLowerCase();
    const byExt = fileExtensions[ext];
    if (byExt) {
      const url = urlForIconName(byExt);
      if (url) return url;
    }
  }

  return defaultFileIconUrl;
}
