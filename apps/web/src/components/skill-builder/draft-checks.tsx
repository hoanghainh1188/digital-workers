import { type ReactNode, useState } from 'react';
import { CheckList } from '@/components/skills/check-list';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import type { MessageKey } from '@/i18n/vi';
import type { SessionChecks, SessionView } from '@/lib/skill-builder';
import { formatBytes } from '@/lib/skills';
import { cn } from '@/lib/utils';

type Level = 'ok' | 'warn' | 'error';
const MARK = { ok: '✓', warn: '!', error: '✕' } as const;
const TONE = {
  ok: 'text-success-ink',
  warn: 'text-warning-ink',
  error: 'text-destructive-ink',
} as const;

function Line({ level, children }: { level: Level; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[1.25rem_1fr] items-start gap-2" data-level={level}>
      <span aria-hidden="true" className={cn('font-bold', TONE[level])}>
        {MARK[level]}
      </span>
      <span className="min-w-0">{children}</span>
    </li>
  );
}

/** The package checks have an error other than the name (shown in full under the list). */
const packageErrors = (checks: SessionChecks) =>
  checks.checks.filter((item) => item.level === 'error');

/**
 * Kiểm tra gói (spec "Kiểm tra gói trên màn"): name / description, name free, markers,
 * scripts, files and size, suggested risk. A taken name offers the suggestion and a rename.
 */
export function DraftChecks({
  view,
  disabled,
  onRename,
}: {
  view: SessionView;
  disabled: boolean;
  onRename: (name: string) => Promise<void>;
}) {
  const { checks } = view;
  const errors = packageErrors(checks);
  const hasScripts = view.files.some((file) => file.path.startsWith('scripts/'));
  const size = formatBytes(checks.totalBytes);
  const files = checks.fileCount + 1;
  return (
    <section aria-labelledby="builder-checks" className="grid gap-2">
      <h3 id="builder-checks" className="text-sm font-semibold">
        {t('builder.check.heading')}
      </h3>
      <ul className="grid gap-2 text-sm">
        <Line level={errors.length ? 'error' : 'ok'}>
          {errors.length ? t('builder.check.packageBad') : t('builder.check.package')}
        </Line>
        {view.mode === 'edit' ? (
          <Line level="ok">{t('builder.check.nameKept')}</Line>
        ) : checks.name.taken ? (
          <Line level="error">
            {tf('builder.check.nameTaken', { name: checks.name.name ?? '' })}
            <NameTaken checks={checks} disabled={disabled} onRename={onRename} />
          </Line>
        ) : (
          <Line level="ok">{t('builder.check.nameFree')}</Line>
        )}
        <Line level={checks.missing.count ? 'warn' : 'ok'}>
          {checks.missing.count
            ? tf('builder.check.markers', { n: checks.missing.count })
            : t('builder.check.noMarkers')}
        </Line>
        <Line level={hasScripts ? 'warn' : 'ok'}>
          {tf(hasScripts ? 'builder.check.scripts' : 'builder.check.noScripts', {
            n: files,
            size,
          })}
        </Line>
        <Line level={checks.suggestedRisk === 'low' ? 'ok' : 'warn'}>
          {tf('builder.check.risk', {
            risk: t(`risk.${checks.suggestedRisk}` as MessageKey),
          })}
          <span className="block text-xs text-muted-foreground">{t('builder.check.riskHint')}</span>
        </Line>
      </ul>
      {errors.length ? <CheckList checks={errors} /> : null}
    </section>
  );
}

function NameTaken({
  checks,
  disabled,
  onRename,
}: {
  checks: SessionChecks;
  disabled: boolean;
  onRename: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState(checks.name.suggestion ?? '');
  const [pending, setPending] = useState(false);
  return (
    <span className="mt-2 grid gap-2">
      {checks.name.takenTitle ? (
        <span className="text-xs text-muted-foreground">
          {tf('builder.check.nameTakenBy', { title: checks.name.takenTitle })}
        </span>
      ) : null}
      <span className="flex flex-wrap items-end gap-2">
        <span className="grid min-w-0 flex-1 gap-1">
          <label htmlFor="builder-new-name" className="text-xs font-medium">
            {t('builder.check.newName')}
          </label>
          <Input
            id="builder-new-name"
            value={name}
            disabled={disabled || pending}
            onChange={(event) => setName(event.target.value.trim())}
          />
        </span>
        <Button
          type="button"
          variant="outline"
          disabled={disabled || pending || !name}
          onClick={async () => {
            setPending(true);
            try {
              await onRename(name);
            } finally {
              setPending(false);
            }
          }}
        >
          {t('builder.check.rename')}
        </Button>
      </span>
    </span>
  );
}
