import { withApi } from "@/lib/http/api.js";
import { ok } from "@/lib/http/response.js";
import { createProblemsBulk } from "@/lib/services/progress.js";
import { problemBulkCreateSchema } from "@/lib/validation/routes.js";

export const POST = withApi(
  {
    permission: "problems.manage",
    schemas: { body: problemBulkCreateSchema },
  },
  async ({ actor, input, correlationId, now }) => {
    const result = await createProblemsBulk({ actor, correlationId, now }, input.body);
    return ok(result, { status: 201 });
  },
);
