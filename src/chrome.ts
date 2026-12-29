import { closeComposer } from "./composer";
import { layoutEl, srcTa } from "./dom";
import { pushUndo, render } from "./editing";
import { hideSelbar } from "./selection";
import { loaded, st } from "./state.svelte";

export function setSourceMode(on: boolean) {
  if (on === st.sourceMode) return;
  st.sourceMode = on;
  document.querySelector<HTMLElement>("#source-wrap")!.hidden = !on;
  if (on) {
    closeComposer();
    hideSelbar();
    pushUndo();
    srcTa.value = st.source;
    layoutEl.hidden = true;
    srcTa.focus();
  } else {
    if (st.undoStack[st.undoStack.length - 1] === st.source) st.undoStack.pop();
    if (loaded()) {
      layoutEl.hidden = false;
      render();
    }
  }
}
