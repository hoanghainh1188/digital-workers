import { Input, Textarea } from '@/components/ui/field';
import { isMessageKey, t } from '@/i18n/t';
import { formatVnd } from '@/lib/workers';

/**
 * What the worker is about to do, field by field, shown as it would leave (design
 * `.preview`). In edit mode the `editable` fields become inputs (task 7.3).
 */

const LONG_FIELDS: ReadonlySet<string> = new Set(['body']);
const MONEY_FIELDS: ReadonlySet<string> = new Set(['amountVnd']);

export function fieldLabel(field: string): string {
  const key = `approvals.field.${field}`;
  return isMessageKey(key) ? t(key) : field;
}

export function fieldText(field: string, value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (MONEY_FIELDS.has(field) && typeof value === 'number') return formatVnd(value);
  if (typeof value === 'string') return value;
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
      return [field, typeof value === 'string' ? value : JSON.stringify(value)];
    }),
  );
}

/** A connector action's payload carries the file title filled by code (design D6). */
export function isConnectorPayload(payload: Readonly<Record<string, unknown>>): boolean {
  return typeof payload.resourceTitle === 'string';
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
  const fields = [...new Set([...Object.keys(payload), ...(editing ? editable : [])])];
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
              </div>
            </div>
          );
        }
        return (
          <div key={field} className="approval-row" data-long={long ? '' : undefined}>
            <span>{fieldLabel(field)}</span>
            <span className={field === 'subject' ? 'font-semibold' : undefined}>
              {fieldText(field, payload[field])}
            </span>
          </div>
        );
      })}
    </div>
  );
}
