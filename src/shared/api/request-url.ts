export function resolveRequestBaseUrl(request?: Request | null): string | undefined {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  if (!request) {
    return undefined;
  }
  const originHeader = request.headers.get("origin")?.trim();
  if (originHeader) {
    return originHeader.replace(/\/+$/, "");
  }
  const hostHeader =
    request.headers.get("x-forwarded-host")?.trim() ?? request.headers.get("host")?.trim();
  if (!hostHeader) {
    return undefined;
  }
  const protoHeader = request.headers.get("x-forwarded-proto")?.trim() || "http";
  return `${protoHeader}://${hostHeader}`.replace(/\/+$/, "");
}
