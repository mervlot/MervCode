import { c } from "./languages/c";
import { cpp } from "./languages/cpp";
import { go } from "./languages/go";
import { java } from "./languages/java";
import { kotlin } from "./languages/kotlin";
import { rust } from "./languages/rust";
import {
  javascript,
  javascriptreact,
  typescript,
  typescriptreact,
} from "./languages/typescriptFamily";
import type { MonacoLanguage } from "./types";

export const registry: Record<string, MonacoLanguage> = {
  c,
  cpp,
  go,
  java,
  kotlin,
  rust,

  typescript,
  typescriptreact,
  javascript,
  javascriptreact,
};
