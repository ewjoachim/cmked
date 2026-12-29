import { $, doc, selbar } from "./dom";
import { type Selected, loaded, st } from "./state.svelte";

/* ---------- selection → source positions ---------- */

export function mappedText(root: Node, last: boolean): Text | null {
  if (root.nodeType === Node.TEXT_NODE) return st.textMap.has(root as Text) ? (root as Text) : null;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: n => (st.textMap.has(n as Text) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
  });
  if (!last) return w.nextNode() as Text | null;
  let t: Text | null = null;
  let n: Node | null;
  while ((n = w.nextNode())) t = n as Text;
  return t;
}

export function pointToSource(node: Node, off: number, preferEnd: boolean): number | null {
  if (node.nodeType === Node.TEXT_NODE) {
    const base = st.textMap.get(node as Text);
    return base === undefined ? null : base + off;
  }
  const kids = node.childNodes;
  const back = () => {
    for (let i = off - 1; i >= 0; i--) {
      const t = mappedText(kids[i], true);
      if (t) return st.textMap.get(t)! + t.data.length;
    }
    return null;
  };
  const fwd = () => {
    for (let i = off; i < kids.length; i++) {
      const t = mappedText(kids[i], false);
      if (t) return st.textMap.get(t)!;
    }
    return null;
  };
  return preferEnd ? (back() ?? fwd()) : (fwd() ?? back());
}

export const blockEl = (node: Node) => (node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as Element))?.closest("[data-block]") ?? null;

export function snap(pos: number) {
  for (const a of st.anns) {
    if (!(a.s < pos && pos < a.e)) continue;
    if (pos === a.inS) return a.s;
    if (pos >= a.inE) return a.e;
  }
  return pos;
}

export function getSelected(): Selected | { error: string } | null {
  const sel = getSelection();
  if (!sel?.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!doc.contains(r.startContainer)) return null;
  const b1 = blockEl(r.startContainer);
  const bounds = b1 && st.blocks.get(b1);
  if (!bounds) return null;
  const [bS, bE] = bounds;
  let s = pointToSource(r.startContainer, r.startOffset, false);
  let e = r.collapsed ? s : pointToSource(r.endContainer, r.endOffset, true);
  if (s == null || e == null) return null;
  if (!r.collapsed && blockEl(r.endContainer) !== b1) {
    if (e > bE && /^[\s>*+\-\d.)#]*$/.test(st.source.slice(bE, e))) e = bE;
    else return { error: "Select text within a single paragraph." };
  }
  if (s > e) [s, e] = [e, s];
  s = Math.max(s, bS);
  e = Math.min(e, bE);
  if (s < e) {
    while (s < e && /\s/.test(st.source[s])) s++;
    while (e > s && /\s/.test(st.source[e - 1])) e--;
    if (s === e) return null;
    s = snap(s);
    e = snap(e);
  } else e = s = snap(s);
  const lo = s;
  const hi = e;
  if (st.anns.some(a => (lo < hi ? a.s < hi && lo < a.e : a.s < lo && lo < a.e))) {
    return { error: "That overlaps an existing suggestion or comment." };
  }
  let rect = r.getBoundingClientRect();
  if (!rect.height) {
    const host = r.startContainer.nodeType === Node.TEXT_NODE ? r.startContainer.parentElement! : (r.startContainer as Element);
    rect = host.getBoundingClientRect();
  }
  return { s, e, rect, range: r.cloneRange() };
}


/* ---------- selection toolbar ---------- */

export function hideSelbar() {
  selbar.hidden = true;
}

export function updateSelbar() {
  const sel = getSelection();
  if (st.composer || st.sourceMode || !loaded() || !sel?.rangeCount || sel.isCollapsed || !doc.contains(sel.anchorNode)) return hideSelbar();
  const r = sel.getRangeAt(0).getBoundingClientRect();
  if (!r.width && !r.height) return hideSelbar();
  selbar.hidden = false;
  const w = selbar.offsetWidth;
  const hh = selbar.offsetHeight;
  selbar.style.top = (r.top - hh - 8 < 56 ? r.bottom + 8 : r.top - hh - 8) + "px";
  selbar.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
}
