import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ActivityBar from "../components/editor/ActivityBar";
import sideBarTabs from "../vars/sideBarTabs";

/**
 * The activity bar is chrome, not a row of buttons.
 *
 * It used to draw a rounded pill behind every icon (a filled tile on hover, a
 * brighter tile on the active one) which read as a column of buttons fighting
 * the explorer next to it. State is now carried by the icon's colour alone,
 * plus a 2px Ice Blue rule on the left edge of the open view — no radius, no
 * background change, on hover or when active.
 */
const button = (name: string) => screen.getByRole("button", { name });

// vitest runs without globals, so testing-library does not auto-clean the DOM.
afterEach(cleanup);

const classes = (className: string) => className.split(/\s+/);

const has = (className: string, utility: string) => classes(className).includes(utility);

/** Background utilities on an item must all be transparent — never a fill. */
const expectNoFill = (className: string) => {
  const backgrounds = classes(className).filter((token) => /(^|:)bg-/.test(token));
  expect(backgrounds.length).toBeGreaterThan(0);
  expect(backgrounds.every((token) => token.endsWith("bg-transparent"))).toBe(true);
};

describe("ActivityBar", () => {
  it("draws no pill: every item is square, transparent and colour-only", () => {
    render(<ActivityBar activeTab="explorer" onTabChange={() => {}} onOpenSettings={() => {}} />);

    for (const tab of sideBarTabs) {
      const { className } = button(tab.label);
      // No radius of any kind (the ui Button's `rounded` must be overridden).
      expect(has(className, "rounded-none")).toBe(true);
      expect(classes(className).some((token) => /^rounded(?!-none)/.test(token))).toBe(false);
      expectNoFill(className);
      // The only hover/focus feedback is the icon colour.
      expect(has(className, "hover:text-primary")).toBe(true);
      expect(has(className, "focus-visible:text-primary")).toBe(true);
    }

    const settings = button("Settings").className;
    expect(has(settings, "rounded-none")).toBe(true);
    expectNoFill(settings);
  });

  it("marks the open view with a bright icon and an Ice Blue rule, the rest stay dim", () => {
    const { container } = render(
      <ActivityBar activeTab="search" onTabChange={() => {}} onOpenSettings={() => {}} />,
    );

    const active = button("Search");
    expect(active.getAttribute("aria-pressed")).toBe("true");
    expect(has(active.className, "text-primary")).toBe(true);
    const rule = active.querySelector('[data-slot="activity-indicator"]');
    expect(rule).not.toBeNull();
    expect(rule?.className).toContain("bg-ice");
    // Full height, flush with the bar's left edge, 2px wide.
    expect(rule?.className).toContain("inset-y-0");
    expect(rule?.className).toContain("left-0");
    expect(rule?.className).toContain("w-0.5");

    const inactive = button("Explorer");
    expect(inactive.getAttribute("aria-pressed")).toBe("false");
    expect(has(inactive.className, "text-tertiary")).toBe(true);
    expect(has(inactive.className, "text-primary")).toBe(false);
    expect(inactive.querySelector('[data-slot="activity-indicator"]')).toBeNull();
    // Exactly one rule in the bar.
    expect(container.querySelectorAll('[data-slot="activity-indicator"]')).toHaveLength(1);
  });

  it("keeps the icons at 20px despite the ui Button's default svg sizing", () => {
    render(<ActivityBar activeTab="explorer" onTabChange={() => {}} onOpenSettings={() => {}} />);

    for (const tab of sideBarTabs) {
      expect(button(tab.label).querySelector("svg")?.getAttribute("class")).toContain("size-5");
    }
    expect(button("Settings").querySelector("svg")?.getAttribute("class")).toContain("size-5");
  });

  it("still switches views when an icon is clicked", () => {
    const onTabChange = vi.fn();
    render(
      <ActivityBar
        activeTab="explorer"
        onTabChange={onTabChange}
        onOpenSettings={() => {}}
        projectType="go"
      />,
    );

    fireEvent.click(button("Go"));
    expect(onTabChange).toHaveBeenCalledWith("go");
    expect(button("Go").getAttribute("aria-pressed")).toBe("false");
  });

  it("shows only the panels the open project needs", () => {
    const { unmount } = render(
      <ActivityBar
        activeTab="explorer"
        onTabChange={() => {}}
        onOpenSettings={() => {}}
        projectType="android"
      />,
    );
    // An Android app is a JVM project: Java & Kotlin and Android, and no Go.
    expect(button("Explorer")).toBeTruthy();
    expect(button("Projects")).toBeTruthy();
    expect(button("Java & Kotlin")).toBeTruthy();
    expect(button("Android")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Go" })).toBeNull();
    unmount();

    // A Go project shows Go and neither JVM panel.
    const go = render(
      <ActivityBar
        activeTab="explorer"
        onTabChange={() => {}}
        onOpenSettings={() => {}}
        projectType="go"
      />,
    );
    expect(button("Go")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Java & Kotlin" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Android" })).toBeNull();
    go.unmount();

    // A project without a type shows no toolchain icon at all.
    render(<ActivityBar activeTab="explorer" onTabChange={() => {}} onOpenSettings={() => {}} />);
    expect(screen.queryByRole("button", { name: "Android" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Java & Kotlin" })).toBeNull();
    expect(button("Projects")).toBeTruthy();
  });
});
