import { useEffect, useMemo, useRef, useState } from "react";
import { ListTerminalShells } from "../../../wailsjs/go/main/App";
import { type ThemeMode, useTheme } from "../../contexts/ThemeContext";
import {
  ALL_SETTING_FIELDS,
  SETTINGS_SECTIONS,
  type SettingField,
} from "../../editor/settingsSchema";
import type { EditorSettings } from "../../types";
import { AppIcon, navigationIcons, uiIcons } from "../icons";
import Select from "../ui/Select";
import Slider from "../ui/Slider";
import Toggle from "../ui/Toggle";

interface SettingsPanelProps {
  settings: EditorSettings;
  onSettingsChange: (patch: Partial<EditorSettings>) => void;
  onSettingsReset: () => void;
  onClose: () => void;
}

const SHORTCUTS: [string, string][] = [
  ["Command Palette", "Ctrl+Shift+P"],
  ["Save File", "Ctrl+S"],
  ["Close Tab", "Ctrl+W"],
  ["Toggle Terminal", "Ctrl+`"],
  ["Toggle Sidebar", "Ctrl+B"],
  ["Next Tab", "Ctrl+Tab"],
  ["Previous Tab", "Ctrl+Shift+Tab"],
  ["Format Document", "Ctrl+Alt+F"],
  ["Toggle LSP Inspector", "Ctrl+Shift+L"],
  ["Open Settings", "Ctrl+,"],
];

const SHORTCUTS_ID = "shortcuts";
const THEME_OPTIONS = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
];

function SettingControl({
  field,
  settings,
  onChange,
  shellOptions,
  theme,
  setTheme,
}: {
  field: SettingField;
  settings: EditorSettings;
  onChange: (patch: Partial<EditorSettings>) => void;
  shellOptions?: { value: string; label: string }[] | null | undefined;
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
}) {
  switch (field.type) {
    case "theme":
      return (
        <Select
          label={field.label}
          desc={field.description}
          value={theme}
          options={THEME_OPTIONS}
          onChange={(v) => setTheme(v === "light" ? "light" : "dark")}
        />
      );
    case "toggle":
      return (
        <Toggle
          label={field.label}
          desc={field.description}
          checked={field.get(settings)}
          onChange={() => onChange(field.set(settings, !field.get(settings)))}
        />
      );
    case "slider":
      return (
        <Slider
          label={field.label}
          desc={field.description}
          min={field.min}
          max={field.max}
          {...(field.step !== undefined ? { step: field.step } : {})}
          {...(field.suffix !== undefined ? { suffix: field.suffix } : {})}
          value={field.get(settings)}
          onChange={(v) => onChange(field.set(settings, v))}
        />
      );
    case "select": {
      const options =
        field.id === "defaultShell" && shellOptions && shellOptions.length > 0
          ? shellOptions
          : field.options;
      return (
        <Select
          label={field.label}
          desc={field.description}
          value={field.get(settings)}
          options={options}
          onChange={(v) => onChange(field.set(settings, v))}
        />
      );
    }
    default:
      return null;
  }
}

function SettingGroup({
  fields,
  settings,
  onChange,
  shellOptions,
  theme,
  setTheme,
}: {
  fields: SettingField[];
  settings: EditorSettings;
  onChange: (patch: Partial<EditorSettings>) => void;
  shellOptions?: { value: string; label: string }[] | null | undefined;
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
}) {
  return (
    <div className="divide-y divide-(--border) border-y border-subtle">
      {fields.map((field) => (
        <SettingControl
          key={field.id}
          field={field}
          settings={settings}
          onChange={onChange}
          shellOptions={shellOptions}
          theme={theme}
          setTheme={setTheme}
        />
      ))}
    </div>
  );
}

function ShortcutsSection() {
  return (
    <div>
      <div className="mb-2 px-0.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-tertiary">
        Keyboard Shortcuts
      </div>
      <div className="divide-y divide-(--border) border-y border-subtle">
        {SHORTCUTS.map(([label, keys]) => (
          <div key={label} className="flex items-center justify-between gap-4 px-4 py-2.5">
            <span className="text-[12.5px] text-secondary">{label}</span>
            <kbd className="shrink-0 rounded border border-subtle-strong bg-surface-2 px-1.5 py-0.5 font-mono text-[10.5px] text-tertiary">
              {keys}
            </kbd>
          </div>
        ))}
      </div>
      <p className="mt-3 px-0.5 text-[11px] leading-relaxed text-tertiary">
        Shortcuts are active while the workspace is focused. Settings closes with Esc.
      </p>
    </div>
  );
}

export default function SettingsPanel({
  settings,
  onSettingsChange,
  onSettingsReset,
  onClose,
}: SettingsPanelProps) {
  const { theme, setTheme } = useTheme();
  const [activeSectionId, setActiveSectionId] = useState(SETTINGS_SECTIONS[0]?.id ?? "editor");
  const [activeGroupIndex, setActiveGroupIndex] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [shellOptions, setShellOptions] = useState<{ value: string; label: string }[] | null>(null);
  const [resetState, setResetState] = useState<"idle" | "confirm" | "done">("idle");
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  useEffect(() => {
    let cancelled = false;
    ListTerminalShells()
      .then((shells) => {
        if (cancelled || !Array.isArray(shells)) return;
        const opts: { value: string; label: string }[] = [];
        for (const sh of shells as unknown as Record<string, unknown>[]) {
          const value = String(sh.value ?? "");
          let label = String(sh.label ?? value ?? "Shell");
          if (sh.isDefault && value !== "") label += " (default)";
          opts.push({ value, label });
        }
        if (opts.length > 0) setShellOptions(opts);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (resetState === "idle") return;
    const timeout = setTimeout(() => setResetState("idle"), resetState === "done" ? 2200 : 5000);
    return () => clearTimeout(timeout);
  }, [resetState]);

  const isSearching = searchQuery.trim().length > 0;
  const query = searchQuery.toLowerCase().trim();

  const searchResults = useMemo(() => {
    if (!isSearching) return [];
    return ALL_SETTING_FIELDS.filter(({ field }) => {
      const haystack =
        `${field.label} ${field.description} ${field.id} ${field.keywords ?? ""}`.toLowerCase();
      return haystack.includes(query);
    });
  }, [isSearching, query]);

  const searchGroups = useMemo(() => {
    const groups: {
      key: string;
      sectionLabel: string;
      groupTitle: string;
      fields: SettingField[];
    }[] = [];
    for (const r of searchResults) {
      const key = `${r.sectionId}::${r.groupTitle}`;
      const existing = groups.find((g) => g.key === key);
      if (existing) {
        existing.fields.push(r.field);
      } else {
        groups.push({
          key,
          sectionLabel: r.sectionLabel,
          groupTitle: r.groupTitle,
          fields: [r.field],
        });
      }
    }
    return groups;
  }, [searchResults]);

  const activeSection = SETTINGS_SECTIONS.find((s) => s.id === activeSectionId);
  const groups = activeSection?.groups ?? [];
  const safeGroupIndex = Math.min(activeGroupIndex, Math.max(groups.length - 1, 0));
  const activeGroup = groups[safeGroupIndex];
  const onShortcuts = !isSearching && activeSectionId === SHORTCUTS_ID;

  function selectSection(id: string) {
    setActiveSectionId(id);
    setActiveGroupIndex(0);
    setSearchQuery("");
  }

  function handleReset() {
    onSettingsReset();
    setTheme("dark");
    setResetState("done");
  }

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden bg-canvas text-primary"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-subtle bg-panel px-2.5 text-[12px] sm:px-3">
        <button
          type="button"
          onClick={onClose}
          title="Back to workspace (Esc)"
          className="flex h-7 items-center gap-1.5 rounded px-2 font-medium text-secondary transition-colors hover:bg-hover hover:text-primary"
        >
          <AppIcon icon={uiIcons.back} size={15} />
          <span>Back</span>
        </button>
        <span className="mx-0.5 h-4 w-px bg-subtle" aria-hidden="true" />
        <span className="font-medium text-secondary">Settings</span>
        <div className="ml-auto flex items-center gap-2.5 pr-1 text-[11px] text-tertiary">
          <kbd className="rounded border border-subtle-strong bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-tertiary">
            Esc
          </kbd>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside className="flex w-48 shrink-0 flex-col border-r border-subtle bg-panel sm:w-56 lg:w-60">
          <div className="px-3 pb-2.5 pt-3 sm:px-4">
            <div className="mb-2.5 px-0.5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-tertiary">
                MervCode
              </p>
              <p className="mt-0.5 text-[10.5px] text-faint">Preferences</p>
            </div>
            <div className="relative">
              <AppIcon
                icon={navigationIcons.search}
                size={13}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-tertiary"
              />
              <input
                ref={searchRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search settings"
                aria-label="Search settings"
                spellCheck={false}
                className="h-8 w-full rounded border border-subtle-strong bg-surface-2 pl-8 pr-7 text-[12px] text-primary outline-none transition-colors placeholder:text-faint focus:border-(--border-focus)"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  title="Clear search"
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-tertiary transition-colors hover:bg-hover hover:text-primary"
                >
                  <AppIcon icon={uiIcons.close} size={11} />
                </button>
              )}
            </div>
          </div>

          <nav aria-label="Settings sections" className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">
              Categories
            </div>
            {SETTINGS_SECTIONS.map((section) => {
              const active = !isSearching && activeSectionId === section.id;
              return (
                <button
                  type="button"
                  key={section.id}
                  onClick={() => selectSection(section.id)}
                  className={`group relative mb-0.5 flex w-full items-center gap-2.5 rounded px-2.5 py-1.5 text-left text-[12.5px] font-medium transition-colors ${
                    active
                      ? "bg-hover text-primary"
                      : "text-secondary hover:bg-hover hover:text-primary"
                  }`}
                >
                  {active && (
                    <span className="absolute bottom-1.5 left-0 top-1.5 w-0.5 bg-accent" />
                  )}
                  <AppIcon
                    icon={uiIcons[section.icon]}
                    size={14}
                    className={
                      active ? "text-accent-fg" : "text-tertiary group-hover:text-secondary"
                    }
                  />
                  <span className="truncate">{section.label}</span>
                </button>
              );
            })}

            <div className="mx-2 my-2 border-t border-subtle" />

            <button
              type="button"
              onClick={() => selectSection(SHORTCUTS_ID)}
              className={`group relative flex w-full items-center gap-2.5 rounded px-2.5 py-1.5 text-left text-[12.5px] font-medium transition-colors ${
                onShortcuts
                  ? "bg-hover text-primary"
                  : "text-secondary hover:bg-hover hover:text-primary"
              }`}
            >
              {onShortcuts && (
                <span className="absolute bottom-1.5 left-0 top-1.5 w-0.5 bg-accent" />
              )}
              <AppIcon
                icon={uiIcons.keyboard}
                size={14}
                className={
                  onShortcuts ? "text-accent-fg" : "text-tertiary group-hover:text-secondary"
                }
              />
              <span className="truncate">Shortcuts</span>
            </button>
          </nav>

          <div className="border-t border-subtle p-2.5 sm:p-3" aria-live="polite">
            {resetState === "confirm" ? (
              <div className="rounded border border-danger/25 bg-danger-soft p-2.5">
                <p className="text-[11px] leading-snug text-secondary">
                  Reset all settings to their defaults?
                </p>
                <div className="mt-2 flex gap-1.5">
                  <button
                    type="button"
                    onClick={handleReset}
                    className="flex-1 rounded bg-danger px-2 py-1 text-[11px] font-medium text-white transition-opacity hover:opacity-90"
                  >
                    Reset
                  </button>
                  <button
                    type="button"
                    onClick={() => setResetState("idle")}
                    className="rounded border border-subtle-strong bg-surface px-2 py-1 text-[11px] text-secondary transition-colors hover:bg-hover hover:text-primary"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setResetState("confirm")}
                title="Restore editor and terminal settings to defaults"
                className={`flex w-full items-center justify-center gap-2 rounded border px-3 py-1.5 text-[12px] transition-colors ${
                  resetState === "done"
                    ? "border-success/25 bg-success/10 text-success"
                    : "border-subtle-strong bg-surface text-secondary hover:bg-hover hover:text-primary"
                }`}
              >
                <i
                  className={`bi ${
                    resetState === "done" ? "bi-check2" : "bi-arrow-counterclockwise"
                  } text-[12px]`}
                />
                {resetState === "done" ? "Defaults Restored" : "Reset Defaults"}
              </button>
            )}
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
          <header className="shrink-0 border-b border-subtle px-5 pt-4 sm:px-8 sm:pt-5">
            <div className="mx-auto w-full max-w-3xl">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h1 className="text-[16px] font-semibold tracking-tight text-primary">
                    {isSearching
                      ? "Search Settings"
                      : onShortcuts
                        ? "Keyboard Shortcuts"
                        : (activeSection?.label ?? "Settings")}
                  </h1>
                  {isSearching && (
                    <p className="mt-0.5 text-[12px] text-tertiary">
                      Results for &ldquo;{searchQuery.trim()}&rdquo;
                    </p>
                  )}
                </div>
              </div>

              {!isSearching && !onShortcuts && groups.length > 1 && (
                <div className="mt-2.5 flex gap-1 overflow-x-auto border-b border-subtle">
                  {groups.map((group, idx) => {
                    const active = idx === safeGroupIndex;
                    return (
                      <button
                        type="button"
                        key={group.title}
                        onClick={() => setActiveGroupIndex(idx)}
                        className={`relative shrink-0 whitespace-nowrap px-2.5 pb-2 pt-1 text-[12px] font-medium transition-colors ${
                          active ? "text-primary" : "text-tertiary hover:text-secondary"
                        }`}
                      >
                        {group.title}
                        {active && <span className="absolute inset-x-2 bottom-0 h-0.5 bg-accent" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-3xl px-5 py-4 sm:px-8 sm:py-5">
              {isSearching ? (
                searchGroups.length > 0 ? (
                  <div className="space-y-4">
                    {searchGroups.map((g) => (
                      <div key={g.key}>
                        <h3 className="mb-1.5 px-0.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-tertiary">
                          {g.sectionLabel} &rsaquo; {g.groupTitle}
                        </h3>
                        <SettingGroup
                          fields={g.fields}
                          settings={settings}
                          onChange={onSettingsChange}
                          shellOptions={shellOptions}
                          theme={theme}
                          setTheme={setTheme}
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-20 text-tertiary">
                    <AppIcon icon={navigationIcons.search} size={20} className="mb-2 opacity-50" />
                    <p className="text-[12.5px]">
                      No settings match &ldquo;{searchQuery.trim()}&rdquo;
                    </p>
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      className="mt-2 text-[12px] text-accent-fg hover:underline"
                    >
                      Clear search
                    </button>
                  </div>
                )
              ) : onShortcuts ? (
                <ShortcutsSection />
              ) : activeGroup ? (
                <div key={`${activeSectionId}:${activeGroup.title}`}>
                  {groups.length === 1 && (
                    <h2 className="mb-2 px-0.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-tertiary">
                      {activeGroup.title}
                    </h2>
                  )}
                  <SettingGroup
                    fields={activeGroup.fields}
                    settings={settings}
                    onChange={onSettingsChange}
                    shellOptions={shellOptions}
                    theme={theme}
                    setTheme={setTheme}
                  />
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
