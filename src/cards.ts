import { type Ann, type Attrs, type Comment, commentToSource, isSuggestion } from "./critic";
import { autoGrow } from "./composer";
import { $, btn, h, icon, marginPane } from "./dom";
import Check from "@lucide/svelte/icons/check";
import Trash2 from "@lucide/svelte/icons/trash-2";
import X from "@lucide/svelte/icons/x";
import { apply, oneLine, resolve, stamp } from "./editing";
import { st } from "./state.svelte";
import { prefs, ui } from "./ui.svelte";

/** In Review mode, your own comment with no replies is deleted rather than resolved. */
const ownLoneComment = (a: Ann) => !st.sourceMode && a.comments.length === 1 && isMine(a.comments[0].attrs.author);

/** Whether an author name is you: your name in settings, or your GitLab name or username. */
function isMine(author: string | undefined) {
  const me = [prefs.name, ui.user?.name, ui.user?.username].filter(Boolean).map(n => n!.toLowerCase());
  return !!author && me.includes(author.toLowerCase());
}
import { layout, piecesOf, setActive } from "./sync";

/* ---------- margin cards ---------- */

export const clip = (t: string, n = 140) => {
  t = t.replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};
export const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function fmtTime(v: string) {
  const d = /^\d+$/.test(v) ? new Date(+v * (+v > 1e12 ? 1 : 1000)) : new Date(v);
  return isNaN(+d) ? v : dateFmt.format(d);
}

export function metaRow(attrs: Attrs) {
  const row = h("div", "meta");
  if (attrs.author) row.append(h("b", null, attrs.author));
  if (attrs.time) row.append(h("time", null, fmtTime(attrs.time)));
  return row;
}



export function cardFor(a: Ann) {
  const c = h("div", "card " + (isSuggestion(a) ? "sugg" : "note"));
  c.dataset.ann = String(a.id);
  if (isSuggestion(a)) {
    const meta = metaRow(a.attrs);
    const line = h("div", "sugg-line");
    if (a.t !== "del") meta.append(h("span", "grow"), btn("Edit", "edit-btn", () => editSuggestion(line, a), "Change the suggested text"));
    if (meta.childElementCount) c.append(meta);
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
  if (isSuggestion(a)) act.append(icon(btn("Accept", "ok", () => resolve(a, true)), Check), icon(btn("Reject", "no", () => resolve(a, false)), X));
  else act.append(ownLoneComment(a)
        ? icon(btn("Delete", "no", () => resolve(a, true), "Delete your comment"), Trash2)
        : icon(btn("Resolve", "ok", () => resolve(a, true), "Remove this comment thread"), Check));
  act.append(h("span", "grow"), btn("Reply", "reply-btn", () => openReply(c, a)));
  c.append(act);
  c.addEventListener("click", () => st.active !== a.id && setActive(a.id, { el: c, pane: marginPane }));
  c.addEventListener("mouseenter", () => piecesOf(a.id).forEach(el => el.classList.add("hover")));
  c.addEventListener("mouseleave", () => piecesOf(a.id).forEach(el => el.classList.remove("hover")));
  return c;
}


/** Edits the new text of an insertion or replacement in place. */
export function editSuggestion(line: HTMLElement, a: Ann) {
  setActive(a.id);
  const existing = line.parentElement!.querySelector<HTMLTextAreaElement>(".sugg-edit");
  if (existing) return existing.focus();
  const [s, e] = a.t === "sub" ? [a.newS, a.newE] : [a.inS, a.inE];
  const current = a.t === "sub" ? a.newText : a.text;
  const ta = h("textarea", "sugg-edit");
  ta.rows = 1;
  ta.value = current;
  const close = () => {
    ta.remove();
    line.hidden = false;
    layout();
  };
  const submit = () => {
    const v = oneLine(ta.value);
    if (!v.trim() || v === current) return close();
    apply(s, e, v, a.s);
  };
  line.hidden = true;
  line.after(ta);
  ta.addEventListener("click", ev => ev.stopPropagation());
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

export function editComment(row: HTMLElement, text: HTMLElement, com: Comment, a: Ann) {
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

export function openReply(card: HTMLElement, a: Ann) {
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
