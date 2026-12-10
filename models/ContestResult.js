import mongoose from "mongoose";

const { Schema } = mongoose;

const ContestResultSchema = new Schema(
  {
    contestId: { type: Schema.Types.ObjectId, ref: "Contest", required: true },
    // Optional: omitted when the Codeforces handle is not registered on the platform.
    userId: { type: Schema.Types.ObjectId, ref: "User", required: false, default: undefined },
    handle: { type: String, required: true, trim: true },
    rank: { type: Number, required: true },
    points: { type: Number, required: true },
    penalty: { type: Number, required: true },
    fetchedAt: { type: Date, required: true },
  },
  { timestamps: true },
);

// One standing row per CF handle. userId uniqueness is enforced in fetch logic for matched users.
ContestResultSchema.index({ contestId: 1, handle: 1 }, { unique: true });
ContestResultSchema.index({ contestId: 1, userId: 1 });

// Next.js HMR can keep a previously compiled model; rebuild so schema changes apply.
if (mongoose.models.ContestResult) {
  delete mongoose.models.ContestResult;
}
if (mongoose.modelSchemas?.ContestResult) {
  delete mongoose.modelSchemas.ContestResult;
}

export const ContestResult = mongoose.model("ContestResult", ContestResultSchema);
