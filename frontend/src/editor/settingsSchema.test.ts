import { describe, expect, it } from "vitest";
import { defaultEditorSettings } from "../hooks/useEditorSettings";
import { ALL_SETTING_FIELDS, SETTINGS_SECTIONS, type SettingField } from "./settingsSchema";

const allFields: SettingField[] = SETTINGS_SECTIONS.flatMap((section) =>
  section.groups.flatMap((group) => group.fields),
);

describe("settings schema", () => {
  it("has at least the sections the panel renders", () => {
    const ids = SETTINGS_SECTIONS.map((section) => section.id);
    expect(ids).toContain("editor");
    expect(ids).toContain("terminal");
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("gives every field a unique id", () => {
    const ids = allFields.map((field) => field.id);
    const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
    expect(duplicates).toEqual([]);
  });

  it("gives every field a label and a description so search works", () => {
    for (const field of allFields) {
      expect(field.label.length, `${field.id} label`).toBeGreaterThan(0);
      expect(field.description.length, `${field.id} description`).toBeGreaterThan(5);
    }
  });

  it("never ships an empty select or an inverted slider range", () => {
    for (const field of allFields) {
      if (field.type === "select") {
        expect(field.options.length, `${field.id} options`).toBeGreaterThan(0);
        const values = field.options.map((option) => option.value);
        expect(new Set(values).size, `${field.id} duplicate options`).toBe(values.length);
      }
      if (field.type === "slider") {
        expect(field.min, `${field.id} min`).toBeLessThan(field.max);
      }
    }
  });

  it("has a valid default for every select field", () => {
    for (const field of allFields) {
      if (field.type !== "select") continue;
      // Select fields always store strings; `get` is typed as the union of all
      // field value types, so narrow it here.
      const value = String(field.get(defaultEditorSettings));
      const allowed = field.options.map((option) => option.value);
      expect(allowed, `${field.id} default ${value}`).toContain(value);
    }
  });

  it("round-trips every field through its own get/set pair", () => {
    for (const field of allFields) {
      if (field.type === "theme") continue;
      // Calling `get` on the union of field types collapses its return type to
      // `never` (string & number & boolean), so the values are widened here.
      const current = field.get(defaultEditorSettings) as string | number | boolean;
      const patch = field.set(defaultEditorSettings, current as never);
      const next = { ...defaultEditorSettings, ...patch };
      expect(field.get(next) as string | number | boolean, `${field.id} round-trip`).toBe(current);
    }
  });

  it("keeps ALL_SETTING_FIELDS in sync with the sections", () => {
    expect(ALL_SETTING_FIELDS.length).toBe(allFields.length);
    const flatIds = ALL_SETTING_FIELDS.map((entry) => entry.field.id);
    expect(flatIds).toEqual(allFields.map((field) => field.id));
  });
});
