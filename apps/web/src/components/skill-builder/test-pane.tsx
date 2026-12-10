import { Pencil, Play, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Textarea } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import {
  canRunTrial,
  capped,
  chosenTestData,
  noteLabel,
  type SessionView,
  secondsOf,
  stopLabel,
  TEST_DATA_LIMITS,
  type TestData,
  type TestDataInput,
  type TrialResult,
  toolLabel,
  trialSummary,
  trialsLeft,
} from '@/lib/skill-builder';
import { cn } from '@/lib/utils';

export type TestPaneActions = {
  /** Returns the error text, or null when the set was saved. */
  readonly onAdd: (set: TestDataInput) => Promise<string | null>;
  readonly onUpdate: (id: string, set: TestDataInput) => Promise<string | null>;
  readonly onRemove: (id: string) => Promise<void>;
  readonly onGenerate: () => Promise<void>;
  readonly onTrial: (testDataId: string) => Promise<void>;
  /** "Chưa đúng": put the cursor in the answer box (D8). */
  readonly onNotRight: () => void;
};

type Editing = { id: string | null; set: TestDataInput };
const EMPTY: TestDataInput = { label: '', input: '', toolData: '' };

/**
 * Tab Chạy thử (D9, spec "Dữ liệu giả trên web", "Chạy thử trên web"): the fake data sets as a
 * radiogroup, add / edit / remove / regenerate, run the chosen set, and its last result.
 */
export function TestPane({
  view,
  readOnly,
  actions,
}: {
  view: SessionView;
  readOnly: boolean;
  actions: TestPaneActions;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const set = chosenTestData(view, chosen);
  const result = set ? view.trials[set.id] : undefined;
  const locked = readOnly || view.busy;
  const left = trialsLeft(view);

  return (
    <div className="grid gap-4">
      <Callout tone="info">{t('builder.test.note')}</Callout>
      <section aria-labelledby="builder-test-sets" className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="builder-test-sets" className="text-sm font-semibold">
            {t('builder.test.sets')}
          </h3>
          {readOnly ? null : (
            <span className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-8 px-3 text-xs"
                disabled={locked}
                onClick={() => void actions.onGenerate()}
              >
                <Sparkles />
                {view.testData.length ? t('builder.test.regenerate') : t('builder.test.generate')}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-8 px-3 text-xs"
                disabled={locked}
                onClick={() => setEditing({ id: null, set: EMPTY })}
              >
                <Plus />
                {view.testData.length ? t('builder.test.add') : t('builder.test.writeOwn')}
              </Button>
            </span>
          )}
        </div>
        {view.testData.length && !readOnly ? (
          <p className="text-xs text-muted-foreground">{t('builder.test.regenerateHint')}</p>
        ) : null}
        {view.testData.length ? (
          <div role="radiogroup" aria-labelledby="builder-test-sets" className="grid gap-2">
            {view.testData.map((item) => (
              <SetCard
                key={item.id}
                item={item}
                selected={item.id === set?.id}
                readOnly={locked}
                onSelect={() => setChosen(item.id)}
                onEdit={() =>
                  setEditing({
                    id: item.id,
                    set: { label: item.label, input: item.input, toolData: item.toolData },
                  })
                }
                onRemove={() => void actions.onRemove(item.id)}
              />
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t('builder.test.empty')}</p>
        )}
      </section>
      {set ? (
        <div className="grid gap-1">
          <div>
            <Button
              type="button"
              disabled={readOnly || !canRunTrial(view)}
              onClick={() => void actions.onTrial(set.id)}
            >
              {view.busy ? <Spinner /> : <Play />}
              {view.busy ? t('builder.test.running') : t('builder.test.run')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {left > 0 ? tf('builder.test.trialsLeft', { n: left }) : t('builder.test.noTrials')}
          </p>
        </div>
      ) : null}
      {set ? (
        result ? (
          <TrialView
            // A new run or another set asks "Đúng ý bạn không?" again.
            key={`${set.id}-${view.cost.trialCount}`}
            result={result}
            readOnly={readOnly}
            canAsk={!capped(view)}
            onNotRight={actions.onNotRight}
          />
        ) : (
          <p className="text-sm text-muted-foreground">{t('builder.test.noResult')}</p>
        )
      ) : null}
      {editing ? (
        <SetDialog
          editing={editing}
          onClose={() => setEditing(null)}
          onSave={(input) =>
            editing.id ? actions.onUpdate(editing.id, input) : actions.onAdd(input)
          }
        />
      ) : null}
    </div>
  );
}

function SetCard({
  item,
  selected,
  readOnly,
  onSelect,
  onEdit,
  onRemove,
}: {
  item: TestData;
  selected: boolean;
  readOnly: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const id = `builder-set-${item.id}`;
  return (
    <div
      className={cn(
        'grid gap-1 rounded-lg border p-3 text-sm transition-colors',
        selected ? 'border-primary bg-primary-soft/40' : 'hover:border-border-strong',
      )}
    >
      <div className="flex items-start gap-2">
        <input
          id={id}
          type="radio"
          name="builder-test-set"
          className="mt-1 size-4 accent-primary"
          checked={selected}
          onChange={onSelect}
        />
        <label htmlFor={id} className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex flex-wrap items-center gap-2 font-medium">
            <span className="rounded bg-warning-soft px-1.5 py-0.5 text-[0.625rem] font-bold tracking-wide text-warning-ink">
              {t('builder.test.fake')}
            </span>
            <span className="min-w-0 break-words">{item.label}</span>
          </span>
          <span className="text-xs text-muted-foreground">
            {item.author === 'assistant' ? t('builder.test.byAssistant') : t('builder.test.byUser')}
          </span>
        </label>
        {readOnly ? null : (
          <span className="flex shrink-0 gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={tf('builder.test.editSet', { label: item.label })}
              onClick={onEdit}
            >
              <Pencil />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={tf('builder.test.removeSet', { label: item.label })}
              onClick={onRemove}
            >
              <Trash2 />
            </Button>
          </span>
        )}
      </div>
      <dl className="grid gap-1 pl-6 text-xs">
        <dt className="font-medium text-muted-foreground">{t('builder.test.input')}</dt>
        <dd className="whitespace-pre-wrap break-words">{item.input}</dd>
        {item.toolData ? (
          <>
            <dt className="font-medium text-muted-foreground">{t('builder.test.toolData')}</dt>
            <dd className="whitespace-pre-wrap break-words font-mono">{item.toolData}</dd>
          </>
        ) : null}
      </dl>
    </div>
  );
}

/** One trial: steps with tool labels and "giả lập", the answer as plain text, stop, notes. */
export function TrialView({
  result,
  readOnly,
  canAsk = true,
  onNotRight,
}: {
  result: TrialResult;
  readOnly: boolean;
  /** "Chưa đúng" points at the answer box: hidden when the assistant is capped (it is off). */
  canAsk?: boolean;
  onNotRight: () => void;
}) {
  const [answered, setAnswered] = useState(false);
  return (
    <section
      aria-labelledby="builder-trial-result"
      className="grid gap-3 rounded-lg border bg-canvas p-3 text-sm"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="builder-trial-result" className="font-semibold">
          {t('builder.test.result')}
        </h3>
        <span className="text-xs text-muted-foreground tabular-nums">{trialSummary(result)}</span>
      </div>
      {result.steps.length ? (
        <div className="grid gap-1">
          <h4 className="text-xs font-medium text-muted-foreground">{t('builder.test.steps')}</h4>
          <ol className="grid gap-1">
            {result.steps.map((step, index) => (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: steps never reorder
                key={index}
                className="flex flex-wrap items-center gap-2"
              >
                <span className="tabular-nums text-muted-foreground">{index + 1}.</span>
                <span>{toolLabel(step.tool)}</span>
                {step.simulated ? (
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[0.625rem] font-semibold">
                    {t('builder.trial.simulated')}
                  </span>
                ) : null}
                <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                  {tf('builder.test.stepTime', { s: secondsOf(step.ms) })}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      {result.answer ? (
        <div className="grid gap-1">
          <h4 className="text-xs font-medium text-muted-foreground">{t('builder.test.answer')}</h4>
          <p className="whitespace-pre-wrap break-words rounded-md bg-card p-3">{result.answer}</p>
        </div>
      ) : null}
      <p className="font-medium">{stopLabel(result.stopReason)}</p>
      {result.notes.length ? (
        <ul className="grid gap-1 text-xs text-muted-foreground">
          {result.notes.map((note) => (
            <li key={note}>{noteLabel(note)}</li>
          ))}
        </ul>
      ) : null}
      {readOnly || answered ? null : (
        <div className="flex flex-wrap items-center gap-2 border-t pt-3">
          <span className="text-xs font-medium">{t('builder.test.ask')}</span>
          <Button
            type="button"
            className="h-8 px-3 text-xs"
            variant="outline"
            onClick={() => setAnswered(true)}
          >
            {t('builder.test.right')}
          </Button>
          {canAsk ? (
            <Button type="button" className="h-8 px-3 text-xs" variant="ghost" onClick={onNotRight}>
              {t('builder.test.wrong')}
            </Button>
          ) : null}
        </div>
      )}
    </section>
  );
}

function SetDialog({
  editing,
  onClose,
  onSave,
}: {
  editing: Editing;
  onClose: () => void;
  onSave: (set: TestDataInput) => Promise<string | null>;
}) {
  const [set, setSet] = useState(editing.set);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const ready = set.label.trim() !== '' && set.input.trim() !== '';

  async function save() {
    setSaving(true);
    const problem = await onSave({
      label: set.label.trim(),
      input: set.input.trim(),
      toolData: set.toolData.trim(),
    });
    setSaving(false);
    if (problem) setError(problem);
    else onClose();
  }

  const count = (value: string, max: number) => tf('builder.test.count', { n: value.length, max });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={editing.id ? t('builder.test.dialogEdit') : t('builder.test.dialogAdd')}
      wide
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('builder.test.cancel')}
          </Button>
          <Button type="button" disabled={!ready || saving} onClick={save}>
            {saving ? <Spinner /> : null}
            {t('builder.test.save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <Field
          id="builder-set-label"
          label={t('builder.test.label')}
          hint={count(set.label, TEST_DATA_LIMITS.label)}
        >
          {(props) => (
            <Input
              {...props}
              value={set.label}
              maxLength={TEST_DATA_LIMITS.label}
              onChange={(event) => setSet({ ...set, label: event.target.value })}
            />
          )}
        </Field>
        <Field
          id="builder-set-input"
          label={t('builder.test.input')}
          hint={`${t('builder.test.inputHint')} ${count(set.input, TEST_DATA_LIMITS.input)}`}
        >
          {(props) => (
            <Textarea
              {...props}
              rows={3}
              value={set.input}
              maxLength={TEST_DATA_LIMITS.input}
              onChange={(event) => setSet({ ...set, input: event.target.value })}
            />
          )}
        </Field>
        <Field
          id="builder-set-tool-data"
          label={t('builder.test.toolData')}
          hint={`${t('builder.test.toolDataHint')} ${count(set.toolData, TEST_DATA_LIMITS.toolData)}`}
        >
          {(props) => (
            <Textarea
              {...props}
              rows={5}
              className="font-mono text-xs"
              value={set.toolData}
              maxLength={TEST_DATA_LIMITS.toolData}
              onChange={(event) => setSet({ ...set, toolData: event.target.value })}
            />
          )}
        </Field>
        {error ? (
          <Callout tone="danger" role="alert">
            {error}
          </Callout>
        ) : null}
      </div>
    </Dialog>
  );
}
