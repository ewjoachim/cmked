import { isSuggestion } from "./critic";
import { closeComposer } from "./composer";
import { $, h, layoutEl, pref, srcTa } from "./dom";
import { pushUndo, render } from "./editing";
import { savingNow } from "./save";
import { go, link, shown, toggleFiles } from "./screens";
import { hideSelbar } from "./selection";
import { dirty, loaded, st } from "./state";
import { layout } from "./sync";

/* ---------- chrome ---------- */

export function updateChrome() {
  document.title = (dirty() ? "• " : "") + (st.currentPath ? st.currentPath + " — " : "") + "cmked";
  const crumbs: Node[] = [];
  const sepr = () => h("span", "sepr", "›");
  if (st.project && shown?.p) {
    crumbs.push(link(st.project.path_with_namespace, () => go({})));
    if (st.branch && shown.b) {
      crumbs.push(sepr(), link(st.branch, () => go({ p: st.project!.path_with_namespace })));
      if (st.currentPath) crumbs.push(sepr(), link(st.currentPath, () => void toggleFiles()));
    }
  }
  $("#crumbs").replaceChildren(...crumbs);
  $("#crumbs .link:last-child")?.classList.toggle("file", !!st.currentPath);
  document.body.classList.toggle("on-branch", !!(st.project && st.branch && shown?.b));
  $("#dirty").hidden = !dirty();
  const saveBtn = $<HTMLButtonElement>("#btn-save");
  saveBtn.disabled = !dirty() || savingNow;
  saveBtn.textContent = savingNow ? "Saving…" : dirty() ? "Save" : "Saved";
  const ns = st.anns.filter(isSuggestion).length;
  const nc = st.anns.length - ns;
  $("#counts").textContent = `${ns} suggestion${ns === 1 ? "" : "s"} · ${nc} comment${nc === 1 ? "" : "s"}`;
  $<HTMLButtonElement>("#btn-accept-all").disabled = $<HTMLButtonElement>("#btn-reject-all").disabled = !ns || st.sourceMode;
  $<HTMLButtonElement>("#btn-undo").disabled = !st.undoStack.length || st.sourceMode;
  $<HTMLButtonElement>("#btn-redo").disabled = !st.redoStack.length || st.sourceMode;
}

export function setSourceMode(on: boolean) {
  if (on === st.sourceMode) return;
  st.sourceMode = on;
  $("#btn-source").classList.toggle("on", on);
  $("#source-wrap").hidden = !on;
  if (on) {
    closeComposer();
    hideSelbar();
    pushUndo();
    srcTa.value = st.source;
    layoutEl.hidden = true;
    srcTa.focus();
    updateChrome();
  } else {
    if (st.undoStack[st.undoStack.length - 1] === st.source) st.undoStack.pop();
    if (loaded()) {
      layoutEl.hidden = false;
      render();
    }
  }
}

export function applyPrefs() {
  const root = document.documentElement;
  root.dataset.theme = pref.get("theme") ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  root.dataset.font = pref.get("font") ?? "serif";
  document.querySelectorAll<HTMLButtonElement>(".seg button").forEach(b => {
    const pressed = b.dataset.font ? root.dataset.font === b.dataset.font : root.dataset.theme === b.dataset.theme;
    b.setAttribute("aria-pressed", String(pressed));
  });
  requestAnimationFrame(layout);
}
