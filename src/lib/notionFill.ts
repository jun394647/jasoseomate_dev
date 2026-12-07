// 노션 데이터로 지원서 채우기: (1) 인적사항·학력·자격 등 정형 칸 일괄 매핑 (2) 자소서 문항 작성
import { runClaude } from "./claude";
import { parseJsonLoose, shortenText } from "./ext";
import { formatEntry, loadNotionProfile, type NotionProfile } from "./notionProfile";

export interface FillField {
  label: string;
  section?: string;
  kind: string;
  inputType?: string;
  hints?: string;
  options?: string[];
  maxLength?: number;
}

const FILL_SYSTEM = `당신은 입사지원서 입력칸을 지원자의 노션 기록으로 채우는 도우미입니다.
JSON 배열 하나만 출력합니다. 설명문, 코드펜스 금지.

형식: [{"i": 칸번호, "value": "넣을 값", "source": "근거가 된 노션 페이지 제목"}]

원칙:
- 노션 기록에 실제로 있는 값만 넣는다. 없거나 애매하면 그 칸은 배열에서 뺀다. 절대 지어내지 않는다.
- 선택지가 있는 칸은 선택지 문자열 중 하나를 그대로 고른다. 맞는 선택지가 없으면 뺀다.
- 날짜 칸: 종류가 date면 YYYY-MM-DD, month면 YYYY-MM, 그 외에는 힌트(placeholder)의 형식을 따르고 힌트가 없으면 YYYY.MM.
- 같은 라벨이 여러 번 나오는 반복 칸(자격증1/2/3, 경력 행 등)은 섹션과 순서를 보고 서로 다른 항목을 순서대로 채운다. 같은 항목을 두 번 넣지 않는다. 최신 항목부터 채운다.
- 학교/학과/학점 칸은 섹션(고등학교/대학교/대학원)을 보고 맞는 학력을 넣는다.
- 한 칸에는 그 라벨이 묻는 값 하나만 넣는다. 예: 학점 칸에는 "4.12"처럼 숫자만(만점은 만점 칸이 따로 있을 때 그 칸에), 학교명 칸에는 학교명만, 전화번호 칸에는 번호만.
- 비상연락처·보호자·가족 정보, 동의 여부, 비밀번호, 자기소개서 문항은 채우지 않는다.
- 글자수 제한이 있으면 넘지 않는다.`;

function profileForFields(p: NotionProfile): string {
  const structured = p.entries.filter((e) => ["정보", "이력", "경력"].includes(e.category));
  const others = p.entries.filter((e) => !["정보", "이력", "경력"].includes(e.category));
  const resume = p.references.filter((r) => r.kind === "이력서");
  return [
    "[노션: 인적사항·학력·자격·경력]",
    ...structured.map((e) => formatEntry(e, 4000)),
    others.length ? "\n[노션: 경험 목록 (제목·기간·소속만)]" : "",
    ...others.map((e) => `- [${e.category}] ${e.title}${e.period ? ` (${e.period})` : ""}${e.org ? ` / ${e.org}` : ""}`),
    ...resume.map((r) => `\n[지원 레퍼런스: 이전에 제출한 이력서 — ${r.title}]\n${r.body.slice(0, 6000)}`),
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 60000);
}

export type FillOutput = ({ value: string; source: string } | null)[];

/** 노션 조회 + 프롬프트 조립만 (AI 호출 없음) — 로컬 AI 모드에서 확장이 받아 간다 */
export async function buildFillPrompt(fields: FillField[]): Promise<{ system: string; prompt: string }> {
  const profile = await loadNotionProfile();
  const list = fields
    .slice(0, 150)
    .map(
      (f, i) =>
        `${i}. ${f.section ? `[${f.section}] ` : ""}라벨="${f.label}" 종류=${f.inputType || f.kind}` +
        (f.hints ? ` 힌트="${f.hints}"` : "") +
        (f.options?.length ? ` 선택지=[${f.options.slice(0, 30).join(" | ")}]` : "") +
        (f.maxLength ? ` 최대${f.maxLength}자` : "")
    )
    .join("\n");
  return { system: FILL_SYSTEM, prompt: `${profileForFields(profile)}\n\n[입력칸 (페이지 순서)]\n${list}` };
}

export function parseFillOutput(text: string, fields: FillField[]): FillOutput {
  const arr = parseJsonLoose<{ i: number; value: unknown; source?: string }[]>(text);
  const out: ({ value: string; source: string } | null)[] = fields.map(() => null);
  for (const r of Array.isArray(arr) ? arr : []) {
    if (typeof r?.i !== "number" || r.i < 0 || r.i >= out.length) continue;
    const value = r.value == null ? "" : String(r.value).trim();
    if (!value) continue;
    const f = fields[r.i];
    if (f.options?.length && !f.options.includes(value)) continue; // 선택지 밖 값은 버림
    out[r.i] = { value, source: (r.source ?? "").toString().slice(0, 80) };
  }
  return out;
}

export async function fillFieldsFromNotion(fields: FillField[]): Promise<{ data: FillOutput; costUsd: number | null }> {
  const { system, prompt } = await buildFillPrompt(fields);
  const res = await runClaude(prompt, system);
  return { data: parseFillOutput(res.text, fields), costUsd: res.costUsd };
}

const ESSAY_SYSTEM = `당신은 한국 대기업 자기소개서 작성 전문가입니다. 지원자의 노션 기록에 있는 사실만으로 문항 답안을 씁니다.

반드시 지킬 원칙:
1. 사실만: 노션 기록에 없는 경험·수치·기간·역할을 절대 지어내지 않는다. 기록이 부족하면 있는 사실 안에서 구성한다.
2. 문항 의도 직답: 이 문항이 실제로 평가하려는 것(동기의 진정성, 직무 적합성, 문제해결 방식 등)을 먼저 파악하고, 첫 문장에서 그 요구에 바로 답한다(두괄식). 첫 문단에 결론을 담고 세부는 뒤로 보낸다.
3. STAR: 경험은 상황-과제-행동-결과로 풀고, 지원자 본인의 판단과 행동 중심으로 쓴다. 회사 소개 비중은 줄인다.
4. JD 키워드: 채용공고(직무·업무내용 표 등)에 실제로 쓰인 단어를 일반화하지 말고 원문 표현 그대로 문장에 녹인다.
5. 도메인 적합성: 지원 기업의 산업·제품과 어울리는 경험을 우선 고른다. 경험의 산업/도메인 라벨이 지원 기업과 맞지 않으면, 다른 경험으로 바꾸거나 도메인 중립적인 기술 구조만 남기고 업종 특화 디테일은 뺀다.
6. 회사 맥락: 지원 기업이 처한 상황·과제와 JD가 이 역량을 요구하는 이유를 짚어 "이 회사의 이 문제를 풀 수 있는 사람"이라는 인상을 준다. 단, 회사 정보는 주어진 공고/페이지 내용 범위에서만 쓴다.
7. 분량: 글자수 제한이 있으면 공백 포함 제한의 80~100% 사이로 쓴다.
8. 작성 가이드와 이전 제출 자소서는 구성·문체 참고용이며 문장을 그대로 베끼지 않는다.

출력 형식:
- 답안 본문을 먼저 쓴다. 마크다운, 제목, 이모지, 따옴표 금지.
- 본문 다음 줄에 정확히 이 형식으로 근거를 한 줄 적는다: [근거] 노션 페이지 제목1 | 제목2`;

function profileForEssay(p: NotionProfile): string {
  const exp = p.entries.filter((e) => e.category !== "이력" || /수상|자격|교육/.test(e.title));
  const guides = p.references.filter((r) => r.kind === "작성 가이드");
  const essays = p.references.filter((r) => r.kind === "자소서");
  return [
    "[노션: 지원자 경험·경력 기록]",
    ...exp.map((e) => formatEntry(e, 2500)),
    guides.length ? "\n[노션: 자소서 작성 가이드 (지원자가 정리한 원칙)]" : "",
    guides.map((g) => `## ${g.title}\n${g.body}`).join("\n").slice(0, 8000),
    essays.length ? "\n[노션: 이전에 최종 제출한 자소서 (문체·구성 참고만)]" : "",
    essays.map((e) => `## ${e.company || e.title}\n${e.body.slice(0, 2000)}`).join("\n").slice(0, 6000),
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 70000);
}

export interface EssayInput {
  question: string;
  maxLength: number | null;
  company?: string;
  jobRole?: string;
  posting?: string;
  pageText?: string;
}

export async function buildEssayPrompt(input: EssayInput): Promise<{ system: string; prompt: string }> {
  const profile = await loadNotionProfile();
  const prompt = `${profileForEssay(profile)}

[지원 정보]
- 기업: ${input.company || "(아래 페이지 내용에서 파악)"}
- 직무: ${input.jobRole || "(아래 페이지 내용에서 파악)"}
${input.posting ? `\n[채용공고 / JD 원문]\n${input.posting.slice(0, 4000)}\n` : ""}${
    !input.posting && input.pageText ? `\n[지원 페이지 내용 (공고·전형 정보 파악용)]\n${input.pageText.slice(0, 6000)}\n` : ""
  }
[자기소개서 문항]
${input.question}
${input.maxLength ? `(글자수 제한: 공백 포함 ${input.maxLength}자)` : ""}

[요청]
원칙을 모두 지켜 이 문항의 답안을 작성하고, 마지막 줄에 [근거]를 적어줘.`;
  return { system: ESSAY_SYSTEM, prompt };
}

export function parseEssayOutput(raw: string): { text: string; sources: string[] } {
  const m = raw.match(/\n?\s*\[근거\]\s*(.*)\s*$/);
  const sources = m ? m[1].split("|").map((s) => s.trim()).filter(Boolean) : [];
  const text = (m ? raw.slice(0, m.index) : raw)
    .replace(/^#{1,6}\s.*\n+/, "")
    .replace(/\*\*/g, "")
    .trim();
  return { text, sources };
}

export async function essayFromNotion(input: EssayInput): Promise<{ text: string; sources: string[]; costUsd: number | null }> {
  const { system, prompt } = await buildEssayPrompt(input);
  const res = await runClaude(prompt, system);
  let cost = res.costUsd;
  const parsed = parseEssayOutput(res.text);
  const sources = parsed.sources;
  let text = parsed.text;
  if (input.maxLength && text.length > input.maxLength) {
    const s = await shortenText(input.question, text, input.maxLength);
    text = s.text;
    if (s.costUsd != null) cost = (cost ?? 0) + s.costUsd;
  }
  return { text, sources, costUsd: cost };
}
