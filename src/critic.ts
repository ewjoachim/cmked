export type Attrs = Record<string, string>;
export type AnnType = "ins" | "del" | "sub" | "hl" | "com";
export type Span = [number, number];

export interface Comment {
  text: string;
  attrs: Attrs;
  /** Source offsets of the comment's text, between `{>>` and `<<}`. */
  s: number;
  e: number;
}

/** One CriticMarkup mark, with any attribute block and comment thread right after it. All offsets index the source. */
export interface Ann {
  t: AnnType;
  id: number;
  s: number;
  e: number;
  inS: number;
  inE: number;
  /** For substitutions, the two sides of `~>`. */
  oldS: number;
  oldE: number;
  newS: number;
  newE: number;
  text: string;
  oldText: string;
  newText: string;
  attrs: Attrs;
  comments: Comment[];
}

const OPEN: Record<string, [AnnType, string]> = {
  "{++": ["ins", "++}"],
  "{--": ["del", "--}"],
  "{~~": ["sub", "~~}"],
  "{==": ["hl", "==}"],
  "{>>": ["com", "<<}"],
};
const ATTR = /([A-Za-z][\w-]*)=(?:"([^"]*)"|([^\s"}]*))/g;
const ATTRS = /\{[A-Za-z][\w-]*=(?:"[^"]*"|[^\s"}]*)(?:\s+[A-Za-z][\w-]*=(?:"[^"]*"|[^\s"}]*))*\s*\}/y;

function parseAttrs(src: string, i: number): { attrs: Attrs; end: number } | null {
  ATTRS.lastIndex = i;
  const m = ATTRS.exec(src);
  if (!m) return null;
  const attrs: Attrs = {};
  for (const [, k, quoted, bare] of m[0].matchAll(ATTR)) attrs[k] = quoted ?? bare;
  return { attrs, end: i + m[0].length };
}

const inside = (pos: number, ranges: Span[]) => ranges.some(([a, b]) => a <= pos && pos < b);

/** Finds CriticMarkup marks in `src`, skipping any that start inside `excluded` ranges (code, front matter). */
export function scanCritic(src: string, excluded: Span[] = []): Ann[] {
  const anns: Ann[] = [];
  let i = src.indexOf("{");
  while (i >= 0) {
    const ann = inside(i, excluded) ? null : markAt(src, i);
    if (ann) {
      ann.id = anns.length;
      anns.push(ann);
      i = src.indexOf("{", ann.e);
    } else i = src.indexOf("{", i + 1);
  }
  return anns;
}

function markAt(src: string, i: number): Ann | null {
  const def = OPEN[src.substr(i, 3)];
  if (!def) return null;
  const [t, closeTok] = def;
  const close = src.indexOf(closeTok, i + 3);
  if (close < 0) return null;
  let arrow = close;
  if (t === "sub") {
    arrow = src.indexOf("~>", i + 3);
    if (arrow < 0 || arrow > close) return null;
  }
  let end = close + 3;
  let attrs: Attrs = {};
  const comments: Comment[] = [];
  const own = parseAttrs(src, end);
  if (own) end = own.end;
  if (t === "com") comments.push({ text: src.slice(i + 3, close), attrs: own?.attrs ?? {}, s: i + 3, e: close });
  else if (own) attrs = own.attrs;
  while (src.startsWith("{>>", end)) {
    const c2 = src.indexOf("<<}", end + 3);
    if (c2 < 0) break;
    const com: Comment = { text: src.slice(end + 3, c2), attrs: {}, s: end + 3, e: c2 };
    end = c2 + 3;
    const more = parseAttrs(src, end);
    if (more) {
      com.attrs = more.attrs;
      end = more.end;
    }
    comments.push(com);
  }
  return {
    t,
    id: -1,
    s: i,
    e: end,
    inS: i + 3,
    inE: close,
    oldS: i + 3,
    oldE: arrow,
    newS: arrow + 2,
    newE: close,
    text: src.slice(i + 3, close),
    oldText: src.slice(i + 3, arrow),
    newText: t === "sub" ? src.slice(arrow + 2, close) : "",
    attrs,
    comments,
  };
}

/** Parts of a mark that are syntax, to hide when displaying it. */
export function syntaxRanges(a: Ann): Span[] {
  if (a.t === "com") return [[a.s, a.e]];
  if (a.t === "sub") return [[a.s, a.oldS], [a.oldE, a.newS], [a.newE, a.e]];
  return [[a.s, a.inS], [a.inE, a.e]];
}

/** Parts of a mark that are displayed, with the class to show them with. */
export function contentRanges(a: Ann): { range: Span; cls: string }[] {
  if (a.t === "com") return [];
  if (a.t === "sub") return [{ range: [a.oldS, a.oldE], cls: "cm-del" }, { range: [a.newS, a.newE], cls: "cm-ins" }];
  return [{ range: [a.inS, a.inE], cls: "cm-" + a.t }];
}

const BLOCK_START = /^(?:[#>*+=_<-]|\d{1,9}[.)]|`{3}|~{3})/;

/**
 * Comment text as typed → as stored inside `{>>…<<}`. A comment sits inside a paragraph, so blank
 * lines are dropped and lines that would start a block (list, heading, quote…) get a backslash.
 */
export function commentToSource(text: string): string {
  return text
    .replace(/\r/g, "")
    .split("\n")
    .map(l => l.trim())
    .filter(Boolean)
    .map((l, i) => (i > 0 && BLOCK_START.test(l) ? "\\" + l : l))
    .join("\n");
}

export function commentFromSource(text: string): string {
  return text
    .split("\n")
    .map((l, i) => (i > 0 && l.startsWith("\\") && BLOCK_START.test(l.slice(1)) ? l.slice(1) : l))
    .join("\n");
}

export const isSuggestion = (a: Ann) => a.t === "ins" || a.t === "del" || a.t === "sub";

export function attrString(author: string, now = Date.now()): string {
  const parts: string[] = [];
  const name = author.replace(/["}\n]/g, "").trim();
  if (name) parts.push("author=" + (/[\s=]/.test(name) ? `"${name}"` : name));
  parts.push("time=" + Math.floor(now / 1000));
  return "{" + parts.join(" ") + "}";
}

const isWordy = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}'’_-]/u.test(c);

/** Markup turning `old` into `neu`, trimmed to the words that changed. `at` is where the markup starts. */
export function diffMarkup(old: string, neu: string, attrs: string): { text: string; at: number } | null {
  if (old === neu) return null;
  const max = Math.min(old.length, neu.length);
  let p = 0;
  while (p < max && old[p] === neu[p]) p++;
  while (p > 0 && isWordy(old[p - 1]) && (isWordy(old[p]) || isWordy(neu[p]))) p--;
  let q = 0;
  while (q < max - p && old[old.length - 1 - q] === neu[neu.length - 1 - q]) q++;
  while (q > 0 && isWordy(old[old.length - q]) && (isWordy(old[old.length - q - 1]) || isWordy(neu[neu.length - q - 1]))) q--;
  const o = old.slice(p, old.length - q);
  const n = neu.slice(p, neu.length - q);
  const mark = !o ? `{++${n}++}` : !n ? `{--${o}--}` : `{~~${o}~>${n}~~}`;
  return { text: old.slice(0, p) + mark + attrs + old.slice(old.length - q), at: p };
}

export function applyResolution(src: string, a: Ann, accept: boolean): string {
  let rep: string;
  if (a.t === "ins") rep = accept ? src.slice(a.inS, a.inE) : "";
  else if (a.t === "del") rep = accept ? "" : src.slice(a.inS, a.inE);
  else if (a.t === "sub") rep = accept ? src.slice(a.newS, a.newE) : src.slice(a.oldS, a.oldE);
  else if (a.t === "hl") rep = src.slice(a.inS, a.inE);
  else rep = "";
  let s = a.s;
  let e = a.e;
  if (rep === "") {
    const before = src[s - 1];
    const after = src[e];
    if (before === " " && (after === undefined || /[\s.,;:!?…)\]»”’]/.test(after))) s--;
    else if ((before === undefined || before === "\n") && after === " ") e++;
  }
  return src.slice(0, s) + rep + src.slice(e);
}
