import { SCHEDULE_TEXT, type ScheduleRepeat } from '@dw/core/schedules';
import { useState } from 'react';
import type { SignedInMe } from '@/components/app/app-shell';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Field, Select, Textarea } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import type { MessageKey } from '@/i18n/vi';
import { apiErrorMessage } from '@/lib/form-errors';
import {
  buildSchedule,
  type DestinationOption,
  destinationKey,
  draftFrom,
  draftRule,
  firstRunText,
  hasWeekday,
  MONTH_DAYS,
  SCHEDULE_LIMITS,
  type ScheduleDraft,
  type ScheduleView,
  scheduleSentence,
  TIME_OPTIONS,
  toggleWeekday,
  useScheduleMutation,
} from '@/lib/schedules';
import type { WorkerDetail } from '@/lib/workers';

/**
 * Thêm / Sửa lịch (task 6.3, design worker-profile.html "ADD SCHEDULE"): repeat, time in
 * 15-minute steps, instruction, destination, and the sentence + first run it makes. Saving
 * someone else's schedule makes the editor its owner (design D4), so the dialog says so.
 */

const REPEATS: readonly ScheduleRepeat[] = ['daily', 'weekly', 'monthly'];
const WEEKDAY_SHORT: readonly MessageKey[] = [
  'schedules.dialog.weekday.0',
  'schedules.dialog.weekday.1',
  'schedules.dialog.weekday.2',
  'schedules.dialog.weekday.3',
  'schedules.dialog.weekday.4',
  'schedules.dialog.weekday.5',
  'schedules.dialog.weekday.6',
];

function optionLabel(option: DestinationOption): string {
  return option.kind === 'group'
    ? tf('schedules.dialog.dest.group', { title: option.title ?? '' })
    : t(`schedules.dialog.dest.${option.kind}`);
}

function previewDestination(option: DestinationOption | undefined): string {
  if (!option) return '';
  return option.kind === 'group'
    ? tf('schedules.dialog.preview.dest.group', { title: option.title ?? '' })
    : t(`schedules.dialog.preview.dest.${option.kind}`);
}

export function ScheduleDialog({
  open,
  onOpenChange,
  worker,
  me,
  destinations,
  schedule,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  worker: WorkerDetail;
  me: SignedInMe;
  destinations: readonly DestinationOption[];
  /** null = add a new schedule. */
  schedule: ScheduleView | null;
}) {
  const [draft, setDraft] = useState<ScheduleDraft>(() => draftFrom(schedule));
  const [showErrors, setShowErrors] = useState(false);
  const mutation = useScheduleMutation(worker.id);
  // A saved destination that is no longer offered (bot removed, worker back on probation)
  // stays visible so the editor sees why the save is refused.
  const options = destinations.some((option) => destinationKey(option) === draft.destination)
    ? destinations
    : schedule
      ? [
          ...destinations,
          {
            kind: schedule.destination,
            groupId: schedule.chatGroup?.id ?? null,
            title: schedule.chatGroup?.title ?? null,
          },
        ]
      : destinations;
  const built = buildSchedule(draft, destinations);
  // Shown at once, not only after Lưu: the saved place is no longer offered.
  const destinationGone = !destinations.some(
    (option) => destinationKey(option) === draft.destination,
  );
  const error = showErrors && !built.ok ? built : null;
  const rule = draftRule(draft);
  const prefix = `schedule-${schedule?.id ?? 'new'}`;
  const takesOver = schedule !== null && schedule.owner.id !== me.member.id;
  const chatAppsLater = worker.status === 'draft' || worker.status === 'probation';
  const chosen = options.find((option) => destinationKey(option) === draft.destination);

  const set = (patch: Partial<ScheduleDraft>) => setDraft((current) => ({ ...current, ...patch }));

  function submit() {
    setShowErrors(true);
    if (!built.ok) return;
    const done = { onSuccess: () => onOpenChange(false) };
    if (schedule) {
      mutation.mutate({ kind: 'update', scheduleId: schedule.id, body: built.body }, done);
    } else {
      mutation.mutate({ kind: 'create', body: built.body }, done);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      wide
      title={tf(schedule ? 'schedules.dialog.editTitle' : 'schedules.dialog.addTitle', {
        worker: worker.name,
      })}
      description={tf('schedules.dialog.lead', { worker: worker.name })}
      footer={
        <>
          {schedule ? (
            <Button
              type="button"
              variant="dangerOutline"
              className="mr-auto"
              disabled={mutation.isPending}
              onClick={() =>
                mutation.mutate(
                  { kind: 'remove', scheduleId: schedule.id },
                  { onSuccess: () => onOpenChange(false) },
                )
              }
            >
              {t('schedules.dialog.delete')}
            </Button>
          ) : null}
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="button" disabled={mutation.isPending} onClick={submit}>
            {mutation.isPending ? <Spinner /> : null}
            {t(schedule ? 'schedules.dialog.submitEdit' : 'schedules.dialog.submitAdd')}
          </Button>
        </>
      }
    >
      {mutation.error ? (
        <Callout tone="danger" role="alert">
          {apiErrorMessage(mutation.error)}
        </Callout>
      ) : null}
      {takesOver ? (
        <Callout tone="info">
          {tf('schedules.dialog.takeOver', { name: schedule.owner.name })}
        </Callout>
      ) : null}

      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">{t('schedules.dialog.repeat')}</legend>
        <div className="sched-repeat">
          {REPEATS.map((repeat) => (
            <label key={repeat}>
              <input
                type="radio"
                name={`${prefix}-repeat`}
                value={repeat}
                checked={draft.repeat === repeat}
                onChange={() => set({ repeat })}
              />
              {t(`schedules.dialog.repeat.${repeat}`)}
            </label>
          ))}
        </div>
        {draft.repeat === 'weekly' ? (
          <fieldset
            aria-describedby={error?.field === 'weekdays' ? `${prefix}-days-error` : undefined}
          >
            <legend className="sr-only">{t('schedules.dialog.weekdays')}</legend>
            <div className="sched-days">
              {WEEKDAY_SHORT.map((short, index) => (
                <label key={SCHEDULE_TEXT.weekday[index]} title={SCHEDULE_TEXT.weekday[index]}>
                  <input
                    type="checkbox"
                    aria-label={SCHEDULE_TEXT.weekday[index]}
                    checked={hasWeekday(draft.weekdays, index)}
                    onChange={() => set({ weekdays: toggleWeekday(draft.weekdays, index) })}
                  />
                  <span aria-hidden="true">{t(short)}</span>
                </label>
              ))}
            </div>
            {error?.field === 'weekdays' ? (
              <span
                id={`${prefix}-days-error`}
                role="alert"
                className="mt-1.5 block text-xs text-destructive-ink"
              >
                {t(error.message)}
              </span>
            ) : null}
          </fieldset>
        ) : null}
      </fieldset>

      <div className="grid gap-4.5 min-[561px]:grid-cols-2">
        {draft.repeat === 'monthly' ? (
          <Field
            id={`${prefix}-day`}
            label={t('schedules.dialog.monthDay')}
            hint={t('schedules.dialog.monthDay.hint')}
          >
            {(props) => (
              <Select
                {...props}
                value={draft.monthDay}
                onChange={(event) => set({ monthDay: Number(event.target.value) })}
              >
                {MONTH_DAYS.map((day) => (
                  <option key={day} value={day}>
                    {day === 0
                      ? t('schedules.dialog.monthDay.last')
                      : tf('schedules.dialog.monthDay.option', { day })}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
        <Field
          id={`${prefix}-time`}
          label={t('schedules.dialog.time')}
          hint={t('schedules.dialog.time.hint')}
        >
          {(props) => (
            <Select
              {...props}
              className="tabular-nums"
              value={draft.minuteOfDay}
              onChange={(event) => set({ minuteOfDay: Number(event.target.value) })}
            >
              {TIME_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      <Field
        id={`${prefix}-instruction`}
        label={tf('schedules.dialog.instruction', { worker: worker.name })}
        hint={tf('schedules.dialog.instruction.hint', {
          worker: worker.name,
          count: draft.instruction.trim().length,
          max: SCHEDULE_LIMITS.instructionMax,
        })}
        error={error?.field === 'instruction' ? t(error.message) : undefined}
      >
        {(props) => (
          <Textarea
            {...props}
            rows={4}
            value={draft.instruction}
            onChange={(event) => set({ instruction: event.target.value })}
          />
        )}
      </Field>

      <Field
        id={`${prefix}-destination`}
        label={t('schedules.dialog.destination')}
        hint={
          chatAppsLater
            ? tf('schedules.dialog.destination.hint', { worker: worker.name })
            : undefined
        }
        error={
          destinationGone
            ? t('schedules.dialog.destinationGone')
            : error?.field === 'destination'
              ? t(error.message)
              : undefined
        }
      >
        {(props) => (
          <Select
            {...props}
            value={draft.destination}
            onChange={(event) => set({ destination: event.target.value })}
          >
            {options.map((option) => (
              <option key={destinationKey(option)} value={destinationKey(option)}>
                {optionLabel(option)}
              </option>
            ))}
          </Select>
        )}
      </Field>

      {rule ? (
        <div>
          <p className="mb-1.5 text-sm font-medium">{t('schedules.dialog.preview')}</p>
          <p
            data-testid="schedule-preview"
            className="rounded-md border border-dashed border-border-strong bg-canvas px-3.5 py-3 text-sm"
          >
            {tf('schedules.dialog.preview.text', {
              sentence: scheduleSentence(rule),
              worker: worker.name,
              destination: previewDestination(chosen),
            })}{' '}
            {worker.status === 'draft'
              ? tf('schedules.dialog.preview.draft', { worker: worker.name })
              : tf('schedules.dialog.preview.first', { time: firstRunText(rule) })}
          </p>
        </div>
      ) : null}
    </Dialog>
  );
}
