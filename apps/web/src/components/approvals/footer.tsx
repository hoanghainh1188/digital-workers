import { approversPhrase } from '@dw/core/approvals';
import { Check, Clock, PenLine, X } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { t, tf } from '@/i18n/t';
import { type ApprovalDetail, myDecision, useDecideApproval } from '@/lib/approvals';
import { apiErrorMessage } from '@/lib/form-errors';
import { approverName, formatClock, viaIn } from './format.ts';
import { RejectDialog } from './reject-dialog.tsx';

/**
 * Bottom of the detail: the decision bar while the viewer may decide (task 7.3), otherwise
 * a line that says where things stand (spec approval-inbox "Bấm ở nơi khác", "quá hạn").
 */
export function DecideBar({
  detail,
  editing,
  editedCount,
  canSubmitEdit,
  onEdit,
  onDiscard,
  edited,
}: {
  detail: ApprovalDetail;
  editing: boolean;
  editedCount: number;
  canSubmitEdit: boolean;
  onEdit: () => void;
  onDiscard: () => void;
  /** The changed fields, or null when an amount does not parse. */
  edited: Record<string, unknown> | null;
}) {
  const decide = useDecideApproval(detail.id);
  const [rejecting, setRejecting] = useState(false);
  const canEdit = detail.canEdit && detail.editable.length > 0 && detail.proposedPayload !== null;

  function approve(withEdits: boolean) {
    if (withEdits && !edited) return;
    decide.mutate({
      kind: 'approve',
      edited: withEdits && edited && Object.keys(edited).length > 0 ? edited : undefined,
    });
  }

  return (
    <div className="approval-decide">
      {decide.error ? (
        <Callout tone="danger" role="alert" className="error">
          {apiErrorMessage(decide.error)}
        </Callout>
      ) : null}
      {editing ? (
        <>
          <span className="hint" aria-live="polite">
            {editedCount > 0
              ? tf('approvals.decide.edited', { count: editedCount })
              : t('approvals.decide.unedited')}
          </span>
          <Button type="button" variant="ghost" onClick={onDiscard}>
            {t('approvals.decide.discard')}
          </Button>
          <Button
            type="button"
            className="btn-approve"
            disabled={decide.isPending || !canSubmitEdit}
            onClick={() => approve(true)}
          >
            {decide.isPending ? <Spinner /> : <Check aria-hidden="true" />}
            {t('approvals.decide.approveEdited')}
          </Button>
        </>
      ) : (
        <>
          <span className="hint">
            {tf('approvals.decide.hint', { worker: detail.worker.name })}
          </span>
          <Button type="button" variant="dangerOutline" onClick={() => setRejecting(true)}>
            {t('approvals.decide.reject')}
          </Button>
          {canEdit ? (
            <Button type="button" variant="outline" onClick={onEdit}>
              <PenLine aria-hidden="true" />
              {t('approvals.decide.edit')}
            </Button>
          ) : null}
          <Button
            type="button"
            className="btn-approve"
            disabled={decide.isPending}
            onClick={() => approve(false)}
          >
            {decide.isPending ? <Spinner /> : <Check aria-hidden="true" />}
            {t('approvals.decide.approve')}
          </Button>
        </>
      )}
      <RejectDialog open={rejecting} onOpenChange={setRejecting} approval={detail} />
    </div>
  );
}

type Tone = 'ok' | 'gone' | 'wait';

function Settled({ tone, children }: { tone: Tone; children: ReactNode }) {
  const Icon = tone === 'ok' ? Check : tone === 'gone' ? X : Clock;
  return (
    <div className="approval-settled" data-tone={tone} role="status">
      <Icon aria-hidden="true" />
      <div className="grid gap-1">{children}</div>
    </div>
  );
}

/** Where things stand, for anyone who cannot (or no longer) decide here. */
export function SettledLine({ detail, memberId }: { detail: ApprovalDetail; memberId: string }) {
  const mine = myDecision(detail.groups, memberId);
  const waiting = detail.groups.filter((group) => group.decision === null);
  const lastDecided = [...detail.groups]
    .filter((group) => group.decision)
    .sort((a, b) => (b.decidedAt ?? '').localeCompare(a.decidedAt ?? ''))[0];
  const by = {
    name: lastDecided?.decidedBy?.name ?? (lastDecided ? approverName(lastDecided) : ''),
    time: lastDecided?.decidedAt ? formatClock(lastDecided.decidedAt) : '',
  };

  if (mine?.decision === 'approved' && mine.decidedAt) {
    const values = { via: viaIn(mine.via), time: formatClock(mine.decidedAt) };
    const key =
      detail.status === 'pending' ? 'approvals.settled.minePartial' : 'approvals.settled.mineDone';
    return (
      <Settled tone="ok">
        <b>{tf(key, values)}</b>
      </Settled>
    );
  }
  switch (detail.status) {
    case 'pending':
      return (
        <Settled tone="wait">
          {tf('approvals.settled.wait', {
            approvers: approversPhrase(waiting.map(approverName)),
          })}
        </Settled>
      );
    case 'approved':
      return <Settled tone="ok">{tf('approvals.settled.approved', by)}</Settled>;
    case 'executing':
      return (
        <Settled tone="ok">
          {tf('approvals.settled.executing', { worker: detail.worker.name })}
        </Settled>
      );
    case 'done':
      return (
        <Settled tone="ok">
          <b>{tf('approvals.settled.approved', by)}</b>
          <span>{tf('approvals.settled.done', { worker: detail.worker.name })}</span>
        </Settled>
      );
    case 'failed':
      return <Settled tone="gone">{t('approvals.settled.failed')}</Settled>;
    case 'rejected':
      return (
        <Settled tone="gone">
          <b>{tf('approvals.settled.rejected', by)}</b>
          {detail.rejectReason ? (
            <span>{tf('approvals.settled.rejectedReason', { reason: detail.rejectReason })}</span>
          ) : null}
        </Settled>
      );
    case 'expired':
      return (
        <Settled tone="gone">
          <b>{t('approvals.settled.expired')}</b>
        </Settled>
      );
    case 'cancelled':
      return <Settled tone="gone">{t('approvals.settled.cancelled')}</Settled>;
  }
}
