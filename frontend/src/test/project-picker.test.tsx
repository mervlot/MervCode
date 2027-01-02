import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The window you get when no project is open: first launch, or after
 * "Exit project". It has to do three things without a project behind it -
 * list what you have opened before, scaffold a new project of a chosen type,
 * and open a folder that already exists (guessing its type).
 */
const dialogs = vi.hoisted(() => ({
  folder: null as string | null,
  detect: "" as string,
  detectCalls: [] as string[],
}));

vi.mock("../../wailsjs/go/main/App", () => ({
  FolderDialog: vi.fn(async () => dialogs.folder),
  DetectProjectType: vi.fn(async (path: string) => {
    dialogs.detectCalls.push(path);
    return dialogs.detect;
  }),
}));

import ProjectPicker from "../components/editor/ProjectPicker";
import type { ProjectSummary } from "../lib/projects";

afterEach(() => {
  cleanup();
  dialogs.folder = null;
  dialogs.detect = "";
  dialogs.detectCalls.length = 0;
  window.localStorage.clear();
});

const RECENT: ProjectSummary[] = [
  { rootPath: "/work/alpha", name: "alpha", type: "go", updatedAt: new Date().toISOString() },
  { rootPath: "/work/beta", name: "beta", type: "generic", updatedAt: new Date().toISOString() },
];

function picker(overrides: Partial<Parameters<typeof ProjectPicker>[0]> = {}) {
  const onOpenProject = vi.fn();
  const onCreateProject = vi.fn(async () => {});
  const utils = render(
    <ProjectPicker
      projects={RECENT}
      onOpenProject={onOpenProject}
      onCreateProject={onCreateProject}
      {...overrides}
    />,
  );
  return { ...utils, onOpenProject, onCreateProject };
}

describe("the project picker", () => {
  it("lists recent projects and opens one with its stored type", () => {
    const { onOpenProject } = picker();

    fireEvent.click(screen.getByRole("button", { name: /alpha/ }));
    expect(onOpenProject).toHaveBeenCalledWith("/work/alpha", "go");

    fireEvent.click(screen.getByRole("button", { name: /beta/ }));
    expect(onOpenProject).toHaveBeenCalledWith("/work/beta", "generic");
  });

  it("says so when there is nothing to pick up", () => {
    picker({ projects: [] });
    expect(screen.getByText(/No projects yet/)).toBeTruthy();
  });

  it("creates a project of the chosen type in the chosen folder", async () => {
    const { onCreateProject } = picker();
    fireEvent.click(screen.getByRole("button", { name: "New project…" }));

    fireEvent.click(screen.getByRole("button", { name: /Android/ }));
    fireEvent.change(screen.getByPlaceholderText("my-project"), { target: { value: "My App" } });
    // The folder the backend will actually create is shown before anything is written.
    expect(screen.getByText("My-App")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Create project/ }));

    await waitFor(() => expect(onCreateProject).toHaveBeenCalledTimes(1));
    expect(onCreateProject).toHaveBeenCalledWith("android", "My App", "");
  });

  it("shows a creation error instead of losing the form", async () => {
    const onCreateProject = vi.fn(async () => {
      throw new Error("/work/My-App already exists");
    });
    picker({ onCreateProject });
    fireEvent.click(screen.getByRole("button", { name: "New project…" }));
    fireEvent.change(screen.getByPlaceholderText("my-project"), { target: { value: "taken" } });
    fireEvent.click(screen.getByRole("button", { name: /Create project/ }));

    await waitFor(() => expect(screen.getByText(/already exists/)).toBeTruthy());
    // Still on the create form with the name intact.
    expect((screen.getByPlaceholderText("my-project") as HTMLInputElement).value).toBe("taken");
  });

  it("opens an existing folder and adopts the type detected from it", async () => {
    dialogs.folder = "/work/existing";
    dialogs.detect = "kotlin";
    const { onOpenProject } = picker();

    fireEvent.click(screen.getByRole("button", { name: /Open folder/ }));

    await waitFor(() => expect(onOpenProject).toHaveBeenCalledWith("/work/existing", "kotlin"));
    expect(dialogs.detectCalls).toEqual(["/work/existing"]);
  });

  it("opens a folder with no recognisable type as a plain project", async () => {
    dialogs.folder = "/work/plain";
    dialogs.detect = "";
    const { onOpenProject } = picker();

    fireEvent.click(screen.getByRole("button", { name: /Open folder/ }));
    await waitFor(() => expect(onOpenProject).toHaveBeenCalledWith("/work/plain", undefined));
  });

  it("carries no logo and no subtitle repeating the title", () => {
    picker();
    // The wordmark is gone, and nothing explains the dialog back to you.
    expect(screen.queryByText("M.")).toBeNull();
    expect(screen.queryByText(/Pick up where you left off/)).toBeNull();
    expect(screen.queryByText(/Pick a type, give it a name/)).toBeNull();
    // What is left is a plain title and the two views.
    expect(screen.getByRole("heading", { name: "Projects" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Recent" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "New project" })).toBeTruthy();
  });

  it("lets a long scaffold list wrap instead of running off the panel", () => {
    picker({ initialMode: "create" });
    fireEvent.click(screen.getByRole("button", { name: /Android/ }));

    const creates = screen.getByText(/Creates settings\.gradle\.kts/);
    // A grid child that cannot shrink is what let one long package path push
    // the whole panel past the window edge: the column opts out of min-content
    // sizing and the line wraps instead of being clipped.
    expect(creates.className).toContain("break-words");
    expect(creates.className).not.toContain("truncate");
    expect(creates.parentElement?.className).toContain("min-w-0");
  });

  it("closes on Escape, on a click outside the panel, and from the close button", () => {
    const onDismiss = vi.fn();
    const { container } = picker({ onDismiss });

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onDismiss).toHaveBeenCalledTimes(1);

    // A click inside the panel is not a dismissal.
    fireEvent.mouseDown(screen.getByRole("dialog"));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    // A click on the backdrop is.
    fireEvent.mouseDown(container.firstElementChild as Element);
    expect(onDismiss).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onDismiss).toHaveBeenCalledTimes(3);
  });

  it("dims and blurs the workbench behind it, and centres the panel", () => {
    const { container } = picker();
    const scrim = container.firstElementChild as HTMLElement;

    // A translucent scrim over the workbench - not an opaque one - and
    // blurred, so the workbench reads as a background rather than a second UI.
    expect(scrim.className).toContain("bg-app-surface/80");
    expect(scrim.className).toContain("backdrop-blur-sm");

    // Centred with auto margins: `items-center` would clip the top of a panel
    // taller than the window, `m-auto` just lets it scroll.
    expect(screen.getByRole("dialog").className).toContain("m-auto");
  });

  it("stays open on Escape when no project is open behind it", () => {
    // No onDismiss: the window *is* the app, so there is nothing to go back to.
    picker();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("can start in the create flow when the sidebar asks for it", () => {
    picker({ initialMode: "create" });
    expect(screen.getByPlaceholderText("my-project")).toBeTruthy();
    expect(screen.queryByText(/No projects yet/)).toBeNull();
  });
});
