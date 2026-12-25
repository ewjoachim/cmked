import { describe, expect, it } from "vitest";
import { applyResolution, attrString, diffMarkup, isSuggestion, parseDocument } from "./parser";

const CHAPTER = `---
title: The Lighthouse Keeper
author: A. Friend
---

# Chapter Three

The storm had {~~come~>arrived~~}{author=Joachim time=1798208021} three days early, and Marguerite was {--still--}{author=Joachim time=1798208100} not ready.{>>Love this opening line.<<}{author=Joachim time=1798208160}

She climbed the {==spiral staircase==}{>>Spiral or straight?<<}{author=Joachim time=1798208300}{>>Spiral.<<}{author="Anna B" time=1798294700} with the lantern{++ held high++}{author=Joachim time=1798208400}.

* * *

Below, the *sea* went on **breaking** against the rocks.

> Keep the light, and the light keeps you.
`;

describe("parseDocument", () => {
  const doc = parseDocument(CHAPTER);
  const [sub, del, com, hl, ins] = doc.anns;

  it("separates front matter and blocks", () => {
    expect(doc.front).toBe("title: The Lighthouse Keeper\nauthor: A. Friend");
    expect(doc.blocks.map(b => b.type + (b.quote ? "q" : ""))).toEqual(["h", "p", "p", "hr", "p", "pq"]);
  });

  it("finds every mark with its source range and attributes", () => {
    expect(doc.anns.map(a => a.t)).toEqual(["sub", "del", "com", "hl", "ins"]);
    expect(CHAPTER.slice(sub.s, sub.e)).toBe("{~~come~>arrived~~}{author=Joachim time=1798208021}");
    expect([sub.oldText, sub.newText]).toEqual(["come", "arrived"]);
    expect(sub.attrs).toEqual({ author: "Joachim", time: "1798208021" });
    expect(CHAPTER.slice(del.inS, del.inE)).toBe("still");
    expect(com.comments).toMatchObject([{ text: "Love this opening line.", attrs: { author: "Joachim", time: "1798208160" } }]);
    expect(ins.text).toBe(" held high");
  });

  it("groups replies into a thread on the highlight", () => {
    expect(hl.text).toBe("spiral staircase");
    expect(hl.comments.map(c => [c.text, c.attrs.author])).toEqual([
      ["Spiral or straight?", "Joachim"],
      ["Spiral.", "Anna B"],
    ]);
  });

  it("parses emphasis, escapes, code and blocks", () => {
    const d = parseDocument("> a *b\n> c* {++x++}\n>\n> d\n\n- one\n- two\n\n#\n\n*lonely\n\n**bold** _it_ snake_case \\*esc\\* `co*de`");
    expect(d.blocks.map(b => b.type + (b.quote ?? ""))).toEqual(["p1", "p1", "li", "li", "hr", "p", "p"]);
    expect(d.blocks[0].nodes.map(n => n.t)).toEqual(["text", "em", "text", "ann"]);
    expect(d.blocks[5].nodes.map(n => n.t)).toEqual(["text"]);
    expect(d.blocks[6].nodes.map(n => n.t)).toEqual(["strong", "text", "em", "text", "text", "text", "text", "text", "code"]);
  });
});

it("locates each comment's text in the source, so it can be edited in place", () => {
  const doc = parseDocument(CHAPTER);
  for (const a of doc.anns) for (const c of a.comments) expect(CHAPTER.slice(c.s, c.e)).toBe(c.text);
  const reply = doc.anns[3].comments[1];
  const edited = CHAPTER.slice(0, reply.s) + "Spiral, fixing it." + CHAPTER.slice(reply.e);
  expect(parseDocument(edited).anns[3].comments[1]).toMatchObject({ text: "Spiral, fixing it.", attrs: { author: "Anna B" } });
});

describe("applyResolution", () => {
  const doc = parseDocument(CHAPTER);
  const accepted = doc.anns
    .filter(isSuggestion)
    .sort((x, y) => y.s - x.s)
    .reduce((src, a) => applyResolution(src, a, true), CHAPTER);

  it("accepts every suggestion and tidies the spaces left by deletions", () => {
    expect(accepted).toContain("The storm had arrived three days early, and Marguerite was not ready.{>>");
    expect(accepted).toContain("with the lantern held high.");
  });

  it("rejects a deletion by restoring the text", () => {
    expect(applyResolution(CHAPTER, doc.anns[1], false)).toContain("Marguerite was still not ready.");
  });

  it("resolves a comment thread but keeps the highlighted text", () => {
    expect(applyResolution(CHAPTER, doc.anns[3], true)).toContain("She climbed the spiral staircase with");
  });
});

describe("diffMarkup", () => {
  it.each([
    ["the cat sat", "the dog sat", "the {~~cat~>dog~~}{A} sat", 4],
    ["colour", "color", "{~~colour~>color~~}{A}", 0],
    ["hello world", "hello brave world", "hello {++brave ++}{A}world", 6],
    ["hello brave world", "hello world", "hello {--brave --}{A}world", 6],
  ])("%s → %s", (old, neu, text, at) => {
    expect(diffMarkup(old, neu, "{A}")).toEqual({ text, at });
  });

  it("returns null when nothing changed", () => {
    expect(diffMarkup("same", "same", "{A}")).toBeNull();
  });
});

describe("attrString", () => {
  it("quotes names with spaces and stores seconds", () => {
    expect(attrString("Joachim", 1798208021000)).toBe("{author=Joachim time=1798208021}");
    expect(attrString("Anna B", 0)).toBe('{author="Anna B" time=0}');
    expect(attrString("", 5000)).toBe("{time=5}");
  });
});
