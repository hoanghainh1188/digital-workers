import { Link } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { t, tf } from '@/i18n/t';
import type { Saved } from '@/lib/skill-builder';

/**
 * Đã lưu (spec "Lưu và trang Đã lưu"): the skill is a Draft, the steps to submit it, links to
 * the skill and to its editor (where it is submitted). No assign button: a Draft cannot be.
 */
export function SavedPanel({
  saved,
  title,
  manager,
  onAnother,
}: {
  saved: Saved;
  title: string;
  manager: boolean;
  onAnother: () => void;
}) {
  return (
    <section
      aria-labelledby="builder-saved"
      className="grid max-w-2xl gap-4 rounded-xl border bg-card p-6"
    >
      <div>
        <h2 id="builder-saved" className="text-lg font-semibold">
          {saved.mode === 'edit'
            ? tf('builder.saved.editTitle', { title, n: saved.number })
            : tf('builder.saved.title', { title })}
        </h2>
        <p className="text-sm text-muted-foreground">
          {tf('builder.saved.draftNumber', { n: saved.number })}
        </p>
      </div>
      <Callout tone="info">
        <b className="block">{t('builder.saved.isDraft')}</b>
        {manager ? t('builder.saved.isDraftManager') : t('builder.saved.isDraftMember')}
      </Callout>
      <div className="grid gap-1.5">
        <h3 className="text-sm font-semibold">{t('builder.saved.next')}</h3>
        <ol className="grid list-decimal gap-1 pl-5 text-sm">
          <li>{t('builder.saved.next1')}</li>
          <li>{t('builder.saved.next2')}</li>
          <li>{t('builder.saved.next3')}</li>
        </ol>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link to="/skills/$id" params={{ id: saved.skillId }}>
            {t('builder.saved.open')}
          </Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/skills/$id/edit" params={{ id: saved.skillId }}>
            {t('builder.saved.submit')}
          </Link>
        </Button>
        {saved.mode === 'create' ? (
          <Button type="button" variant="outline" onClick={onAnother}>
            {t('builder.saved.another')}
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">{t('builder.saved.kept')}</p>
    </section>
  );
}
