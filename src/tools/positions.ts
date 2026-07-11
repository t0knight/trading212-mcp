import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Trading212Client } from "../client.js";
import { runTool } from "../results.js";

export function registerPositionTools(server: McpServer, client: Trading212Client): void {
  server.registerTool(
    "get_positions",
    {
      title: "Get open positions",
      description:
        "Fetch all currently open positions: quantity (total, available, in pies), average price paid, " +
        "current price, and wallet impact (current value, total cost, unrealized P/L, FX impact). " +
        "Covers holdings only — for pending orders use get_pending_orders. Rate limit: 1 request per second.",
      inputSchema: {
        ticker: z
          .string()
          .optional()
          .describe("Only return the position for this T212 ticker, e.g. AAPL_US_EQ."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ ticker }) =>
      runTool(client.env, () =>
        client.request("positions", {
          method: "GET",
          path: "/api/v0/equity/positions",
          scope: "portfolio",
          query: { ticker },
        }),
      ),
  );
}
