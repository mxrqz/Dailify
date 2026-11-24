import { describe, expect, it } from "vitest";
import { usernameProblem } from "./profile";

describe("usernameProblem", () => {
  it("accepts 3 to 30 lowercase letters, digits, underscores and dots", () => {
    expect(usernameProblem("ana")).toBeNull();
    expect(usernameProblem("ana.souza_92")).toBeNull();
    expect(usernameProblem("a".repeat(30))).toBeNull();
  });

  it("names the length that is out of range", () => {
    expect(usernameProblem("ab")).toBe("short");
    expect(usernameProblem("a".repeat(31))).toBe("long");
  });

  it("refuses uppercase, spaces and other symbols", () => {
    expect(usernameProblem("Ana")).toBe("invalid");
    expect(usernameProblem("ana souza")).toBe("invalid");
    expect(usernameProblem("ana-souza")).toBe("invalid");
    expect(usernameProblem("anã")).toBe("invalid");
  });

  it("refuses the reserved names", () => {
    expect(usernameProblem("mewki")).toBe("reserved");
    expect(usernameProblem("admin")).toBe("reserved");
  });
});
