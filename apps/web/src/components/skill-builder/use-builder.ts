import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { useBuilderSocket } from '@/lib/builder-socket';
import {
  builderApi,
  builderErrorText,
  builderSessionKey,
  builderSessionQuery,
  type EndReason,
  endReason,
  isSessionGone,
  type Saved,
  type SessionView,
  sessionFilePath,
  type TestDataInput,
  withName,
} from '@/lib/skill-builder';
import { checksOf, useRefreshSkills } from '@/lib/skills';
import type { DraftSaveResult } from './draft-pane.tsx';

/** Caps the session view shows by itself (`capReason`); credit has no such field. */
const VIEW_CAP_CODES = new Set(['SESSION_CAP', 'DAILY_CAP']);
const isCapError = (error: unknown) => error instanceof ApiError && VIEW_CAP_CODES.has(error.code);

const newMessageId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `m-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/**
 * One builder session in the page's memory (D4: never in the URL or storage, so a reload
 * starts over). Opening, commands, live updates, the end of the session (D5) and saving.
 */
export function useBuilder() {
  const queryClient = useQueryClient();
  const refreshSkills = useRefreshSkills();
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [ended, setEnded] = useState<EndReason | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const last = useRef<SessionView | null>(null);

  const live = Boolean(sessionId) && !ended && !saved;
  const query = useQuery({
    ...builderSessionQuery(sessionId ?? 'none'),
    enabled: live,
  });
  if (query.data) last.current = query.data;
  const view = query.data ?? last.current;

  const end = () => setEnded(endReason(last.current?.expiresAt ?? null, Date.now()));

  useEffect(() => {
    if (live && isSessionGone(query.error)) end();
  });

  const read = async () => {
    if (!sessionId) return;
    await queryClient.invalidateQueries({ queryKey: builderSessionKey(sessionId) });
  };
  const socket = useBuilderSocket(live ? sessionId : null, {
    read,
    isBusy: () => Boolean(last.current?.busy),
  });

  /** Marks the session busy at once after a 202 (D3), then reads the real state. */
  function markBusy() {
    if (!sessionId) return;
    queryClient.setQueryData<SessionView>(builderSessionKey(sessionId), (current) =>
      current ? { ...current, busy: true } : current,
    );
    socket.busyChanged();
  }

  /** Runs a command; a 404 ends the session, other errors show and re-read. */
  async function command<T>(work: (id: string) => Promise<T>): Promise<T | null> {
    if (!sessionId || ended) return null;
    setActionError(null);
    try {
      return await work(sessionId);
    } catch (error) {
      if (isSessionGone(error)) end();
      else {
        // The page's cap callout already says why (from the session's cost): no second notice.
        if (!isCapError(error)) setActionError(builderErrorText(error));
        await read();
      }
      return null;
    }
  }

  /** Opens a session, uploads the files, starts turn 1 (spec "Màn Bắt đầu"). */
  async function open(body: { story: string } | { skillId: string }, files: readonly File[] = []) {
    const { id } = await builderApi.open(body);
    try {
      for (const file of files) {
        const path = sessionFilePath(file.name);
        if (path) await builderApi.putFile(id, path, file);
      }
      await builderApi.start(id);
    } catch (error) {
      // Nothing was asked of the assistant yet: drop the half-made session, keep the story.
      await builderApi.discard(id).catch(() => null);
      throw error;
    }
    last.current = null;
    setEnded(null);
    setSaved(null);
    setActionError(null);
    setSessionId(id);
  }

  async function send(text: string): Promise<boolean> {
    setSending(true);
    const done = await command(async (id) => {
      await builderApi.message(id, text, newMessageId());
      markBusy();
      await read();
      return true;
    });
    setSending(false);
    return Boolean(done);
  }

  const writeNow = () =>
    command(async (id) => {
      await builderApi.writeNow(id);
      markBusy();
      await read();
    });

  async function saveDraft(skillMd: string, revision: number): Promise<DraftSaveResult> {
    if (!sessionId) return { ok: false, conflict: false, message: '', checks: null };
    try {
      await builderApi.draft(sessionId, skillMd, revision);
      await read();
      return { ok: true };
    } catch (error) {
      if (isSessionGone(error)) {
        end();
        return { ok: false, conflict: false, message: builderErrorText(error), checks: null };
      }
      await read();
      return {
        ok: false,
        conflict: error instanceof ApiError && error.code === 'DRAFT_CHANGED',
        message: builderErrorText(error),
        checks: checksOf(error),
      };
    }
  }

  async function rename(name: string) {
    const current = last.current;
    if (!current) return;
    const result = await saveDraft(withName(current.skillMd, name), current.revision);
    if (!result.ok) setActionError(result.message);
  }

  /** Adds files to a new skill's session; returns the error text, or null. */
  async function addFiles(files: readonly File[]): Promise<string | null> {
    if (!sessionId) return null;
    try {
      for (const file of files) {
        const path = sessionFilePath(file.name);
        if (path) await builderApi.putFile(sessionId, path, file);
      }
      return null;
    } catch (error) {
      if (isSessionGone(error)) end();
      return builderErrorText(error);
    } finally {
      await read();
    }
  }

  const removeFile = async (path: string) => {
    await command((id) => builderApi.removeFile(id, path));
    await read();
  };

  async function save(): Promise<void> {
    const current = last.current;
    if (!current) return;
    const result = await command((id) => builderApi.save(id, current.revision));
    if (result) {
      setSaved(result);
      await refreshSkills();
    }
  }

  /** Test data (D9): add / update return the error text for the dialog, or null. */
  async function testDataCall(work: (id: string) => Promise<unknown>): Promise<string | null> {
    if (!sessionId || ended) return null;
    try {
      await work(sessionId);
      return null;
    } catch (error) {
      if (isSessionGone(error)) end();
      return builderErrorText(error);
    } finally {
      await read();
    }
  }

  const addTestData = (set: TestDataInput) => testDataCall((id) => builderApi.addTestData(id, set));
  const updateTestData = (dataId: string, set: TestDataInput) =>
    testDataCall((id) => builderApi.updateTestData(id, dataId, set));
  const removeTestData = async (dataId: string) => {
    await command((id) => builderApi.removeTestData(id, dataId));
    await read();
  };

  /** Regenerating test data and running a trial are jobs: busy at once, like a turn (D3). */
  const generateTestData = () =>
    command(async (id) => {
      await builderApi.generateTestData(id);
      markBusy();
      await read();
    }).then(() => undefined);
  const trial = (testDataId: string) =>
    command(async (id) => {
      await builderApi.trial(id, testDataId);
      markBusy();
      await read();
    }).then(() => undefined);

  /** Discards on the server (errors ignored: the session expires anyway) and forgets it. */
  async function discard(): Promise<void> {
    if (sessionId && !ended && !saved) await builderApi.discard(sessionId).catch(() => null);
    reset();
  }

  function reset() {
    last.current = null;
    setSessionId(null);
    setEnded(null);
    setSaved(null);
    setActionError(null);
  }

  return {
    sessionId,
    view,
    ended,
    saved,
    dirty: live,
    connection: socket.connection,
    actionError,
    sending,
    open,
    send,
    writeNow,
    saveDraft,
    rename,
    addFiles,
    removeFile,
    addTestData,
    updateTestData,
    removeTestData,
    generateTestData,
    trial,
    save,
    discard,
    reset,
  };
}
