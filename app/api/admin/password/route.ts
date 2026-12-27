import { NextResponse } from "next/server";
import { changeAdminPassword, isAdmin } from "@/lib/admin";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { isSameOriginAdminRequest } from "@/lib/admin-origin";

export async function POST(request: Request) {
  if (!isSameOriginAdminRequest(request)) return Response.json({ error: "Invalid request origin." }, { status: 403 });
  if (!(await isAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const limit = await checkRateLimit(request, "admin-password-change", 6, 15 * 60);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfter);
  const body = await request.json().catch(() => null);
  const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";
  if (newPassword.length < 12 || newPassword.length > 128 || newPassword === currentPassword) {
    return NextResponse.json({ error: "Choose a different password between 12 and 128 characters." }, { status: 400 });
  }
  if (!currentPassword || currentPassword.length > 512 || !(await changeAdminPassword(currentPassword, newPassword))) {
    return NextResponse.json({ error: "Current password is incorrect or has changed. Sign in and try again." }, { status: 401 });
  }
  const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  response.cookies.set("jd_admin", "", {
    httpOnly: true, secure: true, sameSite: "strict", maxAge: 0, path: "/",
  });
  return response;
}
