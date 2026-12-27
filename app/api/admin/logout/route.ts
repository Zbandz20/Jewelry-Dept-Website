import { NextResponse } from "next/server";
import { revokeAdminSession } from "@/lib/admin";
import { isSameOriginAdminRequest } from "@/lib/admin-origin";

export async function POST(request: Request) {
  if (!isSameOriginAdminRequest(request)) return Response.json({ error: "Invalid request origin." }, { status: 403 });
  await revokeAdminSession();
  const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  response.cookies.set("jd_admin", "", { httpOnly: true, secure: true, sameSite: "strict", maxAge: 0, path: "/" });
  return response;
}
