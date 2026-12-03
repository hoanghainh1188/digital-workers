import { Link } from '@tanstack/react-router';
import { t } from '@/i18n/t';
import { type ApprovalListItem, outcomeOf } from '@/lib/approvals';
import { formatAt } from './format.ts';

const cell = 'border-b px-4 py-2.5 align-top';

/** "Đã xử lý": one row per finished approval (design history table). */
export function ApprovalHistory({ items }: { items: readonly ApprovalListItem[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-card shadow-[var(--shadow-card)]">
      <table className="w-full border-collapse text-sm">
        <thead className="bg-canvas text-left text-xs font-semibold text-muted-foreground">
          <tr>
            <th scope="col" className="border-b px-4 py-2.5">
              {t('approvals.history.at')}
            </th>
            <th scope="col" className="border-b px-4 py-2.5">
              {t('approvals.history.worker')}
            </th>
            <th scope="col" className="border-b px-4 py-2.5">
              {t('approvals.history.what')}
            </th>
            <th scope="col" className="border-b px-4 py-2.5 max-[720px]:hidden">
              {t('approvals.history.assigner')}
            </th>
            <th scope="col" className="border-b px-4 py-2.5">
              {t('approvals.outcome.label')}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const outcome = outcomeOf(item);
            return (
              <tr key={item.id}>
                <td className={`${cell} whitespace-nowrap tabular-nums`}>
                  {formatAt(item.decidedAt ?? item.createdAt)}
                </td>
                <td className={cell}>{item.worker.name}</td>
                <td className={cell}>
                  <Link
                    to="/approvals/$id"
                    params={{ id: item.id }}
                    search={{ box: 'done' }}
                    className="font-medium text-primary-ink underline-offset-2 hover:underline"
                  >
                    {item.summary || item.actionLabel}
                  </Link>
                  <span className="ml-1.5 text-xs text-muted-foreground tabular-nums">
                    {item.code}
                  </span>
                </td>
                <td className={`${cell} max-[720px]:hidden`}>{item.assigner?.name ?? '—'}</td>
                <td className={cell}>
                  <span className="approval-outcome" data-outcome={outcome}>
                    {t(`approvals.outcome.${outcome}`)}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
