import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog, DialogClose } from '@/components/ui/dialog';
import { t } from '@/i18n/t';

interface NewConversationDialogProps {
  readonly open: boolean;
  readonly busy: boolean;
  readonly failed: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: () => void;
}

/** "Cuộc trò chuyện mới" always asks first: the worker loses the context (0.2 #126). */
export function NewConversationDialog({
  open,
  busy,
  failed,
  onOpenChange,
  onConfirm,
}: NewConversationDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('chat.newDialog.title')}
      description={t('chat.newDialog.body')}
      footer={
        <>
          <DialogClose asChild>
            <Button type="button" variant="ghost">
              {t('chat.newDialog.cancel')}
            </Button>
          </DialogClose>
          <Button type="button" onClick={onConfirm} disabled={busy}>
            {t('chat.newDialog.confirm')}
          </Button>
        </>
      }
    >
      {failed ? (
        <Callout tone="danger" role="alert">
          {t('chat.newDialog.failed')}
        </Callout>
      ) : null}
    </Dialog>
  );
}
