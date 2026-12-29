import { authorBox, authorTa, resetTyping } from "./author";
import { closeComposer } from "./composer";
import { doc, docPane } from "./dom";
import { render } from "./editing";
import { hideSelbar } from "./selection";
import { loaded, st } from "./state.svelte";

/** Switches between Review (rendered, edits become suggestions) and Author (raw Markdown, edited directly). */
export function setSourceMode(on: boolean) {
  if (on === st.sourceMode) return;
  const ratio = docPane.scrollTop / Math.max(1, docPane.scrollHeight - docPane.clientHeight);
  st.sourceMode = on;
  closeComposer();
  hideSelbar();
  doc.hidden = on;
  authorBox.hidden = !on;
  if (!loaded()) return;
  if (on) resetTyping();
  render();
  docPane.scrollTop = ratio * (docPane.scrollHeight - docPane.clientHeight);
  if (on) authorTa.focus({ preventScroll: true });
}
