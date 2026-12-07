// 노션 "내 정보 (자소서메이트)" + "지원 레퍼런스" DB를 읽어 지원서 채우기 재료로 만든다.
// 소유자 개인 노션이므로 관리자 계정에서만 쓴다(라우트에서 검사).
import { fetchBlocksText, notionFetch } from "./notion";

const PROFILE_DB = process.env.NOTION_PROFILE_DB_ID?.trim() || "34ac29d0d8d1464fa66aa97e5cb1f44d";
const REFERENCE_DB = process.env.NOTION_REFERENCE_DB_ID?.trim() || "3a3a0ccf00da4df38b4edc53acc83a72";
const CACHE_MS = 10 * 60 * 1000;

interface Prop {
  type: string;
  title?: { plain_text: string }[];
  rich_text?: { plain_text: string }[];
  select?: { name: string } | null;
  multi_select?: { name: string }[];
  date?: { start: string; end: string | null } | null;
  checkbox?: boolean;
}
interface DbPage {
  id: string;
  properties: Record<string, Prop>;
  last_edited_time: string;
}

export interface ProfileEntry {
  title: string;
  category: string;
  period: string;
  org: string;
  skills: string[];
  domains: string[];
  outcome: string;
  body: string;
}
export interface ReferenceDoc {
  title: string;
  kind: string;
  company: string;
  submitted: boolean;
  date: string;
  body: string;
}
export interface NotionProfile {
  entries: ProfileEntry[];
  references: ReferenceDoc[];
  loadedAt: number;
}

function text(p?: Prop): string {
  if (!p) return "";
  switch (p.type) {
    case "title":
      return (p.title ?? []).map((t) => t.plain_text).join("");
    case "rich_text":
      return (p.rich_text ?? []).map((t) => t.plain_text).join("");
    case "select":
      return p.select?.name ?? "";
    case "multi_select":
      return (p.multi_select ?? []).map((o) => o.name).join(", ");
    case "date":
      return p.date ? (p.date.end ? `${p.date.start} ~ ${p.date.end}` : p.date.start) : "";
    case "checkbox":
      return p.checkbox ? "예" : "아니오";
    default:
      return "";
  }
}

async function queryAll(dbId: string): Promise<DbPage[]> {
  const out: DbPage[] = [];
  let cursor: string | undefined;
  do {
    let data: { results: DbPage[]; has_more: boolean; next_cursor: string | null };
    try {
      data = (await notionFetch(`/databases/${dbId}/query`, "POST", {
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      })) as typeof data;
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.includes("찾을 수 없습니다")) {
        throw new Error(
          `노션 DB(${dbId === PROFILE_DB ? "내 정보 (자소서메이트)" : "지원 레퍼런스"})에 접근할 수 없습니다. 노션에서 그 DB 오른쪽 위 ⋯ → 연결(Connections) → 자소서메이트 Integration을 추가하세요.`
        );
      }
      throw err;
    }
    out.push(...data.results);
    cursor = data.has_more ? (data.next_cursor ?? undefined) : undefined;
  } while (cursor);
  return out;
}

/** 동시 3개씩 (노션 API 초당 3회 제한) */
async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

async function bodyOf(id: string): Promise<string> {
  try {
    return (await fetchBlocksText(id, 0)).join("\n");
  } catch {
    return "";
  }
}

declare global {
  var __notionProfileCache: NotionProfile | undefined;
}

export async function loadNotionProfile(force = false): Promise<NotionProfile> {
  // 테스트용: 실제 노션 대신 JSON 파일 사용 (로컬 e2e 전용)
  if (process.env.NOTION_PROFILE_FIXTURE && process.env.NODE_ENV !== "production") {
    const fs = await import("node:fs");
    const data = JSON.parse(fs.readFileSync(process.env.NOTION_PROFILE_FIXTURE, "utf8"));
    return { ...data, loadedAt: Date.now() } as NotionProfile;
  }
  if (!process.env.NOTION_API_KEY) throw new Error("NOTION_API_KEY가 설정되지 않았습니다.");
  const cached = globalThis.__notionProfileCache;
  if (!force && cached && Date.now() - cached.loadedAt < CACHE_MS) return cached;

  const [profilePages, refPages] = await Promise.all([queryAll(PROFILE_DB), queryAll(REFERENCE_DB)]);

  const entries = await mapLimit(profilePages, 3, async (p) => ({
    title: text(p.properties["제목"]),
    category: text(p.properties["카테고리"]),
    period: text(p.properties["기간"]),
    org: text(p.properties["소속기관"]),
    skills: text(p.properties["기술스택"]).split(", ").filter(Boolean),
    domains: text(p.properties["산업/도메인"]).split(", ").filter(Boolean),
    outcome: text(p.properties["핵심성과"]),
    body: await bodyOf(p.id),
  }));

  // 지원 레퍼런스: 이력서 원문, 작성 가이드, 최종 제출한 자소서(최근 4개)만 본문까지 읽는다
  const refs = refPages.map((p) => ({
    page: p,
    title: text(p.properties["제목"]),
    kind: text(p.properties["구분"]),
    company: text(p.properties["회사명"]),
    submitted: p.properties["최종 제출 여부"]?.checkbox ?? false,
    date: text(p.properties["제출일"]) || p.last_edited_time.slice(0, 10),
  }));
  const essays = refs
    .filter((r) => r.kind === "자소서" && r.submitted)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 4);
  const picked = [...refs.filter((r) => r.kind === "이력서" || r.kind === "작성 가이드"), ...essays];
  const references = await mapLimit(picked, 3, async (r) => ({
    title: r.title,
    kind: r.kind,
    company: r.company,
    submitted: r.submitted,
    date: r.date,
    body: await bodyOf(r.page.id),
  }));

  const profile = { entries, references, loadedAt: Date.now() };
  globalThis.__notionProfileCache = profile;
  return profile;
}

export function formatEntry(e: ProfileEntry, bodyLimit: number): string {
  const meta = [
    e.period && `기간: ${e.period}`,
    e.org && `소속: ${e.org}`,
    e.domains.length && `산업/도메인: ${e.domains.join(", ")}`,
    e.skills.length && `기술: ${e.skills.join(", ")}`,
    e.outcome && `핵심성과: ${e.outcome}`,
  ]
    .filter(Boolean)
    .join(" / ");
  const body = e.body.length > bodyLimit ? `${e.body.slice(0, bodyLimit)}…` : e.body;
  return `### [${e.category}] ${e.title}\n${meta}${body ? `\n${body}` : ""}`;
}
