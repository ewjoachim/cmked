import { mount, type Component } from "svelte";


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

export function btn(label: string, cls: string, fn: () => void, title?: string) {
  const b = h("button", cls, label);
  if (title) b.title = title;
  b.addEventListener("click", e => {
    e.stopPropagation();
    fn();
  });
  return b;
}

export { toast } from "./ui.svelte";

/** Puts a Lucide icon (a Svelte component) at the start of a plain DOM element. */
export function icon(el: HTMLElement, Icon: Component<{ size?: number }>, size = 14) {
  const label = [...el.childNodes];
  el.replaceChildren();
  mount(Icon, { target: el, props: { size } });
  el.append(...label);
  return el;
}
