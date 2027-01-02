import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * The project window and the workbench behind it.
 *
 * Two bugs lived here: the window used to *replace* the workbench, so the
 * explorer was not mounted and an open-folder request (the recent list, or a
 * freshly created project) had nothing to consume it - and "Exit project" only
 * raised the window after the folder had finished closing. These tests pin the
 * window over a live workbench and the exit path.
 */
const backend = vi.hoisted(() => ({
  projects: [] as Array<{ rootPath: string; name: string; type: string; updatedAt: string }>,
  opened: [] as string[],
  watcherStopped: 0,
}));

vi.mock("../../wailsjs/go/main/App", async () => {
  // Every binding the shell can call becomes a resolved no-op, with the few
  // this test cares about overridden. Enumerating the real module keeps the
  // mock's export list identical to the backend's.
  const actual = await vi.importActual<Record<string, unknown>>("../../wailsjs/go/main/App");
  const overrides: Record<string, unknown> = {
    ListProjects: () => Promise.resolve(backend.projects),
    ReadDir: () => Promise.resolve([{ path: "/w/a.ts", name: "a.ts", isDir: false }]),
    StartWatcher: () => Promise.resolve(),
    StopWatcher: () => {
      backend.watcherStopped += 1;
      return Promise.resolve();
    },
    FolderDialog: () => Promise.resolve(""),
    DetectProjectType: () => Promise.resolve(""),
    CreateProject: () =>
      Promise.resolve({ rootPath: "/w/new", name: "new", type: "go", updatedAt: "" }),
    ListRecentProjects: () => Promise.resolve([]),
    GetSettings: () => Promise.resolve("{}"),
    LoadProjectWorkspaceState: () => Promise.resolve(null),
    InspectAndReadFile: () => Promise.resolve({ content: "", category: "editor" }),
  };
  const mock: Record<string, unknown> = {};
  for (const key of Object.keys(actual)) {
    mock[key] = overrides[key] ?? (() => Promise.resolve(undefined));
  }
  return mock;
});

vi.mock("../../wailsjs/runtime/runtime", () => ({
  EventsOn: vi.fn(() => () => {}),
  WindowSetBackgroundColour: vi.fn(),
}));

vi.mock("../editor/monaco/setup", () => ({ setupMonaco: () => {} }));
vi.mock("../editor/lint", () => ({ lintOnSave: () => {} }));
vi.mock("../editor/keybinding", () => ({ getCustomActions: () => [] }));
vi.mock("../editor/monaco/apply", () => ({ applyLanguageFeatures: () => () => {} }));

import { ThemeProvider } from "../contexts/ThemeContext";
import Home from "../pages/Home";

beforeAll(() => {
  // jsdom has no ResizeObserver; the workbench panes need one.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  // jsdom has no canvas; xterm only needs the call to fail quietly.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  // vscode-workbench lays out against media queries.
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
});

afterEach(() => {
  cleanup();
  backend.projects = [];
  backend.opened = [];
  backend.watcherStopped = 0;
  window.localStorage.clear();
});

async function settle(ms = 60) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

describe("the project window over a live workbench", () => {
  it("opens a recent project while the window is up", async () => {
    backend.projects = [
      { rootPath: "/w/alpha", name: "alpha", type: "go", updatedAt: new Date().toISOString() },
    ];
    render(
      <ThemeProvider>
        <Home />
      </ThemeProvider>,
    );
    await settle();

    // No project open and nothing saved: the window is the app.
    expect(screen.getByRole("dialog")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /alpha/ }));
    await settle();

    // The explorer stayed mounted behind the window, so the open-folder
    // request reached it and the tree is showing the project's root.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await screen.findByRole("treeitem", { name: /alpha/ })).toBeTruthy();
  });

  it("opens a recent project even when the explorer tab is not showing", async () => {
    window.localStorage.setItem("mervcode.last-root-path", "/w");
    backend.projects = [
      { rootPath: "/w/alpha", name: "alpha", type: "go", updatedAt: new Date().toISOString() },
    ];
    const { container } = render(
      <ThemeProvider>
        <Home />
      </ThemeProvider>,
    );
    await settle(120);

    // Raise the window from the Projects tab: the explorer is not mounted.
    fireEvent.click(screen.getByRole("button", { name: "Projects" }));
    fireEvent.click(screen.getByRole("button", { name: /Switch project/ }));
    expect(screen.getByRole("dialog")).toBeTruthy();

    // `getAllByRole` with the name filter would hit the exit button and the
    // recent row; the recent row is the one inside the dialog.
    fireEvent.click(screen.getByRole("dialog").querySelector("li button") as HTMLButtonElement);
    await settle(120);

    // Home switched back to the explorer and the folder was read.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(container.querySelector('[data-path="/w/alpha"]')).toBeTruthy();
  });

  it("shows the window the moment Exit project is clicked", async () => {
    window.localStorage.setItem("mervcode.last-root-path", "/w");
    const { container } = render(
      <ThemeProvider>
        <Home />
      </ThemeProvider>,
    );
    await settle(120);
    // A saved workspace restored behind the scenes.
    expect(container.querySelector('[data-path="/w"]')).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Projects" }));
    fireEvent.click(screen.getByRole("button", { name: /Exit project/ }));

    // The window is up immediately - the folder closing behind it is not
    // something the user waits for.
    expect(screen.getByRole("dialog")).toBeTruthy();
    await settle(120);
    // ...and the explorer did close the folder: the watcher is stopped.
    expect(backend.watcherStopped).toBeGreaterThanOrEqual(1);
  });
});
