import * as gl from "./gitlab";
import { updateChrome } from "./chrome";
import { pref, srcTa, toast } from "./dom";
import { pushUndo, render } from "./editing";
import { dirty, st } from "./state";

export const AUTOSAVE_MS = 10_000;

export let saveTimer: ReturnType<typeof setTimeout> | undefined;
export let saving: Promise<void> = Promise.resolve();
export let savingNow = false;
export const autosave = () => pref.get("autosave") === "1";

export function changed() {
  updateChrome();
  if (autosave()) scheduleSave(AUTOSAVE_MS);
}

export function scheduleSave(delay: number) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flushSave(), delay);
}

export function flushSave(): Promise<void> {
  clearTimeout(saveTimer);
  saving = saving.then(() => saveNow(false));
  return saving;
}

export async function saveNow(force: boolean): Promise<void> {
  const path = st.currentPath;
  if (!path || !dirty() || !st.project || !st.branch) return;
  const text = st.source;
  savingNow = true;
  updateChrome();
  try {
    if (force) st.lastCommit = (await gl.readFile(st.project, st.branch, path)).lastCommit;
    const commit = await gl.commitFile(st.project, st.branch, path, text, st.lastCommit, `Review notes on ${path}`);
    if (path !== st.currentPath) return;
    st.lastCommit = commit;
    st.saved = text;
    st.files = [];
  } catch (err) {
    if (gl.isConflict(err)) return resolveConflict(path);
    toast("Could not save: " + (err as Error).message);
  } finally {
    savingNow = false;
    updateChrome();
  }
}

export async function resolveConflict(path: string): Promise<void> {
  const overwrite = confirm(
    `${path} was changed on ${st.branch} since you opened it.\n\n` +
      "OK: commit your version over it.\n" +
      "Cancel: load the latest version (undo brings yours back).",
  );
  if (overwrite) return saveNow(true);
  try {
    const file = await gl.readFile(st.project!, st.branch!, path);
    pushUndo();
    st.source = st.saved = file.text;
    st.lastCommit = file.lastCommit;
    st.active = null;
    if (st.sourceMode) srcTa.value = st.source;
    else render();
  } catch (err) {
    toast(`Could not reload ${path}: ${(err as Error).message}`);
  }
}
