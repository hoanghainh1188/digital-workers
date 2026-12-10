import type { Role } from '@dw/core/permissions';
import { useQuery } from '@tanstack/react-query';
import { Link, useBlocker } from '@tanstack/react-router';
import { ChevronLeft, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Conversation } from '@/components/skill-builder/conversation';
import { CostBox } from '@/components/skill-builder/cost-box';
import { DraftPane } from '@/components/skill-builder/draft-pane';
import { EditStart } from '@/components/skill-builder/edit-start';
import { LeaveDialog } from '@/components/skill-builder/leave-dialog';
import { SavedPanel } from '@/components/skill-builder/saved-panel';
import { StartForm } from '@/components/skill-builder/start-form';
import { StepsStrip } from '@/components/skill-builder/steps-strip';
import { TestPane } from '@/components/skill-builder/test-pane';
import { useBuilder } from '@/components/skill-builder/use-builder';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { t, tf } from '@/i18n/t';
import type { MessageKey } from '@/i18n/vi';
import {
  builderErrorText,
  capped,
  capReason,
  draftHeader,
  expiryWarningDue,
  isSessionGone,
  type SessionView,
  screenOf,
  stepIndex,
} from '@/lib/skill-builder';
import { skillQuery } from '@/lib/skills';

const MANAGER_ROLES: readonly Role[] = ['owner', 'admin'];
/** How often the expiry reminder is re-checked. */
const CLOCK_MS = 30_000;

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/**
 * Trình tạo kỹ năng (change add-skill-builder-ui D1–D6, D10): `/skills/builder` makes a new
 * skill, `/skills/$id/builder` edits one. The page never opens a session by itself.
 */
export function SkillBuilderPage({ role, skillId }: { role: Role; skillId?: string }) {
  const manager = MANAGER_ROLES.includes(role);
  const builder = useBuilder();
  const skill = useQuery({ ...skillQuery(skillId ?? 'none'), enabled: Boolean(skillId) });
  const [story, setStory] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const [tab, setTab] = useState<'draft' | 'test'>('draft');
  const now = useNow(builder.dirty);

  const blocker = useBlocker({
    shouldBlockFn: () => builder.dirty,
    enableBeforeUnload: builder.dirty,
    withResolver: true,
  });

  async function openSession() {
    setOpening(true);
    setOpenError(null);
    try {
      await builder.open(skillId ? { skillId } : { story: story.trim() }, skillId ? [] : files);
    } catch (error) {
      setOpenError(builderErrorText(error));
    } finally {
      setOpening(false);
    }
  }

  const view = builder.view;
  const editTitle = skill.data?.title ?? '';
  const title = skillId
    ? tf('builder.title.edit', { title: editTitle })
    : t('builder.title.create');

  if (skillId && skill.error) {
    return (
      <Callout tone="danger" role="alert">
        {isSessionGone(skill.error) ? t('builder.edit.notFound') : builderErrorText(skill.error)}
      </Callout>
    );
  }
  if (skillId && !skill.data) return <p className="text-muted-foreground">{t('app.loading')}</p>;

  const screen = screenOf({
    view: builder.sessionId ? view : null,
    saved: Boolean(builder.saved),
    ended: Boolean(builder.ended),
    tab,
  });

  return (
    <>
      <nav className="mb-2 text-sm text-muted-foreground">
        <Link to="/skills" search={{}} className="inline-flex items-center gap-1 hover:underline">
          <ChevronLeft aria-hidden="true" className="size-4" />
          {t('builder.crumb')}
        </Link>
      </nav>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-[-0.02em]">{title}</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            {skillId ? t('builder.lead.edit') : t('builder.lead.create')}
          </p>
        </div>
        {builder.dirty ? (
          <Button type="button" variant="dangerOutline" onClick={() => setDiscarding(true)}>
            {t('builder.discard')}
          </Button>
        ) : null}
      </div>
      <StepsStrip
        current={stepIndex(screen)}
        round={screen === 'asking' && view?.questionRound ? view.questionRound : null}
      />
      {screen === 'start' ? (
        skillId && skill.data ? (
          <EditStart skill={skill.data} pending={opening} error={openError} onStart={openSession} />
        ) : (
          <StartForm
            story={story}
            onStory={setStory}
            files={files}
            onFiles={setFiles}
            pending={opening}
            error={openError}
            onSubmit={openSession}
          />
        )
      ) : builder.saved ? (
        <SavedPanel
          saved={builder.saved}
          title={draftHeader(view?.skillMd ?? '').title ?? editTitle}
          manager={manager}
          onAnother={() => {
            builder.reset();
            setTab('draft');
            setStory('');
            setFiles([]);
          }}
        />
      ) : view ? (
        <Workspace
          view={view}
          builder={builder}
          manager={manager}
          now={now}
          tab={tab}
          onTab={setTab}
          onNewSession={() => {
            setTab('draft');
            builder.reset();
          }}
        />
      ) : (
        <p className="flex items-center gap-2 text-muted-foreground">
          <Spinner />
          {t('app.loading')}
        </p>
      )}
      <LeaveDialog
        open={blocker.status === 'blocked' || discarding}
        leaving={blocker.status === 'blocked'}
        onStay={() => {
          setDiscarding(false);
          blocker.reset?.();
        }}
        onLeave={async () => {
          const proceed = blocker.proceed;
          setDiscarding(false);
          await builder.discard();
          proceed?.();
        }}
      />
    </>
  );
}

function Workspace({
  view,
  builder,
  manager,
  now,
  tab,
  onTab,
  onNewSession,
}: {
  view: SessionView;
  builder: ReturnType<typeof useBuilder>;
  manager: boolean;
  now: number;
  tab: 'draft' | 'test';
  onTab: (tab: 'draft' | 'test') => void;
  onNewSession: () => void;
}) {
  const ended = builder.ended;
  const isCapped = capped(view);
  const cap = capReason(view);
  const header = draftHeader(view.skillMd);
  const subtitle =
    view.mode === 'edit' && view.base
      ? tf('builder.chat.subEdit', { name: header.name ?? '', n: view.base.number })
      : t('builder.chat.sub');
  const saveDisabled =
    Boolean(ended) || view.busy || !view.started || view.checks.name.taken || !view.skillMd;
  const saveLabel =
    view.mode === 'edit' && view.base
      ? tf('builder.saveEdit', {
          n: view.base.status === 'draft' ? view.base.number : view.base.number + 1,
        })
      : t('builder.save');
  return (
    <div className="grid gap-4">
      {ended ? <EndedNotice reason={ended} skillMd={view.skillMd} onNew={onNewSession} /> : null}
      {!ended && builder.connection === 'reconnecting' ? (
        <Callout tone="warning" role="status">
          {t('builder.conn.lost')}
        </Callout>
      ) : null}
      {!ended && expiryWarningDue(view.expiresAt, now) ? (
        <Callout tone="warning" role="status">
          {t('builder.expiry.warning')}
        </Callout>
      ) : null}
      {!ended && isCapped && cap ? (
        <Callout tone="danger" role="alert">
          <b className="block">{t(cap)}</b>
          {t('builder.cost.capTitle')}
        </Callout>
      ) : null}
      {view.mode === 'edit' && view.base ? (
        <p className="text-sm text-muted-foreground">
          {tf('builder.edit.onBase', {
            n: view.base.number,
            status: t(`skill.version.${view.base.status}` as MessageKey),
          })}
        </p>
      ) : null}
      {builder.actionError ? (
        <Callout tone="danger" role="alert">
          {builder.actionError}
        </Callout>
      ) : null}
      <div className="grid items-start gap-5 min-[1024px]:grid-cols-[minmax(0,1fr)_minmax(22rem,30rem)]">
        <Conversation
          view={view}
          capped={isCapped}
          readOnly={Boolean(ended)}
          sending={builder.sending}
          onSend={builder.send}
          onWriteNow={() => void builder.writeNow()}
          subtitle={subtitle}
        />
        <DraftPane
          view={view}
          readOnly={Boolean(ended)}
          onSaveDraft={builder.saveDraft}
          onRename={builder.rename}
          onAddFiles={builder.addFiles}
          onRemoveFile={builder.removeFile}
          tab={tab}
          onTab={onTab}
          testPane={
            <TestPane
              view={view}
              readOnly={Boolean(ended)}
              actions={{
                onAdd: builder.addTestData,
                onUpdate: builder.updateTestData,
                onRemove: builder.removeTestData,
                onGenerate: builder.generateTestData,
                onTrial: builder.trial,
                onNotRight: () => document.getElementById('builder-answer')?.focus(),
              }}
            />
          }
          footer={
            <div className="grid gap-3 border-t pt-4">
              <CostBox cost={view.cost} manager={manager} />
              {view.checks.name.taken ? (
                <p className="text-xs text-destructive-ink">{t('builder.saveBlocked')}</p>
              ) : null}
              <Button type="button" disabled={saveDisabled} onClick={() => void builder.save()}>
                {saveLabel}
              </Button>
            </div>
          }
        />
      </div>
    </div>
  );
}

function EndedNotice({
  reason,
  skillMd,
  onNew,
}: {
  reason: 'expired' | 'elsewhere';
  skillMd: string;
  onNew: () => void;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  return (
    <Callout tone="warning" role="alert">
      <b className="block">
        {reason === 'expired' ? t('builder.ended.expired') : t('builder.ended.elsewhere')}
      </b>
      <span className="block">{t('builder.ended.readonly')}</span>
      <span className="mt-2 flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(skillMd);
              setCopied(t('builder.ended.copied'));
            } catch {
              setCopied(t('builder.ended.copyFailed'));
            }
          }}
        >
          <Copy />
          {t('builder.ended.copy')}
        </Button>
        <Button type="button" onClick={onNew}>
          {t('builder.ended.new')}
        </Button>
      </span>
      {copied ? (
        <span role="status" className="mt-1 block text-xs">
          {copied}
        </span>
      ) : null}
    </Callout>
  );
}
