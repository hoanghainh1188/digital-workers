import { Link } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { t, tf } from '@/i18n/t';
import type { Saved } from '@/lib/skill-builder';

/** Đã lưu (spec "Lưu và trang Đã lưu"): the skill is a draft; open it or make another. */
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
          {tf('builder.saved.title', { title })}
        </h2>
        <p className="text-sm text-muted-foreground">
          {tf('builder.saved.draftNumber', { n: saved.number })}
        </p>
      </div>
      <Callout tone="info">
        <b className="block">{t('builder.saved.isDraft')}</b>
        {manager ? t('builder.saved.isDraftManager') : t('builder.saved.isDraftMember')}
      </Callout>
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link to="/skills/$id" params={{ id: saved.skillId }}>
            {t('builder.saved.open')}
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
