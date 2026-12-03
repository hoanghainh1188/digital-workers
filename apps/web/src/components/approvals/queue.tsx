import { Link } from '@tanstack/react-router';
import { Clock } from 'lucide-react';
import { WorkerAvatar } from '@/components/workers/worker-badges';
import { t, tf } from '@/i18n/t';
import type { ApprovalListItem, InboxBox } from '@/lib/approvals';
import { whenText } from './format.ts';

/** The list of approvals of one box (design `.queue`); the open one is `aria-current`. */
export function ApprovalQueue({
  items,
  box,
  currentId,
}: {
  items: readonly ApprovalListItem[];
  box: InboxBox;
  currentId: string | null;
}) {
  return (
    <ul className="inbox-queue" aria-label={t('approvals.queue.label')}>
      {items.map((item) => {
        const when = whenText(item);
        return (
          <li key={item.id}>
            <Link
              to="/approvals/$id"
              params={{ id: item.id }}
              search={{ box }}
              className="inbox-q"
              aria-current={item.id === currentId ? 'page' : undefined}
            >
              <WorkerAvatar name={item.worker.name} color={0} />
              <span className="who">
                <span>{item.worker.name}</span>
                {item.assigner ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{tf('approvals.item.assigned', { name: item.assigner.name })}</span>
                  </>
                ) : null}
              </span>
              <span className="what">{item.summary || item.actionLabel}</span>
              <span className={when.warn ? 'when warn' : 'when'}>
                <Clock aria-hidden="true" className="size-3.5" />
                {when.text}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
