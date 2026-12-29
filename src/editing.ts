import { type Ann, applyResolution, attrString } from "./critic";
import { renderDocument } from "./render";
import { renderAuthor } from "./author";
import { cardFor } from "./cards";
import { closeComposer } from "./composer";
import { doc, margin } from "./dom";
import { changed } from "./save";
import { dirty, st } from "./state.svelte";
import { layout, refreshActive, setActive } from "./sync";
import { prefs, setPref } from "./ui.svelte";

export const frontOpen = { value: false, onToggle: () => layout() };

/* ---------- rendering ---------- */

export function render() {
  closeComposer();
  if (st.sourceMode) return renderAuthor();
  ({ anns: st.anns, textMap: st.textMap, blocks: st.blocks } = renderDocument(st.source, doc, frontOpen));
  if (st.active != null && st.active >= st.anns.length) st.active = null;
  margin.replaceChildren(...st.anns.map(cardFor));
  refreshActive();
  layout();
  if (dirty()) changed();
}


/* ---------- editing ---------- */

export function pushUndo() {
  st.undoStack.push(st.source);
  if (st.undoStack.length > 300) st.undoStack.shift();
  st.redoStack = [];
}

export function apply(s: number, e: number, text: string, focusAt?: number) {
  pushUndo();
  st.source = st.source.slice(0, s) + text + st.source.slice(e);
  render();
  if (focusAt != null) {
    const a = st.anns.find(x => x.s === focusAt);
    if (a) setActive(a.id);
  }
}

export function resolve(a: Ann, accept: boolean) {
  pushUndo();
  st.source = applyResolution(st.source, a, accept);
  st.active = null;
  render();
}

export function undo() {
  const prev = st.undoStack.pop();
  if (prev === undefined) return;
  st.redoStack.push(st.source);
  st.source = prev;
  st.active = null;
  render();
}

export function redo() {
  const next = st.redoStack.pop();
  if (next === undefined) return;
  st.undoStack.push(st.source);
  st.source = next;
  st.active = null;
  render();
}

export function authorName() {
  if (prefs.name === null) setPref("name", (prompt("Your name, shown on your comments and suggestions:") ?? "").trim());
  return prefs.name ?? "";
}
export const stamp = () => attrString(authorName());
export const oneLine = (t: string) => t.replace(/\s*\n\s*/g, " ");
