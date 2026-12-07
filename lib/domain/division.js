/** Campus competition divisions. Orthogonal to Individual/Team tracks. */

export const DIVISIONS = Object.freeze(["div1", "div2"]);

export const DIVISION_LABELS = Object.freeze({
  div1: "Division 1",
  div2: "Division 2",
});

export function isDivision(value) {
  return DIVISIONS.includes(value);
}

export function divisionLabel(value) {
  if (!isDivision(value)) return "Unassigned";
  return DIVISION_LABELS[value];
}

/** Permissions a student may use before an admin assigns a division. */
export const DIVISION_UNASSIGNED_ALLOWLIST = Object.freeze([
  "auth.me",
  "auth.logout",
  "profile.handles.update",
]);

export function requireActorDivision(actor) {
  if (!actor || actor.role !== "student") return null;
  return isDivision(actor.division) ? actor.division : null;
}

/** Student content filter; callers should gate unassigned students earlier. */
export function studentDivisionFilter(actor) {
  const division = requireActorDivision(actor);
  return division ? { division } : { division: "__none__" };
}
