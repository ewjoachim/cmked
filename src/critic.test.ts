import { describe, expect, it } from "vitest";
import { applyResolution, attrString, commentFromSource, commentToSource, diffMarkup, isSuggestion, scanCritic } from "./critic";

export const CHAPTER = `---
title: The Lighthouse Keeper
author: A. Friend
---

# Chapter Three

The storm had {~~come~>arrived~~}{author=Joachim time=1798208021} three days early, and Marguerite was {--still--}{author=Joachim time=1798208100} not ready.{>>Love this opening line.<<}{author=Joachim time=1798208160}

She climbed the {==spiral staircase==}{>>Spiral or straight?<<}{author=Joachim time=1798208300}{>>Spiral.<<}{author="Anna B" time=1798294700} with the lantern{++ held high++}{author=Joachim time=1798208400}.
`;

describe("scanCritic", () => {
  const anns = scanCritic(CHAPTER);
  const [sub, del, com, hl, ins] = anns;

  it("finds every mark with its source range and attributes", () => {
    expect(anns.map(a => a.t)).toEqual(["sub", "del", "com", "hl", "ins"]);
    expect(anns.map(a => a.id)).toEqual([0, 1, 2, 3, 4]);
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

  it("locates each comment's text, so it can be edited in place", () => {
    for (const a of anns) for (const c of a.comments) expect(CHAPTER.slice(c.s, c.e)).toBe(c.text);
  });

  it("ignores marks starting in excluded ranges and unclosed marks", () => {
    const src = "`{++code++}` {++real++} {--open";
    const found = scanCritic(src, [[0, 12]]);
    expect(found.map(a => a.text)).toEqual(["real"]);
  });
});

describe("applyResolution", () => {
  const anns = scanCritic(CHAPTER);

  it("accepts every suggestion and tidies the spaces left by deletions", () => {
    const accepted = anns
      .filter(isSuggestion)
      .sort((x, y) => y.s - x.s)
      .reduce((src, a) => applyResolution(src, a, true), CHAPTER);
    expect(accepted).toContain("The storm had arrived three days early, and Marguerite was not ready.{>>");
    expect(accepted).toContain("with the lantern held high.");
  });

  it("rejects a deletion by restoring the text", () => {
    expect(applyResolution(CHAPTER, anns[1], false)).toContain("Marguerite was still not ready.");
  });

  it("resolves a comment thread but keeps the highlighted text", () => {
    expect(applyResolution(CHAPTER, anns[3], true)).toContain("She climbed the spiral staircase with");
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

describe("multi-line comments", () => {
  it("drops blank lines and escapes lines that would start a block", () => {
    const typed = "Two things:\n\n- the stairs\n  # of steps\n1. later\nfine";
    const stored = commentToSource(typed);
    expect(stored).toBe("Two things:\n\\- the stairs\n\\# of steps\n\\1. later\nfine");
    expect(commentFromSource(stored)).toBe("Two things:\n- the stairs\n# of steps\n1. later\nfine");
  });
});

describe("attrString", () => {
  it("quotes names with spaces and stores seconds", () => {
    expect(attrString("Joachim", 1798208021000)).toBe("{author=Joachim time=1798208021}");
    expect(attrString("Anna B", 0)).toBe('{author="Anna B" time=0}');
    expect(attrString("", 5000)).toBe("{time=5}");
  });
});
