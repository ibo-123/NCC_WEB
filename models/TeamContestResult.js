import mongoose from "mongoose";

const { Schema } = mongoose;

const TeamContestResultSchema = new Schema(
  {
    contestId: { type: Schema.Types.ObjectId, ref: "Contest", required: true },
    // Optional link to an NCC team when at least one CF party member is registered.
    teamId: { type: Schema.Types.ObjectId, ref: "Team", default: undefined },
    // Codeforces party name (or derived label for solo parties).
    teamName: { type: String, required: true, trim: true },
    platformTeamId: { type: Number, default: null },
    // Stable unique key within a contest: "cf:{id}" | "name:{lower}" | "solo:{handle}".
    partyKey: { type: String, required: true, trim: true },
    handles: { type: [String], default: [] },
    points: { type: Number, required: true },
    penalty: { type: Number, default: null },
    rank: { type: Number, default: null },
    memberCount: { type: Number, required: true },
    matchedMembers: { type: Number, required: true },
    fetchedAt: { type: Date, required: true },
  },
  { timestamps: true },
);

TeamContestResultSchema.index({ contestId: 1, partyKey: 1 }, { unique: true });
TeamContestResultSchema.index({ contestId: 1, teamId: 1 }, { sparse: true });

if (mongoose.models.TeamContestResult) {
  delete mongoose.models.TeamContestResult;
}
if (mongoose.modelSchemas?.TeamContestResult) {
  delete mongoose.modelSchemas.TeamContestResult;
}

export const TeamContestResult = mongoose.model("TeamContestResult", TeamContestResultSchema);
