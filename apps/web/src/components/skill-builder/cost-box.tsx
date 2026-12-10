import { t, tf } from '@/i18n/t';
import { costText, type SessionCost } from '@/lib/skill-builder';

/** Cost of the session, trials and what is left today, with the note by role (D6). */
export function CostBox({ cost, manager }: { cost: SessionCost; manager: boolean }) {
  const text = costText(cost);
  return (
    <section
      aria-label={t('builder.cost.heading')}
      className="grid gap-1 rounded-lg bg-canvas px-4 py-3 text-sm"
    >
      <p className="text-xs text-muted-foreground">
        {tf('builder.cost.headingTrials', { n: cost.trialCount, max: cost.maxTrials })}
      </p>
      <p className="font-semibold tabular-nums">{text.spent}</p>
      <p className="text-xs text-muted-foreground">{text.today}</p>
      <p className="text-xs text-muted-foreground">
        {manager ? t('builder.cost.noteManager') : t('builder.cost.noteMember')}
      </p>
    </section>
  );
}
