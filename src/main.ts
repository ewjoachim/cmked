import "./style.css";
import * as gl from "./gitlab";
import { applyPrefs, setSourceMode, updateChrome } from "./chrome";
import { actComment, actDelete, actSuggest, actType, closeComposer, kindFor, openComposer, withSel } from "./composer";
import { $, doc, docPane, filesPop, margin, marginPane, pref, selbar, srcTa, toast } from "./dom";
import { oneLine, redo, render, resolveAll, undo } from "./editing";
import { AUTOSAVE_MS, autosave, changed, flushSave, saveTimer, scheduleSave } from "./save";
import { openMergeRequest, route, toggleFiles } from "./screens";
import { getSelected, updateSelbar } from "./selection";
import { dirty, st } from "./state";
import { layout, onPaneScroll, setActive } from "./sync";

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


document.addEventListener("mousedown", e => {
  if (!filesPop.hidden && !filesPop.contains(e.target as Node) && e.target !== $("#btn-open")) filesPop.hidden = true;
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
    if (!filesPop.hidden) filesPop.hidden = true;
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

$("#btn-open").addEventListener("click", () => void toggleFiles());
$("#btn-mr").addEventListener("click", () => void openMergeRequest());
$("#btn-save").addEventListener("click", () => void flushSave());
const autosaveBox = $<HTMLInputElement>("#autosave");
autosaveBox.checked = autosave();
autosaveBox.addEventListener("change", () => {
  pref.set("autosave", autosaveBox.checked ? "1" : "0");
  if (autosaveBox.checked && dirty()) scheduleSave(AUTOSAVE_MS);
  else clearTimeout(saveTimer);
});
$("#btn-undo").addEventListener("click", undo);
$("#btn-redo").addEventListener("click", redo);
$("#btn-accept-all").addEventListener("click", () => resolveAll(true));
$("#btn-reject-all").addEventListener("click", () => resolveAll(false));
$("#btn-source").addEventListener("click", () => setSourceMode(!st.sourceMode));
$("#btn-name").addEventListener("click", () => {
  const v = prompt("Your name, shown on your comments and suggestions:", pref.get("name") ?? "");
  if (v === null) return;
  pref.set("name", v.trim());
  toast(v.trim() ? `Signing as ${v.trim()}` : "Signing anonymously");
});
document.querySelectorAll<HTMLButtonElement>(".seg button").forEach(b =>
  b.addEventListener("click", () => {
    if (b.dataset.font) pref.set("font", b.dataset.font);
    else if (b.dataset.theme) pref.set("theme", b.dataset.theme);
    applyPrefs();
  }),
);
addEventListener("beforeunload", e => {
  if (dirty()) e.preventDefault();
});

applyPrefs();
updateChrome();
try {
  const back = await gl.completeSignIn();
  if (back !== null) {
    history.replaceState(null, "", location.pathname + back);
    if (pref.get("name") === null) gl.currentUser().then(u => pref.get("name") === null && pref.set("name", u.name), () => {});
  }
} catch (err) {
  toast((err as Error).message);
}
addEventListener("hashchange", () => void route());
await route();
