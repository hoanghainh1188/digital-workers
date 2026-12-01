import { CircleAlert, SendHorizontal } from 'lucide-react';
import { type KeyboardEvent, useLayoutEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { t, tf } from '@/i18n/t';
import { formatCount, MAX_MESSAGE_LENGTH } from '@/lib/chat';

interface ComposerProps {
  readonly workerName: string;
  readonly value: string;
  readonly error: string | null;
  /** The conversation is not open yet: typing works, sending waits. */
  readonly busy?: boolean;
  readonly onChange: (value: string) => void;
  readonly onSend: (text: string) => void;
}

/**
 * Message box (design D6): grows with the text, Enter sends, Shift+Enter adds a line, Enter
 * while an IME is composing (Vietnamese input) never sends; counts characters and blocks
 * more than 4.000.
 */
export function Composer({
  workerName,
  value,
  error,
  busy = false,
  onChange,
  onSend,
}: ComposerProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const length = value.length;
  const over = length > MAX_MESSAGE_LENGTH;
  const blank = value.trim() === '';
  const disabled = blank || over || busy;
  const shownError = over
    ? tf('chat.composer.tooLong', { max: formatCount(MAX_MESSAGE_LENGTH) })
    : error;

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure when the text changes.
  useLayoutEffect(() => {
    const area = ref.current;
    if (!area) return;
    area.style.height = 'auto';
    area.style.height = `${area.scrollHeight}px`;
  }, [value]);

  const submit = () => {
    if (!disabled) onSend(value);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    submit();
  };

  return (
    <footer className="chat-composer">
      {shownError ? (
        <div className="chat-compose-error" role="alert" id="chat-compose-error">
          <CircleAlert aria-hidden="true" />
          <span>{shownError}</span>
        </div>
      ) : null}
      <form
        className="chat-compose-box"
        aria-label={t('chat.composer.label')}
        data-invalid={shownError ? '' : undefined}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className="sr-only" htmlFor="chat-message">
          {t('chat.composer.input')}
        </label>
        <textarea
          ref={ref}
          id="chat-message"
          rows={1}
          value={value}
          placeholder={tf('chat.composer.placeholder', { name: workerName })}
          aria-invalid={shownError ? true : undefined}
          aria-describedby={shownError ? 'chat-compose-error chat-count' : 'chat-count'}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <Button
          type="submit"
          className="chat-send"
          aria-label={t('chat.composer.send')}
          disabled={disabled}
        >
          <SendHorizontal aria-hidden="true" />
        </Button>
      </form>
      <div className="chat-compose-foot">
        <span>
          <kbd>{t('chat.composer.hintEnter')}</kbd> {t('chat.composer.hintSend')} ·{' '}
          <kbd>{t('chat.composer.hintShift')}</kbd> + <kbd>{t('chat.composer.hintEnter')}</kbd>{' '}
          {t('chat.composer.hintNewline')}
        </span>
        <span className="chat-count" id="chat-count" data-over={over ? '' : undefined}>
          {tf('chat.composer.count', {
            count: formatCount(length),
            max: formatCount(MAX_MESSAGE_LENGTH),
          })}
        </span>
      </div>
    </footer>
  );
}
