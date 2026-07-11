import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Trading212Client } from "./client.js";
import { registerAccountTools } from "./tools/accounts.js";
import { registerInstrumentTools } from "./tools/instruments.js";
import { registerOrderTools } from "./tools/orders.js";
import { registerPieTools } from "./tools/pies.js";
import { registerPositionTools } from "./tools/positions.js";
import { registerHistoryTools } from "./tools/history.js";

export function buildServer(client: Trading212Client): McpServer {
  const server = new McpServer({ name: "trading212", version: "0.1.0" });

  registerAccountTools(server, client);
  registerInstrumentTools(server, client);
  registerOrderTools(server, client);
  registerPositionTools(server, client);
  registerHistoryTools(server, client);
  registerPieTools(server, client);

  return server;
}
