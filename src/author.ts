import type { Nodes, Parent } from "mdast";
import { type Ann, type Span, contentRanges, isSuggestion, scanCritic, syntaxRanges } from "./critic";
import { $, docPane, margin } from "./dom";
import { literalRanges, parseMarkdown } from "./render";
import { cardFor } from "./cards";
import { redo, undo } from "./editing";
import { changed } from "./save";
import { dirty, st } from "./state.svelte";
import { layout, refreshActive, setActive } from "./sync";

export const authorBox = $("#author");
export const authorHl = $("#author-hl");
export const authorTa = $<HTMLTextAreaElement>("#author-ta");

interface Mark {
  s: number;
  e: number;
  cls: string;
  ann?: number;
}

/** Colour-only Markdown highlighting: delimiters muted, headings and code tinted. */
function markdownMarks(src: string): Mark[] {
  const marks: Mark[] = [];
  const add = (s: number | undefined, e: number | undefined, cls: string) => s != null && e != null && e > s && marks.push({ s, e, cls });
  const visit = (n: Nodes) => {
    const s = n.position?.start.offset;
    const e = n.position?.end.offset;
    const kids = "children" in n ? (n as Parent).children : [];
    switch (n.type) {
      case "yaml":
      case "html":
        add(s, e, "md-meta");
        break;
      case "code":
      case "inlineCode":
        add(s, e, "md-code");
        break;
      case "heading":
        add(s, e, "md-h");
        add(s, kids[0]?.position?.start.offset ?? e, "md-mark");
        break;
      case "listItem":
      case "footnoteDefinition":
        add(s, kids[0]?.position?.start.offset ?? e, "md-mark");
        break;
      case "thematicBreak":
      case "footnoteReference":
        add(s, e, "md-mark");
        break;
      case "emphasis":
      case "strong":
      case "link":
      case "linkReference": {
        let at = s;
        for (const k of kids) {
          add(at, k.position?.start.offset, "md-mark");
          at = k.position?.end.offset;
        }
        add(at, e, "md-mark");
        break;
      }
    }
    for (const k of kids) visit(k as Nodes);
  };
  visit(parseMarkdown(src));
  return marks;
}

function criticMarks(anns: Ann[]): Mark[] {
  const marks: Mark[] = [];
  for (const a of anns) {
    marks.push({ s: a.s, e: a.e, cls: isSuggestion(a) ? "a-syn k-sugg" : "a-syn k-note", ann: a.id });
    for (const [s, e] of syntaxRanges(a)) marks.push({ s, e, cls: "a-syn", ann: a.id });
    for (const { range, cls } of contentRanges(a)) marks.push({ s: range[0], e: range[1], cls: cls.replace("cm-", "a-"), ann: a.id });
    for (const c of a.comments) marks.push({ s: c.s, e: c.e, cls: "a-com", ann: a.id });
  }
  return marks;
}

/** Splits `src` into runs that share the same set of marks and builds the coloured copy. */
function highlight(src: string, anns: Ann[]): DocumentFragment {
  const marks = [...markdownMarks(src), ...criticMarks(anns)];
  const cuts = [...new Set([0, src.length, ...marks.flatMap(m => [m.s, m.e])])].filter(x => x >= 0 && x <= src.length).sort((x, y) => x - y);
  const starts = [...marks].sort((x, y) => x.s - y.s);
  const frag = document.createDocumentFragment();
  let open: Mark[] = [];
  let next = 0;
  for (let i = 0; i < cuts.length - 1; i++) {
    const [s, e] = [cuts[i], cuts[i + 1]];
    open = open.filter(m => m.e > s);
    while (next < starts.length && starts[next].s <= s) {
      if (starts[next].e > s) open.push(starts[next]);
      next++;
    }
    const text = src.slice(s, e);
    if (!open.length) {
      frag.append(text);
      continue;
    }
    const critic = open.filter(m => m.ann != null);
    const used = critic.length ? critic : open;
    const span = document.createElement("span");
    span.className = [...new Set(used.map(m => m.cls))].join(" ");
    if (critic.length) span.dataset.ann = String(critic[0].ann);
    span.textContent = text;
    frag.append(span);
  }
  frag.append("\n");
  return frag;
}

export function renderAuthor() {
  if (authorTa.value !== st.source) {
    const [a, b] = [authorTa.selectionStart, authorTa.selectionEnd];
    authorTa.value = st.source;
    authorTa.setSelectionRange(Math.min(a, st.source.length), Math.min(b, st.source.length));
  }
  let excluded: Span[] = [];
  try {
    excluded = literalRanges(parseMarkdown(st.source));
  } catch {}
  st.anns = scanCritic(st.source, excluded);
  if (st.active != null && st.active >= st.anns.length) st.active = null;
  typed = st.source;
  authorHl.replaceChildren(highlight(st.source, st.anns));
  margin.replaceChildren(...st.anns.map(cardFor));
  refreshActive();
  markCaret();
  layout();
  if (dirty()) changed();
}

let caretSelected: number | null = null;

/** Brings the mark under the text cursor back to full colour and selects its card. */
function markCaret() {
  authorHl.querySelectorAll(".caret").forEach(el => el.classList.remove("caret"));
  if (document.activeElement !== authorTa) return;
  const pos = authorTa.selectionStart;
  const a = st.anns.find(x => x.s <= pos && pos <= x.e);
  if (!a) {
    if (caretSelected != null && st.active === caretSelected) setActive(null);
    caretSelected = null;
    return;
  }
  const pieces = authorHl.querySelectorAll<HTMLElement>(`[data-ann="${a.id}"]`);
  pieces.forEach(el => el.classList.add("caret"));
  if (st.active !== a.id) {
    caretSelected = a.id;
    setActive(a.id, { el: pieces[0], pane: docPane });
  }
}

let typed = st.source;
let grouping: ReturnType<typeof setTimeout> | undefined;
let frame = 0;

authorTa.addEventListener("input", () => {
  if (grouping === undefined) {
    st.undoStack.push(typed);
    st.redoStack = [];
  }
  clearTimeout(grouping);
  grouping = setTimeout(() => (grouping = undefined), 1000);
  st.source = typed = authorTa.value;
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(renderAuthor);
});

authorTa.addEventListener("keydown", e => {
  if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y")) {
    e.preventDefault();
    clearTimeout(grouping);
    grouping = undefined;
    if (e.key.toLowerCase() === "y" || e.shiftKey) redo();
    else undo();
  }
});

for (const ev of ["keyup", "mouseup", "focus", "blur", "select"]) authorTa.addEventListener(ev, markCaret);

/** Called when Author mode opens, so typing groups against the current text. */
export function resetTyping() {
  typed = st.source;
  clearTimeout(grouping);
  grouping = undefined;
}
