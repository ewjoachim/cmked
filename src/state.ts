import { type Ann, type Span } from "./critic";
import * as gl from "./gitlab";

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

export const loaded = () => st.currentPath !== null;
export const dirty = () => loaded() && st.source !== st.saved;

export const st = {
  source: "",
  saved: "",
  currentPath: null as string | null,
  undoStack: [] as string[],
  redoStack: [] as string[],
  anns: [] as Ann[],
  textMap: new WeakMap<Text, number>(),
  blocks: new WeakMap<Element, Span>(),
  active: null as number | null,
  sourceMode: false,
  composer: null as Composer | null,
  project: null as gl.Project | null,
  branch: null as string | null,
  files: [] as gl.TreeEntry[],
  lastCommit: "",
  alignY: null as number | null,
};
