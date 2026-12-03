import { Link } from '@tanstack/react-router';
import { Check, PenLine, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { RejectDialog } from '@/components/approvals/reject-dialog';
import { Button, Spinner } from '@/components/ui/button';
import { WorkerAvatar } from '@/components/workers/worker-badges';
import { t, tf } from '@/i18n/t';
import { useDecideApproval } from '@/lib/approvals';
import { type ChatApprovalCard, type ChatMessage, type RosterWorker, vnTime } from '@/lib/chat';
import { apiErrorMessage } from '@/lib/form-errors';

/**
 * An approval card in the log (task 8.3, design approval-inbox.html `.wcard`). The server
 * pushes the same message again over the WebSocket when the Approval changes, so the card
 * redraws itself: buttons only while it is pending and the viewer may decide.
 */
export function ApprovalCard({
  worker,
  message,
}: {
  readonly worker: RosterWorker;
  readonly message: ChatMessage;
}) {
  const card = message.approval ?? null;
  return (
    <div className="chat-msg" data-role="worker">
      <WorkerAvatar name={worker.name} color={worker.avatarColor} />
      <article
        className="chat-approval"
        aria-label={card ? tf('approvals.card.title', { code: card.code }) : undefined}
      >
        <header>
          <ShieldAlert aria-hidden="true" />
          <b>{card ? tf('approvals.card.title', { code: card.code }) : t('approvals.card.gone')}</b>
        </header>
        <p>{message.content}</p>
        {card ? <CardFoot card={card} workerName={worker.name} /> : null}
      </article>
      <span className="meta">
        <time dateTime={message.createdAt}>{vnTime(message.createdAt)}</time>
      </span>
    </div>
  );
}

function CardFoot({ card, workerName }: { card: ChatApprovalCard; workerName: string }) {
  const decide = useDecideApproval(card.id);
  const [rejecting, setRejecting] = useState(false);
  if (!(card.canDecide && card.status === 'pending')) {
    return (
      <p className="chat-approval-state" data-status={card.status} role="status">
        {t(`approvals.card.state.${card.status}`)}
        <Link to="/approvals/$id" params={{ id: card.id }}>
          {t('approvals.card.open')}
        </Link>
      </p>
    );
  }
  return (
    <>
      {decide.error ? (
        <p role="alert" className="text-xs text-destructive-ink">
          {apiErrorMessage(decide.error)}
        </p>
      ) : null}
      <div className="chat-approval-keys">
        <Button type="button" variant="dangerOutline" onClick={() => setRejecting(true)}>
          {t('approvals.decide.reject')}
        </Button>
        <Button asChild variant="outline">
          <Link to="/approvals/$id" params={{ id: card.id }}>
            <PenLine aria-hidden="true" />
            {t('approvals.decide.edit')}
          </Link>
        </Button>
        <Button
          type="button"
          className="btn-approve"
          disabled={decide.isPending}
          onClick={() => decide.mutate({ kind: 'approve' })}
        >
          {decide.isPending ? <Spinner /> : <Check aria-hidden="true" />}
          {t('approvals.decide.approve')}
        </Button>
      </div>
      <RejectDialog
        open={rejecting}
        onOpenChange={setRejecting}
        approval={{ id: card.id, code: card.code, worker: { name: workerName } }}
      />
    </>
  );
}
