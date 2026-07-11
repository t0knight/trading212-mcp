import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { EndpointKey, Trading212Client } from "../client.js";
import { confirmLive, confirmedSchema } from "../confirm.js";
import { runTool, textResult } from "../results.js";

const TIME_VALIDITY = ["DAY", "GOOD_TILL_CANCEL"] as const;

const quantitySchema = z
  .number()
  .refine((q) => q !== 0, "quantity must be non-zero")
  .describe("Number of shares. POSITIVE = buy, NEGATIVE = sell (Trading 212 API convention). Fractional values allowed.");

const tickerSchema = z
  .string()
  .describe("T212 instrument ticker, e.g. AAPL_US_EQ. Find it with search_instruments.");

const timeValiditySchema = z
  .enum(TIME_VALIDITY)
  .default("DAY")
  .describe("DAY expires at midnight in the exchange's time zone; GOOD_TILL_CANCEL stays active until filled or cancelled.");

function describeSide(quantity: number): string {
  return `${quantity > 0 ? "BUY" : "SELL"} ${Math.abs(quantity)}`;
}

// Registers one order-placement tool; they differ only in extra price/validity
// fields and the endpoint they post to.
function registerPlaceTool(
  server: McpServer,
  client: Trading212Client,
  name: string,
  endpoint: EndpointKey,
  config: {
    title: string;
    description: string;
    path: string;
    extraSchema: z.ZodRawShape;
    summarize: (args: Record<string, unknown>) => string;
  },
): void {
  server.registerTool(
    name,
    {
      title: config.title,
      description: config.description,
      inputSchema: {
        ticker: tickerSchema,
        quantity: quantitySchema,
        ...config.extraSchema,
        confirmed: confirmedSchema,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    async (args: Record<string, unknown>) => {
      const { confirmed, ...body } = args;

      const refusal = await confirmLive(server, client, confirmed as boolean | undefined, config.summarize(args));
      if (refusal !== null) return textResult(refusal);

      return runTool(client.env, () =>
        client.request(endpoint, {
          method: "POST",
          path: config.path,
          scope: "orders:execute",
          body,
        }),
      );
    },
  );
}

export function registerOrderTools(server: McpServer, client: Trading212Client): void {
  server.registerTool(
    "get_pending_orders",
    {
      title: "Get pending orders",
      description:
        "List all active orders (not yet filled, cancelled, or expired) with their IDs, type, status, " +
        "quantities, and prices. For executed/historical orders use get_order_history. " +
        "Rate limit: 1 request per 5 seconds.",
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    () =>
      runTool(client.env, () =>
        client.request("pendingOrders", {
          method: "GET",
          path: "/api/v0/equity/orders",
          scope: "orders:read",
        }),
      ),
  );

  server.registerTool(
    "get_order",
    {
      title: "Get a pending order by ID",
      description:
        "Fetch a single PENDING order by its numeric ID (from get_pending_orders or an order placement result). " +
        "Returns 404 once the order is filled or cancelled — check get_order_history for executed orders.",
      inputSchema: {
        id: z.number().int().describe("The order's unique numeric ID."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ id }) =>
      runTool(client.env, () =>
        client.request("orderById", {
          method: "GET",
          path: `/api/v0/equity/orders/${id}`,
          scope: "orders:read",
        }),
      ),
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel a pending order",
      description:
        "Cancel an active, unfilled order by ID. Cancellation is not guaranteed if the order is already " +
        "being filled — a success response only means the request was accepted. Get IDs from get_pending_orders.",
      inputSchema: {
        id: z.number().int().describe("The unique numeric ID of the order to cancel."),
        confirmed: confirmedSchema,
      },
      annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ id, confirmed }) => {
      const refusal = await confirmLive(server, client, confirmed, `LIVE account: cancel pending order ${id}?`);
      if (refusal !== null) return textResult(refusal);

      return runTool(client.env, () =>
        client.request("cancelOrder", {
          method: "DELETE",
          path: `/api/v0/equity/orders/${id}`,
          scope: "orders:execute",
        }),
      );
    },
  );

  registerPlaceTool(server, client, "place_market_order", "placeMarketOrder", {
    title: "Place a market order",
    description:
      "Place a MARKET order: trade immediately at the next available price (slippage possible). " +
      "Positive quantity = buy, negative = sell. If the market is closed the order queues until it opens. " +
      "NOT idempotent — never resend on timeout without checking get_pending_orders first. " +
      "For price-controlled execution use place_limit_order / place_stop_order / place_stop_limit_order.",
    path: "/api/v0/equity/orders/market",
    extraSchema: {
      extendedHours: z
        .boolean()
        .default(false)
        .describe("Allow the order to fill outside the standard trading session (instrument must support it)."),
    },
    summarize: (a) =>
      `LIVE MARKET order: ${describeSide(a.quantity as number)} ${a.ticker}${a.extendedHours ? " (extended hours)" : ""}. Execute?`,
  });

  registerPlaceTool(server, client, "place_limit_order", "placeLimitOrder", {
    title: "Place a limit order",
    description:
      "Place a LIMIT order: executes at limitPrice or better (buy fills at or below, sell at or above). " +
      "Positive quantity = buy, negative = sell. NOT idempotent — never resend on timeout without checking " +
      "get_pending_orders first. For immediate execution use place_market_order.",
    path: "/api/v0/equity/orders/limit",
    extraSchema: {
      limitPrice: z.number().positive().describe("Target price in the instrument's currency."),
      timeValidity: timeValiditySchema,
    },
    summarize: (a) =>
      `LIVE LIMIT order: ${describeSide(a.quantity as number)} ${a.ticker} at limit ${a.limitPrice} (${a.timeValidity}). Execute?`,
  });

  registerPlaceTool(server, client, "place_stop_order", "placeStopOrder", {
    title: "Place a stop order",
    description:
      "Place a STOP order: becomes a market order once the last traded price reaches stopPrice. " +
      "Negative quantity = sell (classic stop-loss), positive = buy. NOT idempotent — never resend on " +
      "timeout without checking get_pending_orders first. To also cap the fill price use place_stop_limit_order.",
    path: "/api/v0/equity/orders/stop",
    extraSchema: {
      stopPrice: z.number().positive().describe("Trigger price (last traded price) in the instrument's currency."),
      timeValidity: timeValiditySchema,
    },
    summarize: (a) =>
      `LIVE STOP order: ${describeSide(a.quantity as number)} ${a.ticker} triggered at ${a.stopPrice} (${a.timeValidity}). Execute?`,
  });

  registerPlaceTool(server, client, "place_stop_limit_order", "placeStopLimitOrder", {
    title: "Place a stop-limit order",
    description:
      "Place a STOP-LIMIT order: when the last traded price reaches stopPrice, a limit order at limitPrice " +
      "is placed — protects against the slippage of a plain stop order. Positive quantity = buy, negative = sell. " +
      "NOT idempotent — never resend on timeout without checking get_pending_orders first.",
    path: "/api/v0/equity/orders/stop_limit",
    extraSchema: {
      stopPrice: z.number().positive().describe("Trigger price (last traded price) in the instrument's currency."),
      limitPrice: z.number().positive().describe("Price of the limit order placed once the stop triggers."),
      timeValidity: timeValiditySchema,
    },
    summarize: (a) =>
      `LIVE STOP-LIMIT order: ${describeSide(a.quantity as number)} ${a.ticker}, stop ${a.stopPrice} → limit ${a.limitPrice} (${a.timeValidity}). Execute?`,
  });
}
