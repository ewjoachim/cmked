import { scanCritic } from "./critic";
import { literalRanges, parseMarkdown } from "./render";
import * as gl from "./gitlab";
import { setSourceMode, updateChrome } from "./chrome";
import { closeComposer } from "./composer";
import { $, docPane, filesPop, h, layoutEl, pref, toast } from "./dom";
import { render } from "./editing";
import { flushSave } from "./save";
import { hideSelbar } from "./selection";
import { dirty, st } from "./state";
import { setScroll, syncFrom } from "./sync";

export const isMarkdown = (p: string) => /\.(md|markdown|mdown|txt)$/i.test(p);


export interface Route {
  p?: string;
  b?: string;
  f?: string;
}

export function readRoute(): Route {
  const q = new URLSearchParams(location.hash.slice(1));
  return { p: q.get("p") ?? undefined, b: q.get("b") ?? undefined, f: q.get("f") ?? undefined };
}

export function go(r: Route) {
  const q = new URLSearchParams();
  for (const k of ["p", "b", "f"] as const) if (r[k]) q.set(k, r[k]);
  location.hash = q.toString();
}

export function showHome(title: string, hint: string, ...body: Node[]) {
  closeComposer();
  hideSelbar();
  setSourceMode(false);
  st.currentPath = null;
  st.source = st.saved = "";
  st.anns = [];
  layoutEl.hidden = true;
  filesPop.hidden = true;
  document.body.classList.remove("loaded");
  $("#home").hidden = false;
  $("#home-title").textContent = title;
  $("#home-hint").textContent = hint;
  $("#home-body").replaceChildren(...body);
  updateChrome();
}

export function link(label: string, fn: () => void) {
  const b = h("button", "link", label);
  b.addEventListener("click", fn);
  return b;
}

export function listOf<T>(items: T[], label: (it: T) => string | Node[], onPick: (it: T) => void, empty: string, current?: (it: T) => boolean) {
  const list = h("div", "file-list");
  if (!items.length) list.append(h("div", "none", empty));
  for (const it of items) {
    const b = h("button", current?.(it) ? "current" : null);
    const l = label(it);
    if (typeof l === "string") b.textContent = l;
    else b.append(...l);
    b.addEventListener("click", () => onPick(it));
    list.append(b);
  }
  return list;
}

export function signInScreen() {
  if (!gl.configured()) return showHome("cmked", "This build has no GitLab application ID (VITE_GITLAB_CLIENT_ID), so it can't sign in.");
  const b = h("button", "primary", "Sign in with GitLab");
  b.addEventListener("click", () => void gl.signIn(location.hash));
  showHome("cmked", "Review Markdown files in a GitLab repository. Comments and suggestions are saved in the files as CriticMarkup, committed to a branch.", b);
}

export async function projectsScreen() {
  showHome("Projects", "Loading your projects…");
  const projects = await gl.listProjects();
  const signOut = link("Sign out", () => {
    gl.signOut();
    go({});
    void route();
  });
  showHome(
    "Projects",
    "Pick the repository to review. Only projects you can push to are listed.",
    listOf(projects, p => p.name_with_namespace, p => go({ p: p.path_with_namespace }), "No projects you can push to."),
    h("div", "home-links"),
  );
  $("#home-body .home-links").append(signOut);
}

export async function branchesScreen(p: gl.Project) {
  showHome(p.name_with_namespace, "Loading branches…");
  const branches = (await gl.listBranches(p)).sort(
    (x, y) => Number(y.default) - Number(x.default) || y.commit.committed_date.localeCompare(x.commit.committed_date),
  );
  const base = p.default_branch ?? branches[0]?.name;
  const form = h("form", "new-branch");
  const input = h("input");
  input.placeholder = "new-branch-name";
  input.required = true;
  const create = h("button", "primary", base ? `Create from ${base}` : "Create");
  form.append(input, create);
  form.addEventListener("submit", async e => {
    e.preventDefault();
    if (!base) return toast("This repository has no branch to start from.");
    create.disabled = true;
    try {
      const made = await gl.createBranch(p, input.value.trim(), base);
      go({ p: p.path_with_namespace, b: made.name });
    } catch (err) {
      toast("Could not create the branch: " + (err as Error).message);
      create.disabled = false;
    }
  });
  showHome(
    p.name_with_namespace,
    "Pick the branch to review on, or start a new one. Each save is a commit on that branch; open the merge request on GitLab when you're ready.",
    form,
    listOf(
      branches,
      br => [document.createTextNode(br.name), ...(br.default ? [h("span", "dir", "  default")] : [])],
      br => go({ p: p.path_with_namespace, b: br.name }),
      "No branches yet.",
    ),
    h("div", "home-links"),
  );
  $("#home-body .home-links").append(link("← Projects", () => go({})));
}

/* unresolved-card counts per file, cached by blob id */
export const countCache: Record<string, number> = JSON.parse(pref.get("counts") ?? "{}");
export const countCards = (text: string) => scanCritic(text, literalRanges(parseMarkdown(text))).length;

export async function fillCounts(lists: HTMLElement[]) {
  const todo = st.files.filter(f => countCache[f.id] === undefined);
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const f = todo[next++];
      try {
        countCache[f.id] = countCards(await gl.readBlob(st.project!, f.id));
      } catch {}
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  pref.set("counts", JSON.stringify(countCache));
  for (const list of lists) {
    for (const el of list.querySelectorAll<HTMLElement>("[data-path]")) {
      const f = st.files.find(x => x.path === el.dataset.path)!;
      const n = f.path === st.currentPath ? st.anns.length : countCache[f.id];
      const badge = el.querySelector<HTMLElement>(".count")!;
      badge.replaceChildren();
      badge.hidden = !n;
      if (n) {
        badge.append(bubble(), String(n));
        badge.title = `${n} open comment${n === 1 ? "" : "s"} and suggestion${n === 1 ? "" : "s"}`;
      }
    }
  }
}

function bubble() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M3 2h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H8l-3.5 2.8V12H3a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z");
  svg.append(path);
  return svg;
}

export function fileList() {
  const list = listOf(
    st.files,
    f => {
      const slash = f.path.lastIndexOf("/");
      const name = h("span", "name");
      if (slash >= 0) name.append(h("span", "folder", f.path.slice(0, slash)));
      name.append(f.path.slice(slash + 1));
      return [name, h("span", "count")];
    },
    f => {
      filesPop.hidden = true;
      go({ p: st.project!.path_with_namespace, b: st.branch!, f: f.path });
    },
    "No Markdown files on this branch.",
    f => f.path === st.currentPath,
  );
  [...list.children].forEach((el, i) => st.files[i] && ((el as HTMLElement).dataset.path = st.files[i].path));
  return list;
}

export async function loadFiles() {
  st.files = (await gl.listTree(st.project!, st.branch!))
    .filter(e => e.type === "blob" && isMarkdown(e.path))
    .sort((x, y) => x.path.localeCompare(y.path, undefined, { numeric: true }));
}

export async function filesScreen() {
  showHome(`${st.project!.name_with_namespace} · ${st.branch}`, "Loading files…");
  await loadFiles();
  const list = fileList();
  showHome(`${st.project!.name_with_namespace} · ${st.branch}`, "Pick a file to review. The number is how many comments and suggestions it has.", list, h("div", "home-links"));
  $("#home-body .home-links").append(
    link("← Branches", () => go({ p: st.project!.path_with_namespace })),
    link("Merge request ↗", () => void openMergeRequest()),
  );
  void fillCounts([list]);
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

export async function openFile(path: string) {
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
  document.body.classList.add("loaded");
  $("#home").hidden = true;
  setSourceMode(false);
  layoutEl.hidden = false;
  st.alignY = null;
  render();
  setScroll(docPane, 0);
  syncFrom(docPane);
  if (!st.files.length) await loadFiles().catch(() => {});
}

export let shown: Route | null = null;

/** Returns false if the user chose to stay because the current file has unsaved changes. */
export async function leaveFile(): Promise<boolean> {
  if (!dirty()) return true;
  if (!confirm(`${st.currentPath} has unsaved changes. Save them before leaving?`)) return false;
  await flushSave();
  return !dirty();
}

export async function route() {
  const r = readRoute();
  if (shown && r.p === shown.p && r.b === shown.b && r.f === shown.f && (!r.f || st.currentPath === r.f)) return;
  if (st.currentPath && !(await leaveFile())) {
    history.replaceState(null, "", "#" + new URLSearchParams(Object.entries(shown ?? {}).filter(([, v]) => v)).toString());
    return;
  }
  shown = r;
  if (!gl.signedIn()) return signInScreen();
  try {
    if (!r.p) return await projectsScreen();
    if (st.project?.path_with_namespace !== r.p) {
      st.project = await gl.getProject(r.p);
      st.files = [];
    }
    if (!r.b) return await branchesScreen(st.project);
    if (st.branch !== r.b) {
      st.branch = r.b;
      st.files = [];
    }
    if (!r.f) return await filesScreen();
    await openFile(r.f);
  } catch (err) {
    if (err instanceof gl.ApiError && err.status === 401) return signInScreen();
    toast((err as Error).message);
  }
}


export async function toggleFiles() {
  if (!filesPop.hidden || !st.project || !st.branch) {
    filesPop.hidden = true;
    return;
  }
  try {
    if (!st.files.length) await loadFiles();
  } catch (err) {
    return toast("Could not list files: " + (err as Error).message);
  }
  filesPop.replaceChildren(fileList());
  const anchor = document.querySelector("#crumbs .file")?.getBoundingClientRect();
  filesPop.style.left = Math.max(8, Math.min((anchor?.left ?? 8) - 6, innerWidth - 348)) + "px";
  filesPop.style.top = (anchor?.bottom ?? 40) + 6 + "px";
  filesPop.hidden = false;
  void fillCounts([filesPop]);
}
