import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getOwnedApplication } from "@/lib/extDb";
import { buildEssayPrompt, essayFromNotion } from "@/lib/notionFill";
import { adminSessionOrResponse } from "@/lib/session";

export const maxDuration = 300;

// 노션 기록만으로 자소서 문항 답안 작성. 소유자(관리자) 전용.
export async function POST(req: NextRequest) {
  const session = await adminSessionOrResponse();
  if (session instanceof NextResponse) return session;
  const { question, max_length, application_id, page_text, mode } = (await req.json()) as {
    mode?: "prompt";
    question?: string;
    max_length?: number | null;
    application_id?: string;
    page_text?: string;
  };
  if (!question?.trim()) return NextResponse.json({ error: "question이 필요합니다." }, { status: 400 });

  let company: string | undefined;
  let jobRole: string | undefined;
  let posting: string | undefined;
  if (application_id) {
    const app = await getOwnedApplication(session.id, application_id);
    if (app) {
      company = app.company_name;
      jobRole = app.job_role;
      const db = await getDb();
      const row = (await db.prepare(`SELECT posting FROM applications WHERE id = ?`).get(app.id)) as
        | { posting: string }
        | undefined;
      posting = row?.posting || undefined;
    }
  }
  const input = { question, maxLength: max_length || null, company, jobRole, posting, pageText: page_text };
  try {
    if (mode === "prompt") return NextResponse.json(await buildEssayPrompt(input));
    return NextResponse.json(await essayFromNotion(input));
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
