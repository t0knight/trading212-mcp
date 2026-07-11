// Timestamped logging to stderr — stdout carries the MCP protocol in stdio
// mode, so it must never receive log output.
export function log(message: string): void {
  console.error(`[${new Date().toISOString()}] ${message}`);
}
