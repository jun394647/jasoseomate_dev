import { NextRequest, NextResponse } from "next/server";
import { sessionOrResponse } from "@/lib/session";
import { getOwnedApplication, listQuestions } from "@/lib/extDb";

export async function GET(_req: NextRequest, ctx: RouteContext<"/api/ext/applications/[id]">) {
  const session = await sessionOrResponse();
  if (session instanceof NextResponse) return session;
  const { id } = await ctx.params;
  const application = await getOwnedApplication(session.id, id);
  if (!application) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ application, questions: await listQuestions(id) });
}
