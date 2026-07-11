import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Trading212Client } from "./client.js";
import { log } from "./log.js";
import { buildServer } from "./server.js";

// Streamable-HTTP mode: the user owns the server process (and therefore the
// demo/live choice); MCP clients just attach to the URL. Bound to localhost.
export function serveHttp(client: Trading212Client, port: number): void {
  const transports = new Map<string, StreamableHTTPServerTransport>();

  const httpServer = createServer(async (request, response) => {
    if (!request.url?.startsWith("/mcp")) {
      response.writeHead(404).end("Not found: use /mcp");
      return;
    }

    // route follow-up requests to their session's transport
    const sessionId = request.headers["mcp-session-id"];
    if (typeof sessionId === "string") {
      const transport = transports.get(sessionId);
      if (!transport) {
        response.writeHead(404).end("Unknown or expired mcp-session-id");
        return;
      }
      await transport.handleRequest(request, response);
      return;
    }

    // a request without a session must be an initialize POST — open a session
    if (request.method !== "POST") {
      response.writeHead(400).end("Missing mcp-session-id");
      return;
    }

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: randomUUID,
      onsessioninitialized: (id) => {
        transports.set(id, transport);
        log(`session opened: ${id}`);
      },
      onsessionclosed: (id) => {
        transports.delete(id);
        log(`session closed: ${id}`);
      },
      enableDnsRebindingProtection: true,
      allowedHosts: [`127.0.0.1:${port}`, `localhost:${port}`],
    });

    await buildServer(client).connect(transport);
    await transport.handleRequest(request, response);
  });

  httpServer.listen(port, "127.0.0.1", () => {
    log(`trading212-mcp listening on http://127.0.0.1:${port}/mcp (environment: ${client.env})`);
  });
}
