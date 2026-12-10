import { useEffect, useRef } from 'react';
import { t } from '@/i18n/t';
import { MISSING_MARKER, TOP_OF_FILE } from '@/lib/skill-builder';
import { cn } from '@/lib/utils';

export type Part = { text: string; marker: boolean; section: string };

const HEADING = /^##[ \t]+(.+?)[ \t#]*$/;

/**
 * The NFC text cut into plain runs and `[CẦN BỔ SUNG …]` markers (to the `]` on the same
 * line), each tagged with its `## ` section like `findMarker` (D7).
 */
export function markedParts(skillMd: string): Part[] {
  const parts: Part[] = [];
  let section = TOP_OF_FILE;
  let plain = '';
  const flush = () => {
    if (plain) parts.push({ text: plain, marker: false, section });
    plain = '';
  };
  const lines = skillMd.normalize('NFC').split('\n');
  lines.forEach((line, index) => {
    const match = HEADING.exec(line.replace(/\r$/, ''));
    if (match?.[1]) {
      flush();
      section = match[1].trim();
    }
    let rest = line;
    for (;;) {
      const at = rest.indexOf(MISSING_MARKER);
      if (at < 0) break;
      const close = rest.indexOf(']', at);
      const end = close < 0 ? at + MISSING_MARKER.length : close + 1;
      plain += rest.slice(0, at);
      flush();
      parts.push({ text: rest.slice(at, end), marker: true, section });
      rest = rest.slice(end);
    }
    plain += rest;
    if (index < lines.length - 1) plain += '\n';
  });
  flush();
  return parts;
}

/**
 * `SKILL.md` read-only with markers in `<mark>`. `focus` (a section, with a counter so the
 * same section can be asked twice) scrolls to its first marker and outlines it.
 */
export function SkillMdView({
  skillMd,
  focus,
  className,
}: {
  skillMd: string;
  focus: { section: string; nonce: number } | null;
  className?: string;
}) {
  const root = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (!focus || !root.current) return;
    const marks = [...root.current.querySelectorAll<HTMLElement>('mark[data-section]')];
    for (const mark of marks) mark.dataset.focused = 'false';
    const target = marks.find((mark) => mark.dataset.section === focus.section);
    if (!target) return;
    target.dataset.focused = 'true';
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [focus]);
  return (
    <section aria-label={t('builder.draft.editor')}>
      <pre
        ref={root}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable block must be reachable by keyboard
        tabIndex={0}
        className={cn(
          'max-h-[32rem] overflow-auto rounded-lg bg-canvas p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words',
          className,
        )}
      >
        {markedParts(skillMd).map((part, index) =>
          part.marker ? (
            <mark
              // biome-ignore lint/suspicious/noArrayIndexKey: parts are positional
              key={index}
              data-section={part.section}
              className="rounded bg-warning-soft px-0.5 text-warning-ink data-[focused=true]:outline-2 data-[focused=true]:outline-warning"
            >
              {part.text}
            </mark>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: parts are positional
            <span key={index}>{part.text}</span>
          ),
        )}
      </pre>
    </section>
  );
}
