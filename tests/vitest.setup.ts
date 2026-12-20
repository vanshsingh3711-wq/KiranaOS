import { existsSync } from "node:fs";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const testDbUrl = process.env.DATABASE_URL_TEST;
if (testDbUrl && testDbUrl.includes("_test")) {
  // Append connection_limit=1 if not already specified to avoid PGlite proxy socket saturation
  const url = new URL(testDbUrl);
  if (!url.searchParams.has("connection_limit")) {
    url.searchParams.set("connection_limit", "2");
  }
  process.env.DATABASE_URL = url.toString();
}
