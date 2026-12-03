import { type Approver, type Condition, ruleSentence } from '@dw/core/approvals';
import { useState } from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import { type ActionView, type RuleView, useRuleMutation } from '@/lib/approvals';
import { apiErrorMessage } from '@/lib/form-errors';
import type { MemberRow } from '@/lib/org';
import { parseVnd, type WorkerDetail } from '@/lib/workers';

/**
 * Thêm / Sửa quy tắc duyệt (task 8.2, design worker-profile.html "ADD APPROVAL RULE"):
 * action, condition, approver and the sentence it makes. A mandatory rule only offers the
 * narrowed conditions of its action and has no delete button.
 */

type ConditionKind = Condition['kind'];
type ApproverKind = Approver['kind'];

interface Draft {
  actionKey: string;
  condition: ConditionKind;
  table: string;
  amount: string;
  approver: ApproverKind;
  memberId: string;
}

function draftFrom(rule: RuleView | null, actions: readonly ActionView[]): Draft {
  const condition = rule?.condition;
  return {
    actionKey: rule?.actionKey ?? actions[0]?.key ?? '',
    condition: condition?.kind ?? 'always',
    table: condition?.kind === 'table' ? condition.table : '',
    amount:
      condition?.kind === 'amount_gt' ? new Intl.NumberFormat('vi-VN').format(condition.gtVnd) : '',
    approver: rule?.approver.kind ?? 'manager',
    memberId: rule?.approver.kind === 'member' ? rule.approver.memberId : '',
  };
}

type Built =
  | { readonly ok: true; readonly condition: Condition; readonly approver: Approver }
  | { readonly ok: false; readonly field: 'table' | 'amount' | 'member'; readonly message: string };

function build(draft: Draft): Built {
  let condition: Condition;
  switch (draft.condition) {
    case 'always':
    case 'external_recipient':
      condition = { kind: draft.condition };
      break;
    case 'table': {
      const table = draft.table.trim();
      if (!table) return { ok: false, field: 'table', message: t('rules.dialog.tableRequired') };
      condition = { kind: 'table', table };
      break;
    }
    case 'amount_gt': {
      const gtVnd = parseVnd(draft.amount);
      if (gtVnd === null) {
        return { ok: false, field: 'amount', message: t('rules.dialog.amountInvalid') };
      }
      condition = { kind: 'amount_gt', gtVnd };
      break;
    }
  }
  if (draft.approver === 'member') {
    if (!draft.memberId) {
      return { ok: false, field: 'member', message: t('rules.dialog.memberRequired') };
    }
    return { ok: true, condition, approver: { kind: 'member', memberId: draft.memberId } };
  }
  return { ok: true, condition, approver: { kind: draft.approver } };
}

export function RuleDialog({
  open,
  onOpenChange,
  worker,
  actions,
  rule,
  members,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  worker: WorkerDetail;
  actions: readonly ActionView[];
  /** null = add a new rule. */
  rule: RuleView | null;
  /** Active members for "Một người cụ thể…"; null when the viewer cannot list people. */
  members: readonly MemberRow[] | null;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftFrom(rule, actions));
  const [showErrors, setShowErrors] = useState(false);
  const mutation = useRuleMutation(worker.id);
  const action = actions.find((candidate) => candidate.key === draft.actionKey) ?? actions[0];
  const mandatory = rule?.mandatory ?? false;
  const kinds = (mandatory ? action?.mandatoryConditions : action?.conditions) ?? [];
  const built = build(draft);
  const error = showErrors && !built.ok ? built : null;
  const memberNames = Object.fromEntries((members ?? []).map((member) => [member.id, member.name]));
  const prefix = `rule-${rule?.id ?? 'new'}`;

  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));

  function submit() {
    setShowErrors(true);
    if (!built.ok || !action) return;
    const body = { condition: built.condition, approver: built.approver };
    const done = { onSuccess: () => onOpenChange(false) };
    if (rule) mutation.mutate({ kind: 'update', ruleId: rule.id, body }, done);
    else mutation.mutate({ kind: 'create', body: { ...body, actionKey: action.key } }, done);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      wide
      title={tf(rule ? 'rules.dialog.editTitle' : 'rules.dialog.addTitle', { worker: worker.name })}
      description={tf('rules.dialog.lead', { worker: worker.name })}
      footer={
        <>
          {rule && !rule.mandatory && !rule.virtual ? (
            <Button
              type="button"
              variant="dangerOutline"
              className="mr-auto"
              disabled={mutation.isPending}
              onClick={() =>
                mutation.mutate(
                  { kind: 'remove', ruleId: rule.id },
                  { onSuccess: () => onOpenChange(false) },
                )
              }
            >
              {t('rules.dialog.delete')}
            </Button>
          ) : null}
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="button" disabled={mutation.isPending} onClick={submit}>
            {mutation.isPending ? <Spinner /> : null}
            {t(rule ? 'rules.dialog.submitEdit' : 'rules.dialog.submitAdd')}
          </Button>
        </>
      }
    >
      {mutation.error ? (
        <Callout tone="danger" role="alert">
          {apiErrorMessage(mutation.error)}
        </Callout>
      ) : null}
      <Field
        id={`${prefix}-action`}
        label={tf('rules.dialog.action', { worker: worker.name })}
        hint={tf('rules.dialog.action.hint', { worker: worker.name })}
      >
        {(props) => (
          <Select
            {...props}
            value={draft.actionKey}
            disabled={rule !== null}
            onChange={(event) => set({ actionKey: event.target.value, condition: 'always' })}
          >
            {actions.map((candidate) => (
              <option key={candidate.key} value={candidate.key}>
                {candidate.label}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <fieldset className="grid gap-2">
        <legend className="mb-1.5 text-sm font-medium">{t('rules.dialog.condition')}</legend>
        {mandatory ? (
          <p className="text-xs text-muted-foreground">{t('rules.dialog.condition.mandatory')}</p>
        ) : null}
        {kinds.map((kind) => (
          <div
            key={kind}
            className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-md border px-3 py-2.5 text-sm has-[input:checked]:border-primary has-[input:checked]:bg-primary-soft"
          >
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="radio"
                name={`${prefix}-cond`}
                value={kind}
                checked={draft.condition === kind}
                onChange={() => set({ condition: kind })}
                className="accent-[var(--primary)]"
              />
              {t(`rules.dialog.cond.${kind}`)}
            </label>
            {kind === 'table' && draft.condition === 'table' ? (
              <Input
                aria-label={t('rules.dialog.cond.table.name')}
                className="h-8 w-48"
                value={draft.table}
                maxLength={200}
                aria-invalid={error?.field === 'table'}
                onChange={(event) => set({ table: event.target.value })}
              />
            ) : null}
            {kind === 'amount_gt' && draft.condition === 'amount_gt' ? (
              <Input
                aria-label={t('rules.dialog.cond.amount_gt.value')}
                className="h-8 w-40 text-right tabular-nums"
                inputMode="numeric"
                value={draft.amount}
                aria-invalid={error?.field === 'amount'}
                onChange={(event) => set({ amount: event.target.value })}
              />
            ) : null}
          </div>
        ))}
        {error && error.field !== 'member' ? (
          <span role="alert" className="text-xs text-destructive-ink">
            {error.message}
          </span>
        ) : null}
      </fieldset>

      <Field id={`${prefix}-approver`} label={t('rules.dialog.approver')}>
        {(props) => (
          <Select
            {...props}
            value={draft.approver}
            onChange={(event) => set({ approver: event.target.value as ApproverKind })}
          >
            <option value="manager">
              {worker.manager
                ? tf('rules.dialog.approver.managerNamed', {
                    worker: worker.name,
                    name: worker.manager.name,
                  })
                : tf('rules.dialog.approver.manager', { worker: worker.name })}
            </option>
            <option value="department_head">
              {tf('rules.dialog.approver.department_head', {
                department: worker.department.name,
              })}
            </option>
            <option value="owner_admin">{t('rules.dialog.approver.owner_admin')}</option>
            {members || draft.approver === 'member' ? (
              <option value="member">{t('rules.dialog.approver.member')}</option>
            ) : null}
          </Select>
        )}
      </Field>
      {draft.approver === 'member' ? (
        <Field
          id={`${prefix}-member`}
          label={t('rules.dialog.member')}
          error={error?.field === 'member' ? error.message : undefined}
        >
          {(props) => (
            <Select
              {...props}
              value={draft.memberId}
              onChange={(event) => set({ memberId: event.target.value })}
            >
              <option value="">{t('rules.dialog.member.pick')}</option>
              {(members ?? []).map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : null}

      {built.ok && action ? (
        <div>
          <p className="mb-1.5 text-sm font-medium">{t('rules.dialog.preview')}</p>
          <p
            data-testid="rule-preview"
            className="rounded-md border border-dashed border-border-strong bg-canvas px-3.5 py-3 text-sm"
          >
            {ruleSentence(worker.name, action, built.condition, built.approver, {
              manager: worker.manager?.name ?? null,
              members: memberNames,
            })}
          </p>
        </div>
      ) : null}
    </Dialog>
  );
}
