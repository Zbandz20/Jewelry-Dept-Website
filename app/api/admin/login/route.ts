import { NextResponse } from "next/server";
import { adminSessionMaxAge, startAdminSession } from "@/lib/admin";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { isSameOriginAdminRequest } from "@/lib/admin-origin";

export async function POST(request: Request) {
  if (!isSameOriginAdminRequest(request)) return Response.json({ error: "Invalid request origin." }, { status: 403 });
  const limit = await checkRateLimit(request, "admin-login", 10, 15 * 60);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfter);
  const body = await request.json().catch(() => null);
  const password = typeof body?.password === "string" ? body.password : "";
  const token = password && password.length <= 512 ? await startAdminSession(password) : null;
  if (!token) {
    return NextResponse.json({ error: "Incorrect password" }, { status: 401 });
  }
  const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  response.cookies.set("jd_admin", token, {
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    maxAge: adminSessionMaxAge,
    path: "/",
  });
  return response;
}
