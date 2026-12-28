

export const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string | null, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

export const doc = $("#doc");
export const margin = $("#margin");
export const layoutEl = $("#layout");
export const docPane = $("#doc-pane");
export const marginPane = $("#margin-pane");
export const srcTa = $<HTMLTextAreaElement>("#source");
export const selbar = $("#selbar");
export const filesPop = $("#files-pop");

export const pref = {
  get: (k: string) => localStorage.getItem("cmked." + k),
  set: (k: string, v: string) => localStorage.setItem("cmked." + k, v),
};

export function btn(label: string, cls: string, fn: () => void, title?: string) {
  const b = h("button", cls, label);
  if (title) b.title = title;
  b.addEventListener("click", e => {
    e.stopPropagation();
    fn();
  });
  return b;
}

export let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(msg: string) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}
