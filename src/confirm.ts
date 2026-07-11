import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Trading212Client } from "./client.js";
import { log } from "./log.js";

export const confirmedSchema = z
  .boolean()
  .optional()
  .describe(
    "Only used on the LIVE environment by clients without elicitation support: set true only after the user has explicitly approved this exact action. Ignored on demo.",
  );

// Asks the user to approve a live mutation before it is sent. Returns null to
// proceed, or the message to return instead of executing. Demo actions and
// calls pre-approved via `confirmed` proceed directly.
export async function confirmLive(
  server: McpServer,
  client: Trading212Client,
  confirmed: boolean | undefined,
  summary: string,
): Promise<string | null> {
  if (client.env !== "live" || confirmed === true) return null;

  // clients without elicitation support get a relay-and-retry instruction
  if (!server.server.getClientCapabilities()?.elicitation) {
    return `Not executed. This is the LIVE account, so explicit approval is needed. Ask the user to approve: "${summary}" — if they approve, call this tool again with confirmed: true.`;
  }

  log(`live confirmation requested: ${summary}`);
  const result = await server.server.elicitInput({
    message: summary,
    requestedSchema: {
      type: "object",
      properties: {
        confirm: { type: "boolean", title: "Confirm", description: summary },
      },
      required: ["confirm"],
    },
  });

  const approved = result.action === "accept" && result.content?.confirm === true;
  log(`live confirmation ${approved ? "approved" : "declined"}`);
  if (approved) return null;
  return "Not executed: the user declined the confirmation.";
}
