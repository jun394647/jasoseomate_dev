import { NextRequest, NextResponse } from "next/server";
import { fillFieldsFromNotion, type FillField } from "@/lib/notionFill";
import { adminSessionOrResponse } from "@/lib/session";

export const maxDuration = 300;

// 노션(내 정보·지원 레퍼런스)으로 지원서의 정형 칸을 한 번에 채울 값 계산. 소유자(관리자) 전용.
export async function POST(req: NextRequest) {
  const session = await adminSessionOrResponse();
  if (session instanceof NextResponse) return session;
  const { fields } = (await req.json()) as { fields?: FillField[] };
  if (!fields?.length) return NextResponse.json({ data: [] });
  try {
    return NextResponse.json(await fillFieldsFromNotion(fields));
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
