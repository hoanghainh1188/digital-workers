import { type FormEvent, type ReactNode, useState } from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Field, Input, Select } from '@/components/ui/field';
import { isMessageKey, t, tf } from '@/i18n/t';
import { ApiError } from '@/lib/api';
import { connectorErrorMessage, useConnectionMutation } from '@/lib/connectors';
import {
  credentialFields,
  EMAIL,
  EMAIL_PRESET_KEYS,
  type EmailForm as EmailFormValues,
  type EmailPreset,
  emailCredentialsText,
  emailFormReady,
  type SmtpPort,
  withPreset,
} from '@/lib/email-connector';

/** "imap.host" → "máy chủ IMAP": the fields a 400 names, never what was typed. */
function badFieldsMessage(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_ERROR') return null;
  const names = credentialFields(error.details.map((issue) => issue.path)).map((field) => {
    const key = `connectors.email.field.${field.split('.')[0]}`;
    return isMessageKey(key) ? t(key) : field;
  });
  return names.length ? tf('connectors.email.badFields', { fields: names.join(', ') }) : null;
}

/**
 * Connect a mailbox, or change its password (design D11). The password is sent once and the
 * box is cleared on success; it never comes back from the API.
 */
export function EmailForm({
  initial,
  idPrefix,
  submitLabel,
  onSaved,
  footer,
}: {
  initial: EmailFormValues;
  idPrefix: string;
  submitLabel: string;
  onSaved?: () => void;
  footer?: ReactNode;
}) {
  const [form, setForm] = useState(initial);
  const mutation = useConnectionMutation(EMAIL);
  const set = (patch: Partial<EmailFormValues>) => setForm((current) => ({ ...current, ...patch }));
  const id = (name: string) => `${idPrefix}-${name}`;
  const custom = form.preset === 'other';

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!emailFormReady(form)) return;
    mutation.mutate(
      { kind: 'save', credentials: emailCredentialsText(form) },
      {
        onSuccess: () => {
          setForm((current) => ({ ...current, password: '' }));
          onSaved?.();
        },
      },
    );
  };

  return (
    <form onSubmit={submit} className="grid gap-3.5" aria-busy={mutation.isPending}>
      <Field id={id('preset')} label={t('connectors.email.preset')}>
        {(control) => (
          <Select
            {...control}
            value={form.preset}
            onChange={(event) => setForm(withPreset(form, event.target.value as EmailPreset))}
          >
            {EMAIL_PRESET_KEYS.map((preset) => (
              <option key={preset} value={preset}>
                {t(`connectors.email.preset.${preset}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <p className="-mt-2 text-xs text-muted-foreground">{t('connectors.email.microsoft')}</p>
      <Callout tone="info">
        <b className="block text-sm font-semibold">{t('connectors.email.guide.title')}</b>
        <span className="block text-sm">{t(`connectors.email.guide.${form.preset}`)}</span>
        <span className="mt-1 block text-xs">{t('connectors.email.guide.mailbox')}</span>
      </Callout>
      <div className="grid gap-3.5 min-[641px]:grid-cols-2">
        <Field id={id('address')} label={t('connectors.email.address')}>
          {(control) => (
            <Input
              {...control}
              type="email"
              autoComplete="off"
              spellCheck={false}
              value={form.address}
              onChange={(event) => set({ address: event.target.value })}
              placeholder="banhang@congty.vn"
            />
          )}
        </Field>
        <Field
          id={id('password')}
          label={t('connectors.email.password')}
          hint={t('connectors.email.password.hint')}
        >
          {(control) => (
            <Input
              {...control}
              type="password"
              autoComplete="new-password"
              value={form.password}
              onChange={(event) => set({ password: event.target.value })}
            />
          )}
        </Field>
      </div>
      {custom ? (
        <div className="grid gap-3.5 min-[641px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
          <Field id={id('imap')} label={t('connectors.email.imapHost')}>
            {(control) => (
              <Input
                {...control}
                autoComplete="off"
                spellCheck={false}
                value={form.imapHost}
                onChange={(event) => set({ imapHost: event.target.value })}
                placeholder="imap.congty.vn"
              />
            )}
          </Field>
          <Field id={id('smtp')} label={t('connectors.email.smtpHost')}>
            {(control) => (
              <Input
                {...control}
                autoComplete="off"
                spellCheck={false}
                value={form.smtpHost}
                onChange={(event) => set({ smtpHost: event.target.value })}
                placeholder="smtp.congty.vn"
              />
            )}
          </Field>
          <Field id={id('port')} label={t('connectors.email.smtpPort')}>
            {(control) => (
              <Select
                {...control}
                value={form.smtpPort}
                onChange={(event) => set({ smtpPort: Number(event.target.value) as SmtpPort })}
              >
                <option value={465}>{t('connectors.email.smtpPort.465')}</option>
                <option value={587}>{t('connectors.email.smtpPort.587')}</option>
              </Select>
            )}
          </Field>
          <Field
            id={id('username')}
            label={t('connectors.email.username')}
            hint={t('connectors.email.username.hint')}
          >
            {(control) => (
              <Input
                {...control}
                autoComplete="off"
                spellCheck={false}
                value={form.username}
                onChange={(event) => set({ username: event.target.value })}
              />
            )}
          </Field>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {t('connectors.email.servers')}: {form.imapHost} · {form.smtpHost}
        </p>
      )}
      {mutation.isError ? (
        <Callout tone="danger" role="alert">
          {badFieldsMessage(mutation.error) ?? connectorErrorMessage(mutation.error, EMAIL)}
        </Callout>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        {footer}
        <Button type="submit" disabled={mutation.isPending || !emailFormReady(form)}>
          {mutation.isPending ? <Spinner /> : null}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
