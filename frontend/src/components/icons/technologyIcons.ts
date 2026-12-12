import { DiJava } from "react-icons/di";
import {
  SiAndroid,
  SiC,
  SiCplusplus,
  SiCss,
  SiDocker,
  SiGit,
  SiGithub,
  SiGitlab,
  SiGnubash,
  SiGo,
  SiHtml5,
  SiJavascript,
  SiJson,
  SiKotlin,
  SiMarkdown,
  SiPhp,
  SiPython,
  SiReact,
  SiRuby,
  SiRust,
  SiSwift,
  SiTypescript,
} from "react-icons/si";
import type { BrandIcon } from "./types";

/**
 * Technology identification logos.
 *
 * Artwork comes from the Simple Icons and Devicon sets bundled by react-icons
 * (already a project dependency). Shapes are untouched; only the official
 * brand colour is applied. Where the brand colour is black (Rust, Markdown,
 * JSON, Gradle) no colour is forced so the logo inherits the theme colour and
 * stays readable on the dark canvas.
 */
export const technologyIcons: Record<string, BrandIcon> = {
  git: { icon: SiGit, color: "#F05032" },
  github: { icon: SiGithub },
  gitlab: { icon: SiGitlab, color: "#FC6D26" },
  typescript: { icon: SiTypescript, color: "#3178C6" },
  typescriptreact: { icon: SiReact, color: "#61DAFB" },
  javascript: { icon: SiJavascript, color: "#F7DF1E" },
  javascriptreact: { icon: SiReact, color: "#61DAFB" },
  json: { icon: SiJson },
  html: { icon: SiHtml5, color: "#E34F26" },
  css: { icon: SiCss, color: "#1572B6" },
  markdown: { icon: SiMarkdown },
  go: { icon: SiGo, color: "#00ADD8" },
  python: { icon: SiPython, color: "#3776AB" },
  rust: { icon: SiRust },
  java: { icon: DiJava, color: "#5382A1" },
  kotlin: { icon: SiKotlin, color: "#7F52FF" },
  dockerfile: { icon: SiDocker, color: "#2496ED" },
  android: { icon: SiAndroid, color: "#3DDC84" },
  shell: { icon: SiGnubash, color: "#4EAA25" },
  php: { icon: SiPhp, color: "#777BB4" },
  ruby: { icon: SiRuby, color: "#CC342D" },
  swift: { icon: SiSwift, color: "#FA7343" },
  c: { icon: SiC, color: "#A8B9CC" },
  cpp: { icon: SiCplusplus, color: "#00599C" },
};

const languageAliases: Record<string, string> = {
  ts: "typescript",
  tsx: "typescriptreact",
  js: "javascript",
  jsx: "javascriptreact",
  mjs: "javascript",
  cjs: "javascript",
  mts: "typescript",
  cts: "typescript",
  htm: "html",
  md: "markdown",
  mdx: "markdown",
  py: "python",
  rs: "rust",
  kt: "kotlin",
  kts: "kotlin",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  docker: "dockerfile",
  hpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  h: "c",
};

/** Resolve a Monaco language id or file extension to a brand logo. */
export function technologyForLanguage(id: string | undefined): BrandIcon | undefined {
  if (!id) return undefined;
  const key = id.toLowerCase();
  const alias = languageAliases[key];
  return technologyIcons[key] ?? (alias ? technologyIcons[alias] : undefined);
}
