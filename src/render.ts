import type { Nodes, Root, RootContent } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { frontmatterFromMarkdown } from "mdast-util-frontmatter";
import { gfmFootnoteFromMarkdown } from "mdast-util-gfm-footnote";
import { toString } from "mdast-util-to-string";
import { frontmatter } from "micromark-extension-frontmatter";
import { gfmFootnote } from "micromark-extension-gfm-footnote";
import { type Ann, type Span, contentRanges, scanCritic, syntaxRanges } from "./critic";

export function parseMarkdown(src: string): Root {
  return fromMarkdown(src, {
    extensions: [frontmatter(["yaml"]), gfmFootnote()],
    mdastExtensions: [frontmatterFromMarkdown(["yaml"]), gfmFootnoteFromMarkdown()],
  });
}

const start = (n: Nodes) => n.position?.start.offset ?? 0;
const end = (n: Nodes) => n.position?.end.offset ?? 0;

/** Ranges of the source where CriticMarkup is not interpreted: front matter and code. */
export function literalRanges(root: Root): Span[] {
  const out: Span[] = [];
  const walk = (n: Nodes) => {
    if (n.type === "yaml" || n.type === "code" || n.type === "inlineCode") out.push([start(n), end(n)]);
    else if ("children" in n) n.children.forEach(walk);
  };
  walk(root);
  return out;
}

/**
 * For each character of a node's displayed `value`, its offset in `src`.
 * The parser drops syntax (backslashes, `> ` prefixes, indentation), so characters are matched in order.
 */
export function alignText(src: string, from: number, to: number, value: string): number[] {
  const M: number[] = [];
  let p = from;
  for (let i = 0; i < value.length; i++) {
    let q = p;
    while (q < to && src[q] !== value[i]) q++;
    if (q < to) {
      M.push(q);
      p = q + 1;
    } else M.push(p);
  }
  return M;
}

export interface Rendered {
  anns: Ann[];
  /** Start offset in the source of every text node that shows source text verbatim. */
  textMap: WeakMap<Text, number>;
  /** Source range of each paragraph or heading element. */
  blocks: WeakMap<Element, Span>;
}

interface Ctx {
  src: string;
  textMap: WeakMap<Text, number>;
  blocks: WeakMap<Element, Span>;
  hidden: Span[];
  notes: Map<string, string>;
  frontOpen: { value: boolean; onToggle: () => void };
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string | null, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

export function renderDocument(
  src: string,
  container: HTMLElement,
  frontOpen: { value: boolean; onToggle: () => void },
): Rendered {
  const root = parseMarkdown(src);
  const anns = scanCritic(src, literalRanges(root));
  const ctx: Ctx = {
    src,
    textMap: new WeakMap(),
    blocks: new WeakMap(),
    hidden: anns.flatMap(syntaxRanges),
    notes: new Map(),
    frontOpen,
  };
  const collect = (n: Nodes) => {
    if (n.type === "footnoteDefinition") ctx.notes.set(n.identifier, toString(n));
    else if ("children" in n) n.children.forEach(collect);
  };
  collect(root);

  const frag = document.createDocumentFragment();
  for (const n of root.children) {
    const el = renderNode(n, ctx);
    if (el) frag.append(el);
  }
  overlayMarks(frag, anns, ctx.textMap);
  container.replaceChildren(frag);
  return { anns, textMap: ctx.textMap, blocks: ctx.blocks };
}

function appendMapped(parent: Node, value: string, n: Nodes, ctx: Ctx) {
  const M = alignText(ctx.src, start(n), end(n), value);
  let s = 0;
  for (let i = 1; i <= value.length; i++) {
    if (i === value.length || M[i] !== M[i - 1] + 1) {
      const t = document.createTextNode(value.slice(s, i));
      ctx.textMap.set(t, M[s]);
      parent.appendChild(t);
      s = i;
    }
  }
}

function renderChildren(parent: HTMLElement, n: Nodes, ctx: Ctx) {
  if (!("children" in n)) return parent;
  for (const c of n.children) {
    const el = renderNode(c, ctx);
    if (el) parent.append(el);
  }
  return parent;
}

const isHidden = (n: Nodes, ctx: Ctx) => ctx.hidden.some(([a, b]) => a <= start(n) && end(n) <= b);

function renderNode(n: RootContent, ctx: Ctx): Node | null {
  switch (n.type) {
    case "yaml":
      return renderFront(n.value, ctx);
    case "paragraph":
    case "heading": {
      const el = n.type === "heading" ? h(`h${n.depth}` as "h1") : h("p");
      el.dataset.block = "";
      ctx.blocks.set(el, [start(n), end(n)]);
      return renderChildren(el, n, ctx);
    }
    case "thematicBreak":
      return h("hr");
    case "blockquote":
      return renderChildren(h("blockquote"), n, ctx);
    case "list": {
      const el = n.ordered ? h("ol") : h("ul");
      if (n.ordered && n.start != null && n.start !== 1) el.setAttribute("start", String(n.start));
      if (!n.spread) el.classList.add("tight");
      return renderChildren(el, n, ctx);
    }
    case "listItem":
      return renderChildren(h("li"), n, ctx);
    case "code": {
      const pre = h("pre");
      pre.append(h("code", null, n.value));
      return pre;
    }
    case "footnoteDefinition": {
      const el = h("div", "fn-def");
      el.id = "fn-" + n.identifier;
      el.append(h("span", "fn-label", n.label ?? n.identifier));
      return renderChildren(el, n, ctx);
    }
    case "definition":
      return null;
    case "text":
      return mappedFragment(n.value, n, ctx);
    case "html":
      return mappedFragment(n.value, n, ctx);
    case "inlineCode": {
      const el = h("code");
      appendMapped(el, n.value, n, ctx);
      return el;
    }
    case "break":
      return h("br");
    default:
      break;
  }
  if (isHidden(n, ctx)) return null;
  switch (n.type) {
    case "emphasis":
      return renderChildren(h("em"), n, ctx);
    case "strong":
      return renderChildren(h("strong"), n, ctx);
    case "link": {
      const el = h("a");
      el.title = n.url;
      if (!/^\s*(javascript|data|vbscript):/i.test(n.url)) el.href = n.url;
      return renderChildren(el, n, ctx);
    }
    case "linkReference":
      return renderChildren(h("span", "link-ref"), n, ctx);
    case "image":
    case "imageReference":
      return h("span", "img", `[${n.alt ?? "image"}]`);
    case "footnoteReference": {
      const sup = h("sup", "fn-ref");
      const a = h("a", null, n.label ?? n.identifier);
      a.href = "#fn-" + n.identifier;
      a.title = ctx.notes.get(n.identifier) ?? "Missing footnote";
      a.contentEditable = "false";
      sup.append(a);
      return sup;
    }
    default:
      return null;
  }
}

function mappedFragment(value: string, n: Nodes, ctx: Ctx) {
  const frag = document.createDocumentFragment();
  appendMapped(frag, value, n, ctx);
  return frag;
}

function renderFront(text: string, ctx: Ctx) {
  const d = h("details", "front");
  d.contentEditable = "false";
  d.open = ctx.frontOpen.value;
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
    ctx.frontOpen.value = d.open;
    ctx.frontOpen.onToggle();
  });
  return d;
}

/**
 * Lays the CriticMarkup marks over the rendered text: their syntax is removed, their content
 * wrapped in `.cm` spans (possibly several per mark, when it crosses formatting), and standalone
 * comments become a pin.
 */
function overlayMarks(root: DocumentFragment, anns: Ann[], textMap: WeakMap<Text, number>) {
  if (!anns.length) return;
  const hidden = anns.flatMap(a => syntaxRanges(a).map(range => ({ range, a })));
  const shown = anns.flatMap(a => contentRanges(a).map(c => ({ ...c, a })));
  const cuts = [...new Set(anns.flatMap(a => [...syntaxRanges(a), ...contentRanges(a).map(c => c.range)].flat()))];

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (textMap.has(n as Text)) texts.push(n as Text);

  for (const text of texts) {
    const s = textMap.get(text)!;
    const pieces = [text];
    const inner = cuts.filter(c => c > s && c < s + text.data.length).sort((x, y) => y - x);
    for (const c of inner) {
      const rest = text.splitText(c - s);
      textMap.set(rest, c);
      pieces.splice(1, 0, rest);
    }
    for (const piece of pieces) {
      const ps = textMap.get(piece)!;
      const syntax = hidden.find(({ range: [a, b] }) => a <= ps && ps < b);
      if (syntax) {
        if (syntax.a.t === "com" && ps === syntax.a.s) {
          const pin = h("span", "cm cm-pin");
          pin.contentEditable = "false";
          pin.dataset.ann = String(syntax.a.id);
          piece.replaceWith(pin);
        } else piece.remove();
        continue;
      }
      const content = shown.find(({ range: [a, b] }) => a <= ps && ps < b);
      if (content) {
        const span = h("span", "cm " + content.cls);
        span.dataset.ann = String(content.a.id);
        piece.replaceWith(span);
        span.append(piece);
      }
    }
  }
}
