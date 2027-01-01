import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import ProjectsPanel, { type ProjectsSidebarApi } from "../components/editor/ProjectsPanel";
import type { ProjectSummary } from "../lib/projects";

/**
 * The sidebar's Projects tab is the only place you can manage the project you
 * are in: leave it, start another, switch, or change its type. Every action
 * has to reach Home, and "Exit project" must be impossible when nothing is
 * open (the picker is already up then).
 */
afterEach(cleanup);

const RECENT: ProjectSummary[] = [
  { rootPath: "/work/alpha", name: "alpha", type: "go", updatedAt: new Date().toISOString() },
];

function panel(overrides: Partial<ProjectsSidebarApi> = {}) {
  const api: ProjectsSidebarApi = {
    current: { rootPath: "/work/alpha", name: "alpha", type: "go" },
    recent: RECENT,
    onNewProject: vi.fn(),
    onOpenFolder: vi.fn(),
    onSwitchProject: vi.fn(),
    onExitProject: vi.fn(),
    onChangeType: vi.fn(),
    onOpenProject: vi.fn(),
    ...overrides,
  };
  render(<ProjectsPanel api={api} />);
  return api;
}

describe("the Projects sidebar tab", () => {
  it("shows the open project and its type", () => {
    panel();
    // The card shows the name and the path, and "alpha" appears once there
    // and once in the recent list below it.
    expect(screen.getAllByText("alpha")).toHaveLength(2);
    expect(screen.getByText("/work/alpha")).toBeTruthy();
    // The type chip for the current type is the pressed one.
    expect(screen.getByRole("button", { name: "Go" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("hands every action to Home", () => {
    const api = panel();

    fireEvent.click(screen.getByRole("button", { name: /New project/ }));
    fireEvent.click(screen.getByRole("button", { name: /Open folder/ }));
    fireEvent.click(screen.getByRole("button", { name: /Switch project/ }));
    fireEvent.click(screen.getByRole("button", { name: /Exit project/ }));

    expect(api.onNewProject).toHaveBeenCalledTimes(1);
    expect(api.onOpenFolder).toHaveBeenCalledTimes(1);
    expect(api.onSwitchProject).toHaveBeenCalledTimes(1);
    expect(api.onExitProject).toHaveBeenCalledTimes(1);
  });

  it("changes the project's type from the chips", () => {
    const api = panel();
    fireEvent.click(screen.getByRole("button", { name: "Android" }));
    expect(api.onChangeType).toHaveBeenCalledWith("android");
    fireEvent.click(screen.getByRole("button", { name: "Folder" }));
    expect(api.onChangeType).toHaveBeenCalledWith("generic");
  });

  it("opens a recent project", () => {
    const api = panel();
    fireEvent.click(screen.getByRole("button", { name: /alpha/ }));
    expect(api.onOpenProject).toHaveBeenCalledWith("/work/alpha");
  });

  it("disables Exit when no project is open", () => {
    const api = panel({ current: null, recent: [] });
    expect(screen.getByText("No project open.")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: /Exit project/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    // Type chips belong to a project; with none open there is nothing to change.
    expect(screen.queryByRole("button", { name: "Android" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /New project/ }));
    expect(api.onNewProject).toHaveBeenCalledTimes(1);
  });
});
