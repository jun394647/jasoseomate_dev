import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { sessionOrResponse } from "@/lib/session";

// 확장에서 연결 상태 확인용
export async function GET() {
  const session = await sessionOrResponse();
  if (session instanceof NextResponse) return session;
  const db = await getDb();
  const row = (await db.prepare(`SELECT name, token_balance FROM users WHERE id = ?`).get(session.id)) as
    | { name: string | null; token_balance: number }
    | undefined;
  return NextResponse.json({
    email: session.email,
    name: row?.name ?? null,
    role: session.role,
    tokenBalance: session.role === "admin" ? null : row?.token_balance ?? 0,
  });
}
