import { commentToSource, diffMarkup } from "./critic";
import { clip } from "./cards";
import { btn, doc, docPane, h, margin, toast } from "./dom";
import { apply, oneLine, stamp } from "./editing";
import { getSelected, hideSelbar } from "./selection";
import { type Selected, loaded, st } from "./state.svelte";
import { layout, refreshActive } from "./sync";

/* ---------- composer (new comment / suggestion) ---------- */

export type ComposerKind = "comment" | "insert" | "replace";

export function withSel(fn: (sel: Selected) => void, needRange = false) {
  if (!loaded() || st.sourceMode) return;
  const sel = getSelected();
  if (!sel) return toast("Click or select text in the document first.");
  if ("error" in sel) return toast(sel.error);
  if (needRange && sel.s === sel.e) return toast("Select some text first.");
  fn(sel);
}
export const kindFor = (sel: Selected): ComposerKind => (sel.s === sel.e ? "insert" : "replace");
export const actComment = () => withSel(sel => openComposer("comment", sel));
export const actSuggest = () => withSel(sel => openComposer(kindFor(sel), sel, st.source.slice(sel.s, sel.e)));
export const actDelete = () => withSel(sel => apply(sel.s, sel.e, `{--${st.source.slice(sel.s, sel.e)}--}` + stamp(), sel.s), true);
export const actType = (ch: string) => withSel(sel => openComposer(kindFor(sel), sel, ch));

export function autoGrow(ta: HTMLTextAreaElement) {
  ta.style.height = "auto";
  ta.style.height = ta.scrollHeight + 2 + "px";
  layout();
}

export function openComposer(kind: ComposerKind, sel: Selected, initial = "") {
  closeComposer();
  hideSelbar();
  const picked = clip(st.source.slice(sel.s, sel.e), 60);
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
      apply(s, e, s < e ? `{==${st.source.slice(s, e)}==}${com}` : com, s);
    } else if (kind === "insert") {
      if (!val) return;
      apply(s, s, `{++${val}++}` + stamp(), s);
    } else {
      const r = diffMarkup(st.source.slice(s, e), val, stamp());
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
  st.composer = { el: card, ta, initial, top: sel.rect.top - docPane.getBoundingClientRect().top + docPane.scrollTop };
  st.alignY = sel.rect.top - docPane.getBoundingClientRect().top;
  if (!sel.range.collapsed) CSS.highlights?.set("pending", new Highlight(sel.range));
  ta.addEventListener("keydown", ev => {
    if (ev.key === "Enter" && !ev.isComposing && !(ev.shiftKey && kind === "comment")) {
      ev.preventDefault();
      submit();
    }
  });
  ta.addEventListener("input", () => autoGrow(ta));
  st.active = null;
  refreshActive();
  autoGrow(ta);
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

export function closeComposer() {
  if (!st.composer) return;
  st.composer.el.remove();
  st.composer = null;
  CSS.highlights?.delete("pending");
  layout();
}
