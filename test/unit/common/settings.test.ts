import { describe, expect, it } from "vitest";
import { readBoolean, readInteger, readText } from "../../../src/api/settings.js";

describe("settings", () => {
  it("fall back when missing or blank", () => {
    expect(readText({}, "HOST", "127.0.0.1")).toBe("127.0.0.1");
    expect(readText({ HOST: "  " }, "HOST", "127.0.0.1")).toBe("127.0.0.1");
    expect(readBoolean({ SEED: "" }, "SEED", true)).toBe(true);
    expect(readInteger({}, "PORT", 8080, 1, 65_535)).toBe(8080);
  });

  it("are trimmed and converted", () => {
    expect(readText({ HOST: " 0.0.0.0 " }, "HOST", "127.0.0.1")).toBe("0.0.0.0");
    expect(readBoolean({ SEED: " TRUE " }, "SEED", false)).toBe(true);
    expect(readBoolean({ SEED: "0" }, "SEED", true)).toBe(false);
    expect(readInteger({ PORT: " 9000 " }, "PORT", 8080, 1, 65_535)).toBe(9000);
  });

  it.each(["yes", "2", "on"])("reject %s as true or false", (value) => {
    expect(() => readBoolean({ SEED: value }, "SEED", true)).toThrow(`SEED must be true or false, not "${value}".`);
  });

  it.each(["0", "65536", "80.5", "http"])("reject %s as a port", (value) => {
    expect(() => readInteger({ PORT: value }, "PORT", 8080, 1, 65_535)).toThrow(
      `PORT must be a whole number from 1 to 65535, not "${value}".`,
    );
  });
});
