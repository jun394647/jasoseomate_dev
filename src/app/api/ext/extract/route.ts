import { NextRequest, NextResponse } from "next/server";
import { extractPosting } from "@/lib/ext";
import { sessionOrResponse } from "@/lib/session";
import { withTokenCharge, InsufficientTokensError } from "@/lib/tokens";

export const maxDuration = 300;

// 현재 페이지 텍스트 → 회사/직무/JD/문항 구조화 (저장하지 않음)
export async function POST(req: NextRequest) {
  const session = await sessionOrResponse();
  if (session instanceof NextResponse) return session;
  const { url, title, text, fieldLabels } = (await req.json()) as {
    url?: string;
    title?: string;
    text?: string;
    fieldLabels?: string[];
  };
  if (!text?.trim()) return NextResponse.json({ error: "페이지 본문이 비어 있습니다." }, { status: 400 });
  try {
    const result = await withTokenCharge(session.id, session.role, "ext_extract", () =>
      extractPosting({ url: url ?? "", title: title ?? "", text, fieldLabels })
    );
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof InsufficientTokensError) return NextResponse.json({ error: err.message }, { status: 402 });
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
