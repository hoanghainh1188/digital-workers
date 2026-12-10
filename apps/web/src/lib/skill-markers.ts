/**
 * `[CẦN BỔ SUNG` and the 5-section frame of a builder draft (change add-skill-builder-ui D7,
 * D9). No imports: packages/skills checks it against the api's `findMissingMarkers`.
 */

export const FRAME_SECTIONS = [
  'Khi nào dùng',
  'Cần có',
  'Các bước',
  'Không được làm',
  'Kết quả trả về',
] as const;
/** Name of the part before the first `## ` heading, like the api (`findMissingMarkers`). */
export const TOP_OF_FILE = 'Đầu file';
export const MISSING_MARKER = '[CẦN BỔ SUNG'.normalize('NFC');
const HEADING = /^##[ \t]+(.+?)[ \t#]*$/;

type Line = { readonly text: string; readonly start: number; readonly section: string };

/** Lines of the NFC text with their offset and the `## ` section they belong to. */
function linesOf(skillMd: string): Line[] {
  const text = skillMd.normalize('NFC');
  const lines: Line[] = [];
  let section = TOP_OF_FILE;
  let start = 0;
  for (const raw of text.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const match = HEADING.exec(line);
    if (match?.[1]) section = match[1].trim();
    lines.push({ text: line, start, section });
    start += raw.length + 1;
  }
  return lines;
}

/** `[CẦN BỔ SUNG` count per section, counted like the api's `findMissingMarkers`. */
export function markersBySection(skillMd: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of linesOf(skillMd)) {
    const found = line.text.split(MISSING_MARKER).length - 1;
    if (found > 0) counts.set(line.section, (counts.get(line.section) ?? 0) + found);
  }
  return counts;
}

/**
 * `[start, end)` of the first `[CẦN BỔ SUNG …]` marker in `section` of the NFC text, up to
 * the closing `]` on the same line (the marker alone if there is none); null when none.
 */
export function findMarker(skillMd: string, section: string): [number, number] | null {
  const wanted = section.normalize('NFC');
  for (const line of linesOf(skillMd)) {
    if (line.section !== wanted) continue;
    const at = line.text.indexOf(MISSING_MARKER);
    if (at < 0) continue;
    const close = line.text.indexOf(']', at);
    const end = close < 0 ? at + MISSING_MARKER.length : close + 1;
    return [line.start + at, line.start + end];
  }
  return null;
}

export type SectionState = { name: string; present: boolean; missing: number };

/** The 5 frame sections: present (heading and one real line) and their markers. */
export function frameSections(skillMd: string): SectionState[] {
  const lines = linesOf(skillMd);
  const markers = markersBySection(skillMd);
  return FRAME_SECTIONS.map((name) => {
    const body = lines.filter((line) => line.section === name && !HEADING.test(line.text));
    const present =
      lines.some((line) => line.section === name && HEADING.test(line.text)) &&
      body.some((line) => line.text.trim() !== '' && !line.text.includes(MISSING_MARKER));
    return { name, present, missing: markers.get(name) ?? 0 };
  });
}

/** "Bản nháp đủ 5 mục": every frame heading with a line that is not a marker (D9). */
export const hasFullFrame = (skillMd: string) =>
  frameSections(skillMd).every((section) => section.present);
