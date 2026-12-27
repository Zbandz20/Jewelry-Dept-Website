import { NextResponse } from "next/server";
import { cancelPasswordReset, consumePasswordReset, getRecoveryQuestion, issuePasswordReset, verifyRecoveryAnswer } from "@/lib/admin";
import { sendTransactionalEmail } from "@/lib/email";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { isSameOriginAdminRequest } from "@/lib/admin-origin";

const privateHeaders = { "Cache-Control": "no-store" };
export const dynamic = "force-dynamic";

function recoveryEmail() {
  const email = process.env.ADMIN_EMAIL?.trim() || "";
  return process.env.RESEND_API_KEY && process.env.EMAIL_FROM && email.includes("@") ? email : "";
}

export async function GET() {
  if (recoveryEmail()) return Response.json({ mode: "email", configured: true }, { headers: privateHeaders });
  const questionReady = Boolean(await getRecoveryQuestion());
  return Response.json({ mode: questionReady ? "question" : "unavailable", configured: questionReady }, { headers: privateHeaders });
}

export async function POST(request: Request) {
  if (!isSameOriginAdminRequest(request)) return Response.json({ error: "Invalid request origin." }, { status: 403 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return Response.json({ error: "Invalid recovery request." }, { status: 400, headers: privateHeaders });
  const action = String(body.action || "request");

  if (action === "request") {
    const limit = await checkRateLimit(request, "admin-recovery-request", 3, 30 * 60);
    if (!limit.allowed) return rateLimitResponse(limit.retryAfter);
    const email = recoveryEmail();
    if (email) {
      const token = await issuePasswordReset();
      const resetUrl = new URL("/admin/reset", "https://jewelrydept.co");
      resetUrl.searchParams.set("token", token);
      const result = await sendTransactionalEmail({
        to: email,
        subject: "Jewelry Dept. management password reset",
        html: `<div style="font-family:Arial,sans-serif;color:#111"><h1>Reset management access</h1><p>This link expires in 30 minutes and can be used once.</p><p><a href="${resetUrl.toString()}" style="display:inline-block;padding:14px 20px;background:#111;color:#fff;text-decoration:none">Reset password</a></p><p>If you did not request this, ignore this email.</p></div>`,
      }).catch(() => null);
      if (!result?.sent) {
        await cancelPasswordReset(token);
        return Response.json({ error: "Recovery email could not be sent. Try again later or check the verified sender settings." }, { status: 503, headers: privateHeaders });
      }
      return Response.json({ ok: true, mode: "email", message: "A secure reset link has been sent to the management email." }, { headers: privateHeaders });
    }
    const question = await getRecoveryQuestion();
    if (!question) return NextResponse.json({ error: "Password recovery is not configured. Sign in and save a security question in the Security tab." }, { status: 503 });
    return Response.json({ ok: true, mode: "question", question }, { headers: privateHeaders });
  }

  if (action === "verify-answer") {
    const limit = await checkRateLimit(request, "admin-recovery-answer", 5, 30 * 60);
    if (!limit.allowed) return rateLimitResponse(limit.retryAfter);
    if (recoveryEmail()) {
      return NextResponse.json({ error: "Use the secure reset link sent to the management email." }, { status: 400 });
    }
    const answer = String(body.answer || "");
    if (answer.trim().length < 3 || answer.length > 200 || !(await verifyRecoveryAnswer(answer))) {
      return NextResponse.json({ error: "That answer did not match." }, { status: 401 });
    }
    return Response.json({ ok: true, token: await issuePasswordReset() }, { headers: privateHeaders });
  }

  if (action === "reset") {
    const limit = await checkRateLimit(request, "admin-recovery-reset", 6, 15 * 60);
    if (!limit.allowed) return rateLimitResponse(limit.retryAfter);
    const token = typeof body.token === "string" ? body.token : "";
    const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
    if (newPassword.length < 12 || newPassword.length > 128) return NextResponse.json({ error: "Use a password between 12 and 128 characters." }, { status: 400, headers: privateHeaders });
    if (!(await consumePasswordReset(token, newPassword))) return NextResponse.json({ error: "That reset link is invalid, expired, or already used." }, { status: 400, headers: privateHeaders });
    const response = NextResponse.json({ ok: true }, { headers: privateHeaders });
    response.cookies.set("jd_admin", "", { httpOnly: true, secure: true, sameSite: "strict", maxAge: 0, path: "/" });
    return response;
  }

  return NextResponse.json({ error: "Invalid recovery action." }, { status: 400 });
}
