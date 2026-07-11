import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Trading212Client } from "../client.js";
import { runTool } from "../results.js";

export function registerAccountTools(server: McpServer, client: Trading212Client): void {
  server.registerTool(
    "get_account_summary",
    {
      title: "Get account summary",
      description:
        "Get the Trading 212 account's cash and investment metrics: account ID, primary currency, " +
        "available/reserved/pie cash, invested value, total value, and realized/unrealized profit-loss. " +
        "All values are in the primary account currency. Rate limit: 1 request per 5 seconds.",
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    () =>
      runTool(client.env, () =>
        client.request("accountSummary", {
          method: "GET",
          path: "/api/v0/equity/account/summary",
          scope: "account",
        }),
      ),
  );
}
