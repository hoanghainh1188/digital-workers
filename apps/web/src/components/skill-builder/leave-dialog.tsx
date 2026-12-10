import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { t } from '@/i18n/t';

/** "Bỏ phiên này và rời trang?" (D4): stay, or discard the session and go on. */
export function LeaveDialog({
  open,
  leaving,
  onStay,
  onLeave,
}: {
  open: boolean;
  /** Leaving the page (blocker) or only discarding ("Bỏ phiên này"). */
  leaving: boolean;
  onStay: () => void;
  onLeave: () => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onStay();
      }}
      role="alertdialog"
      title={leaving ? t('builder.leave.title') : t('builder.discard.title')}
      description={t('builder.leave.body')}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onStay}>
            {t('builder.leave.stay')}
          </Button>
          <Button type="button" variant="danger" onClick={onLeave}>
            {leaving ? t('builder.leave.go') : t('builder.discard.go')}
          </Button>
        </>
      }
    />
  );
}
