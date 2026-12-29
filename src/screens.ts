import { scanCritic } from "./critic";
import { literalRanges, parseMarkdown } from "./render";
import * as gl from "./gitlab";
import { setSourceMode } from "./chrome";
import { closeComposer } from "./composer";
import { docPane, layoutEl } from "./dom";
import { render } from "./editing";
import { flushSave } from "./save";
import { hideSelbar } from "./selection";
import { dirty, st } from "./state.svelte";
import { setScroll, syncFrom } from "./sync";
import { type Route, type Screen, counts, prefs, saveCounts, setPref, toast, ui } from "./ui.svelte";

const isMarkdown = (p: string) => /\.(md|markdown|mdown|txt)$/i.test(p);

function readRoute(): Route {
  const q = new URLSearchParams(location.hash.slice(1));
  return { p: q.get("p") ?? undefined, b: q.get("b") ?? undefined, f: q.get("f") ?? undefined };
}

const hashOf = (r: Route) => new URLSearchParams(Object.entries(r).filter((e): e is [string, string] => !!e[1])).toString();

export function go(r: Route) {
  location.hash = hashOf(r);
}

/** Leaves the document view and shows `screen` in the home area. */
function show(screen: Screen) {
  closeComposer();
  hideSelbar();
  setSourceMode(false);
  st.currentPath = null;
  st.source = st.saved = "";
  st.anns = [];
  layoutEl.hidden = true;
  ui.filesOpen = false;
  ui.screen = screen;
}

const countCards = (text: string) => scanCritic(text, literalRanges(parseMarkdown(text))).length;

/** Fills `counts` for files not counted yet, six requests at a time. */
export async function fillCounts() {
  const todo = st.files.filter(f => counts[f.id] === undefined);
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const f = todo[next++];
      try {
        counts[f.id] = countCards(await gl.readBlob(st.project!, f.id));
      } catch {}
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  saveCounts();
}

async function loadFiles() {
  st.files = (await gl.listTree(st.project!, st.branch!))
    .filter(e => e.type === "blob" && isMarkdown(e.path))
    .sort((x, y) => x.path.localeCompare(y.path, undefined, { numeric: true }));
}

export async function toggleFiles() {
  if (ui.filesOpen || !st.project || !st.branch) {
    ui.filesOpen = false;
    return;
  }
  try {
    if (!st.files.length) await loadFiles();
  } catch (err) {
    return toast("Could not list files: " + (err as Error).message);
  }
  ui.filesOpen = true;
  void fillCounts();
}

export const openFileFromList = (path: string) => {
  ui.filesOpen = false;
  go({ p: st.project!.path_with_namespace, b: st.branch!, f: path });
};

export async function createBranch(project: gl.Project, name: string, base: string) {
  try {
    const made = await gl.createBranch(project, name, base);
    go({ p: project.path_with_namespace, b: made.name });
    return true;
  } catch (err) {
    toast("Could not create the branch: " + (err as Error).message);
    return false;
  }
}

export async function openMergeRequest() {
  const tab = open("about:blank");
  try {
    const url = await gl.mergeRequestUrl(st.project!, st.branch!);
    if (tab) tab.location.href = url;
    else location.assign(url);
  } catch (err) {
    tab?.close();
    toast("Could not find the merge request: " + (err as Error).message);
  }
}

async function openFile(path: string) {
  let file: gl.FileVersion;
  try {
    file = await gl.readFile(st.project!, st.branch!, path);
  } catch (err) {
    toast(`Could not open ${path}: ${(err as Error).message}`);
    return go({ p: st.project!.path_with_namespace, b: st.branch! });
  }
  st.source = st.saved = file.text;
  st.lastCommit = file.lastCommit;
  st.currentPath = path;
  st.undoStack = [];
  st.redoStack = [];
  st.active = null;
  ui.screen = { kind: "none" };
  setSourceMode(false);
  layoutEl.hidden = false;
  st.alignY = null;
  render();
  setScroll(docPane, 0);
  syncFrom(docPane);
  if (!st.files.length) await loadFiles().catch(() => {});
}

/** Returns false if the user chose to stay because the current file has unsaved changes. */
async function leaveFile(): Promise<boolean> {
  if (!dirty()) return true;
  if (!confirm(`${st.currentPath} has unsaved changes. Save them before leaving?`)) return false;
  await flushSave();
  return !dirty();
}

async function loadUser() {
  try {
    ui.user = await gl.currentUser();
    if (prefs.name === null) setPref("name", ui.user.name);
  } catch {}
}

export async function signOut() {
  if (st.currentPath && !(await leaveFile())) return;
  ui.settingsOpen = false;
  gl.signOut();
  ui.user = null;
  ui.route = null;
  go({});
  void route();
}

export async function route() {
  const r = readRoute();
  const shown = ui.route;
  if (shown && r.p === shown.p && r.b === shown.b && r.f === shown.f && (!r.f || st.currentPath === r.f)) return;
  if (st.currentPath && !(await leaveFile())) {
    history.replaceState(null, "", "#" + hashOf(shown ?? {}));
    return;
  }
  ui.route = r;
  if (!gl.signedIn()) return show(gl.configured() ? { kind: "signin" } : { kind: "message", title: "cmked", hint: "This build has no GitLab application ID (VITE_GITLAB_CLIENT_ID), so it can't sign in." });
  if (!ui.user) void loadUser();
  try {
    if (!r.p) {
      show({ kind: "projects" });
      const projects = await gl.listProjects();
      if (ui.screen.kind === "projects") ui.screen = { kind: "projects", projects };
      return;
    }
    if (st.project?.path_with_namespace !== r.p) {
      st.project = await gl.getProject(r.p);
      st.files = [];
    }
    if (!r.b) {
      const project = st.project;
      show({ kind: "branches", project });
      const branches = (await gl.listBranches(project)).sort(
        (x, y) => Number(y.default) - Number(x.default) || y.commit.committed_date.localeCompare(x.commit.committed_date),
      );
      if (ui.screen.kind === "branches") ui.screen = { kind: "branches", project, branches };
      return;
    }
    if (st.branch !== r.b) {
      st.branch = r.b;
      st.files = [];
    }
    if (!r.f) {
      show({ kind: "files", loading: true });
      await loadFiles();
      if (ui.screen.kind === "files") ui.screen = { kind: "files", loading: false };
      void fillCounts();
      return;
    }
    await openFile(r.f);
  } catch (err) {
    if (err instanceof gl.ApiError && err.status === 401) return show({ kind: "signin" });
    toast((err as Error).message);
  }
}
