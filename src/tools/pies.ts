import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Trading212Client } from "../client.js";
import { confirmLive, confirmedSchema } from "../confirm.js";
import { runTool, textResult } from "../results.js";

// All Pies endpoints are deprecated by Trading 212: still operational, but no
// longer supported or updated.
const DEPRECATION = " DEPRECATED by Trading 212: still works, but may change or stop without notice.";

const pieIdSchema = z.number().int().describe("The pie's unique numeric ID, from get_pies.");

const pieFieldsSchema = {
  name: z.string().optional().describe("Display name of the pie."),
  icon: z.string().optional().describe("Icon identifier shown in the T212 app."),
  goal: z.number().positive().optional().describe("Total desired value of the pie, in account currency."),
  dividendCashAction: z
    .enum(["REINVEST", "TO_ACCOUNT_CASH"])
    .optional()
    .describe("What happens to dividends paid into the pie."),
  endDate: z.string().datetime({ offset: true }).optional().describe("Target date for the goal, ISO 8601."),
  instrumentShares: z
    .record(z.string(), z.number().positive())
    .optional()
    .describe(
      'Target allocation as T212 ticker → weight, weights summing to 1, e.g. {"AAPL_US_EQ": 0.5, "MSFT_US_EQ": 0.5}. Changing weights updates TARGETS only — it does not trade immediately; future investments and rebalancing follow the new allocation.',
    ),
};

export function registerPieTools(server: McpServer, client: Trading212Client): void {
  server.registerTool(
    "get_pies",
    {
      title: "List all pies",
      description:
        "List all pies in the account with their IDs, invested cash, dividend details, result, and goal progress. " +
        "For a pie's instruments and settings use get_pie." +
        DEPRECATION +
        " Rate limit: 1 request per 30 seconds.",
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    () =>
      runTool(client.env, () =>
        client.request("listPies", {
          method: "GET",
          path: "/api/v0/equity/pies",
          scope: "pies:read",
        }),
      ),
  );

  server.registerTool(
    "get_pie",
    {
      title: "Get a pie by ID",
      description:
        "Fetch one pie in detail: settings (name, goal, dividend action) and per-instrument current/expected " +
        "shares, owned quantity, result, and issues." +
        DEPRECATION,
      inputSchema: { id: pieIdSchema },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ id }) =>
      runTool(client.env, () =>
        client.request("pieById", {
          method: "GET",
          path: `/api/v0/equity/pies/${id}`,
          scope: "pies:read",
        }),
      ),
  );

  server.registerTool(
    "create_pie",
    {
      title: "Create a pie",
      description: "Create a new pie with a name and target instrument allocation." + DEPRECATION,
      inputSchema: {
        ...pieFieldsSchema,
        name: z.string().describe("Display name of the pie."),
        instrumentShares: pieFieldsSchema.instrumentShares.unwrap(),
        confirmed: confirmedSchema,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ confirmed, ...body }) => {
      const refusal = await confirmLive(
        server,
        client,
        confirmed,
        `LIVE account: create pie "${body.name}" with ${Object.keys(body.instrumentShares).length} instruments?`,
      );
      if (refusal !== null) return textResult(refusal);

      return runTool(client.env, () =>
        client.request("createPie", {
          method: "POST",
          path: "/api/v0/equity/pies",
          scope: "pies:write",
          body,
        }),
      );
    },
  );

  server.registerTool(
    "update_pie",
    {
      title: "Update a pie",
      description:
        "Update a pie's settings and/or target allocation. Only the fields provided are changed. " +
        "Allocation changes update targets — no immediate trades." +
        DEPRECATION,
      inputSchema: { id: pieIdSchema, ...pieFieldsSchema, confirmed: confirmedSchema },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async ({ id, confirmed, ...body }) => {
      const changed = Object.entries(body)
        .filter(([, value]) => value !== undefined)
        .map(([key]) => key);

      const refusal = await confirmLive(
        server,
        client,
        confirmed,
        `LIVE account: update pie ${id} (changing: ${changed.join(", ") || "nothing"})?`,
      );
      if (refusal !== null) return textResult(refusal);

      return runTool(client.env, () =>
        client.request("updatePie", {
          method: "POST",
          path: `/api/v0/equity/pies/${id}`,
          scope: "pies:write",
          body,
        }),
      );
    },
  );

  server.registerTool(
    "duplicate_pie",
    {
      title: "Duplicate a pie",
      description: "Create a copy of an existing pie, optionally with a new name and icon." + DEPRECATION,
      inputSchema: {
        id: pieIdSchema,
        name: pieFieldsSchema.name,
        icon: pieFieldsSchema.icon,
        confirmed: confirmedSchema,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ id, confirmed, ...body }) => {
      const refusal = await confirmLive(server, client, confirmed, `LIVE account: duplicate pie ${id}?`);
      if (refusal !== null) return textResult(refusal);

      return runTool(client.env, () =>
        client.request("duplicatePie", {
          method: "POST",
          path: `/api/v0/equity/pies/${id}/duplicate`,
          scope: "pies:write",
          body,
        }),
      );
    },
  );

  server.registerTool(
    "delete_pie",
    {
      title: "Delete a pie",
      description: "Delete a pie by ID. Check the pie's holdings with get_pie before deleting." + DEPRECATION,
      inputSchema: { id: pieIdSchema, confirmed: confirmedSchema },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ id, confirmed }) => {
      const refusal = await confirmLive(server, client, confirmed, `LIVE account: DELETE pie ${id}?`);
      if (refusal !== null) return textResult(refusal);

      return runTool(client.env, () =>
        client.request("deletePie", {
          method: "DELETE",
          path: `/api/v0/equity/pies/${id}`,
          scope: "pies:write",
        }),
      );
    },
  );
}
