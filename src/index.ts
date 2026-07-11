#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Trading212Client, type Environment } from "./client.js";
import { serveHttp } from "./http.js";

const DEFAULT_PORT = 8212;

// load credentials from the project-root .env if present (KEY=value lines,
// export prefixes and CRLF tolerated); real environment variables win
function loadDotenv(): void {
  const path = join(dirname(fileURLToPath(import.meta.url)), "..", ".env");
  if (!existsSync(path)) return;

  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = line.replace(/\r$/, "").match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2];
  }
}

// resolve environment: --env flag wins over T212_ENV; default is the
// paper-trading demo account so real money is only touched deliberately
function parseEnvironment(argv: string[]): Environment {
  const flagIndex = argv.indexOf("--env");
  const value = flagIndex !== -1 ? argv[flagIndex + 1] : (process.env.T212_ENV ?? "demo");

  if (value !== "demo" && value !== "live") {
    console.error(`Invalid environment "${value}": use --env demo or --env live (or T212_ENV).`);
    process.exit(1);
  }
  return value;
}

function parsePort(argv: string[]): number {
  const flagIndex = argv.indexOf("--port");
  if (flagIndex === -1) return DEFAULT_PORT;

  const port = Number(argv[flagIndex + 1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`Invalid port "${argv[flagIndex + 1]}".`);
    process.exit(1);
  }
  return port;
}

loadDotenv();
const args = process.argv.slice(2);
const env = parseEnvironment(args);

// each environment has its own key pair; required up front so
// misconfiguration fails at startup
const prefix = env === "live" ? "T212_LIVE" : "T212_DEMO";
const apiKey = process.env[`${prefix}_API_KEY`];
const apiSecret = process.env[`${prefix}_API_SECRET`];
if (!apiKey || !apiSecret) {
  console.error(
    `${prefix}_API_KEY and ${prefix}_API_SECRET must be set for the ${env} environment. Generate them in the Trading 212 app under Settings → API (Beta) — demo and live use separate keys.`,
  );
  process.exit(1);
}

const client = new Trading212Client(env, apiKey, apiSecret);

// the user-launched HTTP server owns the demo/live choice; clients only attach
serveHttp(client, parsePort(args));
