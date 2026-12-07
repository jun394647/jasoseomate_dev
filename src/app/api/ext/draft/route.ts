import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { shortenText } from "@/lib/ext";
import { findQuestion, getOwnedApplication, insertQuestion, listQuestions } from "@/lib/extDb";
import { generateEssayDraft } from "@/lib/generate";
import { sessionOrResponse } from "@/lib/session";
import { withTokenCharge, InsufficientTokensError } from "@/lib/tokens";

export const maxDuration = 300;

// 페이지의 문항 → (없으면 지원 건에 문항 추가) → RAG 초안 생성 → 글자수 초과 시 자동 압축
export async function POST(req: NextRequest) {
  const session = await sessionOrResponse();
  if (session instanceof NextResponse) return session;
  const { application_id, question_text, max_length } = (await req.json()) as {
    application_id?: string;
    question_text?: string;
    max_length?: number | null;
  };
  if (!application_id || !question_text?.trim()) {
    return NextResponse.json({ error: "application_id와 question_text가 필요합니다." }, { status: 400 });
  }
  if (!(await getOwnedApplication(session.id, application_id))) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const db = await getDb();
  let question = findQuestion(await listQuestions(application_id), question_text);
  if (!question) question = await insertQuestion(application_id, question_text, max_length || null);
  else if (max_length && !question.max_length) {
    await db.prepare(`UPDATE essay_questions SET max_length = ? WHERE id = ?`).run(max_length, question.id);
    question.max_length = max_length;
  }
  const limit = question.max_length || max_length || null;

  try {
    const { text, costUsd, shortened } = await withTokenCharge(session.id, session.role, "essay_generate", async () => {
      const draft = await generateEssayDraft(session.id, question!.id);
      if (limit && draft.text.length > limit) {
        const s = await shortenText(question!.question_text, draft.text, limit);
        return { text: s.text, costUsd: (draft.costUsd ?? 0) + (s.costUsd ?? 0) || null, shortened: true };
      }
      return { ...draft, shortened: false };
    });

    await db
      .prepare(`UPDATE essay_questions SET content = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(text, question.id);
    await db
      .prepare(`INSERT INTO essay_versions (id, question_id, content, source, cost_usd) VALUES (?, ?, ?, 'ai', ?)`)
      .run(randomUUID(), question.id, text, costUsd);

    return NextResponse.json({ question_id: question.id, text, length: text.length, max_length: limit, shortened });
  } catch (err) {
    if (err instanceof InsufficientTokensError) return NextResponse.json({ error: err.message }, { status: 402 });
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
