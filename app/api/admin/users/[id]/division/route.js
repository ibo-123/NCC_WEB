import { z } from "zod";
import { withApi } from "@/lib/http/api.js";
import { setUserDivision } from "@/lib/services/users.js";
import { idParamSchema } from "@/lib/validation/routes.js";

const bodySchema = z.object({
  division: z.enum(["div1", "div2"]),
});

export const POST = withApi(
  {
    permission: "users.division.update",
    schemas: { params: idParamSchema, body: bodySchema },
  },
  async ({ actor, input, correlationId, now }) => {
    return setUserDivision({ actor, correlationId, now }, input.params.id, input.body.division);
  },
);
