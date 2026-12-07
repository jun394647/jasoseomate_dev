import { NextRequest, NextResponse } from "next/server";
import { shortenText } from "@/lib/ext";
import { sessionOrResponse } from "@/lib/session";
import { withTokenCharge, InsufficientTokensError } from "@/lib/tokens";

export const maxDuration = 300;

// 패널에서 편집 중인 텍스트를 그대로 받아 압축 (DB 저장 안 함)
export async function POST(req: NextRequest) {
  const session = await sessionOrResponse();
  if (session instanceof NextResponse) return session;
  const { question_text, text, target_length } = (await req.json()) as {
    question_text?: string;
    text?: string;
    target_length?: number;
  };
  if (!text?.trim() || !target_length || target_length < 50) {
    return NextResponse.json({ error: "text와 target_length(50자 이상)가 필요합니다." }, { status: 400 });
  }
  if (text.trim().length <= target_length) return NextResponse.json({ text: text.trim(), costUsd: null });
  try {
    const result = await withTokenCharge(session.id, session.role, "essay_rewrite", () =>
      shortenText(question_text ?? "", text, target_length)
    );
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof InsufficientTokensError) return NextResponse.json({ error: err.message }, { status: 402 });
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
