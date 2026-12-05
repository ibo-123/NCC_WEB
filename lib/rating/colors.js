/**
 * Maps NCC_DSA cohort rating (1.00 - 5.00) to real Codeforces rating colors and tiers.
 */
export function getCodeforcesRatingStyle(rating) {
  const val = Number(rating);
  if (!Number.isFinite(val)) {
    return { label: "Unrated", color: "#808080" };
  }
  if (val >= 4.5) return { label: "Grandmaster", color: "#FF0000" };
  if (val >= 4.0) return { label: "Master", color: "#FF8C00" };
  if (val >= 3.5) return { label: "Candidate Master", color: "#AA00AA" };
  if (val >= 3.0) return { label: "Expert", color: "#0000FF" };
  if (val >= 2.5) return { label: "Specialist", color: "#03A89E" };
  if (val >= 2.0) return { label: "Pupil", color: "#008000" };
  return { label: "Newbie", color: "#808080" };
}
