import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import type { ExtractedPosting } from "@/lib/ext";
import { findQuestion, getOwnedApplication, insertQuestion, listQuestions } from "@/lib/extDb";
import { sessionOrResponse } from "@/lib/session";

// 추출한 공고를 지원 건으로 저장. 기존 지원 건이 있으면 거기에 비어 있는 것만 보탠다(덮어쓰지 않음).
export async function POST(req: NextRequest) {
  const session = await sessionOrResponse();
  if (session instanceof NextResponse) return session;
  const { application_id, url, data } = (await req.json()) as {
    application_id?: string;
    url?: string;
    data?: ExtractedPosting;
  };
  if (!data) return NextResponse.json({ error: "data가 필요합니다." }, { status: 400 });

  const db = await getDb();
  let appId = application_id;
  let created = false;

  if (appId) {
    if (!(await getOwnedApplication(session.id, appId))) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
  } else {
    const company = data.company?.trim();
    const role = data.job_role?.trim();
    if (!company || !role) {
      return NextResponse.json({ error: "회사명과 직무가 필요합니다. 패널에서 직접 입력하세요." }, { status: 400 });
    }
    let c = (await db
      .prepare(`SELECT id FROM companies WHERE user_id = ? AND lower(name) = lower(?)`)
      .get(session.id, company)) as { id: string } | undefined;
    if (!c) {
      c = { id: randomUUID() };
      await db
        .prepare(`INSERT INTO companies (id, user_id, name, industry) VALUES (?, ?, ?, ?)`)
        .run(c.id, session.id, company, data.industry || null);
    }
    const existing = (await db
      .prepare(`SELECT id FROM applications WHERE user_id = ? AND company_id = ? AND lower(job_role) = lower(?)`)
      .get(session.id, c.id, role)) as { id: string } | undefined;
    if (existing) {
      appId = existing.id;
    } else {
      appId = randomUUID();
      created = true;
      await db
        .prepare(
          `INSERT INTO applications (id, user_id, company_id, job_role, status, deadline) VALUES (?, ?, ?, ?, 'preparing', ?)`
        )
        .run(appId, session.id, c.id, role, data.deadline || null);
    }
  }

  const app = (await getOwnedApplication(session.id, appId))!;
  let postingSaved = false;
  if (!app.posting?.trim() && data.posting?.trim()) {
    const posting =
      data.posting.trim() + (data.keywords?.length ? `\n\n[JD 핵심 키워드] ${data.keywords.join(", ")}` : "");
    await db
      .prepare(`UPDATE applications SET posting = ?, posting_url = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(posting, url || null, appId);
    postingSaved = true;
  }

  const questions = await listQuestions(appId);
  let addedQuestions = 0;
  for (const q of data.questions ?? []) {
    if (!q.text?.trim() || findQuestion(questions, q.text)) continue;
    questions.push(await insertQuestion(appId, q.text, q.max_length ?? null));
    addedQuestions++;
  }

  return NextResponse.json({
    application: await getOwnedApplication(session.id, appId),
    questions,
    created,
    postingSaved,
    addedQuestions,
  });
}
