import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { t, tf } from '@/i18n/t';
import type { MessageKey } from '@/i18n/vi';
import type { SkillDetail } from '@/lib/skills';

/**
 * Before "Bắt đầu sửa" (D1, review of PR #123): what the edit starts from and becomes. No
 * session is opened until the button, so an open session in another tab is kept till then.
 */
export function EditStart({
  skill,
  pending,
  error,
  onStart,
}: {
  skill: SkillDetail;
  pending: boolean;
  error: string | null;
  onStart: () => void;
}) {
  const base = skill.versions[0];
  if (skill.archived || !base) {
    return <Callout tone="warning">{t('builder.edit.archived')}</Callout>;
  }
  const next = base.status === 'draft' ? base.number : base.number + 1;
  return (
    <section className="grid max-w-2xl gap-3 rounded-xl border bg-card p-5 text-sm">
      <p className="font-medium">{tf('builder.edit.from', { n: base.number })}</p>
      <p>
        {tf('builder.edit.fromStatus', {
          n: base.number,
          status: t(`skill.version.${base.status}` as MessageKey),
        })}{' '}
        {skill.currentNumber
          ? tf('builder.edit.current', { n: skill.currentNumber })
          : t('builder.edit.noCurrent')}
      </p>
      <p>{tf('builder.edit.next', { n: next, name: skill.name })}</p>
      <p className="text-muted-foreground">{t('builder.replaceNote')}</p>
      {error ? (
        <Callout tone="danger" role="alert">
          {error}
        </Callout>
      ) : null}
      <div>
        <Button type="button" size="lg" disabled={pending} onClick={onStart}>
          {pending ? <Spinner /> : null}
          {pending ? t('builder.start.starting') : t('builder.edit.start')}
        </Button>
      </div>
    </section>
  );
}
