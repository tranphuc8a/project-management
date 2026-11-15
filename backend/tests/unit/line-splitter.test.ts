import { describe, expect, it } from "vitest";
import { LineSplitter } from "../../src/executions/line-splitter.js";

function collect() {
  const lines: string[] = [];
  return { lines, splitter: new LineSplitter((line) => lines.push(line)) };
}

describe("LineSplitter", () => {
  it("emits complete lines and carries a partial line into the next chunk", () => {
    const { lines, splitter } = collect();
    splitter.push("first\nsec");
    expect(lines).toEqual(["first"]);
    splitter.push("ond\nthird");
    expect(lines).toEqual(["first", "second"]);
  });

  it("handles CRLF, including a \\r\\n split across chunks", () => {
    const { lines, splitter } = collect();
    splitter.push("a\r");
    splitter.push("\nb\r\n");
    expect(lines).toEqual(["a", "b"]);
  });

  it("flushes a trailing line that never got a newline", () => {
    const { lines, splitter } = collect();
    splitter.push("no newline at end");
    expect(lines).toEqual([]);
    splitter.flush();
    expect(lines).toEqual(["no newline at end"]);
  });

  it("keeps empty lines", () => {
    const { lines, splitter } = collect();
    splitter.push("a\n\nb\n");
    expect(lines).toEqual(["a", "", "b"]);
  });
});
