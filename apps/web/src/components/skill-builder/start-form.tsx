import { Paperclip, X } from 'lucide-react';
import { type FormEvent, useRef, useState } from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Textarea } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import type { MessageKey } from '@/i18n/vi';
import { formatVnd } from '@/lib/money';
import { MAX_SESSION_FILES, STORY_MAX, sessionFilePath } from '@/lib/skill-builder';
import { formatBytes } from '@/lib/skills';

const EXAMPLES = ['order', 'price', 'timesheet', 'minutes'] as const;

/** Cap of a session as the api's default (change 14, 0.2 #283); shown before a session exists. */
export const START_MAX_VND = 20_000;

/** Files picked on the Start screen: accepted ones and the names refused by type. */
export function pickFiles(
  current: readonly File[],
  picked: readonly File[],
): { files: File[]; refused: string[]; tooMany: boolean } {
  const refused = picked.filter((file) => !sessionFilePath(file.name)).map((file) => file.name);
  const accepted = picked.filter((file) => sessionFilePath(file.name));
  const merged = [...current.filter((file) => !accepted.some((a) => a.name === file.name))];
  const files = [...merged, ...accepted];
  return {
    files: files.slice(0, MAX_SESSION_FILES),
    refused,
    tooMany: files.length > MAX_SESSION_FILES,
  };
}

/** Màn Bắt đầu (spec "Màn Bắt đầu"): story, examples, files, estimate, privacy note. */
export function StartForm({
  story,
  onStory,
  files,
  onFiles,
  pending,
  error,
  onSubmit,
}: {
  story: string;
  onStory: (story: string) => void;
  files: readonly File[];
  onFiles: (files: File[]) => void;
  pending: boolean;
  error: string | null;
  onSubmit: () => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [empty, setEmpty] = useState(false);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!story.trim()) {
      setEmpty(true);
      return;
    }
    onSubmit();
  }

  function choose(list: FileList | null) {
    const result = pickFiles(files, [...(list ?? [])]);
    onFiles(result.files);
    const problems = [
      ...result.refused.map((name) => tf('builder.start.badFile', { name })),
      ...(result.tooMany ? [tf('builder.start.tooManyFiles', { max: MAX_SESSION_FILES })] : []),
    ];
    setFileProblem(problems.length ? problems.join(' ') : null);
    if (picker.current) picker.current.value = '';
  }

  return (
    <div className="grid items-start gap-5 min-[1024px]:grid-cols-[minmax(0,1fr)_20rem]">
      <form onSubmit={submit} className="grid gap-4 rounded-xl border bg-card p-5" noValidate>
        <div>
          <h2 className="text-base font-semibold">{t('builder.start.heading')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t('builder.start.hint')}</p>
        </div>
        <div className="grid gap-1.5">
          <label htmlFor="builder-story" className="text-sm font-medium">
            {t('builder.start.story')}
          </label>
          <Textarea
            id="builder-story"
            rows={9}
            maxLength={STORY_MAX}
            value={story}
            aria-invalid={empty}
            aria-describedby="builder-story-count"
            onChange={(event) => {
              setEmpty(false);
              onStory(event.target.value);
            }}
          />
          <span id="builder-story-count" className="text-xs text-muted-foreground">
            {empty
              ? t('builder.start.empty')
              : tf('builder.start.count', { n: story.length, max: STORY_MAX })}
          </span>
        </div>
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-xs font-medium text-muted-foreground">
            {t('builder.start.examples')}
          </legend>
          <div className="flex flex-wrap gap-2">
            {EXAMPLES.map((example) => (
              <Button
                key={example}
                type="button"
                variant="outline"
                className="h-8 rounded-full px-3 text-xs"
                onClick={() => onStory(t(`builder.start.example.${example}.text` as MessageKey))}
              >
                {t(`builder.start.example.${example}` as MessageKey)}
              </Button>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-2">
          <p className="text-sm font-medium">{t('builder.start.files')}</p>
          <p className="text-xs text-muted-foreground">{t('builder.start.filesHint')}</p>
          {files.length ? (
            <ul className="grid gap-1 text-sm">
              {files.map((file) => (
                <li key={file.name} className="flex items-center gap-2">
                  <Paperclip aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  <span className="min-w-0 truncate">{file.name}</span>
                  <span className="text-xs text-muted-foreground">{formatBytes(file.size)}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={tf('builder.start.removeFile', { name: file.name })}
                    onClick={() => onFiles(files.filter((item) => item !== file))}
                  >
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <div>
            <input
              ref={picker}
              id="builder-files"
              type="file"
              multiple
              // The visible button opens it: hidden from assistive technology so it is not listed twice.
              aria-hidden="true"
              tabIndex={-1}
              className="sr-only"
              onChange={(event) => choose(event.target.files)}
            />
            <Button type="button" variant="outline" onClick={() => picker.current?.click()}>
              <Paperclip />
              {t('builder.start.pick')}
            </Button>
          </div>
          {fileProblem ? (
            <Callout tone="danger" role="alert">
              {fileProblem}
            </Callout>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">
          {tf('builder.start.estimate', { maxVnd: formatVnd(START_MAX_VND) })}
        </p>
        <Callout tone="warning">{t('builder.start.privacy')}</Callout>
        <p className="text-sm text-muted-foreground">{t('builder.replaceNote')}</p>
        {error ? (
          <Callout tone="danger" role="alert">
            {error}
          </Callout>
        ) : null}
        <div>
          <Button type="submit" size="lg" disabled={pending}>
            {pending ? <Spinner /> : null}
            {pending ? t('builder.start.starting') : t('builder.start.submit')}
          </Button>
        </div>
      </form>
      <aside className="grid gap-3 rounded-xl border bg-canvas p-5 text-sm">
        <h2 className="font-semibold">{t('builder.start.what')}</h2>
        <ol className="grid gap-3">
          {(['ask', 'draft', 'test', 'save'] as const).map((step, index) => (
            <li key={step} className="grid grid-cols-[1.5rem_1fr] gap-2">
              <span
                aria-hidden="true"
                className="grid size-6 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary-ink"
              >
                {index + 1}
              </span>
              <span>
                <b className="block font-medium">{t(`builder.start.what.${step}` as MessageKey)}</b>
                <span className="text-muted-foreground">
                  {t(`builder.start.what.${step}.text` as MessageKey)}
                </span>
              </span>
            </li>
          ))}
        </ol>
      </aside>
    </div>
  );
}
