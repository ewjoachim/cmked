import "./style.css";
import {
  type Ann,
  type Attrs,
  type Comment,
  type Span,
  applyResolution,
  attrString,
  commentToSource,
  diffMarkup,
  isSuggestion,
  scanCritic,
} from "./critic";
import * as gl from "./gitlab";
import { literalRanges, parseMarkdown, renderDocument } from "./render";

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string | null, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

const doc = $("#doc");
const margin = $("#margin");
const layoutEl = $("#layout");
const docPane = $("#doc-pane");
const marginPane = $("#margin-pane");
const srcTa = $<HTMLTextAreaElement>("#source");
const selbar = $("#selbar");
const filesPop = $("#files-pop");

const pref = {
  get: (k: string) => localStorage.getItem("cmked." + k),
  set: (k: string, v: string) => localStorage.setItem("cmked." + k, v),
};

let source = "";
let saved = "";
let currentPath: string | null = null;
let undoStack: string[] = [];
let redoStack: string[] = [];
let anns: Ann[] = [];
let textMap = new WeakMap<Text, number>();
let blocks = new WeakMap<Element, Span>();
let active: number | null = null;
let sourceMode = false;
const frontOpen = { value: false, onToggle: () => layout() };

interface Composer {
  el: HTMLElement;
  ta: HTMLTextAreaElement;
  initial: string;
  top: number;
}
let composer: Composer | null = null;

interface Selected {
  s: number;
  e: number;
  rect: DOMRect;
  range: Range;
}

const loaded = () => currentPath !== null;
const dirty = () => loaded() && source !== saved;

/* ---------- GitLab: routing, screens, saving ---------- */

const AUTOSAVE_MS = 10_000;
const isMarkdown = (p: string) => /\.(md|markdown|mdown|txt)$/i.test(p);

let project: gl.Project | null = null;
let branch: string | null = null;
let files: gl.TreeEntry[] = [];
let lastCommit = "";

interface Route {
  p?: string;
  b?: string;
  f?: string;
}

function readRoute(): Route {
  const q = new URLSearchParams(location.hash.slice(1));
  return { p: q.get("p") ?? undefined, b: q.get("b") ?? undefined, f: q.get("f") ?? undefined };
}

function go(r: Route) {
  const q = new URLSearchParams();
  for (const k of ["p", "b", "f"] as const) if (r[k]) q.set(k, r[k]);
  location.hash = q.toString();
}

function showHome(title: string, hint: string, ...body: Node[]) {
  closeComposer();
  hideSelbar();
  setSourceMode(false);
  currentPath = null;
  source = saved = "";
  anns = [];
  layoutEl.hidden = true;
  filesPop.hidden = true;
  document.body.classList.remove("loaded");
  $("#home").hidden = false;
  $("#home-title").textContent = title;
  $("#home-hint").textContent = hint;
  $("#home-body").replaceChildren(...body);
  updateChrome();
}

function link(label: string, fn: () => void) {
  const b = h("button", "link", label);
  b.addEventListener("click", fn);
  return b;
}

function listOf<T>(items: T[], label: (it: T) => string | Node[], onPick: (it: T) => void, empty: string, current?: (it: T) => boolean) {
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

function signInScreen() {
  if (!gl.configured()) return showHome("cmked", "This build has no GitLab application ID (VITE_GITLAB_CLIENT_ID), so it can't sign in.");
  const b = h("button", "primary", "Sign in with GitLab");
  b.addEventListener("click", () => void gl.signIn(location.hash));
  showHome("cmked", "Review Markdown files in a GitLab repository. Comments and suggestions are saved in the files as CriticMarkup, committed to a branch.", b);
}

async function projectsScreen() {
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

async function branchesScreen(p: gl.Project) {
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
const countCache: Record<string, number> = JSON.parse(pref.get("counts") ?? "{}");
const countCards = (text: string) => scanCritic(text, literalRanges(parseMarkdown(text))).length;

async function fillCounts(lists: HTMLElement[]) {
  const todo = files.filter(f => countCache[f.id] === undefined);
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const f = todo[next++];
      try {
        countCache[f.id] = countCards(await gl.readBlob(project!, f.id));
      } catch {}
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  pref.set("counts", JSON.stringify(countCache));
  for (const list of lists) {
    for (const el of list.querySelectorAll<HTMLElement>("[data-path]")) {
      const f = files.find(x => x.path === el.dataset.path)!;
      const n = f.path === currentPath ? anns.length : countCache[f.id];
      el.querySelector(".count")!.textContent = n ? String(n) : "";
    }
  }
}

function fileList() {
  const list = listOf(
    files,
    f => {
      const slash = f.path.lastIndexOf("/") + 1;
      return [h("span", "dir", f.path.slice(0, slash)), document.createTextNode(f.path.slice(slash)), h("span", "count")];
    },
    f => {
      filesPop.hidden = true;
      go({ p: project!.path_with_namespace, b: branch!, f: f.path });
    },
    "No Markdown files on this branch.",
    f => f.path === currentPath,
  );
  [...list.children].forEach((el, i) => files[i] && ((el as HTMLElement).dataset.path = files[i].path));
  return list;
}

async function loadFiles() {
  files = (await gl.listTree(project!, branch!))
    .filter(e => e.type === "blob" && isMarkdown(e.path))
    .sort((x, y) => x.path.localeCompare(y.path, undefined, { numeric: true }));
}

async function filesScreen() {
  showHome(`${project!.name_with_namespace} · ${branch}`, "Loading files…");
  await loadFiles();
  const list = fileList();
  showHome(`${project!.name_with_namespace} · ${branch}`, "Pick a file to review. The number is how many comments and suggestions it has.", list, h("div", "home-links"));
  $("#home-body .home-links").append(
    link("← Branches", () => go({ p: project!.path_with_namespace })),
    link("Merge request ↗", () => void openMergeRequest()),
  );
  void fillCounts([list]);
}

async function openMergeRequest() {
  const tab = open("about:blank");
  try {
    const url = await gl.mergeRequestUrl(project!, branch!);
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
    file = await gl.readFile(project!, branch!, path);
  } catch (err) {
    toast(`Could not open ${path}: ${(err as Error).message}`);
    return go({ p: project!.path_with_namespace, b: branch! });
  }
  source = saved = file.text;
  lastCommit = file.lastCommit;
  currentPath = path;
  undoStack = [];
  redoStack = [];
  active = null;
  document.body.classList.add("loaded");
  $("#home").hidden = true;
  setSourceMode(false);
  layoutEl.hidden = false;
  alignY = null;
  render();
  setScroll(docPane, 0);
  syncFrom(docPane);
  if (!files.length) await loadFiles().catch(() => {});
}

let shown: Route | null = null;

/** Returns false if the user chose to stay because the current file has unsaved changes. */
async function leaveFile(): Promise<boolean> {
  if (!dirty()) return true;
  if (!confirm(`${currentPath} has unsaved changes. Save them before leaving?`)) return false;
  await flushSave();
  return !dirty();
}

async function route() {
  const r = readRoute();
  if (shown && r.p === shown.p && r.b === shown.b && r.f === shown.f && (!r.f || currentPath === r.f)) return;
  if (currentPath && !(await leaveFile())) {
    history.replaceState(null, "", "#" + new URLSearchParams(Object.entries(shown ?? {}).filter(([, v]) => v)).toString());
    return;
  }
  shown = r;
  if (!gl.signedIn()) return signInScreen();
  try {
    if (!r.p) return await projectsScreen();
    if (project?.path_with_namespace !== r.p) {
      project = await gl.getProject(r.p);
      files = [];
    }
    if (!r.b) return await branchesScreen(project);
    if (branch !== r.b) {
      branch = r.b;
      files = [];
    }
    if (!r.f) return await filesScreen();
    await openFile(r.f);
  } catch (err) {
    if (err instanceof gl.ApiError && err.status === 401) return signInScreen();
    toast((err as Error).message);
  }
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let saving: Promise<void> = Promise.resolve();
let savingNow = false;
const autosave = () => pref.get("autosave") === "1";

function changed() {
  updateChrome();
  if (autosave()) scheduleSave(AUTOSAVE_MS);
}

function scheduleSave(delay: number) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flushSave(), delay);
}

function flushSave(): Promise<void> {
  clearTimeout(saveTimer);
  saving = saving.then(() => saveNow(false));
  return saving;
}

async function saveNow(force: boolean): Promise<void> {
  const path = currentPath;
  if (!path || !dirty() || !project || !branch) return;
  const text = source;
  savingNow = true;
  updateChrome();
  try {
    if (force) lastCommit = (await gl.readFile(project, branch, path)).lastCommit;
    const commit = await gl.commitFile(project, branch, path, text, lastCommit, `Review notes on ${path}`);
    if (path !== currentPath) return;
    lastCommit = commit;
    saved = text;
    files = [];
  } catch (err) {
    if (gl.isConflict(err)) return resolveConflict(path);
    toast("Could not save: " + (err as Error).message);
  } finally {
    savingNow = false;
    updateChrome();
  }
}

async function resolveConflict(path: string): Promise<void> {
  const overwrite = confirm(
    `${path} was changed on ${branch} since you opened it.\n\n` +
      "OK: commit your version over it.\n" +
      "Cancel: load the latest version (undo brings yours back).",
  );
  if (overwrite) return saveNow(true);
  try {
    const file = await gl.readFile(project!, branch!, path);
    pushUndo();
    source = saved = file.text;
    lastCommit = file.lastCommit;
    active = null;
    if (sourceMode) srcTa.value = source;
    else render();
  } catch (err) {
    toast(`Could not reload ${path}: ${(err as Error).message}`);
  }
}

/* ---------- rendering ---------- */

function render() {
  closeComposer();
  ({ anns, textMap, blocks } = renderDocument(source, doc, frontOpen));
  if (active != null && active >= anns.length) active = null;
  margin.replaceChildren(...anns.map(cardFor));
  refreshActive();
  layout();
  updateChrome();
  if (dirty()) changed();
}

/* ---------- margin cards ---------- */

const clip = (t: string, n = 140) => {
  t = t.replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};
const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function fmtTime(v: string) {
  const d = /^\d+$/.test(v) ? new Date(+v * (+v > 1e12 ? 1 : 1000)) : new Date(v);
  return isNaN(+d) ? v : dateFmt.format(d);
}

function metaRow(attrs: Attrs) {
  const row = h("div", "meta");
  if (attrs.author) row.append(h("b", null, attrs.author));
  if (attrs.time) row.append(h("time", null, fmtTime(attrs.time)));
  return row;
}

function btn(label: string, cls: string, fn: () => void, title?: string) {
  const b = h("button", cls, label);
  if (title) b.title = title;
  b.addEventListener("click", e => {
    e.stopPropagation();
    fn();
  });
  return b;
}

function cardFor(a: Ann) {
  const c = h("div", "card " + (isSuggestion(a) ? "sugg" : "note"));
  c.dataset.ann = String(a.id);
  if (isSuggestion(a)) {
    if (a.attrs.author || a.attrs.time) c.append(metaRow(a.attrs));
    const line = h("div", "sugg-line");
    if (a.t === "sub") line.append(h("span", "tag", "Replace "), h("q", "old", clip(a.oldText)), " with ", h("q", "new", clip(a.newText)));
    else if (a.t === "ins") line.append(h("span", "tag", "Add "), h("q", "new", clip(a.text)));
    else line.append(h("span", "tag", "Delete "), h("q", "old", clip(a.text)));
    c.append(line);
  } else if (a.t === "hl") c.append(h("div", "quote", clip(a.text, 90)));
  for (const com of a.comments) {
    const row = h("div", "comment");
    const meta = metaRow(com.attrs);
    const text = h("div", "text", com.text);
    meta.append(h("span", "grow"), btn("Edit", "edit-btn", () => editComment(row, text, com, a)));
    row.append(meta, text);
    c.append(row);
  }
  const act = h("div", "actions");
  if (isSuggestion(a)) act.append(btn("✓ Accept", "ok", () => resolve(a, true)), btn("✕ Reject", "no", () => resolve(a, false)));
  else act.append(btn("✓ Resolve", "ok", () => resolve(a, true), "Remove this comment thread"));
  act.append(h("span", "grow"), btn("Reply", "reply-btn", () => openReply(c, a)));
  c.append(act);
  c.addEventListener("click", () => active !== a.id && setActive(a.id, { el: c, pane: marginPane }));
  c.addEventListener("mouseenter", () => piecesOf(a.id).forEach(el => el.classList.add("hover")));
  c.addEventListener("mouseleave", () => piecesOf(a.id).forEach(el => el.classList.remove("hover")));
  return c;
}

const anchorOf = (id: number | string | undefined) => doc.querySelector<HTMLElement>(`[data-ann="${id}"]`);
const piecesOf = (id: number) => doc.querySelectorAll<HTMLElement>(`[data-ann="${id}"]`);

const contentY = (pane: HTMLElement, el: Element) => el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;

/** Pairs of (doc y, margin y) in pane-content pixels; scrolling interpolates between them to keep both panes aligned at the reading line. */
let marks: [number, number][] = [[0, 0]];
let alignY: number | null = null;
const cardY = new Map<HTMLElement, number>();
const expected = new Map<HTMLElement, number>();
const readingLine = () => alignY ?? docPane.clientHeight * 0.4;

/**
 * The margin's lead over the text (margin y − doc y) never decreases. It is interpolated with a monotone
 * cubic (Fritsch–Carlson), so the margin speeds up smoothly and never scrolls slower than the text.
 */
let slopes: number[] = [0];

function computeSlopes() {
  const n = marks.length;
  const lead = marks.map(([x, y]) => y - x);
  const d = marks.slice(1).map((m, i) => (lead[i + 1] - lead[i]) / (m[0] - marks[i][0]));
  slopes = marks.map((_, i) => (i === 0 ? (d[0] ?? 0) : i === n - 1 ? d[n - 2] : d[i - 1] && d[i] ? 2 / (1 / d[i - 1] + 1 / d[i]) : 0));
}

function curve(i: number, x: number) {
  const [x0, y0] = marks[i], [x1, y1] = marks[i + 1];
  const l0 = y0 - x0, l1 = y1 - x1;
  const h = x1 - x0, t = (x - x0) / h, t2 = t * t, t3 = t2 * t;
  return x + (2 * t3 - 3 * t2 + 1) * l0 + (t3 - 2 * t2 + t) * h * slopes[i] + (3 * t2 - 2 * t3) * l1 + (t3 - t2) * h * slopes[i + 1];
}

/** Doc y → margin y (from = 0) or margin y → doc y (from = 1). */
function mapY(y: number, from: 0 | 1) {
  const n = marks.length;
  if (y <= marks[0][from]) return marks[0][1 - from] + y - marks[0][from];
  if (y >= marks[n - 1][from]) return marks[n - 1][1 - from] + y - marks[n - 1][from];
  let i = 0;
  while (marks[i + 1][from] < y) i++;
  if (from === 0) return curve(i, y);
  let lo = marks[i][0], hi = marks[i + 1][0];
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (curve(i, mid) < y) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function setScroll(pane: HTMLElement, top: number) {
  const max = pane.scrollHeight - pane.clientHeight;
  top = Math.min(max, Math.max(0, top));
  if (Math.abs(pane.scrollTop - top) >= 1) pane.scrollTop = top;
  expected.set(pane, pane.scrollTop);
}

function syncFrom(src: HTMLElement) {
  const line = readingLine();
  const fromDoc = src === docPane;
  setScroll(fromDoc ? marginPane : docPane, mapY(src.scrollTop + line, fromDoc ? 0 : 1) - line);
}

const lastTop = new Map<HTMLElement, number>();

function onPaneScroll(pane: HTMLElement) {
  const e = expected.get(pane);
  expected.delete(pane);
  const moved = Math.abs(pane.scrollTop - (lastTop.get(pane) ?? pane.scrollTop));
  lastTop.set(pane, pane.scrollTop);
  if (e === undefined || Math.abs(pane.scrollTop - e) >= 1) {
    if (alignY != null) {
      const home = docPane.clientHeight * 0.4;
      alignY = home + (alignY - home) * Math.exp(-moved / 100);
      if (Math.abs(alignY - home) < 1) alignY = null;
    }
    syncFrom(pane);
  }
  if (!selbar.hidden) updateSelbar();
}

function layout() {
  if (layoutEl.hidden) return;
  const origin = contentY(marginPane, margin);
  const items: { card: HTMLElement; t: number; key: boolean; y: number }[] = [];
  for (const card of margin.children as HTMLCollectionOf<HTMLElement>) {
    const isComposer = !!composer && card === composer.el;
    let t: number;
    if (isComposer) t = composer!.top;
    else {
      const anchor = anchorOf(card.dataset.ann);
      if (!anchor) continue;
      t = contentY(docPane, anchor);
    }
    items.push({ card, t, key: isComposer || (active != null && card.dataset.ann === String(active)), y: 0 });
  }
  items.sort((x, y) => x.t - y.t || Number(!!composer && y.card === composer.el) - Number(!!composer && x.card === composer.el));
  const GAP = 8;
  let end = -Infinity;
  let prev: { t: number; y: number } | null = null;
  cardY.clear();
  for (const it of items) {
    it.y = prev ? Math.max(end, prev.y + it.t - prev.t) : it.t;
    prev = it;
    end = it.y + it.card.offsetHeight + GAP;
    it.card.style.top = it.y - origin + "px";
    cardY.set(it.card, it.y);
  }
  const lead = prev ? prev.y - prev.t : 0;
  margin.style.height = Math.max(end + innerHeight * 0.45, docPane.scrollHeight + lead) - origin + "px";
  marks = [[0, 0]];
  for (let i = 0; i < items.length; i++) {
    const group = items.filter(it => it.t === items[i].t);
    const pick = group.find(it => it.key) ?? group[0];
    const last = marks[marks.length - 1];
    if (pick.t > last[0] && pick.y > last[1]) marks.push([pick.t, pick.y]);
    i += group.length - 1;
  }
  const last = marks[marks.length - 1];
  const tail: [number, number] = [docPane.scrollHeight, marginPane.scrollHeight];
  if (tail[0] > last[0] && tail[1] > last[1]) marks.push(tail);
  computeSlopes();
  syncFrom(docPane);
  expected.set(docPane, docPane.scrollTop);
}

function refreshActive() {
  doc.querySelectorAll(".cm.active").forEach(el => el.classList.remove("active"));
  margin.querySelectorAll(".card.active:not(.composer)").forEach(el => el.classList.remove("active"));
  if (active == null) return;
  piecesOf(active).forEach(el => el.classList.add("active"));
  margin.querySelector(`.card[data-ann="${active}"]`)?.classList.add("active");
}

/** `from` is the element the user clicked: it stays put and the other pane scrolls to meet it. */
function setActive(id: number | null, from?: { el: Element; pane: HTMLElement }) {
  if (id != null && composer) closeComposer();
  active = id;
  if (from) alignY = from.el.getBoundingClientRect().top - from.pane.getBoundingClientRect().top;
  refreshActive();
  layout();
  const card = id != null ? margin.querySelector<HTMLElement>(`.card[data-ann="${id}"]`) : null;
  if (from?.pane === marginPane && card && alignY != null) {
    setScroll(marginPane, (cardY.get(card) ?? 0) - alignY);
    syncFrom(marginPane);
  }
}

/* ---------- selection → source positions ---------- */

function mappedText(root: Node, last: boolean): Text | null {
  if (root.nodeType === Node.TEXT_NODE) return textMap.has(root as Text) ? (root as Text) : null;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: n => (textMap.has(n as Text) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
  });
  if (!last) return w.nextNode() as Text | null;
  let t: Text | null = null;
  let n: Node | null;
  while ((n = w.nextNode())) t = n as Text;
  return t;
}

function pointToSource(node: Node, off: number, preferEnd: boolean): number | null {
  if (node.nodeType === Node.TEXT_NODE) {
    const base = textMap.get(node as Text);
    return base === undefined ? null : base + off;
  }
  const kids = node.childNodes;
  const back = () => {
    for (let i = off - 1; i >= 0; i--) {
      const t = mappedText(kids[i], true);
      if (t) return textMap.get(t)! + t.data.length;
    }
    return null;
  };
  const fwd = () => {
    for (let i = off; i < kids.length; i++) {
      const t = mappedText(kids[i], false);
      if (t) return textMap.get(t)!;
    }
    return null;
  };
  return preferEnd ? (back() ?? fwd()) : (fwd() ?? back());
}

const blockEl = (node: Node) => (node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as Element))?.closest("[data-block]") ?? null;

function snap(pos: number) {
  for (const a of anns) {
    if (!(a.s < pos && pos < a.e)) continue;
    if (pos === a.inS) return a.s;
    if (pos >= a.inE) return a.e;
  }
  return pos;
}

function getSelected(): Selected | { error: string } | null {
  const sel = getSelection();
  if (!sel?.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!doc.contains(r.startContainer)) return null;
  const b1 = blockEl(r.startContainer);
  const bounds = b1 && blocks.get(b1);
  if (!bounds) return null;
  const [bS, bE] = bounds;
  let s = pointToSource(r.startContainer, r.startOffset, false);
  let e = r.collapsed ? s : pointToSource(r.endContainer, r.endOffset, true);
  if (s == null || e == null) return null;
  if (!r.collapsed && blockEl(r.endContainer) !== b1) {
    if (e > bE && /^[\s>*+\-\d.)#]*$/.test(source.slice(bE, e))) e = bE;
    else return { error: "Select text within a single paragraph." };
  }
  if (s > e) [s, e] = [e, s];
  s = Math.max(s, bS);
  e = Math.min(e, bE);
  if (s < e) {
    while (s < e && /\s/.test(source[s])) s++;
    while (e > s && /\s/.test(source[e - 1])) e--;
    if (s === e) return null;
    s = snap(s);
    e = snap(e);
  } else e = s = snap(s);
  const lo = s;
  const hi = e;
  if (anns.some(a => (lo < hi ? a.s < hi && lo < a.e : a.s < lo && lo < a.e))) {
    return { error: "That overlaps an existing suggestion or comment." };
  }
  let rect = r.getBoundingClientRect();
  if (!rect.height) {
    const host = r.startContainer.nodeType === Node.TEXT_NODE ? r.startContainer.parentElement! : (r.startContainer as Element);
    rect = host.getBoundingClientRect();
  }
  return { s, e, rect, range: r.cloneRange() };
}

/* ---------- editing ---------- */

function pushUndo() {
  undoStack.push(source);
  if (undoStack.length > 300) undoStack.shift();
  redoStack = [];
}

function apply(s: number, e: number, text: string, focusAt?: number) {
  pushUndo();
  source = source.slice(0, s) + text + source.slice(e);
  render();
  if (focusAt != null) {
    const a = anns.find(x => x.s === focusAt);
    if (a) setActive(a.id);
  }
}

function resolve(a: Ann, accept: boolean) {
  pushUndo();
  source = applyResolution(source, a, accept);
  active = null;
  render();
}

function resolveAll(accept: boolean) {
  const list = anns.filter(isSuggestion).sort((x, y) => y.s - x.s);
  if (!list.length) return;
  pushUndo();
  for (const a of list) source = applyResolution(source, a, accept);
  active = null;
  render();
  toast(`${accept ? "Accepted" : "Rejected"} ${list.length} suggestion${list.length === 1 ? "" : "s"}`);
}

function undo() {
  const prev = undoStack.pop();
  if (prev === undefined) return;
  redoStack.push(source);
  source = prev;
  active = null;
  render();
}

function redo() {
  const next = redoStack.pop();
  if (next === undefined) return;
  undoStack.push(source);
  source = next;
  active = null;
  render();
}

function authorName() {
  let name = pref.get("name");
  if (name === null) {
    name = (prompt("Your name, shown on your comments and suggestions:") ?? "").trim();
    pref.set("name", name);
  }
  return name;
}
const stamp = () => attrString(authorName());
const oneLine = (t: string) => t.replace(/\s*\n\s*/g, " ");

/* ---------- composer (new comment / suggestion) ---------- */

type ComposerKind = "comment" | "insert" | "replace";

function withSel(fn: (sel: Selected) => void, needRange = false) {
  if (!loaded() || sourceMode) return;
  const sel = getSelected();
  if (!sel) return toast("Click or select text in the document first.");
  if ("error" in sel) return toast(sel.error);
  if (needRange && sel.s === sel.e) return toast("Select some text first.");
  fn(sel);
}
const kindFor = (sel: Selected): ComposerKind => (sel.s === sel.e ? "insert" : "replace");
const actComment = () => withSel(sel => openComposer("comment", sel));
const actSuggest = () => withSel(sel => openComposer(kindFor(sel), sel, source.slice(sel.s, sel.e)));
const actDelete = () => withSel(sel => apply(sel.s, sel.e, `{--${source.slice(sel.s, sel.e)}--}` + stamp(), sel.s), true);
const actType = (ch: string) => withSel(sel => openComposer(kindFor(sel), sel, ch));

function autoGrow(ta: HTMLTextAreaElement) {
  ta.style.height = "auto";
  ta.style.height = ta.scrollHeight + 2 + "px";
  layout();
}

function openComposer(kind: ComposerKind, sel: Selected, initial = "") {
  closeComposer();
  hideSelbar();
  const picked = clip(source.slice(sel.s, sel.e), 60);
  const card = h("div", "card composer active " + (kind === "comment" ? "note" : "sugg"));
  const label =
    kind === "comment" ? (picked ? `Comment on “${picked}”` : "Comment") : kind === "insert" ? "Suggest adding" : `Replace “${picked}” with`;
  const ta = h("textarea");
  ta.rows = 1;
  ta.value = initial;
  ta.placeholder = kind === "comment" ? "Add a comment…" : kind === "insert" ? "Text to add…" : "Replacement (leave empty to delete)";
  const submit = () => {
    const val = oneLine(ta.value);
    const { s, e } = sel;
    if (kind === "comment") {
      const text = commentToSource(ta.value);
      if (!text) return;
      const com = `{>>${text}<<}` + stamp();
      apply(s, e, s < e ? `{==${source.slice(s, e)}==}${com}` : com, s);
    } else if (kind === "insert") {
      if (!val) return;
      apply(s, s, `{++${val}++}` + stamp(), s);
    } else {
      const r = diffMarkup(source.slice(s, e), val, stamp());
      if (!r) return closeComposer();
      apply(s, e, r.text, s + r.at);
    }
    doc.focus({ preventScroll: true });
  };
  const row = h("div", "actions");
  row.append(
    h("span", "grow"),
    btn("Cancel", "", () => {
      closeComposer();
      doc.focus({ preventScroll: true });
    }),
    btn(kind === "comment" ? "Comment" : "Suggest", "primary", submit),
  );
  card.append(h("div", "label", label), ta, row);
  margin.append(card);
  composer = { el: card, ta, initial, top: sel.rect.top - docPane.getBoundingClientRect().top + docPane.scrollTop };
  alignY = sel.rect.top - docPane.getBoundingClientRect().top;
  if (!sel.range.collapsed) CSS.highlights?.set("pending", new Highlight(sel.range));
  ta.addEventListener("keydown", ev => {
    if (ev.key === "Enter" && !ev.isComposing && !(ev.shiftKey && kind === "comment")) {
      ev.preventDefault();
      submit();
    }
  });
  ta.addEventListener("input", () => autoGrow(ta));
  active = null;
  refreshActive();
  autoGrow(ta);
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

function closeComposer() {
  if (!composer) return;
  composer.el.remove();
  composer = null;
  CSS.highlights?.delete("pending");
  layout();
}

function editComment(row: HTMLElement, text: HTMLElement, com: Comment, a: Ann) {
  setActive(a.id);
  const existing = row.querySelector("textarea");
  if (existing) return existing.focus();
  const ta = h("textarea");
  ta.rows = 1;
  ta.value = com.text;
  const close = () => {
    ta.remove();
    text.hidden = false;
    layout();
  };
  const submit = () => {
    const v = commentToSource(ta.value);
    if (!v || v === com.text) return close();
    apply(com.s, com.e, v, a.s);
  };
  text.hidden = true;
  text.after(ta);
  ta.addEventListener("click", e => e.stopPropagation());
  ta.addEventListener("keydown", ev => {
    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      submit();
    }
    if (ev.key === "Escape") {
      ev.stopPropagation();
      close();
    }
  });
  ta.addEventListener("input", () => autoGrow(ta));
  autoGrow(ta);
  ta.focus({ preventScroll: true });
}

function openReply(card: HTMLElement, a: Ann) {
  setActive(a.id);
  const existing = card.querySelector<HTMLTextAreaElement>(".reply textarea");
  if (existing) return existing.focus();
  const box = h("div", "reply");
  const ta = h("textarea");
  ta.rows = 1;
  ta.placeholder = "Reply…";
  const close = () => {
    box.remove();
    layout();
  };
  const submit = () => {
    const v = commentToSource(ta.value);
    if (v) apply(a.e, a.e, `{>>${v}<<}` + stamp(), a.s);
  };
  const row = h("div", "actions");
  row.append(h("span", "grow"), btn("Cancel", "", close), btn("Reply", "primary", submit));
  box.append(ta, row);
  card.append(box);
  ta.addEventListener("click", e => e.stopPropagation());
  ta.addEventListener("keydown", ev => {
    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      submit();
    }
    if (ev.key === "Escape") {
      ev.stopPropagation();
      close();
    }
  });
  ta.addEventListener("input", () => autoGrow(ta));
  layout();
  ta.focus({ preventScroll: true });
}

/* ---------- selection toolbar ---------- */

function hideSelbar() {
  selbar.hidden = true;
}

function updateSelbar() {
  const sel = getSelection();
  if (composer || sourceMode || !loaded() || !sel?.rangeCount || sel.isCollapsed || !doc.contains(sel.anchorNode)) return hideSelbar();
  const r = sel.getRangeAt(0).getBoundingClientRect();
  if (!r.width && !r.height) return hideSelbar();
  selbar.hidden = false;
  const w = selbar.offsetWidth;
  const hh = selbar.offsetHeight;
  selbar.style.top = (r.top - hh - 8 < 56 ? r.bottom + 8 : r.top - hh - 8) + "px";
  selbar.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
}

/* ---------- chrome ---------- */

function updateChrome() {
  document.title = (dirty() ? "• " : "") + (currentPath ? currentPath + " — " : "") + "cmked";
  const crumbs: Node[] = [];
  const sepr = () => h("span", "sepr", "›");
  if (project && shown?.p) {
    crumbs.push(link(project.path_with_namespace, () => go({})));
    if (branch && shown.b) {
      crumbs.push(sepr(), link(branch, () => go({ p: project!.path_with_namespace })));
      if (currentPath) crumbs.push(sepr(), link(currentPath, () => void toggleFiles()));
    }
  }
  $("#crumbs").replaceChildren(...crumbs);
  $("#crumbs .link:last-child")?.classList.toggle("file", !!currentPath);
  document.body.classList.toggle("on-branch", !!(project && branch && shown?.b));
  $("#dirty").hidden = !dirty();
  const saveBtn = $<HTMLButtonElement>("#btn-save");
  saveBtn.disabled = !dirty() || savingNow;
  saveBtn.textContent = savingNow ? "Saving…" : dirty() ? "Save" : "Saved";
  const ns = anns.filter(isSuggestion).length;
  const nc = anns.length - ns;
  $("#counts").textContent = `${ns} suggestion${ns === 1 ? "" : "s"} · ${nc} comment${nc === 1 ? "" : "s"}`;
  $<HTMLButtonElement>("#btn-accept-all").disabled = $<HTMLButtonElement>("#btn-reject-all").disabled = !ns || sourceMode;
  $<HTMLButtonElement>("#btn-undo").disabled = !undoStack.length || sourceMode;
  $<HTMLButtonElement>("#btn-redo").disabled = !redoStack.length || sourceMode;
}

function setSourceMode(on: boolean) {
  if (on === sourceMode) return;
  sourceMode = on;
  $("#btn-source").classList.toggle("on", on);
  $("#source-wrap").hidden = !on;
  if (on) {
    closeComposer();
    hideSelbar();
    pushUndo();
    srcTa.value = source;
    layoutEl.hidden = true;
    srcTa.focus();
    updateChrome();
  } else {
    if (undoStack[undoStack.length - 1] === source) undoStack.pop();
    if (loaded()) {
      layoutEl.hidden = false;
      render();
    }
  }
}

function applyPrefs() {
  const root = document.documentElement;
  root.dataset.theme = pref.get("theme") ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  root.dataset.font = pref.get("font") ?? "serif";
  document.querySelectorAll<HTMLButtonElement>(".seg button").forEach(b => {
    const pressed = b.dataset.font ? root.dataset.font === b.dataset.font : root.dataset.theme === b.dataset.theme;
    b.setAttribute("aria-pressed", String(pressed));
  });
  requestAnimationFrame(layout);
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(msg: string) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}

/* ---------- events ---------- */

doc.addEventListener("keydown", e => {
  if (e.isComposing || sourceMode) return;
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
  if (composer && (!composer.ta.value.trim() || composer.ta.value === composer.initial)) closeComposer();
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

async function toggleFiles() {
  if (!filesPop.hidden || !project || !branch) {
    filesPop.hidden = true;
    return;
  }
  try {
    if (!files.length) await loadFiles();
  } catch (err) {
    return toast("Could not list files: " + (err as Error).message);
  }
  filesPop.replaceChildren(fileList());
  filesPop.hidden = false;
  void fillCounts([filesPop]);
}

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
  } else if (mod && k === "z" && !inField && !sourceMode) {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
  } else if (mod && k === "y" && !inField && !sourceMode) {
    e.preventDefault();
    redo();
  } else if (e.key === "Escape") {
    if (!filesPop.hidden) filesPop.hidden = true;
    else if (composer) {
      closeComposer();
      doc.focus({ preventScroll: true });
    } else if (!inField) setActive(null);
  }
});

srcTa.addEventListener("input", () => {
  source = srcTa.value;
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
$("#btn-source").addEventListener("click", () => setSourceMode(!sourceMode));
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
