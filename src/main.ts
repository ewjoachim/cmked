import "./style.css";
import { mount } from "svelte";
import Home from "./shell/Home.svelte";
import Selbar from "./shell/Selbar.svelte";
import Toast from "./shell/Toast.svelte";
import TopBar from "./shell/TopBar.svelte";
import { applyPrefs, ui } from "./ui.svelte";
import * as gl from "./gitlab";
import { actComment, actDelete, actSuggest, actType, closeComposer, kindFor, openComposer, withSel } from "./composer";
import { doc, docPane, margin, marginPane, selbar, srcTa, toast } from "./dom";
import { oneLine, redo, render, undo } from "./editing";
import { changed, flushSave } from "./save";
import { route, toggleFiles } from "./screens";
import { getSelected, updateSelbar } from "./selection";
import { dirty, st } from "./state.svelte";
import { layout, onPaneScroll, setActive, step } from "./sync";

/* ---------- events ---------- */

doc.addEventListener("keydown", e => {
  if (e.isComposing || st.sourceMode) return;
  if (e.metaKey || e.ctrlKey) {
    if (e.key.toLowerCase() === "x") e.preventDefault();
    return;
  }
  if (e.key === "Backspace" || e.key === "Delete") {
    e.preventDefault();
    if (getSelection()?.isCollapsed) toast("Select text to suggest deleting it.");
    else actDelete();
    return;
  }
  if (e.key === "Enter") return e.preventDefault();
  if ([...e.key].length === 1) {
    e.preventDefault();
    actType(e.key);
  }
});
doc.addEventListener("beforeinput", e => {
  if (e.cancelable) e.preventDefault();
});
let compositionSel: ReturnType<typeof getSelected> = null;
doc.addEventListener("compositionstart", () => {
  compositionSel = getSelected();
});
doc.addEventListener("compositionend", e => {
  const sel = compositionSel;
  compositionSel = null;
  render();
  if (!sel) return;
  if ("error" in sel) return toast(sel.error);
  if (e.data) openComposer(kindFor(sel), sel, e.data);
});
doc.addEventListener("paste", e => {
  e.preventDefault();
  const text = oneLine(e.clipboardData?.getData("text/plain") ?? "");
  if (text) withSel(sel => openComposer(kindFor(sel), sel, text));
});
doc.addEventListener("cut", e => e.preventDefault());
doc.addEventListener("dragstart", e => e.preventDefault());
doc.addEventListener("drop", e => e.preventDefault());
doc.addEventListener("mousedown", () => {
  if (st.composer && (!st.composer.ta.value.trim() || st.composer.ta.value === st.composer.initial)) closeComposer();
});
doc.addEventListener("click", e => {
  const ref = (e.target as Element).closest<HTMLAnchorElement>(".fn-ref a");
  if (ref) {
    e.preventDefault();
    const def = doc.querySelector(`#${CSS.escape(ref.hash.slice(1))}`);
    def?.scrollIntoView({ block: "center", behavior: "smooth" });
    def?.classList.remove("flash");
    requestAnimationFrame(() => def?.classList.add("flash"));
    return;
  }
  const a = (e.target as Element).closest<HTMLElement>("[data-ann]");
  setActive(a ? Number(a.dataset.ann) : null, a ? { el: a, pane: docPane } : undefined);
});
marginPane.addEventListener("click", e => {
  if (e.target === margin || e.target === marginPane) setActive(null);
});
docPane.addEventListener("scroll", () => onPaneScroll(docPane), { passive: true });
marginPane.addEventListener("scroll", () => onPaneScroll(marginPane), { passive: true });
new ResizeObserver(() => layout()).observe(doc);

selbar.addEventListener("mousedown", e => e.preventDefault());
selbar.addEventListener("click", e => {
  const act = (e.target as Element).closest<HTMLElement>("button")?.dataset.act;
  if (act === "comment") actComment();
  else if (act === "suggest") actSuggest();
  else if (act === "delete") actDelete();
});
document.addEventListener("selectionchange", updateSelbar);
addEventListener("resize", () => {
  layout();
  updateSelbar();
});



addEventListener("keydown", e => {
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key.toLowerCase();
  const inField = (e.target as Element).matches?.("textarea, input");
  if (mod && k === "s") {
    e.preventDefault();
    void flushSave();
  } else if (mod && k === "o") {
    e.preventDefault();
    void toggleFiles();
  } else if (e.altKey && !mod && (e.key === "ArrowDown" || e.key === "ArrowUp") && !inField && st.currentPath && !st.sourceMode) {
    e.preventDefault();
    step(e.key === "ArrowDown" ? 1 : -1);
  } else if (mod && e.altKey && e.code === "KeyM") {
    e.preventDefault();
    actComment();
  } else if (mod && k === "z" && !inField && !st.sourceMode) {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
  } else if (mod && k === "y" && !inField && !st.sourceMode) {
    e.preventDefault();
    redo();
  } else if (e.key === "Escape") {
    if (ui.filesOpen) ui.filesOpen = false;
    else if (ui.settingsOpen) ui.settingsOpen = false;
    else if (st.composer) {
      closeComposer();
      doc.focus({ preventScroll: true });
    } else if (!inField) setActive(null);
  }
});

srcTa.addEventListener("input", () => {
  st.source = srcTa.value;
  changed();
});

addEventListener("beforeunload", e => {
  if (dirty()) e.preventDefault();
});

applyPrefs();
mount(TopBar, { target: document.getElementById("bar")! });
mount(Home, { target: document.getElementById("home-root")! });
mount(Selbar, { target: selbar });
mount(Toast, { target: document.getElementById("toast-root")! });
try {
  const back = await gl.completeSignIn();
  if (back !== null) history.replaceState(null, "", location.pathname + back);
} catch (err) {
  toast((err as Error).message);
}
addEventListener("hashchange", () => void route());
await route();
