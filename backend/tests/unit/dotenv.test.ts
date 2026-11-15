import { describe, expect, it } from "vitest";
import { parseDotenv, serializeDotenv } from "../../src/environments/dotenv.js";

describe("dotenv parser/serializer", () => {
  it("parses simple key=value pairs", () => {
    expect(parseDotenv("API_URL=http://localhost:3000\nPORT=3000")).toEqual([
      { key: "API_URL", value: "http://localhost:3000" },
      { key: "PORT", value: "3000" },
    ]);
  });

  it("skips blank lines and comments", () => {
    expect(parseDotenv("# a comment\n\nKEY=value\n  # indented comment\n")).toEqual([
      { key: "KEY", value: "value" },
    ]);
  });

  it("trims surrounding quotes", () => {
    expect(parseDotenv('KEY="quoted value"\nOTHER=\'single quoted\'')).toEqual([
      { key: "KEY", value: "quoted value" },
      { key: "OTHER", value: "single quoted" },
    ]);
  });

  it("round-trips through serialize then parse", () => {
    const original = [
      { key: "A", value: "simple" },
      { key: "B", value: "has space" },
      { key: "C", value: "has#hash" },
    ];
    const roundTripped = parseDotenv(serializeDotenv(original));
    expect(roundTripped).toEqual(original);
  });
});
