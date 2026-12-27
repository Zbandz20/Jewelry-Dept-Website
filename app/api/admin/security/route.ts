import { getRecoveryQuestion, isAdmin, setRecoveryQuestion, verifyAdminPassword } from "@/lib/admin";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { isSameOriginAdminRequest } from "@/lib/admin-origin";

export async function GET() {
  if (!(await isAdmin())) return Response.json({ error: "Unauthorized" }, { status: 401 });
  return Response.json({ question: await getRecoveryQuestion() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  if (!isSameOriginAdminRequest(request)) return Response.json({ error: "Invalid request origin." }, { status: 403 });
  if (!(await isAdmin())) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const limit = await checkRateLimit(request, "admin-recovery-change", 6, 15 * 60);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfter);
  const body = await request.json().catch(() => null);
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  const answer = typeof body?.answer === "string" ? body.answer.trim() : "";
  if (question.length < 8 || question.length > 200) return Response.json({ error: "Enter a complete security question (8–200 characters)." }, { status: 400 });
  if (answer.length < 12 || answer.length > 200) return Response.json({ error: "Use a private recovery answer of 12–200 characters." }, { status: 400 });
  if (typeof body?.currentPassword !== "string" || !(await verifyAdminPassword(body.currentPassword))) return Response.json({ error: "The current dashboard password is required." }, { status: 401 });
  await setRecoveryQuestion(question, answer);
  return Response.json({ ok: true });
}
