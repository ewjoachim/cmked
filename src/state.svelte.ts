import type { Ann, Span } from "./critic";
import type * as gl from "./gitlab";

export interface Composer {
  el: HTMLElement;
  ta: HTMLTextAreaElement;
  initial: string;
  top: number;
}

export interface Selected {
  s: number;
  e: number;
  rect: DOMRect;
  range: Range;
}

/** Document and repository state, shared by the plain TypeScript modules and the Svelte shell. */
class State {
  source = $state("");
  saved = $state("");
  currentPath = $state<string | null>(null);
  undoStack = $state<string[]>([]);
  redoStack = $state<string[]>([]);
  anns = $state.raw<Ann[]>([]);
  sourceMode = $state(false);
  savingNow = $state(false);
  project = $state.raw<gl.Project | null>(null);
  branch = $state<string | null>(null);
  files = $state.raw<gl.TreeEntry[]>([]);
  textMap = new WeakMap<Text, number>();
  blocks = new WeakMap<Element, Span>();
  active: number | null = null;
  composer: Composer | null = null;
  lastCommit = "";
  alignY: number | null = null;
}

export const st = new State();

export const loaded = () => st.currentPath !== null;
export const dirty = () => loaded() && st.source !== st.saved;
