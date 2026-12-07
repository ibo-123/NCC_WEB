import { describe, expect, it } from "vitest";
import {
  DIVISION_LABELS,
  DIVISION_UNASSIGNED_ALLOWLIST,
  DIVISIONS,
  divisionLabel,
  isDivision,
  requireActorDivision,
  studentDivisionFilter,
} from "@/lib/domain/division.js";

describe("division domain helpers", () => {
  it("exposes exactly two campus divisions", () => {
    expect(DIVISIONS).toEqual(["div1", "div2"]);
    expect(DIVISION_LABELS.div1).toBe("Division 1");
    expect(DIVISION_LABELS.div2).toBe("Division 2");
  });

  it("validates and labels division values", () => {
    expect(isDivision("div1")).toBe(true);
    expect(isDivision("div2")).toBe(true);
    expect(isDivision(null)).toBe(false);
    expect(isDivision("div3")).toBe(false);
    expect(divisionLabel("div1")).toBe("Division 1");
    expect(divisionLabel(null)).toBe("Unassigned");
  });

  it("builds student filters and reads actor division", () => {
    expect(requireActorDivision({ role: "student", division: "div2" })).toBe("div2");
    expect(requireActorDivision({ role: "student", division: null })).toBeNull();
    expect(requireActorDivision({ role: "admin", division: null })).toBeNull();
    expect(studentDivisionFilter({ role: "student", division: "div1" })).toEqual({ division: "div1" });
    expect(studentDivisionFilter({ role: "student", division: null })).toEqual({ division: "__none__" });
  });

  it("allowlists only auth/profile permissions while unassigned", () => {
    expect(DIVISION_UNASSIGNED_ALLOWLIST).toEqual([
      "auth.me",
      "auth.logout",
      "profile.handles.update",
    ]);
  });
});
