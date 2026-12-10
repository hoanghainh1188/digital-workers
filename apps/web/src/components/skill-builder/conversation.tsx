import { Paperclip, Send } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useState } from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Textarea } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import {
  ANSWER_MAX,
  assistantErrorText,
  CAP_ERROR_CODES,
  canWriteNow,
  MAX_QUESTION_ROUNDS,
  type SessionView,
  type TranscriptEntry,
} from '@/lib/skill-builder';
import { cn } from '@/lib/utils';

const time = new Intl.DateTimeFormat('vi-VN', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Ho_Chi_Minh',
});

/** Round label of each assistant reply that asked questions: the k-th reply is round k. */
export function replyRounds(
  transcript: readonly TranscriptEntry[],
  questionRound: number,
): Map<number, number> {
  const rounds = new Map<number, number>();
  let k = 0;
  transcript.forEach((entry, index) => {
    if (entry.role !== 'assistant' || entry.kind !== 'reply') return;
    k += 1;
    if (k <= questionRound) rounds.set(index, k);
  });
  return rounds;
}

function Entry({
  entry,
  round,
  files,
}: {
  entry: TranscriptEntry;
  round: number | undefined;
  files: readonly string[];
}) {
  const mine = entry.role === 'user';
  const text = entry.kind === 'write_now' ? t('builder.chat.writeNowSent') : entry.text;
  const at = time.format(new Date(entry.at));
  return (
    <li className={cn('grid max-w-[85%] gap-1', mine ? 'justify-self-end' : 'justify-self-start')}>
      {round ? (
        <span className="text-xs font-semibold text-primary-ink">
          {tf('builder.chat.round', { n: round, max: MAX_QUESTION_ROUNDS })}
        </span>
      ) : null}
      <div
        className={cn(
          'rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap break-words',
          mine ? 'rounded-br-md bg-primary text-primary-foreground' : 'rounded-bl-md bg-muted',
        )}
      >
        {text}
      </div>
      <span className={cn('text-xs text-muted-foreground', mine && 'text-right')}>
        {mine ? `${t('builder.chat.you')} · ${at}` : at}
        {mine && entry.kind === 'story' && files.length ? (
          <span className="ml-1 inline-flex items-center gap-1">
            <Paperclip aria-hidden="true" className="size-3" />
            {files.join(', ')}
          </span>
        ) : null}
      </span>
    </li>
  );
}

/**
 * Khung trò chuyện (spec "Trò chuyện và lượt hỏi"): story, answers, the assistant's replies
 * with "Lượt n / 3", the last turn's error, the answer box and "Viết luôn".
 */
export function Conversation({
  view,
  capped,
  readOnly,
  sending,
  onSend,
  onWriteNow,
  subtitle,
}: {
  view: SessionView;
  capped: boolean;
  readOnly: boolean;
  sending: boolean;
  onSend: (text: string) => Promise<boolean>;
  onWriteNow: () => void;
  subtitle: string;
}) {
  const [text, setText] = useState('');
  const locked = readOnly || capped || view.busy || sending;
  const rounds = replyRounds(view.transcript, view.questionRound);
  const files = view.files.map((file) => file.path.split('/').at(-1) ?? file.path);
  const error = view.assistant.error;
  const showError = error && !CAP_ERROR_CODES.has(error) && !view.busy;
  const roundsLeft = MAX_QUESTION_ROUNDS - view.questionRound;

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const value = text.trim();
    if (!value || locked) return;
    if (await onSend(value)) setText('');
  }

  function onKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  }

  return (
    <section
      aria-labelledby="builder-chat-heading"
      className="flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card"
    >
      <header className="border-b px-4 py-3">
        <h2 id="builder-chat-heading" className="text-sm font-semibold">
          {t('builder.chat.heading')}
        </h2>
        <p className="text-xs text-muted-foreground">{subtitle}</p>
      </header>
      <ol aria-label={t('builder.chat.log')} className="grid content-start gap-4 px-4 py-4">
        {view.transcript.map((entry, index) => (
          <Entry
            // biome-ignore lint/suspicious/noArrayIndexKey: the transcript only grows at the end
            key={`${entry.at}-${index}`}
            entry={entry}
            round={rounds.get(index)}
            files={files}
          />
        ))}
      </ol>
      <div aria-live="polite" className="grid gap-2 px-4 pb-3">
        {view.busy ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner />
            {t('builder.chat.working')}
          </p>
        ) : null}
        {showError ? (
          <Callout tone="danger" role="alert">
            {assistantErrorText(error)}
          </Callout>
        ) : null}
      </div>
      <form onSubmit={submit} className="mt-auto grid gap-2 border-t bg-canvas px-4 py-3">
        {canWriteNow(view) && !locked ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-8 rounded-full px-3 text-xs"
              onClick={onWriteNow}
            >
              {t('builder.chat.writeNow')}
            </Button>
            <span className="text-xs text-muted-foreground">
              {tf('builder.chat.roundsLeft', { n: roundsLeft })}
            </span>
          </div>
        ) : null}
        <label htmlFor="builder-answer" className="sr-only">
          {t('builder.chat.input')}
        </label>
        <div className="flex items-end gap-2">
          <Textarea
            id="builder-answer"
            rows={2}
            maxLength={ANSWER_MAX}
            value={text}
            disabled={locked}
            placeholder={t('builder.chat.input')}
            aria-describedby="builder-answer-hint"
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKey}
          />
          <Button type="submit" disabled={locked || !text.trim()}>
            <Send />
            {t('builder.chat.send')}
          </Button>
        </div>
        <span id="builder-answer-hint" className="text-xs text-muted-foreground">
          {t('builder.chat.inputHint')}
        </span>
      </form>
    </section>
  );
}
