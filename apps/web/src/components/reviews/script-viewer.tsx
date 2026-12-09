import { findingText, SEVERITY_TEXTS } from '@dw/core/review';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { t, tf } from '@/i18n/t';
import { apiErrorMessage } from '@/lib/form-errors';
import {
  changedOnly,
  type DiffRow,
  formatSize,
  type ScriptFileBody,
  type ScriptSection,
  scriptFileQuery,
  splitLines,
} from '@/lib/review-scripts';

/**
 * "Script" part of a review (spec review-screen "Xem script trên web", design D2): the
 * `scripts/` files with my seen mark, and one file with line numbers, the scanner's flags under
 * their line and the diff against the version in use. Every line is a text node: no HTML,
 * markdown or links are interpreted.
 */
export function ScriptPart({
  reviewId,
  scanRevision,
  script,
  canDecide,
}: {
  reviewId: string;
  scanRevision: number;
  script: ScriptSection;
  canDecide: boolean;
}) {
  // An open file belongs to the scan it was opened in: after a rescan nothing is open, so the
  // new scan gets a viewed mark only when the reader opens the file again (spec).
  const [opened, setOpened] = useState<{ path: string; scan: number } | null>(null);
  const open = opened?.scan === scanRevision ? opened.path : null;
  const setOpen = (path: string) => setOpened({ path, scan: scanRevision });
  return (
    <section aria-labelledby={`script-${reviewId}`} className="grid gap-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={`script-${reviewId}`} className="review-h3">
          {t('reviews.script.title')}
        </h3>
        {canDecide && script.required ? (
          <span className="text-xs text-muted-foreground">{t('reviews.script.hint')}</span>
        ) : null}
      </div>
      {script.required ? null : <Callout tone="info">{t('reviews.script.reviewed')}</Callout>}
      <div className="script-box">
        <ScriptFileList files={script.files} open={open} onOpen={setOpen} />
        {open ? (
          <ScriptFile
            key={`${scanRevision}:${open}`}
            reviewId={reviewId}
            scanRevision={scanRevision}
            path={open}
            listedAsViewed={script.files.find((file) => file.path === open)?.viewedByMe ?? false}
          />
        ) : (
          <p className="script-pick">{t('reviews.script.pick')}</p>
        )}
      </div>
    </section>
  );
}

export function ScriptFileList({
  files,
  open,
  onOpen,
}: {
  files: ScriptSection['files'];
  open: string | null;
  onOpen: (path: string) => void;
}) {
  return (
    <ul className="script-files" aria-label={t('reviews.script.files')}>
      {files.map((file) => (
        <li key={file.path}>
          <button
            type="button"
            className="script-file"
            aria-current={file.path === open ? 'true' : undefined}
            onClick={() => onOpen(file.path)}
          >
            {file.viewedByMe ? (
              <span className="script-seen">
                <Check aria-hidden="true" className="size-3.5" />
                <span className="sr-only">{t('reviews.script.seen')}</span>
              </span>
            ) : (
              <span className="script-unseen">
                <span className="sr-only">{t('reviews.script.unseen')}</span>
              </span>
            )}
            <code>{file.path.replace(/^scripts\//, '')}</code>
            <small>{tf('reviews.script.lines', { n: file.lines })}</small>
          </button>
        </li>
      ))}
    </ul>
  );
}

function ScriptFile({
  reviewId,
  scanRevision,
  path,
  listedAsViewed,
}: {
  reviewId: string;
  scanRevision: number;
  path: string;
  listedAsViewed: boolean;
}) {
  const queryClient = useQueryClient();
  const { data, error, isPending } = useQuery(scriptFileQuery(reviewId, scanRevision, path));
  // An Owner / Admin open is recorded by the API; the list shows it at once (spec).
  const justViewed = Boolean(data?.viewedByMe) && !listedAsViewed;
  useEffect(() => {
    if (justViewed) {
      void queryClient.invalidateQueries({ queryKey: ['reviews', 'detail', reviewId] });
    }
  }, [justViewed, queryClient, reviewId]);

  if (isPending) return <p className="script-pick">{t('reviews.script.loading')}</p>;
  if (error) return <Callout tone="danger">{apiErrorMessage(error)}</Callout>;
  return <ScriptBody body={data} />;
}

/** One file; exported for the component test (no query, no router). */
export function ScriptBody({ body }: { body: ScriptFileBody }) {
  const [onlyChanged, setOnlyChanged] = useState(false);
  const size = new TextEncoder().encode(body.content).length;
  return (
    <div className="grid min-w-0 content-start">
      <div className="script-head">
        <code>{body.path}</code>
        <span>{tf('reviews.script.meta', { lines: body.lines, size: formatSize(size) })}</span>
        {body.diff ? (
          <span>
            {tf('reviews.script.diff', { added: body.diff.added, removed: body.diff.removed })}
          </span>
        ) : null}
        {body.diff ? (
          <Button
            type="button"
            variant="ghost"
            className="ml-auto h-7 px-2 text-xs"
            aria-pressed={onlyChanged}
            onClick={() => setOnlyChanged((value) => !value)}
          >
            {t('reviews.script.changedOnly')}
          </Button>
        ) : null}
      </div>
      <ScriptLines body={body} onlyChanged={onlyChanged} />
    </div>
  );
}

type Row =
  | {
      readonly kind: 'line';
      readonly op: 'same' | 'add' | 'del';
      readonly n: number | null;
      readonly text: string;
    }
  | { readonly kind: 'gap'; readonly count: number };

function rowsOf(body: ScriptFileBody, onlyChanged: boolean): readonly Row[] {
  if (!body.diff) {
    return splitLines(body.content).map((text, index) => ({
      kind: 'line',
      op: 'same',
      n: index + 1,
      text,
    }));
  }
  const source: readonly DiffRow[] = onlyChanged
    ? changedOnly(body.diff.lines)
    : body.diff.lines.map((line) => ({ kind: 'line', line }));
  return source.map((row) =>
    row.kind === 'gap'
      ? row
      : { kind: 'line', op: row.line.op, n: row.line.line, text: row.line.text },
  );
}

function ScriptLines({ body, onlyChanged }: { body: ScriptFileBody; onlyChanged: boolean }) {
  const rows = rowsOf(body, onlyChanged);
  const flags = new Map<number, ScriptFileBody['flags']>();
  for (const flag of body.flags) flags.set(flag.line, [...(flags.get(flag.line) ?? []), flag]);
  if (rows.length === 0) return <p className="script-pick">{t('reviews.script.empty')}</p>;
  return (
    <section
      className="script-code"
      aria-label={tf('reviews.script.region', { path: body.path })}
      // A scrolling region must be reachable by keyboard (axe scrollable-region-focusable).
      // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users scroll the code.
      tabIndex={0}
    >
      {rows.map((row, index) => {
        if (row.kind === 'gap') {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional and rebuilt together.
            <div key={`gap-${index}`} className="script-gap">
              {tf('reviews.script.same', { n: row.count })}
            </div>
          );
        }
        const lineFlags = row.op === 'del' || row.n === null ? [] : (flags.get(row.n) ?? []);
        const severity = lineFlags.some((flag) => flag.severity === 'high')
          ? 'high'
          : lineFlags[0]?.severity;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional and rebuilt together.
          <div key={index} className="script-row" data-op={row.op} data-sev={severity}>
            <span className="script-ln" aria-hidden="true">
              {row.n ?? ''}
            </span>
            <span className="script-mark">
              {row.op === 'add' ? (
                <>
                  <span aria-hidden="true">+</span>
                  <span className="sr-only">{t('reviews.script.added')}</span>
                </>
              ) : row.op === 'del' ? (
                <>
                  <span aria-hidden="true">−</span>
                  <span className="sr-only">{t('reviews.script.removed')}</span>
                </>
              ) : null}
            </span>
            <code className="script-text">{row.text}</code>
            {lineFlags.map((flag) => (
              <p
                key={`${flag.ruleId}-${flag.line}`}
                className="script-flag"
                data-sev={flag.severity}
              >
                <span className="review-sev" data-sev={flag.severity}>
                  {SEVERITY_TEXTS[flag.severity]}
                </span>
                {findingText(flag.ruleId)}
              </p>
            ))}
          </div>
        );
      })}
    </section>
  );
}
