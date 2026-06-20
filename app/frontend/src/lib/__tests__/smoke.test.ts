import { describe, it, expect } from "vitest";

// Confirms the Vitest harness (jsdom + TS + @ alias) is wired. Replaced by real
// pure-logic tests (selection, control groups, intent builder) in the MVP slices.
describe("frontend test harness", () => {
  it("runs", () => {
    expect(1 + 1).toBe(2);
  });
});
