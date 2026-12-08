import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { PlatformError, platformCard } from '@/components/platform/platform-shell';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Field, Select } from '@/components/ui/field';
import { t } from '@/i18n/t';
import { apiErrorMessage } from '@/lib/form-errors';
import {
  type ModelPriceRow,
  type Provider,
  putSkillBuilderModel,
  type SkillBuilderModel,
  skillBuilderModelQuery,
} from '@/lib/platform';

const DEFAULT = '';
const keyOf = (model: SkillBuilderModel): string =>
  model ? `${model.provider}:${model.model}` : DEFAULT;
function modelOf(key: string): SkillBuilderModel {
  if (key === DEFAULT) return null;
  const [provider, ...rest] = key.split(':');
  return { provider: provider as Provider, model: rest.join(':') };
}

/**
 * "Mô hình trợ lý tạo kỹ năng" (spec platform-admin, change add-skill-builder-vi D8): only
 * models with a price in effect are offered; empty = the worker model.
 */
export function SkillBuilderModelCard({ prices }: { prices: readonly ModelPriceRow[] }) {
  const queryClient = useQueryClient();
  const setting = useQuery(skillBuilderModelQuery);
  const [choice, setChoice] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: putSkillBuilderModel,
    onSuccess: (data) => {
      queryClient.setQueryData(skillBuilderModelQuery.queryKey, data);
      setChoice(null);
    },
  });
  const current = setting.data ? keyOf(setting.data.model) : DEFAULT;
  const selected = choice ?? current;
  const priced = prices.filter((row) => row.status === 'current');
  const dirty = choice !== null && choice !== current;

  return (
    <div className={`${platformCard} col-span-2 grid gap-3 px-5 py-4.5 max-[720px]:col-span-1`}>
      <h3 className="text-sm font-semibold">{t('platform.pricing.builder.title')}</h3>
      {setting.isError ? <PlatformError error={setting.error} /> : null}
      {save.isError ? (
        <Callout tone="danger" role="alert">
          {apiErrorMessage(save.error)}
        </Callout>
      ) : null}
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-64 flex-1">
          <Field
            id="skill-builder-model"
            label={t('platform.pricing.builder.label')}
            hint={t('platform.pricing.builder.note')}
          >
            {(aria) => (
              <Select
                {...aria}
                value={selected}
                disabled={!setting.data || save.isPending}
                onChange={(event) => {
                  save.reset();
                  setChoice(event.target.value);
                }}
              >
                <option value={DEFAULT}>{t('platform.pricing.builder.default')}</option>
                {priced.map((row) => (
                  <option key={row.id} value={keyOf({ provider: row.provider, model: row.model })}>
                    {`${t(`platform.provider.${row.provider}`)} · ${row.model}`}
                  </option>
                ))}
                {current !== DEFAULT && !priced.some((row) => keyOf(row) === current) ? (
                  <option value={current}>{current}</option>
                ) : null}
              </Select>
            )}
          </Field>
        </div>
        <Button
          type="button"
          className="mb-6"
          disabled={!dirty || save.isPending}
          onClick={() => save.mutate(modelOf(selected))}
        >
          {save.isPending ? <Spinner /> : null}
          {t('platform.pricing.builder.save')}
        </Button>
      </div>
      {save.isSuccess ? (
        <p role="status" className="text-xs text-success-ink">
          {t('platform.pricing.builder.saved')}
        </p>
      ) : null}
    </div>
  );
}
