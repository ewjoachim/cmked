import "./style.css";
import {
  type Ann,
  type Attrs,
  type Block,
  type Comment,
  type Inline,
  type Parsed,
  applyResolution,
  attrString,
  diffMarkup,
  isSuggestion,
  parseDocument,
} from "./parser";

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
let blockOfEl = new WeakMap<Element, Block>();
let active: number | null = null;
let sourceMode = false;
let frontOpen = false;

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

/* ---------- server ---------- */

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function api(url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch("/api" + url, { ...init, headers: { "x-cmked": "1", ...init.headers } });
  if (!res.ok) throw new ApiError(res.status, (await res.text()) || res.statusText);
  return res;
}

const fileUrl = (path: string) => "/file?path=" + encodeURIComponent(path);

async function refreshFiles() {
  try {
    const { root, files } = (await (await api("/files")).json()) as { root: string; files: string[] };
    $("#folder-name").textContent = root;
    for (const list of [$("#empty-files"), filesPop]) {
      list.replaceChildren();
      if (!files.length) list.append(h("div", "none", "No Markdown files in this folder."));
      for (const f of files) {
        const slash = f.lastIndexOf("/") + 1;
        const b = h("button", f === currentPath ? "current" : null);
        b.append(h("span", "dir", f.slice(0, slash)), f.slice(slash));
        b.addEventListener("click", () => {
          filesPop.hidden = true;
          void openPath(f);
        });
        list.append(b);
      }
    }
  } catch (err) {
    toast("Could not list files: " + (err as Error).message);
  }
}

async function fetchFile(path: string) {
  const res = await api(fileUrl(path));
  return { text: await res.text(), mtime: res.headers.get("x-mtime") ?? "*" };
}

async function openPath(path: string) {
  if (path === currentPath) return;
  await flushSave();
  if (dirty() && !confirm(`${currentPath} could not be saved. Discard your changes to it?`)) return;
  let file: { text: string; mtime: string };
  try {
    file = await fetchFile(path);
  } catch (err) {
    return toast(`Could not open ${path}: ${(err as Error).message}`);
  }
  source = saved = file.text;
  mtime = file.mtime;
  currentPath = path;
  undoStack = [];
  redoStack = [];
  active = null;
  history.replaceState(null, "", "#" + encodeURIComponent(path));
  document.body.classList.add("loaded");
  $("#empty").hidden = true;
  setSourceMode(false);
  layoutEl.hidden = false;
  render();
  scrollTo(0, 0);
}

let mtime = "*";
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let saving: Promise<void> = Promise.resolve();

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
  if (!path || !dirty()) return;
  const text = source;
  try {
    const res = await api(fileUrl(path), { method: "PUT", body: text, headers: { "x-base-mtime": force ? "*" : mtime } });
    if (path !== currentPath) return;
    mtime = res.headers.get("x-mtime") ?? "*";
    saved = text;
    updateChrome();
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) return resolveConflict(path);
    toast("Could not save: " + (err as Error).message);
  }
}

async function resolveConflict(path: string): Promise<void> {
  const overwrite = confirm(
    `${path} changed on disk since you opened it.\n\n` +
      "OK: overwrite it with your version.\n" +
      "Cancel: load the version on disk (undo brings yours back).",
  );
  if (overwrite) return saveNow(true);
  try {
    const file = await fetchFile(path);
    pushUndo();
    source = saved = file.text;
    mtime = file.mtime;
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
  const parsed = parseDocument(source);
  anns = parsed.anns;
  if (active != null && active >= anns.length) active = null;
  renderDoc(parsed);
  margin.replaceChildren(...anns.map(cardFor));
  refreshActive();
  layout();
  updateChrome();
  if (dirty()) scheduleSave(0);
}

function renderDoc(parsed: Parsed) {
  textMap = new WeakMap();
  blockOfEl = new WeakMap();
  const frag = document.createDocumentFragment();
  if (parsed.front !== null) frag.append(renderFront(parsed.front));
  let list: HTMLElement | null = null;
  let quote: HTMLElement | null = null;
  let quoteGroup = 0;
  for (const blk of parsed.blocks) {
    const el = h(blk.type === "h" ? (`h${blk.level}` as "h1") : blk.type);
    if (blk.segs) {
      el.dataset.block = "";
      blockOfEl.set(el, blk);
      renderInline(blk.nodes, el, blk);
    }
    let parent: Node = frag;
    if (blk.type === "li") {
      const tag = blk.ordered ? "ol" : "ul";
      if (!list || list.tagName.toLowerCase() !== tag) frag.append((list = h(tag)));
      parent = list;
    } else list = null;
    if (blk.quote) {
      if (!quote || quoteGroup !== blk.quote) {
        frag.append((quote = h("blockquote")));
        quoteGroup = blk.quote;
      }
      parent = quote;
    } else quote = null;
    parent.appendChild(el);
  }
  doc.replaceChildren(frag);
}

function renderFront(text: string) {
  const d = h("details", "front");
  d.contentEditable = "false";
  d.open = frontOpen;
  d.append(h("summary", null, "Front matter"));
  const dl = h("dl");
  let dd: HTMLElement | null = null;
  for (const line of text.split(/\r?\n/)) {
    const m = /^([\w.-][\w .-]*?):\s*(.*)$/.exec(line);
    if (m) dl.append(h("dt", null, m[1]), (dd = h("dd", null, m[2])));
    else if (line.trim()) {
      if (!dd) dl.append(h("dt"), (dd = h("dd")));
      dd.textContent += (dd.textContent ? "\n" : "") + line;
    }
  }
  d.append(dl);
  d.addEventListener("toggle", () => {
    frontOpen = d.open;
    layout();
  });
  return d;
}

function renderInline(nodes: Inline[], parent: HTMLElement, blk: Block) {
  for (const n of nodes) {
    switch (n.t) {
      case "text":
        addText(parent, blk, n.a, n.b);
        break;
      case "code": {
        const el = h("code");
        addText(el, blk, n.a, n.b);
        parent.append(el);
        break;
      }
      case "em":
      case "strong": {
        const el = h(n.t);
        renderInline(n.kids, el, blk);
        parent.append(el);
        break;
      }
      case "link": {
        const el = h("a");
        el.title = n.href;
        if (!/^\s*(javascript|data|vbscript):/i.test(n.href)) el.href = n.href;
        renderInline(n.kids, el, blk);
        parent.append(el);
        break;
      }
      case "ann":
        parent.append(renderAnn(n.ann, blk));
        break;
    }
  }
}

function renderAnn(a: Ann, blk: Block): HTMLElement {
  let el: HTMLElement;
  if (a.t === "sub") {
    el = h("span", "cm cm-sub");
    const del = h("span", "cm-del");
    const ins = h("span", "cm-ins");
    renderInline(a.oldKids, del, blk);
    renderInline(a.newKids, ins, blk);
    el.append(del, ins);
  } else if (a.t === "com") {
    el = h("span", "cm cm-pin");
    el.contentEditable = "false";
  } else {
    el = a.t === "hl" ? h("mark", "cm cm-hl") : h("span", "cm cm-" + a.t);
    renderInline(a.kids, el, blk);
  }
  el.dataset.ann = String(a.id);
  return el;
}

function addText(parent: HTMLElement, blk: Block, a: number, b: number) {
  const { C, M } = blk;
  let s = a;
  for (let i = a + 1; i <= b; i++) {
    if (i === b || M[i] !== M[i - 1] + 1) {
      const t = document.createTextNode(C.slice(s, i));
      textMap.set(t, M[s]);
      parent.append(t);
      s = i;
    }
  }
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
  c.addEventListener("click", () => setActive(a.id, true));
  c.addEventListener("mouseenter", () => anchorOf(a.id)?.classList.add("hover"));
  c.addEventListener("mouseleave", () => anchorOf(a.id)?.classList.remove("hover"));
  return c;
}

const anchorOf = (id: number | string | undefined) => doc.querySelector<HTMLElement>(`[data-ann="${id}"]`);

function layout() {
  if (layoutEl.hidden) return;
  const base = margin.getBoundingClientRect().top;
  const items: { card: HTMLElement; top: number; h: number; y: number }[] = [];
  for (const card of margin.children as HTMLCollectionOf<HTMLElement>) {
    let top: number;
    if (composer && card === composer.el) top = composer.top;
    else {
      const anchor = anchorOf(card.dataset.ann);
      if (!anchor) continue;
      top = anchor.getBoundingClientRect().top - base;
    }
    items.push({ card, top, h: card.offsetHeight, y: 0 });
  }
  if (!items.length) return;
  items.sort((x, y) => x.top - y.top);
  const GAP = 8;
  const ai = items.findIndex(it => (composer ? it.card === composer.el : active != null && it.card.dataset.ann === String(active)));
  const pivot = Math.max(ai, 0);
  let y = ai < 0 ? -Infinity : items[ai].top;
  for (let i = pivot; i < items.length; i++) {
    items[i].y = Math.max(items[i].top, y);
    y = items[i].y + items[i].h + GAP;
  }
  y = items[pivot].y;
  for (let i = pivot - 1; i >= 0; i--) {
    items[i].y = Math.min(items[i].top, y - GAP - items[i].h);
    y = items[i].y;
  }
  for (const it of items) it.card.style.top = it.y + "px";
}

function refreshActive() {
  doc.querySelectorAll(".cm.active").forEach(el => el.classList.remove("active"));
  margin.querySelectorAll(".card.active:not(.composer)").forEach(el => el.classList.remove("active"));
  if (active == null) return;
  anchorOf(active)?.classList.add("active");
  margin.querySelector(`.card[data-ann="${active}"]`)?.classList.add("active");
}

function setActive(id: number | null, reveal = false) {
  if (id != null && composer) closeComposer();
  active = id;
  refreshActive();
  layout();
  if (reveal && id != null) {
    const el = anchorOf(id);
    const r = el?.getBoundingClientRect();
    if (el && r && (r.top < 70 || r.bottom > innerHeight - 20)) el.scrollIntoView({ block: "center", behavior: "smooth" });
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
  const blk = b1 && blockOfEl.get(b1);
  if (!blk?.M.length) return null;
  const bS = blk.M[0];
  const bE = blk.M[blk.M.length - 1] + 1;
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
      if (!val.trim()) return;
      const com = `{>>${val.trim()}<<}` + stamp();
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
  composer = { el: card, ta, initial, top: sel.rect.top - margin.getBoundingClientRect().top };
  if (!sel.range.collapsed) CSS.highlights?.set("pending", new Highlight(sel.range));
  ta.addEventListener("keydown", ev => {
    if (ev.key === "Enter" && !ev.isComposing) {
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
    const v = oneLine(ta.value).trim();
    if (!v || v === com.text) return close();
    apply(com.s, com.e, v, a.s);
  };
  text.hidden = true;
  text.after(ta);
  ta.addEventListener("click", e => e.stopPropagation());
  ta.addEventListener("keydown", ev => {
    if (ev.key === "Enter" && !ev.isComposing) {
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
    const v = oneLine(ta.value).trim();
    if (v) apply(a.e, a.e, `{>>${v}<<}` + stamp(), a.s);
  };
  const row = h("div", "actions");
  row.append(h("span", "grow"), btn("Cancel", "", close), btn("Reply", "primary", submit));
  box.append(ta, row);
  card.append(box);
  ta.addEventListener("click", e => e.stopPropagation());
  ta.addEventListener("keydown", ev => {
    if (ev.key === "Enter" && !ev.isComposing) {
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
  $("#fname").textContent = currentPath ?? "";
  $("#dirty").hidden = !dirty();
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
  const a = (e.target as Element).closest<HTMLElement>("[data-ann]");
  setActive(a ? Number(a.dataset.ann) : null);
});
margin.addEventListener("click", e => {
  if (e.target === margin) setActive(null);
});

selbar.addEventListener("mousedown", e => e.preventDefault());
selbar.addEventListener("click", e => {
  const act = (e.target as Element).closest<HTMLElement>("button")?.dataset.act;
  if (act === "comment") actComment();
  else if (act === "suggest") actSuggest();
  else if (act === "delete") actDelete();
});
document.addEventListener("selectionchange", updateSelbar);
addEventListener("scroll", () => !selbar.hidden && updateSelbar(), { passive: true });
addEventListener("resize", () => {
  layout();
  updateSelbar();
});

async function toggleFiles() {
  if (!filesPop.hidden) {
    filesPop.hidden = true;
    return;
  }
  await refreshFiles();
  filesPop.hidden = false;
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
  updateChrome();
  scheduleSave(800);
});

$("#btn-open").addEventListener("click", () => void toggleFiles());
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
await refreshFiles();
if (location.hash.length > 1) await openPath(decodeURIComponent(location.hash.slice(1)));
