import type * as gl from "./gitlab";

export interface Route {
  p?: string;
  b?: string;
  f?: string;
}

export type Screen =
  | { kind: "none" }
  | { kind: "message"; title: string; hint: string }
  | { kind: "signin" }
  | { kind: "projects"; projects?: gl.Project[] }
  | { kind: "branches"; project: gl.Project; branches?: gl.Branch[] }
  | { kind: "files"; loading: boolean };

export type Theme = "auto" | "light" | "dark";
export type Font = "serif" | "sans";
export type Size = "s" | "m" | "l";

const read = (k: string) => localStorage.getItem("cmked." + k);
const write = (k: string, v: string) => localStorage.setItem("cmked." + k, v);

/** Shell state: what the home area shows, open popovers, toast, signed-in user. */
export const ui = $state({
  screen: { kind: "none" } as Screen,
  route: null as Route | null,
  filesOpen: false,
  settingsOpen: false,
  toast: "",
  user: null as { name: string; username: string } | null,
});

/** Persisted preferences; set them with setPref so they are stored and applied. */
export const prefs = $state({
  theme: (read("theme") as Theme | null) ?? "auto",
  font: (read("font") as Font | null) ?? "serif",
  size: (read("size") as Size | null) ?? "m",
  name: read("name"),
  autosave: read("autosave") === "1",
});

export function setPref<K extends keyof typeof prefs>(key: K, value: (typeof prefs)[K]) {
  prefs[key] = value;
  write(key, typeof value === "boolean" ? (value ? "1" : "0") : String(value ?? ""));
  applyPrefs();
}

const darkQuery = matchMedia("(prefers-color-scheme: dark)");
darkQuery.addEventListener("change", () => applyPrefs());

export function applyPrefs() {
  const root = document.documentElement;
  root.dataset.theme = prefs.theme === "auto" ? (darkQuery.matches ? "dark" : "light") : prefs.theme;
  root.dataset.font = prefs.font;
  root.dataset.size = prefs.size;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(msg: string) {
  ui.toast = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (ui.toast = ""), 2600);
}

/** Comment-and-suggestion counts per file, keyed by blob id. */
export const counts: Record<string, number> = $state(JSON.parse(read("counts") ?? "{}"));
export const saveCounts = () => write("counts", JSON.stringify(counts));
