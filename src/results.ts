import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { Environment } from "./client.js";
import { log } from "./log.js";

// Runs a tool body, wrapping success as environment-tagged JSON and any
// thrown error as an isError result so the transport never crashes.
export async function runTool(env: Environment, body: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const data = await body();
    return {
      content: [{ type: "text", text: JSON.stringify({ environment: env, data }, null, 2) }],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(`tool error: ${message}`);
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify({ environment: env, error: message }, null, 2) }],
    };
  }
}

export function textResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }] };
}
