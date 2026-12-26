// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { commentToSource } from "./critic";
import { alignText, renderDocument } from "./render";

const DOC = `---
title: Test
---

# Heading with {++added++}{author=A time=1}

First line
second line with a note[^1] and *emphasis {--crossing*--} marks.{>>pin<<}

> Quoted \\*escaped\\* line
> continues {~~here~>there~~}

- one {==two==}{>>why?<<}
- three

\`{++not a mark++}\`

\`\`\`
{--not a mark either--}
\`\`\`

{>>A comment alone on its line.<<}

[^1]: The note, with {--a deletion--}.
`;

function render(src: string) {
  const el = document.createElement("article");
  const out = renderDocument(src, el, { value: false, onToggle: () => {} });
  return { el, ...out };
}

function mappedTexts(el: HTMLElement, textMap: WeakMap<Text, number>) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const out: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (textMap.has(n as Text)) out.push(n as Text);
  return out;
}

describe("alignText", () => {
  it("skips syntax the parser dropped", () => {
    const src = "> a \\*b\n> c";
    expect(alignText(src, 0, src.length, "a *b\nc")).toEqual([2, 3, 5, 6, 7, 10]);
  });
});

describe("renderDocument", () => {
  const { el, anns, textMap, blocks } = render(DOC);

  it("maps every displayed text node to the same characters in the source", () => {
    const texts = mappedTexts(el, textMap);
    expect(texts.length).toBeGreaterThan(10);
    for (const t of texts) {
      const s = textMap.get(t)!;
      expect(DOC.slice(s, s + t.data.length)).toBe(t.data);
    }
  });

  it("hides CriticMarkup syntax and shows marks as spans", () => {
    const text = el.textContent!;
    for (const tok of ["{++", "++}", "{--", "--}", "{~~", "~>", "{==", "{>>", "<<}", "author="]) {
      expect(text.replace("{++not a mark++}", "").replace("{--not a mark either--}", "")).not.toContain(tok);
    }
    expect(anns.map(a => a.t)).toEqual(["ins", "del", "com", "sub", "hl", "com", "del"]);
    expect([...el.querySelectorAll(".cm-pin")].length).toBe(2);
    expect(el.querySelector(".cm-ins")!.textContent).toBe("added");
    expect([...el.querySelectorAll(".cm-sub, .cm-del")].map(e => e.textContent)).toContain("here");
  });

  it("splits a mark that crosses formatting into several pieces", () => {
    const del = anns[1];
    const pieces = [...el.querySelectorAll(`[data-ann="${del.id}"]`)].map(e => e.textContent);
    expect(pieces.join("")).toBe("crossing");
    expect(el.querySelector("em")!.textContent).toBe("emphasis crossing");
  });

  it("leaves CriticMarkup in code alone", () => {
    expect(el.querySelector("p > code")!.textContent).toBe("{++not a mark++}");
    expect(el.querySelector("pre")!.textContent).toContain("{--not a mark either--}");
  });

  it("renders footnotes in place, with a hoverable reference", () => {
    const ref = el.querySelector<HTMLAnchorElement>("sup.fn-ref a")!;
    expect(ref.textContent).toBe("1");
    expect(ref.getAttribute("href")).toBe("#fn-1");
    expect(ref.title).toBe("The note, with {--a deletion--}.");
    const def = el.querySelector("#fn-1")!;
    expect(def.querySelector(".cm-del")!.textContent).toBe("a deletion");
  });

  it("keeps single line breaks in paragraph text", () => {
    const p = [...el.querySelectorAll("p")].find(p => p.textContent!.startsWith("First line"))!;
    expect(p.textContent).toContain("First line\nsecond line");
    const bounds = blocks.get(p)!;
    expect(DOC.slice(...bounds).startsWith("First line")).toBe(true);
  });

  it("keeps a multi-line comment inside its paragraph", () => {
    const src = `Before {>>${commentToSource("First thought,\n\nsecond thought.")}<<} after.\n`;
    const r = render(src);
    expect(r.el.children.length).toBe(1);
    expect(r.el.firstElementChild!.tagName).toBe("P");
    expect(r.el.textContent).toBe("Before  after.");
    expect(r.anns[0].comments[0].text).toBe("First thought,\nsecond thought.");
  });
});
