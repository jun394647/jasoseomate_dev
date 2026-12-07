import { NextRequest, NextResponse } from "next/server";
import { matchFields, type MatchFieldInput } from "@/lib/ext";
import { sessionOrResponse } from "@/lib/session";
import { withTokenCharge, InsufficientTokensError } from "@/lib/tokens";

export const maxDuration = 120;

export async function POST(req: NextRequest) {
  const session = await sessionOrResponse();
  if (session instanceof NextResponse) return session;
  const { fields, keys } = (await req.json()) as {
    fields?: MatchFieldInput[];
    keys?: { key: string; label: string }[];
  };
  if (!fields?.length || !keys?.length) return NextResponse.json({ data: [] });
  try {
    const result = await withTokenCharge(session.id, session.role, "ext_match", () => matchFields(fields, keys));
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof InsufficientTokensError) return NextResponse.json({ error: err.message }, { status: 402 });
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
