import { log } from "./log.js";
import { RateLimiter, sleep } from "./ratelimit.js";

export type Environment = "demo" | "live";

const BASE_URLS: Record<Environment, string> = {
  demo: "https://demo.trading212.com",
  live: "https://live.trading212.com",
};

// Documented per-endpoint limits (requests, period) from the Trading 212 OpenAPI spec.
const RATE_LIMITS = {
  accountSummary: { max: 1, periodMs: 5_000 },
  exchanges: { max: 1, periodMs: 30_000 },
  instruments: { max: 1, periodMs: 50_000 },
  pendingOrders: { max: 1, periodMs: 5_000 },
  orderById: { max: 1, periodMs: 1_000 },
  cancelOrder: { max: 50, periodMs: 60_000 },
  placeMarketOrder: { max: 50, periodMs: 60_000 },
  placeLimitOrder: { max: 1, periodMs: 2_000 },
  placeStopOrder: { max: 1, periodMs: 2_000 },
  placeStopLimitOrder: { max: 1, periodMs: 2_000 },
  positions: { max: 1, periodMs: 1_000 },
  historyOrders: { max: 6, periodMs: 60_000 },
  historyDividends: { max: 6, periodMs: 60_000 },
  historyTransactions: { max: 6, periodMs: 60_000 },
  listReports: { max: 1, periodMs: 60_000 },
  requestReport: { max: 1, periodMs: 30_000 },
  listPies: { max: 1, periodMs: 30_000 },
  pieById: { max: 1, periodMs: 5_000 },
  createPie: { max: 1, periodMs: 5_000 },
  updatePie: { max: 1, periodMs: 5_000 },
  deletePie: { max: 1, periodMs: 5_000 },
  duplicatePie: { max: 1, periodMs: 5_000 },
} as const;

export type EndpointKey = keyof typeof RATE_LIMITS;

// A 429 on a GET is retried once if the limit resets within this window.
const MAX_429_WAIT_MS = 30_000;

export interface RequestSpec {
  method: "GET" | "POST" | "DELETE";
  path: string;
  scope: string;
  query?: Record<string, string | number | undefined>;
  body?: unknown;
}

export class Trading212Client {
  private readonly baseUrl: string;
  private readonly authHeader: string;
  private readonly limiters = new Map<EndpointKey, RateLimiter>();

  constructor(
    readonly env: Environment,
    apiKey: string,
    apiSecret: string,
  ) {
    this.baseUrl = BASE_URLS[env];
    this.authHeader = "Basic " + Buffer.from(`${apiKey}:${apiSecret}`).toString("base64");
  }

  // Performs a rate-limited API call and returns the parsed JSON body.
  // Throws an Error with a readable, actionable message on any failure.
  async request(endpoint: EndpointKey, spec: RequestSpec): Promise<unknown> {
    const queuedAt = Date.now();
    await this.limiterFor(endpoint).acquire();
    const waitedMs = Date.now() - queuedAt;
    if (waitedMs > 100) log(`rate limiter: held ${endpoint} for ${waitedMs}ms`);

    const startedAt = Date.now();
    let response = await this.send(spec);

    // Limits are per-account and may be consumed by other clients; retry
    // GETs once after the advertised reset. Order POSTs are documented as
    // non-idempotent and are never retried.
    if (response.status === 429 && spec.method === "GET") {
      const waitMs = resetDelayMs(response);
      if (waitMs !== null && waitMs <= MAX_429_WAIT_MS) {
        log(`429 on ${endpoint}: retrying once in ${waitMs}ms`);
        await sleep(waitMs);
        response = await this.send(spec);
      }
    }

    log(`${spec.method} ${spec.path} → ${response.status} (${Date.now() - startedAt}ms)`);

    const text = await response.text();
    if (!response.ok) {
      throw new Error(describeFailure(response, text, spec.scope, this.env));
    }
    return text ? JSON.parse(text) : { success: true };
  }

  private send(spec: RequestSpec): Promise<Response> {
    const url = new URL(this.baseUrl + spec.path);
    for (const [name, value] of Object.entries(spec.query ?? {})) {
      if (value !== undefined) url.searchParams.set(name, String(value));
    }

    return fetch(url, {
      method: spec.method,
      headers: {
        Authorization: this.authHeader,
        ...(spec.body !== undefined && { "Content-Type": "application/json" }),
      },
      body: spec.body !== undefined ? JSON.stringify(spec.body) : undefined,
    });
  }

  private limiterFor(endpoint: EndpointKey): RateLimiter {
    let limiter = this.limiters.get(endpoint);
    if (!limiter) {
      const { max, periodMs } = RATE_LIMITS[endpoint];
      limiter = new RateLimiter(max, periodMs);
      this.limiters.set(endpoint, limiter);
    }
    return limiter;
  }
}

// Milliseconds until the rate limit resets, from the x-ratelimit-reset header.
function resetDelayMs(response: Response): number | null {
  const reset = Number(response.headers.get("x-ratelimit-reset"));
  if (!Number.isFinite(reset) || reset <= 0) return null;
  return Math.max(reset * 1000 - Date.now(), 0);
}

function describeFailure(response: Response, body: string, scope: string, env: Environment): string {
  const detail = body ? ` Details: ${body}` : "";

  switch (response.status) {
    case 400:
      return `Trading 212 rejected the request (400, failed validation).${detail}`;
    case 401: {
      const prefix = env === "live" ? "T212_LIVE" : "T212_DEMO";
      return `Authentication failed (401). Check ${prefix}_API_KEY and ${prefix}_API_SECRET — note that demo and live use separate keys (current environment: ${env}).`;
    }
    case 403:
      return `The API key is missing the "${scope}" scope (403). Enable it for this key in the Trading 212 app under Settings → API.`;
    case 404:
      return `Not found (404).${detail}`;
    case 408:
      return "The Trading 212 API timed out (408). Reads are safe to retry; for order placement, check pending orders first to avoid a duplicate trade.";
    case 429: {
      const waitMs = resetDelayMs(response);
      const resetNote = waitMs === null ? "" : ` The limit resets in ${Math.ceil(waitMs / 1000)}s.`;
      return `Rate limited by Trading 212 (429). Limits are per-account, so other API clients on the same account count against them.${resetNote}`;
    }
    default:
      return `Trading 212 API error (${response.status}).${detail}`;
  }
}
