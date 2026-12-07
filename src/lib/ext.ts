// 크롬 확장(지원 어사이드) 전용 LLM 기능: 공고 추출 / 필드 매칭 / 글자수 압축
import { runClaude } from "./claude";

/** LLM 출력에서 첫 JSON 객체/배열만 꺼낸다 (코드펜스·설명문이 붙어도 견딤) */
export function parseJsonLoose<T>(raw: string): T {
  const text = raw.replace(/```(?:json)?/g, "").trim();
  const start = text.search(/[[{]/);
  if (start === -1) throw new Error("AI 응답에서 JSON을 찾지 못했습니다.");
  const open = text[start];
  const close = open === "{" ? "}" : "]";
  const end = text.lastIndexOf(close);
  if (end <= start) throw new Error("AI 응답 JSON이 잘렸습니다.");
  return JSON.parse(text.slice(start, end + 1)) as T;
}

// ───── 1) 채용공고 추출 ─────

export interface ExtractedPosting {
  company: string;
  industry: string | null;
  job_role: string;
  deadline: string | null;
  /** 직무·자격요건·우대사항 등 JD 원문 발췌 (요약하지 않음) */
  posting: string;
  keywords: string[];
  questions: { text: string; max_length: number | null }[];
}

const EXTRACT_SYSTEM = `당신은 한국 채용공고/입사지원서 페이지에서 정보를 구조화하는 파서입니다.
페이지 텍스트를 읽고 아래 JSON 하나만 출력합니다. 설명문, 코드펜스 금지.

{
  "company": "회사명 (모르면 빈 문자열)",
  "industry": "산업군 한두 단어 또는 null",
  "job_role": "지원 직무명 (모르면 빈 문자열)",
  "deadline": "YYYY-MM-DD 또는 null",
  "posting": "담당업무·자격요건·우대사항·직무 및 업무내용 표 등 JD 부분을 원문 문장 그대로 발췌. 요약하거나 바꿔 쓰지 말 것. 최대 3000자",
  "keywords": ["JD 원문에 실제로 쓰인 핵심 직무 키워드 5~12개, 원문 표기 그대로"],
  "questions": [{"text": "자기소개서 문항 원문 전체", "max_length": 글자수제한숫자 또는 null}]
}

원칙:
- 페이지에 없는 내용은 지어내지 않는다. 없으면 빈 문자열/null/빈 배열.
- 문항의 글자수 제한은 "(1000자 이내)", "최대 700자", "0/1,000" 같은 표기에서 읽는다.
- 메뉴, 푸터, 광고, 다른 공고 목록은 무시한다.`;

export async function extractPosting(input: {
  url: string;
  title: string;
  text: string;
  fieldLabels?: string[];
}): Promise<{ data: ExtractedPosting; costUsd: number | null }> {
  const prompt = `[페이지 URL] ${input.url}
[페이지 제목] ${input.title}
${input.fieldLabels?.length ? `[페이지의 입력칸 라벨]\n${input.fieldLabels.slice(0, 80).join("\n")}\n` : ""}
[페이지 본문]
${input.text.slice(0, 15000)}`;
  const res = await runClaude(prompt, EXTRACT_SYSTEM);
  const d = parseJsonLoose<Partial<ExtractedPosting>>(res.text);
  return {
    costUsd: res.costUsd,
    data: {
      company: (d.company ?? "").trim(),
      industry: d.industry?.trim() || null,
      job_role: (d.job_role ?? "").trim(),
      deadline: /^\d{4}-\d{2}-\d{2}$/.test(d.deadline ?? "") ? d.deadline! : null,
      posting: (d.posting ?? "").trim().slice(0, 3000),
      keywords: Array.isArray(d.keywords) ? d.keywords.filter((k) => typeof k === "string").slice(0, 12) : [],
      questions: Array.isArray(d.questions)
        ? d.questions
            .filter((q) => q && typeof q.text === "string" && q.text.trim())
            .map((q) => ({
              text: q.text.trim(),
              max_length: typeof q.max_length === "number" && q.max_length > 0 ? q.max_length : null,
            }))
        : [],
    },
  };
}

// ───── 2) 규칙으로 못 잡은 필드 매칭 ─────

export interface MatchFieldInput {
  label: string;
  hints?: string;
  kind: string;
  options?: string[];
}

const MATCH_SYSTEM = `당신은 입사지원서 입력칸을 지원자 프로필 항목에 연결하는 분류기입니다.
각 입력칸이 어떤 프로필 키에 해당하는지 판단해 JSON 배열 하나만 출력합니다. 설명문, 코드펜스 금지.

형식: [{"i": 입력칸번호, "key": "프로필 키" 또는 null}]

원칙:
- 확실할 때만 key를 넣는다. 애매하면 null.
- 자기소개서 문항, 동의 항목, 자유서술 칸은 null.
- 비상연락처·보호자 연락처를 본인 휴대폰에 연결하지 않는다.
- 반드시 주어진 키 목록 안에서만 고른다.`;

export async function matchFields(
  fields: MatchFieldInput[],
  keys: { key: string; label: string }[]
): Promise<{ data: (string | null)[]; costUsd: number | null }> {
  const list = fields
    .slice(0, 60)
    .map(
      (f, i) =>
        `${i}. 라벨="${f.label}" 종류=${f.kind}${f.hints ? ` 힌트="${f.hints}"` : ""}${
          f.options?.length ? ` 선택지=[${f.options.slice(0, 12).join(", ")}]` : ""
        }`
    )
    .join("\n");
  const prompt = `[프로필 키 목록]
${keys.map((k) => `${k.key}: ${k.label}`).join("\n")}

[입력칸]
${list}`;
  const res = await runClaude(prompt, MATCH_SYSTEM);
  const arr = parseJsonLoose<{ i: number; key: string | null }[]>(res.text);
  const valid = new Set(keys.map((k) => k.key));
  const out: (string | null)[] = fields.map(() => null);
  for (const r of Array.isArray(arr) ? arr : []) {
    if (typeof r?.i === "number" && r.i >= 0 && r.i < out.length && r.key && valid.has(r.key)) {
      out[r.i] = r.key;
    }
  }
  return { data: out, costUsd: res.costUsd };
}

// ───── 3) 글자수 압축 ─────

export const SHORTEN_SYSTEM = `당신은 자기소개서 편집 전문가입니다. 주어진 답안을 지정된 글자수 이내로 압축합니다.

원칙:
- 핵심 메시지, 구체적 수치·성과는 반드시 보존한다.
- 수식어, 중복 표현, 부연 설명부터 제거한다.
- 두괄식 구조와 논리 흐름을 유지한다.
- 새로운 내용을 추가하지 않는다.

출력: 압축된 답안 본문만. 마크다운·이모지·부연 설명 금지.`;

export function buildShortenPrompt(questionText: string, text: string, goal: number): string {
  return `[자기소개서 문항]
${questionText || "(문항 정보 없음)"}

[현재 답안 (${text.length}자)]
${text}

[요청]
위 답안을 공백 포함 ${goal}자 이내로 압축해줘. 반드시 ${goal}자를 넘지 마.`;
}

/** 글자수 제한 안에 들어올 때까지 최대 2번 압축 */
export async function shortenText(
  questionText: string,
  text: string,
  targetLength: number
): Promise<{ text: string; costUsd: number | null }> {
  let current = text.trim();
  let cost: number | null = null;
  for (let attempt = 0; attempt < 2 && current.length > targetLength; attempt++) {
    // 두 번째 시도는 여유를 두고 더 짧게 요청
    const goal = attempt === 0 ? targetLength : Math.floor(targetLength * 0.9);
    const res = await runClaude(buildShortenPrompt(questionText, current, goal), SHORTEN_SYSTEM);
    current = res.text.trim();
    if (res.costUsd != null) cost = (cost ?? 0) + res.costUsd;
  }
  return { text: current, costUsd: cost };
}
