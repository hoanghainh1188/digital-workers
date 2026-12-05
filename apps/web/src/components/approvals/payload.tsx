import { Input, Textarea } from '@/components/ui/field';
import { isMessageKey, t, tf } from '@/i18n/t';
import { domainOf, isOutside } from '@/lib/email-connector';
import { formatVnd } from '@/lib/workers';

/**
 * What the worker is about to do, field by field, shown as it would leave (design
 * `.preview`). In edit mode the `editable` fields become inputs (task 7.3).
 */

const LONG_FIELDS: ReadonlySet<string> = new Set(['body']);
const MONEY_FIELDS: ReadonlySet<string> = new Set(['amountVnd']);
/** Recipient lists of an email action: arrays in the payload, "a, b" text in the inputs. */
const LIST_FIELDS: ReadonlySet<string> = new Set(['to', 'cc']);
/** An email approval's rows, in reading order; the filter id (`mailbox`) is not shown (D8). */
const EMAIL_ORDER = [
  'account',
  'to',
  'cc',
  'subject',
  'reply_to_message_id',
  'body',
  'resourceTitle',
];

export function fieldLabel(field: string): string {
  const key = `approvals.field.${field}`;
  return isMessageKey(key) ? t(key) : field;
}

export function fieldText(field: string, value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (MONEY_FIELDS.has(field) && typeof value === 'number') return formatVnd(value);
  if (typeof value === 'string') return value;
  if (LIST_FIELDS.has(field) && Array.isArray(value)) return value.join(', ');
  return JSON.stringify(value);
}

/** Draft values are strings in the inputs; money is typed as "50.000.000". */
export function draftOf(
  payload: Readonly<Record<string, unknown>>,
  editable: readonly string[],
): Record<string, string> {
  return Object.fromEntries(
    editable.map((field) => {
      const value = payload[field];
      if (value === undefined || value === null) return [field, ''];
      if (MONEY_FIELDS.has(field) && typeof value === 'number') {
        return [field, new Intl.NumberFormat('vi-VN').format(value)];
      }
      if (LIST_FIELDS.has(field) && Array.isArray(value)) return [field, value.join(', ')];
      return [field, typeof value === 'string' ? value : JSON.stringify(value)];
    }),
  );
}

/** A connector action's payload carries the file title filled by code (design D6). */
export function isConnectorPayload(payload: Readonly<Record<string, unknown>>): boolean {
  return typeof payload.resourceTitle === 'string';
}

/** An email send / draft: the mailbox address and a recipient list, both filled by code. */
export function isEmailPayload(payload: Readonly<Record<string, unknown>>): boolean {
  return typeof payload.account === 'string' && Array.isArray(payload.to);
}

export function isListField(field: string): boolean {
  return LIST_FIELDS.has(field);
}

/** The rows to show: an email's in reading order without `mailbox`, others as they come. */
function fieldsOf(
  payload: Readonly<Record<string, unknown>>,
  extra: readonly string[],
): readonly string[] {
  const all = [...new Set([...Object.keys(payload), ...extra])];
  if (!isEmailPayload(payload)) return all;
  const known = EMAIL_ORDER.filter((field) => all.includes(field));
  // `mailbox` is the filter id; `replyTo` is shown in the reply row (D8).
  const hidden = new Set(['mailbox', 'replyTo', ...EMAIL_ORDER]);
  return [...known, ...all.filter((field) => !hidden.has(field))];
}

/** Each recipient on its own, those outside the mailbox's domain marked "ngoài …" (D8). */
function Recipients({ list, account }: { list: readonly unknown[]; account: string }) {
  if (list.length === 0) return <span>—</span>;
  return (
    <span className="flex flex-wrap gap-x-2 gap-y-1">
      {list.map((entry) => {
        const address = String(entry);
        return (
          <span key={address} className="break-all">
            {address}
            {isOutside(address, account) ? (
              <span className="ml-1 rounded bg-warning-soft px-1.5 py-0.5 text-xs font-medium text-warning-ink">
                {tf('approvals.email.outside', { domain: domainOf(account) })}
              </span>
            ) : null}
          </span>
        );
      })}
    </span>
  );
}

/**
 * "<người gửi> — <tiêu đề>" as code read it when the approval was made (D8); without it, the
 * filter. Never the message id itself (review #83).
 */
function replyText(line: unknown, filter: unknown): string {
  if (typeof line === 'string' && line !== '') return line;
  return typeof filter === 'string' && filter !== ''
    ? tf('approvals.email.replyTo', { filter })
    : t('approvals.email.replyTo.unknown');
}

export function isMoneyField(field: string): boolean {
  return MONEY_FIELDS.has(field);
}

export function PayloadView({
  payload,
  editing,
  editable,
  draft,
  onDraft,
  idPrefix,
  moneyError,
}: {
  payload: Readonly<Record<string, unknown>>;
  editing: boolean;
  editable: readonly string[];
  draft: Readonly<Record<string, string>>;
  onDraft: (field: string, value: string) => void;
  idPrefix: string;
  moneyError: string | null;
}) {
  const fields = fieldsOf(payload, editing ? editable : []);
  const account = typeof payload.account === 'string' ? payload.account : null;
  return (
    <div className="approval-preview">
      {fields.map((field) => {
        const id = `${idPrefix}-${field}`;
        const long = LONG_FIELDS.has(field);
        if (editing && editable.includes(field)) {
          const money = MONEY_FIELDS.has(field);
          const error = money ? moneyError : null;
          return (
            <div key={field} className="approval-row">
              <label htmlFor={id}>{fieldLabel(field)}</label>
              <div className="grid gap-1">
                {long ? (
                  <Textarea
                    id={id}
                    rows={8}
                    value={draft[field] ?? ''}
                    onChange={(event) => onDraft(field, event.target.value)}
                  />
                ) : (
                  <Input
                    id={id}
                    inputMode={money ? 'numeric' : undefined}
                    value={draft[field] ?? ''}
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? `${id}-error` : undefined}
                    onChange={(event) => onDraft(field, event.target.value)}
                  />
                )}
                {error ? (
                  <span id={`${id}-error`} className="text-xs text-destructive-ink">
                    {error}
                  </span>
                ) : null}
                {LIST_FIELDS.has(field) ? (
                  <span className="text-xs text-muted-foreground">
                    {t('approvals.email.recipients.hint')}
                  </span>
                ) : null}
              </div>
            </div>
          );
        }
        return (
          <div key={field} className="approval-row" data-long={long ? '' : undefined}>
            <span>{fieldLabel(field)}</span>
            {account !== null && field === 'reply_to_message_id' ? (
              // The raw "<UIDVALIDITY>-<UID>" id means nothing to an approver (review #83).
              <span>{replyText(payload.replyTo, payload.resourceTitle)}</span>
            ) : account !== null && LIST_FIELDS.has(field) && Array.isArray(payload[field]) ? (
              <Recipients list={payload[field] as readonly unknown[]} account={account} />
            ) : (
              <span className={field === 'subject' ? 'font-semibold' : undefined}>
                {fieldText(field, payload[field])}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
