import { NextRequest, NextResponse } from "next/server";
import { buildFillPrompt, fillFieldsFromNotion, type FillField } from "@/lib/notionFill";
import { adminSessionOrResponse } from "@/lib/session";

export const maxDuration = 300;

// 노션(내 정보·지원 레퍼런스)으로 지원서의 정형 칸을 한 번에 채울 값 계산. 소유자(관리자) 전용.
export async function POST(req: NextRequest) {
  const session = await adminSessionOrResponse();
  if (session instanceof NextResponse) return session;
  const { fields, mode } = (await req.json()) as { fields?: FillField[]; mode?: "prompt" };
  if (!fields?.length) return NextResponse.json({ data: [] });
  try {
    // 로컬 AI 모드: 노션 조회 + 프롬프트만 돌려주고 생성은 확장 쪽(로컬 Claude)에서
    if (mode === "prompt") return NextResponse.json(await buildFillPrompt(fields));
    return NextResponse.json(await fillFieldsFromNotion(fields));
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
