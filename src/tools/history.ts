import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { EndpointKey, Trading212Client } from "../client.js";
import { runTool } from "../results.js";

const limitSchema = z
  .number()
  .int()
  .min(1)
  .max(50)
  .default(20)
  .describe("Max items per page. Hard cap at 50 (API maximum).");

interface PaginatedResponse {
  items?: unknown[];
  nextPagePath?: string | null;
}

// The API returns a nextPagePath like "/api/v0/...?limit=2&cursor=176..."; the
// cursor is extracted so callers can page without string-parsing.
function paginated(raw: unknown): { items: unknown[]; nextCursor: string | null } {
  const { items, nextPagePath } = raw as PaginatedResponse;

  let nextCursor: string | null = null;
  if (typeof nextPagePath === "string" && nextPagePath !== "") {
    nextCursor = new URL(nextPagePath, "https://trading212.com").searchParams.get("cursor");
  }

  return { items: items ?? [], nextCursor };
}

// Registers one paginated history tool; they differ only in endpoint and the
// optional filter parameter (ticker or start time).
function registerPaginatedTool(
  server: McpServer,
  client: Trading212Client,
  name: string,
  endpoint: EndpointKey,
  config: {
    title: string;
    description: string;
    path: string;
    scope: string;
    filterSchema: z.ZodRawShape;
  },
): void {
  const pagination =
    " Paginated: pass the returned nextCursor as cursor to fetch the next page; nextCursor null means no more pages. Rate limit: 6 requests per minute.";

  server.registerTool(
    name,
    {
      title: config.title,
      description: config.description + pagination,
      inputSchema: {
        cursor: z.string().optional().describe("Pagination cursor from a previous call's nextCursor. Omit for the first page."),
        limit: limitSchema,
        ...config.filterSchema,
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    (args: Record<string, unknown>) =>
      runTool(client.env, async () => {
        const raw = await client.request(endpoint, {
          method: "GET",
          path: config.path,
          scope: config.scope,
          query: args as Record<string, string | number | undefined>,
        });
        return paginated(raw);
      }),
  );
}

export function registerHistoryTools(server: McpServer, client: Trading212Client): void {
  registerPaginatedTool(server, client, "get_order_history", "historyOrders", {
    title: "Get historical orders",
    description:
      "Fetch executed/finalized orders with their fills (price, quantity, taxes, realized P/L). " +
      "For orders still pending use get_pending_orders.",
    path: "/api/v0/equity/history/orders",
    scope: "history:orders",
    filterSchema: {
      ticker: z.string().optional().describe("Only return orders for this T212 ticker, e.g. AAPL_US_EQ."),
    },
  });

  registerPaginatedTool(server, client, "get_dividends", "historyDividends", {
    title: "Get paid dividends",
    description:
      "Fetch dividends paid out to the account: amount (in account currency), gross amount per share, " +
      "quantity, type, and payment date.",
    path: "/api/v0/equity/history/dividends",
    scope: "history:dividends",
    filterSchema: {
      ticker: z.string().optional().describe("Only return dividends for this T212 ticker, e.g. AAPL_US_EQ."),
    },
  });

  registerPaginatedTool(server, client, "get_transactions", "historyTransactions", {
    title: "Get cash transactions",
    description:
      "Fetch cash movements to and from the account (DEPOSIT, WITHDRAW, FEE, TRANSFER) with amount, " +
      "currency, and timestamp. For trades use get_order_history; for dividends use get_dividends.",
    path: "/api/v0/equity/history/transactions",
    scope: "history:transactions",
    filterSchema: {
      time: z
        .string()
        .datetime({ offset: true })
        .optional()
        .describe("Only return transactions from this ISO 8601 date-time onward, e.g. 2026-01-01T00:00:00Z."),
    },
  });

  server.registerTool(
    "list_report_exports",
    {
      title: "List CSV report exports",
      description:
        "List all requested CSV reports with status (Queued/Processing/Running/Canceled/Failed/Finished) " +
        "and, once Finished, a downloadLink. Poll this after request_report_export. " +
        "Rate limit: 1 request per minute.",
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    () =>
      runTool(client.env, () =>
        client.request("listReports", {
          method: "GET",
          path: "/api/v0/equity/history/exports",
          scope: "history:exports",
        }),
      ),
  );

  server.registerTool(
    "request_report_export",
    {
      title: "Request a CSV report export",
      description:
        "Start asynchronous generation of a CSV report of historical account data for a time range. " +
        "Returns a reportId — poll list_report_exports until its status is Finished, then use the " +
        "downloadLink. Rate limit: 1 request per 30 seconds.",
      inputSchema: {
        timeFrom: z.string().datetime({ offset: true }).describe("Start of the reporting period, ISO 8601."),
        timeTo: z.string().datetime({ offset: true }).describe("End of the reporting period, ISO 8601."),
        includeOrders: z.boolean().default(true).describe("Include executed orders."),
        includeDividends: z.boolean().default(true).describe("Include dividend payments."),
        includeTransactions: z.boolean().default(true).describe("Include cash transactions."),
        includeInterest: z.boolean().default(true).describe("Include interest payments."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    ({ timeFrom, timeTo, includeOrders, includeDividends, includeTransactions, includeInterest }) =>
      runTool(client.env, () =>
        client.request("requestReport", {
          method: "POST",
          path: "/api/v0/equity/history/exports",
          scope: "history:exports",
          body: {
            timeFrom,
            timeTo,
            dataIncluded: { includeOrders, includeDividends, includeTransactions, includeInterest },
          },
        }),
      ),
  );
}
