import { z } from 'zod';
import { MAX_SKILL_MD_BYTES } from './limits.ts';
import { isValidName, suggestName } from './names.ts';
import { DESCRIPTION_MAX, parseSkillMd } from './skill-md.ts';

/**
 * The fixed SKILL.md frame of the skill builder (change 14, design D1, D10). The model
 * only returns structured data; code writes the file, so every draft passes
 * `parseSkillMd` and stays within the size limit whatever the model sent.
 */

export const SECTION_KEYS = ['whenToUse', 'needs', 'steps', 'mustNot', 'output'] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export const SECTION_HEADINGS: Readonly<Record<SectionKey, string>> = {
  whenToUse: 'Khi nào dùng',
  needs: 'Cần có',
  steps: 'Các bước',
  mustNot: 'Không được làm',
  output: 'Kết quả trả về',
};

/** Question used when a section is empty and the model gave none. */
const DEFAULT_QUESTIONS: Readonly<Record<SectionKey, string>> = {
  whenToUse: 'Khi nào thì dùng kỹ năng này?',
  needs: 'Cần có dữ liệu, file hay quyền gì?',
  steps: 'Các bước làm cụ thể là gì?',
  mustNot: 'Có việc gì tuyệt đối không được làm?',
  output: 'Kết quả cần trả về là gì?',
};

/** Headings of the 10 sample skills that mean the same as a frame section. */
const FRAME_ALIASES = new Set(['Không làm', 'Đầu ra']);

export const MISSING_MARKER = '[CẦN BỔ SUNG'.normalize('NFC');
const TOP_OF_FILE = 'Đầu file';
const DESCRIPTION_QUESTION = 'Kỹ năng này làm gì và dùng khi nào?';
const FALLBACK_NAME = 'ky-nang-moi';
const TITLE_MAX = 200;
const QUESTION_MAX = 300;
const ITEM_MAX = 4_000;
const ITEMS_MAX = 40;
const MISSING_MAX = 20;

const lines = z.array(z.string());
export const BuilderDraft = z.object({
  name: z.string(),
  title: z.string(),
  description: z.string(),
  whenToUse: lines,
  needs: lines,
  steps: lines,
  mustNot: lines,
  output: lines,
  missing: z.array(z.object({ section: z.enum(SECTION_KEYS), question: z.string() })),
});
export type BuilderDraft = z.infer<typeof BuilderDraft>;

export interface RenderOptions {
  /** Edit session: the skill's name never changes (0.2 #093). */
  readonly fixedName?: string;
}

const byteLength = (text: string): number => new TextEncoder().encode(text).length;

// C0 / C1 controls, the YAML-forbidden U+FFFE / U+FFFF, and Unicode line / paragraph separators.
const CONTROL = /[\p{Cc}\uFFFE\uFFFF\u2028\u2029]/gu;

/** One line of text: no controls, no line breaks, collapsed spaces, well-formed UTF-16. */
function oneLine(text: string, max: number): string {
  const flat = text
    .toWellFormed()
    .normalize('NFC')
    .replace(CONTROL, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return flat.length <= max ? flat : flat.slice(0, max).toWellFormed().trimEnd();
}

function nameFor(draft: BuilderDraft, options: RenderOptions): string {
  if (options.fixedName) return options.fixedName;
  const proposed = draft.name.trim();
  if (isValidName(proposed)) return proposed;
  return suggestName(proposed) || suggestName(draft.title) || FALLBACK_NAME;
}

/** A question in a marker line: `]` would end the marker early. */
const markerLine = (question: string): string =>
  `${MISSING_MARKER}: ${oneLine(question, QUESTION_MAX).replaceAll(']', ')') || '…'}]`;

function renderSection(draft: BuilderDraft, key: SectionKey, itemMax: number): string {
  const items = draft[key]
    .map((item) => oneLine(item, itemMax))
    .filter((item) => item !== '')
    .slice(0, ITEMS_MAX);
  const questions = draft.missing
    .filter((gap) => gap.section === key)
    .slice(0, MISSING_MAX)
    .map((gap) => gap.question);
  if (items.length === 0 && questions.length === 0) questions.push(DEFAULT_QUESTIONS[key]);
  const list = items.map((item, index) =>
    key === 'steps' ? `${index + 1}. ${item}` : `- ${item}`,
  );
  const markers = questions.map(markerLine);
  const blocks = [`## ${SECTION_HEADINGS[key]}`];
  if (list.length > 0) blocks.push(list.join('\n'));
  if (markers.length > 0) blocks.push(markers.join('\n'));
  return blocks.join('\n\n');
}

function renderWith(draft: BuilderDraft, options: RenderOptions, itemMax: number): string {
  const name = nameFor(draft, options);
  const description =
    oneLine(draft.description, DESCRIPTION_MAX) || markerLine(DESCRIPTION_QUESTION);
  const title = oneLine(draft.title, TITLE_MAX) || name;
  const front = `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description)}\n---\n`;
  const sections = SECTION_KEYS.map((key) => renderSection(draft, key, itemMax));
  return `${front}# ${title}\n\n${sections.join('\n\n')}\n`;
}

/**
 * Writes SKILL.md from frame data (D1): frontmatter, `# title`, the 5 sections in order and a
 * `[CẦN BỔ SUNG: …]` line per gap. Items shrink until the file fits in 200 KB.
 */
export function renderSkillMd(draft: BuilderDraft, options: RenderOptions = {}): string {
  let itemMax = ITEM_MAX;
  let text = renderWith(draft, options, itemMax);
  while (byteLength(text) > MAX_SKILL_MD_BYTES && itemMax > 1) {
    itemMax = Math.floor(itemMax / 2);
    text = renderWith(draft, options, itemMax);
  }
  return text;
}

/** The empty draft a session starts from: every section is a gap (D1). */
export function skeletonDraft(story: string): BuilderDraft {
  const firstLine = story.split(/\r?\n/).find((line) => line.trim() !== '') ?? '';
  const title = oneLine(firstLine, 80);
  return {
    name: suggestName(title) || FALLBACK_NAME,
    title: title || 'Kỹ năng mới',
    description: '',
    whenToUse: [],
    needs: [],
    steps: [],
    mustNot: [],
    output: [],
    missing: [],
  };
}

export type BuildResult =
  | { readonly ok: true; readonly skillMd: string; readonly draft: BuilderDraft }
  | { readonly ok: false; readonly skillMd: string };

/**
 * Turns whatever the model returned into a draft. Data that does not fit the frame, or a
 * result that still fails the SKILL.md checks, keeps `previous` (D1).
 */
export function buildDraft(
  raw: unknown,
  previous: string,
  options: RenderOptions = {},
): BuildResult {
  const parsed = BuilderDraft.safeParse(raw);
  if (!parsed.success) return { ok: false, skillMd: previous };
  const skillMd = renderSkillMd(parsed.data, options);
  const checked = parseSkillMd(skillMd);
  if (!checked.frontmatter) return { ok: false, skillMd: previous };
  return { ok: true, skillMd, draft: parsed.data };
}

interface Section {
  readonly heading: string | null;
  readonly text: string;
}

/** Splits the body after the frontmatter at `## ` headings, ignoring fenced code. */
function splitSections(skillMd: string): Section[] {
  const checked = parseSkillMd(skillMd);
  const body = checked.frontmatter ? checked.body : skillMd;
  const sections: Section[] = [];
  let heading: string | null = null;
  let buffer: string[] = [];
  let fenced = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const match = fenced ? null : /^##[ \t]+(.+?)[ \t#]*$/.exec(line);
    if (match?.[1]) {
      sections.push({ heading, text: buffer.join('\n') });
      heading = match[1].trim();
      buffer = [line];
    } else {
      buffer.push(line);
    }
  }
  sections.push({ heading, text: buffer.join('\n') });
  return sections;
}

const FRAME_HEADINGS = new Set([...Object.values(SECTION_HEADINGS), ...FRAME_ALIASES]);

/**
 * After a manual edit the assistant rewrites the 5 frame sections; sections the user added
 * (any other `## ` heading) stay at the end of the file under their own heading (D1).
 */
export function mergeManualEdit(current: string, rendered: string): string {
  const extras = splitSections(current)
    .filter((section) => section.heading !== null && !FRAME_HEADINGS.has(section.heading))
    .map((section) => section.text.trimEnd());
  if (extras.length === 0) return rendered;
  const merged = `${rendered.trimEnd()}\n\n${extras.join('\n\n')}\n`;
  return byteLength(merged) <= MAX_SKILL_MD_BYTES ? merged : rendered;
}

export interface MissingMarkers {
  readonly count: number;
  /** Nearest `## ` heading above each marker, in file order, without repeats. */
  readonly sections: readonly string[];
}

/** Counts `[CẦN BỔ SUNG` after NFC normalisation (D10). */
export function findMissingMarkers(skillMd: string): MissingMarkers {
  let count = 0;
  const sections: string[] = [];
  let heading = TOP_OF_FILE;
  for (const line of skillMd.normalize('NFC').split(/\r?\n/)) {
    const match = /^##[ \t]+(.+?)[ \t#]*$/.exec(line);
    if (match?.[1]) heading = match[1].trim();
    const found = line.split(MISSING_MARKER).length - 1;
    if (found > 0) {
      count += found;
      if (!sections.includes(heading)) sections.push(heading);
    }
  }
  return { count, sections };
}
