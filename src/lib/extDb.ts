// 확장(지원 어사이드)용 DB 헬퍼
import { randomUUID } from "node:crypto";
import { getDb } from "./db";
import type { ApplicationWithCompany, EssayQuestion } from "./types";

/** 문항 비교용 정규화: 공백·문장부호·"(1000자 이내)" 같은 글자수 표기 제거 */
export function normQuestion(s: string): string {
  return s
    .replace(/[(\[（【]?\s*(공백\s*포함\s*)?(최대\s*)?[\d,]+\s*자\s*(이내|이하|내외)?\s*[)\]）】]?/g, "")
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .toLowerCase();
}

export function findQuestion(questions: EssayQuestion[], text: string): EssayQuestion | undefined {
  const n = normQuestion(text);
  if (!n) return undefined;
  return (
    questions.find((q) => normQuestion(q.question_text) === n) ||
    questions.find((q) => {
      const m = normQuestion(q.question_text);
      const head = Math.min(30, n.length, m.length);
      return head >= 10 && (m.startsWith(n.slice(0, head)) || n.startsWith(m.slice(0, head)));
    })
  );
}

export async function getOwnedApplication(userId: string, id: string) {
  const db = await getDb();
  return (await db
    .prepare(
      `SELECT a.*, c.name AS company_name, c.industry AS industry
       FROM applications a JOIN companies c ON c.id = a.company_id
       WHERE a.id = ? AND a.user_id = ?`
    )
    .get(id, userId)) as ApplicationWithCompany | undefined;
}

export async function listQuestions(applicationId: string) {
  const db = await getDb();
  return (await db
    .prepare(`SELECT * FROM essay_questions WHERE application_id = ? ORDER BY order_index`)
    .all(applicationId)) as EssayQuestion[];
}

export async function insertQuestion(applicationId: string, text: string, maxLength: number | null) {
  const db = await getDb();
  const { maxOrder } = (await db
    .prepare(`SELECT COALESCE(MAX(order_index), -1) AS maxOrder FROM essay_questions WHERE application_id = ?`)
    .get(applicationId)) as { maxOrder: number };
  const id = randomUUID();
  await db
    .prepare(
      `INSERT INTO essay_questions (id, application_id, question_text, max_length, order_index, source_ids, news) VALUES (?, ?, ?, ?, ?, '[]', '[]')`
    )
    .run(id, applicationId, text.trim(), maxLength, maxOrder + 1);
  return (await db.prepare(`SELECT * FROM essay_questions WHERE id = ?`).get(id)) as EssayQuestion;
}
