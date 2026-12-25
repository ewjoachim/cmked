export type Attrs = Record<string, string>;
export type AnnType = "ins" | "del" | "sub" | "hl" | "com";

export interface Comment {
  text: string;
  attrs: Attrs;
  /** Source offsets of the comment's text, between `{>>` and `<<}`. */
  s: number;
  e: number;
}

export interface Ann {
  t: AnnType;
  id: number;
  /** Content-relative bounds, used while rendering. */
  b: number;
  /** Source offsets: whole markup, inner text, and for substitutions each side. */
  s: number;
  e: number;
  inS: number;
  inE: number;
  oldS: number;
  oldE: number;
  newS: number;
  newE: number;
  text: string;
  oldText: string;
  newText: string;
  attrs: Attrs;
  comments: Comment[];
  kids: Inline[];
  oldKids: Inline[];
  newKids: Inline[];
}

export type Inline =
  | { t: "text"; a: number; b: number }
  | { t: "code"; a: number; b: number }
  | { t: "em" | "strong"; kids: Inline[] }
  | { t: "link"; href: string; kids: Inline[] }
  | { t: "ann"; ann: Ann };

export interface Block {
  type: "p" | "h" | "li" | "hr";
  level?: number;
  ordered?: boolean;
  quote?: number;
  segs?: [number, number][];
  /** Displayed text of the block, and for each of its characters the offset in the source. */
  C: string;
  M: number[];
  nodes: Inline[];
}

export interface Parsed {
  front: string | null;
  blocks: Block[];
  anns: Ann[];
}

const CRITIC: Record<string, [AnnType, string]> = {
  "{++": ["ins", "++}"],
  "{--": ["del", "--}"],
  "{~~": ["sub", "~~}"],
  "{==": ["hl", "==}"],
  "{>>": ["com", "<<}"],
};
const WORD = /[\p{L}\p{N}]/u;
const ATTR = /([A-Za-z][\w-]*)=(?:"([^"]*)"|([^\s"}]*))/g;
const ATTRS = /^\{[A-Za-z][\w-]*=(?:"[^"]*"|[^\s"}]*)(?:\s+[A-Za-z][\w-]*=(?:"[^"]*"|[^\s"}]*))*\s*\}/;
const RE = {
  blank: /^\s*$/,
  hr: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
  h: /^ {0,3}(#{1,6})(?:[ \t]+|$)/,
  quote: /^ {0,3}> ?/,
  li: /^ {0,3}([-*+]|\d{1,9}[.)])[ \t]+/,
};
const startsBlock = (t: string) => RE.hr.test(t) || RE.h.test(t) || RE.quote.test(t) || RE.li.test(t);

interface Line {
  s: number;
  e: number;
  t: string;
}

export function parseDocument(src: string): Parsed {
  const out: Parsed = { front: null, blocks: [], anns: [] };
  let from = 0;
  const fm = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(src);
  if (fm) {
    out.front = fm[1] ?? "";
    from = fm[0].length;
  }
  out.blocks = parseBlocks(splitLines(src, from));
  for (const blk of out.blocks) {
    if (!blk.segs) continue;
    buildContent(src, blk);
    blk.nodes = new InlineParser(blk, out.anns).parse(0, blk.C.length, false);
  }
  return out;
}

function splitLines(src: string, from: number): Line[] {
  const lines: Line[] = [];
  let i = from;
  for (;;) {
    let j = src.indexOf("\n", i);
    const last = j < 0;
    if (last) j = src.length;
    const e = j > i && src[j - 1] === "\r" ? j - 1 : j;
    lines.push({ s: i, e, t: src.slice(i, e) });
    if (last) return lines;
    i = j + 1;
  }
}

function block(type: Block["type"], extra: Partial<Block> = {}): Block {
  return { type, C: "", M: [], nodes: [], ...extra };
}

function parseBlocks(lines: Line[]): Block[] {
  const blocks: Block[] = [];
  let k = 0;
  let quoteGroup = 0;
  const cont = (t: string) => !RE.blank.test(t) && !startsBlock(t);
  while (k < lines.length) {
    const l = lines[k];
    let m: RegExpExecArray | null;
    if (RE.blank.test(l.t)) {
      k++;
      continue;
    }
    if (RE.hr.test(l.t)) {
      blocks.push(block("hr"));
      k++;
      continue;
    }
    if ((m = RE.h.exec(l.t))) {
      const s = l.s + m[0].length;
      blocks.push(s >= l.e ? block("hr") : block("h", { level: m[1].length, segs: [[s, l.e]] }));
      k++;
      continue;
    }
    if (RE.quote.test(l.t)) {
      const quote = ++quoteGroup;
      let segs: [number, number][] = [];
      while (k < lines.length) {
        const ln = lines[k];
        const q = RE.quote.exec(ln.t);
        if (!q) {
          if (!segs.length || !cont(ln.t)) break;
          segs.push([ln.s, ln.e]);
          k++;
          continue;
        }
        if (RE.blank.test(ln.t.slice(q[0].length))) {
          if (segs.length) blocks.push(block("p", { quote, segs }));
          segs = [];
        } else segs.push([ln.s + q[0].length, ln.e]);
        k++;
      }
      if (segs.length) blocks.push(block("p", { quote, segs }));
      continue;
    }
    if ((m = RE.li.exec(l.t))) {
      const segs: [number, number][] = [[l.s + m[0].length, l.e]];
      k++;
      while (k < lines.length && cont(lines[k].t)) {
        const indent = /^[ \t]*/.exec(lines[k].t)![0].length;
        segs.push([lines[k].s + indent, lines[k].e]);
        k++;
      }
      blocks.push(block("li", { ordered: /\d/.test(m[1]), segs }));
      continue;
    }
    const s = l.s;
    let e = l.e;
    k++;
    while (k < lines.length && cont(lines[k].t)) {
      e = lines[k].e;
      k++;
    }
    blocks.push(block("p", { segs: [[s, e]] }));
  }
  return blocks;
}

function buildContent(src: string, blk: Block) {
  const segs = blk.segs!;
  let C = "";
  const M: number[] = [];
  segs.forEach(([a, b], i) => {
    if (i) {
      C += "\n";
      M.push(segs[i - 1][1]);
    }
    C += src.slice(a, b);
    for (let x = a; x < b; x++) M.push(x);
  });
  blk.C = C;
  blk.M = M;
}

function runLen(C: string, j: number, ch: string, b: number) {
  let n = 0;
  while (j + n < b && C[j + n] === ch) n++;
  return n;
}

function skipCritic(C: string, j: number, b: number) {
  const def = CRITIC[C.substr(j, 3)];
  if (!def) return -1;
  const close = C.indexOf(def[1], j + 3);
  return close >= 0 && close + 3 <= b ? close + 3 : -1;
}

function findClose(C: string, from: number, b: number, ch: string, n: number) {
  for (let j = from; j < b; j++) {
    const c = C[j];
    if (c === "\\") {
      j++;
      continue;
    }
    if (c === "{") {
      const k = skipCritic(C, j, b);
      if (k > 0) {
        j = k - 1;
        continue;
      }
    }
    if (c === "`") {
      const k = C.indexOf("`", j + 1);
      if (k > 0 && k < b) {
        j = k;
        continue;
      }
    }
    if (c !== ch) continue;
    const r = runLen(C, j, ch, b);
    if (r === n && j > from && !/\s/.test(C[j - 1]) && !(ch === "_" && WORD.test(C[j + r] ?? ""))) return j;
    j += r - 1;
  }
  return -1;
}

function parseAttrs(C: string, i: number, b: number): { attrs: Attrs; end: number } | null {
  const m = ATTRS.exec(C.slice(i, Math.min(b, i + 400)));
  if (!m) return null;
  const attrs: Attrs = {};
  for (const [, k, quoted, bare] of m[0].matchAll(ATTR)) attrs[k] = quoted ?? bare;
  return { attrs, end: i + m[0].length };
}

class InlineParser {
  private blk: Block;
  private anns: Ann[];

  constructor(blk: Block, anns: Ann[]) {
    this.blk = blk;
    this.anns = anns;
  }

  private S(ci: number) {
    const { M } = this.blk;
    return ci < M.length ? M[ci] : M[M.length - 1] + 1;
  }

  private E(ci: number) {
    const { M } = this.blk;
    return ci > 0 ? M[ci - 1] + 1 : M[0];
  }

  parse(a: number, b: number, inCritic: boolean): Inline[] {
    const { C } = this.blk;
    const nodes: Inline[] = [];
    let ts = a;
    let i = a;
    const flush = (end: number) => {
      if (end > ts) nodes.push({ t: "text", a: ts, b: end });
    };
    while (i < b) {
      const ch = C[i];
      if (ch === "\\" && i + 1 < b && /[!-/:-@[-`{-~]/.test(C[i + 1])) {
        flush(i);
        nodes.push({ t: "text", a: i + 1, b: i + 2 });
        i += 2;
        ts = i;
        continue;
      }
      if (ch === "{" && !inCritic) {
        const ann = this.critic(i, b);
        if (ann) {
          flush(i);
          nodes.push({ t: "ann", ann });
          i = ann.b;
          ts = i;
          continue;
        }
      }
      if (ch === "`") {
        const j = C.indexOf("`", i + 1);
        if (j > 0 && j < b) {
          flush(i);
          nodes.push({ t: "code", a: i + 1, b: j });
          i = j + 1;
          ts = i;
          continue;
        }
      }
      if (ch === "*" || ch === "_") {
        const r = runLen(C, i, ch, b);
        if (r <= 3 && i + r < b && !/\s/.test(C[i + r]) && !(ch === "_" && i > 0 && WORD.test(C[i - 1]))) {
          const j = findClose(C, i + r, b, ch, r);
          if (j > 0) {
            flush(i);
            const kids = this.parse(i + r, j, inCritic);
            nodes.push(
              r === 1 ? { t: "em", kids } : r === 2 ? { t: "strong", kids } : { t: "strong", kids: [{ t: "em", kids }] },
            );
            i = j + r;
            ts = i;
            continue;
          }
        }
        i += r;
        continue;
      }
      if (ch === "[") {
        const close = C.indexOf("]", i + 1);
        if (close > 0 && close + 1 < b && C[close + 1] === "(") {
          const p = C.indexOf(")", close + 2);
          if (p > 0 && p < b) {
            flush(i);
            const href = C.slice(close + 2, p).trim().split(/\s+/)[0];
            nodes.push({ t: "link", href, kids: this.parse(i + 1, close, inCritic) });
            i = p + 1;
            ts = i;
            continue;
          }
        }
      }
      i++;
    }
    flush(b);
    return nodes;
  }

  private critic(i: number, b: number): Ann | null {
    const { C } = this.blk;
    const def = CRITIC[C.substr(i, 3)];
    if (!def) return null;
    const [t, closeTok] = def;
    const close = C.indexOf(closeTok, i + 3);
    if (close < 0 || close + 3 > b) return null;
    let arrow = close;
    if (t === "sub") {
      arrow = C.indexOf("~>", i + 3);
      if (arrow < 0 || arrow > close) return null;
    }
    let end = close + 3;
    let attrs: Attrs = {};
    const comments: Comment[] = [];
    const own = parseAttrs(C, end, b);
    if (own) end = own.end;
    if (t === "com") comments.push({ text: C.slice(i + 3, close), attrs: own?.attrs ?? {}, s: this.S(i + 3), e: this.E(close) });
    else if (own) attrs = own.attrs;
    while (C.startsWith("{>>", end)) {
      const c2 = C.indexOf("<<}", end + 3);
      if (c2 < 0 || c2 + 3 > b) break;
      const com: Comment = { text: C.slice(end + 3, c2), attrs: {}, s: this.S(end + 3), e: this.E(c2) };
      end = c2 + 3;
      const more = parseAttrs(C, end, b);
      if (more) {
        com.attrs = more.attrs;
        end = more.end;
      }
      comments.push(com);
    }
    const ann: Ann = {
      t,
      id: -1,
      b: end,
      s: this.S(i),
      e: this.E(end),
      inS: this.S(i + 3),
      inE: this.E(close),
      oldS: this.S(i + 3),
      oldE: this.E(arrow),
      newS: this.S(arrow + 2),
      newE: this.E(close),
      text: C.slice(i + 3, close),
      oldText: C.slice(i + 3, arrow),
      newText: t === "sub" ? C.slice(arrow + 2, close) : "",
      attrs,
      comments,
      kids: [],
      oldKids: [],
      newKids: [],
    };
    if (t === "sub") {
      ann.oldKids = this.parse(i + 3, arrow, true);
      ann.newKids = this.parse(arrow + 2, close, true);
    } else if (t !== "com") ann.kids = this.parse(i + 3, close, true);
    ann.id = this.anns.length;
    this.anns.push(ann);
    return ann;
  }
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
