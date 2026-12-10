import { Check } from 'lucide-react';
import { t, tf } from '@/i18n/t';
import { MAX_QUESTION_ROUNDS, STEP_KEYS } from '@/lib/skill-builder';
import { cn } from '@/lib/utils';

/** "Kể → Hỏi lại → Bản nháp → Chạy thử → Lưu", from the screen (design D10). */
export function StepsStrip({ current, round }: { current: number; round: number | null }) {
  return (
    <ol aria-label={t('builder.steps.label')} className="mb-5 flex flex-wrap gap-1 p-0">
      {STEP_KEYS.map((key, index) => {
        const done = index < current;
        const now = index === current;
        const label =
          index === 1 && now && round
            ? tf('builder.step.questionsRound', { n: round, max: MAX_QUESTION_ROUNDS })
            : t(key);
        return (
          <li
            key={key}
            aria-current={now ? 'step' : undefined}
            className={cn(
              'flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium',
              done && 'border-success-soft bg-success-soft text-success-ink',
              now && 'border-primary-soft bg-primary-soft text-primary-ink',
              !done && !now && 'text-muted-foreground',
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                'grid size-5 place-items-center rounded-full border text-[0.6875rem]',
                done && 'border-success bg-success text-primary-foreground',
                now && 'border-primary bg-primary text-primary-foreground',
              )}
            >
              {done ? <Check className="size-3" /> : index + 1}
            </span>
            {label}
            {done ? <span className="sr-only">{t('builder.step.done')}</span> : null}
          </li>
        );
      })}
    </ol>
  );
}
