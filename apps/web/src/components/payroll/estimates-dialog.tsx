import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import { ApiError } from '@/lib/api';
import { apiErrorMessage } from '@/lib/form-errors';
import {
  type EstimatesInput,
  monthNumber,
  PAYROLL_KEY,
  parseEstimateMinutes,
  type SkillEstimate,
  saveWorkerEstimates,
  type TimeEstimates,
  type WorkerEstimateEntry,
} from '@/lib/payroll';

const FORM_ID = 'estimates-form';
const DEFAULT = 'default';

type Texts = Readonly<Record<string, string>>;
const boxKey = (workerId: string, item: string) => `${workerId}:${item}`;
const asText = (minutes: number | null) => (minutes === null ? '' : String(minutes));

function initialTexts(entries: readonly WorkerEstimateEntry[]): Texts {
  const texts: Record<string, string> = {};
  for (const entry of entries) {
    texts[boxKey(entry.workerId, DEFAULT)] = asText(entry.defaultMinutes);
    for (const skill of entry.skills) {
      texts[boxKey(entry.workerId, skill.skillId)] = asText(skill.minutes);
    }
  }
  return texts;
}

/** The worker's boxes as the PUT body; null when one of them is invalid. */
function workerInput(entry: WorkerEstimateEntry, texts: Texts): EstimatesInput | null {
  const parse = (item: string) => parseEstimateMinutes(texts[boxKey(entry.workerId, item)] ?? '');
  const fallback = parse(DEFAULT);
  if (!fallback.ok) return null;
  const skills: Array<{ skillId: string; minutes: number | null }> = [];
  for (const skill of entry.skills) {
    const parsed = parse(skill.skillId);
    if (!parsed.ok) return null;
    skills.push({ skillId: skill.skillId, minutes: parsed.value });
  }
  return { defaultMinutes: fallback.value, skills };
}

function changed(entry: WorkerEstimateEntry, input: EstimatesInput): boolean {
  if (input.defaultMinutes !== entry.defaultMinutes) return true;
  return entry.skills.some((skill, index) => input.skills[index]?.minutes !== skill.minutes);
}

function failureText(error: unknown): string {
  if (error instanceof ApiError && error.status === 403) return t('payroll.estimates.forbidden');
  if (isSkillGone(error)) return t('payroll.estimates.skillGone');
  return apiErrorMessage(error);
}

function isSkillGone(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 400 &&
    error.details.some((issue) => issue.message === 'skill_not_assigned')
  );
}

interface EstimatesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: TimeEstimates;
}

/**
 * "Định mức giờ công" (D4): one Save for every worker; changed workers are saved one after
 * another and the first failure stops the rest. Removed skills are shown read-only.
 */
export function EstimatesDialog({ open, onOpenChange, data }: EstimatesDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      wide
      title={t('payroll.estimates.title')}
      description={t('payroll.estimates.lead')}
    >
      {open ? <EstimatesForm data={data} onDone={() => onOpenChange(false)} /> : null}
    </Dialog>
  );
}

function EstimatesForm({ data, onDone }: { data: TimeEstimates; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [texts, setTexts] = useState<Texts>(() => initialTexts(data.workers));
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const month = monthNumber(data.month);

  const isInvalid = (key: string) => showErrors && !parseEstimateMinutes(texts[key] ?? '').ok;

  const submit = async () => {
    setFailure(null);
    const editable = data.workers.filter((entry) => entry.canEdit);
    const inputs = editable.map((entry) => ({ entry, input: workerInput(entry, texts) }));
    if (inputs.some(({ input }) => input === null)) {
      setShowErrors(true);
      setFailure(t('payroll.estimates.fixErrors'));
      return;
    }
    setSaving(true);
    try {
      for (const { entry, input } of inputs) {
        if (input && changed(entry, input)) await saveWorkerEstimates(entry.workerId, input);
      }
      await queryClient.invalidateQueries({ queryKey: PAYROLL_KEY });
      onDone();
    } catch (error) {
      setFailure(failureText(error));
      // Whatever was saved before the failure is real: show it, and the current skills.
      void queryClient.invalidateQueries({ queryKey: PAYROLL_KEY });
    } finally {
      setSaving(false);
    }
  };

  if (data.workers.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('payroll.estimates.empty')}</p>;
  }

  return (
    <form
      id={FORM_ID}
      noValidate
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {data.workers.map((entry) => (
        <fieldset key={entry.workerId} className="grid gap-2.5 rounded-xl border p-4">
          <legend className="px-1 font-semibold">
            <bdi>{entry.name}</bdi>
          </legend>
          {entry.canEdit ? null : (
            <p className="text-xs text-muted-foreground">{t('payroll.estimates.readOnly')}</p>
          )}
          {entry.skills.map((skill) => (
            <EstimateRow
              key={skill.skillId}
              id={boxKey(entry.workerId, skill.skillId)}
              worker={entry.name}
              title={skill.title}
              note={tf('payroll.estimates.skillTasks', { count: skill.tasks, month })}
              value={texts[boxKey(entry.workerId, skill.skillId)] ?? ''}
              invalid={isInvalid(boxKey(entry.workerId, skill.skillId))}
              readOnly={!entry.canEdit || saving}
              onChange={(value) =>
                setTexts((current) => ({
                  ...current,
                  [boxKey(entry.workerId, skill.skillId)]: value,
                }))
              }
            />
          ))}
          <EstimateRow
            id={boxKey(entry.workerId, DEFAULT)}
            worker={entry.name}
            title={t(
              entry.skills.length > 0
                ? 'payroll.estimates.default'
                : 'payroll.estimates.defaultOnly',
            )}
            note={tf('payroll.estimates.defaultTasks', { count: entry.otherTasks, month })}
            value={texts[boxKey(entry.workerId, DEFAULT)] ?? ''}
            invalid={isInvalid(boxKey(entry.workerId, DEFAULT))}
            readOnly={!entry.canEdit || saving}
            onChange={(value) =>
              setTexts((current) => ({ ...current, [boxKey(entry.workerId, DEFAULT)]: value }))
            }
          />
          {entry.keptSkills.map((skill) => (
            <KeptRow key={skill.skillId} skill={skill} month={month} />
          ))}
        </fieldset>
      ))}

      <p className="text-xs text-muted-foreground">{t('payroll.estimates.note')}</p>
      {failure ? (
        <Callout tone="danger" role="alert">
          {failure}
        </Callout>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
        <Button type="button" variant="outline" disabled={saving} onClick={onDone}>
          {t('payroll.estimates.cancel')}
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? <Spinner /> : null}
          {t(saving ? 'payroll.estimates.saving' : 'payroll.estimates.save')}
        </Button>
      </div>
    </form>
  );
}

interface EstimateRowProps {
  id: string;
  worker: string;
  title: string;
  note: string;
  value: string;
  invalid: boolean;
  readOnly: boolean;
  onChange: (value: string) => void;
}

function EstimateRow({
  id,
  worker,
  title,
  note,
  value,
  invalid,
  readOnly,
  onChange,
}: EstimateRowProps) {
  const inputId = `estimate-${id.replace(':', '-')}`;
  const errorId = `${inputId}-error`;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 max-[479px]:grid-cols-1 max-[479px]:gap-y-2">
      <span className="min-w-0">
        <span className="block text-sm font-medium">
          <bdi>{title}</bdi>
        </span>
        <span className="block text-xs text-muted-foreground">{note}</span>
      </span>
      <span className="flex items-center gap-2">
        <Input
          id={inputId}
          inputMode="numeric"
          className="h-9 w-28 text-right tabular-nums"
          placeholder={t('payroll.estimates.unset')}
          aria-label={tf('payroll.estimates.inputLabel', { item: title, worker })}
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          value={value}
          readOnly={readOnly}
          onChange={(event) => onChange(event.target.value)}
        />
        <span className="text-xs whitespace-nowrap text-muted-foreground">
          {t('payroll.estimates.unit')}
        </span>
      </span>
      {invalid ? (
        <span id={errorId} className="col-span-full text-xs text-destructive-ink">
          {t('payroll.estimates.invalid')}
        </span>
      ) : null}
    </div>
  );
}

function KeptRow({ skill, month }: { skill: SkillEstimate; month: number }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4 rounded-lg bg-muted/60 p-2.5 max-[479px]:grid-cols-1 max-[479px]:gap-1">
      <span className="min-w-0">
        <span className="block text-sm font-medium text-muted-foreground">
          <bdi>{skill.title}</bdi>
        </span>
        <span className="block text-xs text-muted-foreground">
          {tf('payroll.estimates.kept', { count: skill.tasks, month })} ·{' '}
          {t('payroll.estimates.keptNote')}
        </span>
      </span>
      <span className="text-sm text-muted-foreground tabular-nums">
        {skill.minutes === null
          ? t('payroll.estimates.unset')
          : `${skill.minutes} ${t('payroll.estimates.unit')}`}
      </span>
    </div>
  );
}
