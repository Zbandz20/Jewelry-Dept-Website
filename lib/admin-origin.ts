export function isSameOriginAdminRequest(request: Request) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  return !origin || origin === new URL(request.url).origin;
}
