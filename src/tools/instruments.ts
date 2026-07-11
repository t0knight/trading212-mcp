import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Trading212Client } from "../client.js";
import { log } from "../log.js";
import { runTool } from "../results.js";

const INSTRUMENT_TYPES = [
  "CRYPTOCURRENCY",
  "ETF",
  "FOREX",
  "FUTURES",
  "INDEX",
  "STOCK",
  "WARRANT",
  "CRYPTO",
  "CVR",
  "CORPACT",
] as const;

interface TradableInstrument {
  ticker: string;
  type: string;
  name?: string;
  shortName?: string;
  isin?: string;
  currencyCode?: string;
  extendedHours?: boolean;
  maxOpenQuantity?: number;
  addedOn?: string;
  workingScheduleId?: number;
}

// The full catalogue is ~10k entries and the endpoint allows 1 request per
// 50 seconds, so it is cached and searched locally. The API itself only
// refreshes the data every 10 minutes.
const CACHE_TTL_MS = 10 * 60_000;

let cache: { fetchedAt: number; items: TradableInstrument[] } | null = null;

async function fetchInstruments(client: Trading212Client): Promise<TradableInstrument[]> {
  if (cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS) return cache.items;

  const items = (await client.request("instruments", {
    method: "GET",
    path: "/api/v0/equity/metadata/instruments",
    scope: "metadata",
  })) as TradableInstrument[];

  cache = { fetchedAt: Date.now(), items };
  log(`instrument catalogue fetched: ${items.length} instruments (cached 10min)`);
  return items;
}

// every whitespace-separated term must match at least one field, so
// "vanguard all-world" finds "Vanguard FTSE All-World"
function matchesQuery(instrument: TradableInstrument, terms: string[]): boolean {
  const fields = [instrument.ticker, instrument.name, instrument.shortName, instrument.isin]
    .filter((field): field is string => field !== undefined)
    .map((field) => field.toLowerCase());

  return terms.every((term) => fields.some((field) => field.includes(term)));
}

export function registerInstrumentTools(server: McpServer, client: Trading212Client): void {
  server.registerTool(
    "search_instruments",
    {
      title: "Search tradable instruments",
      description:
        "Search the ~10,000 instruments tradable on Trading 212 by ticker, name, or ISIN. " +
        "Returns matches with the T212 ticker (e.g. AAPL_US_EQ) needed by every order and filter parameter. " +
        "The catalogue is cached locally for 10 minutes. Results are truncated to `limit` — refine the " +
        "query rather than paging. For exchange opening hours use get_exchanges.",
      inputSchema: {
        query: z
          .string()
          .optional()
          .describe(
            "Case-insensitive search against ticker, name, short name, and ISIN; every word must match, e.g. 'vanguard all-world'. Omit to list from the top (rarely useful).",
          ),
        type: z
          .enum(INSTRUMENT_TYPES)
          .optional()
          .describe("Only return instruments of this type, e.g. STOCK or ETF."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(200)
          .default(50)
          .describe("Max results to return. Hard cap at 200."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ query, type, limit }) =>
      runTool(client.env, async () => {
        const all = await fetchInstruments(client);

        const terms = query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
        const matches = all.filter(
          (instrument) =>
            (type === undefined || instrument.type === type) &&
            (terms.length === 0 || matchesQuery(instrument, terms)),
        );

        return {
          totalMatches: matches.length,
          showing: Math.min(matches.length, limit),
          instruments: matches.slice(0, limit),
        };
      }),
  );

  server.registerTool(
    "get_exchanges",
    {
      title: "Get exchanges and trading hours",
      description:
        "List all exchanges with their working schedules (open/close/break/pre-market/after-hours events). " +
        "Instruments reference these schedules via workingScheduleId. Rate limit: 1 request per 30 seconds.",
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    () =>
      runTool(client.env, () =>
        client.request("exchanges", {
          method: "GET",
          path: "/api/v0/equity/metadata/exchanges",
          scope: "metadata",
        }),
      ),
  );
}
