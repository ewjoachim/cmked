import { closeComposer } from "./composer";
import { doc, docPane, h, layoutEl, margin, marginPane, selbar } from "./dom";
import { updateSelbar } from "./selection";
import { st } from "./state.svelte";
import { authorHl } from "./author";

/** The element marks live in: the rendered document, or Author mode's coloured copy of the source. */
const surface = () => (st.sourceMode ? authorHl : doc);
export const anchorOf = (id: number | string | undefined) => surface().querySelector<HTMLElement>(`[data-ann="${id}"]`);
export const piecesOf = (id: number) => surface().querySelectorAll<HTMLElement>(`[data-ann="${id}"]`);

export const contentY = (pane: HTMLElement, el: Element) => el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;

/** Pairs of (doc y, margin y) in pane-content pixels; scrolling interpolates between them to keep both panes aligned at the reading line. */
export let marks: [number, number][] = [[0, 0]];
export const cardY = new Map<HTMLElement, number>();
export const expected = new Map<HTMLElement, number>();
export const readingLine = () => st.alignY ?? docPane.clientHeight * 0.4;

/**
 * The margin's lead over the text (margin y − doc y) never decreases. It is interpolated with a monotone
 * cubic (Fritsch–Carlson), so the margin speeds up smoothly and never scrolls slower than the text.
 */
export let slopes: number[] = [0];

export function computeSlopes() {
  const n = marks.length;
  const lead = marks.map(([x, y]) => y - x);
  const d = marks.slice(1).map((m, i) => (lead[i + 1] - lead[i]) / (m[0] - marks[i][0]));
  slopes = marks.map((_, i) => (i === 0 ? (d[0] ?? 0) : i === n - 1 ? d[n - 2] : d[i - 1] && d[i] ? 2 / (1 / d[i - 1] + 1 / d[i]) : 0));
}

export function curve(i: number, x: number) {
  const [x0, y0] = marks[i], [x1, y1] = marks[i + 1];
  const l0 = y0 - x0, l1 = y1 - x1;
  const h = x1 - x0, t = (x - x0) / h, t2 = t * t, t3 = t2 * t;
  return x + (2 * t3 - 3 * t2 + 1) * l0 + (t3 - 2 * t2 + t) * h * slopes[i] + (3 * t2 - 2 * t3) * l1 + (t3 - t2) * h * slopes[i + 1];
}

/** Doc y → margin y (from = 0) or margin y → doc y (from = 1). */
export function mapY(y: number, from: 0 | 1) {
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

export function setScroll(pane: HTMLElement, top: number) {
  const max = pane.scrollHeight - pane.clientHeight;
  top = Math.min(max, Math.max(0, top));
  if (Math.abs(pane.scrollTop - top) >= 1) pane.scrollTop = top;
  expected.set(pane, pane.scrollTop);
}

const narrow = matchMedia("(max-width: 760px)");

export function syncFrom(src: HTMLElement) {
  if (narrow.matches) return;
  const line = readingLine();
  const fromDoc = src === docPane;
  setScroll(fromDoc ? marginPane : docPane, mapY(src.scrollTop + line, fromDoc ? 0 : 1) - line);
}

export const lastTop = new Map<HTMLElement, number>();

export function onPaneScroll(pane: HTMLElement) {
  const e = expected.get(pane);
  expected.delete(pane);
  const moved = Math.abs(pane.scrollTop - (lastTop.get(pane) ?? pane.scrollTop));
  lastTop.set(pane, pane.scrollTop);
  if (e === undefined || Math.abs(pane.scrollTop - e) >= 1) {
    if (st.alignY != null) {
      const home = docPane.clientHeight * 0.4;
      st.alignY = home + (st.alignY - home) * Math.exp(-moved / 100);
      if (Math.abs(st.alignY - home) < 1) st.alignY = null;
    }
    syncFrom(pane);
  }
  if (!selbar.hidden) updateSelbar();
}

export function layout() {
  if (layoutEl.hidden) return;
  const origin = contentY(marginPane, margin);
  const items: { card: HTMLElement; t: number; key: boolean; y: number }[] = [];
  for (const card of margin.children as HTMLCollectionOf<HTMLElement>) {
    const isComposer = !!st.composer && card === st.composer.el;
    let t: number;
    if (isComposer) t = st.composer!.top;
    else {
      const anchor = anchorOf(card.dataset.ann);
      if (!anchor) continue;
      t = contentY(docPane, anchor);
    }
    items.push({ card, t, key: isComposer || (st.active != null && card.dataset.ann === String(st.active)), y: 0 });
  }
  items.sort((x, y) => x.t - y.t || Number(!!st.composer && y.card === st.composer.el) - Number(!!st.composer && x.card === st.composer.el));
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

export function refreshActive() {
  surface().querySelectorAll("[data-ann].active").forEach(el => el.classList.remove("active"));
  margin.querySelectorAll(".card.active:not(.composer)").forEach(el => el.classList.remove("active"));
  if (st.active == null) return;
  piecesOf(st.active).forEach(el => el.classList.add("active"));
  margin.querySelector(`.card[data-ann="${st.active}"]`)?.classList.add("active");
}

/** `from` is the element the user clicked: it stays put and the other pane scrolls to meet it. */
export function setActive(id: number | null, from?: { el: Element; pane: HTMLElement }) {
  if (id != null && st.composer) closeComposer();
  st.active = id;
  if (from) st.alignY = from.el.getBoundingClientRect().top - from.pane.getBoundingClientRect().top;
  refreshActive();
  layout();
  const card = id != null ? margin.querySelector<HTMLElement>(`.card[data-ann="${id}"]`) : null;
  if (from?.pane === marginPane && card && st.alignY != null) {
    setScroll(marginPane, (cardY.get(card) ?? 0) - st.alignY);
    syncFrom(marginPane);
  }
}

/** Selects the next (1) or previous (-1) card in document order and scrolls its text to the reading line. */
export function step(dir: 1 | -1) {
  const n = st.anns.length;
  if (!n) return;
  let i: number;
  if (st.active != null) i = (st.active + dir + n) % n;
  else {
    const line = docPane.scrollTop + docPane.clientHeight * 0.4;
    const ys = st.anns.map(a => {
      const el = anchorOf(a.id);
      return el ? contentY(docPane, el) : 0;
    });
    i = dir > 0 ? ys.findIndex(y => y > line + 1) : ys.findLastIndex(y => y < line - 1);
    if (i < 0) i = dir > 0 ? 0 : n - 1;
  }
  const id = st.anns[i].id;
  st.alignY = null;
  setActive(id);
  const anchor = anchorOf(id);
  if (anchor) docPane.scrollTo({ top: contentY(docPane, anchor) - docPane.clientHeight * 0.4, behavior: "smooth" });
}
