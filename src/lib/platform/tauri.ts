/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { LogicalSize } from '@tauri-apps/api/dpi';
import { UserAttentionType } from '@tauri-apps/api/window';
import { WebviewWindow, getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { DialogChoice, DialogPayload, DialogType } from '@/engine/Types';
import { createDialogQueue, type DialogAnswer } from '@/lib/core/dialogQueue';
import { WINDOW_EVENTS, WINDOW_LABELS } from '../core/constants';
const appWindow = getCurrentWebviewWindow()

// Four wrappers stood here — open the editor, open the export window, open the
// launcher, close a window — and nothing imported any of them. The commands
// behind them are gone too; see the note above WINDOW MANAGEMENT in windowing.rs.
// Every window is built by the window that asks for it, with `WebviewWindow`.

export async function sendToWindow(
  target: string,
  event: string,
  payload: unknown
): Promise<void> {
  await invoke('send_to_window', { target, event, payload });
}

export async function saveAppSettings(settings: string): Promise<void> {
  await invoke('save_app_settings', { settings });
}

/** `null` when nothing has been saved yet, which means "use the defaults". */
export async function loadAppSettings(): Promise<string | null> {
  return await invoke<string | null>('load_app_settings');
}

/**
 * The docked panel arrangement, stored beside the app settings in the user's
 * config directory. Resolves to null when nothing has been saved yet.
 */
export async function saveDockLayout(layout: string): Promise<void> {
  await invoke('save_dock_layout', { layout });
}

export async function loadDockLayout(): Promise<string | null> {
  return await invoke('load_dock_layout');
}

export async function saveRecentProjects(recents: string): Promise<void> {
  await invoke('save_recent_projects', { recents });
}

export async function loadRecentProjects(): Promise<string> {
  return await invoke('load_recent_projects');
}

/**
 * Opens a project's own folder to this window before anything reads from it.
 *
 * A project picked in a dialog is granted as one file, and its media has been
 * through no dialog at all — so without this a reopened project loads with
 * every picture reported missing. The host refuses any path this window cannot
 * already reach, so this widens nothing the user has not already chosen.
 */
export async function grantProjectScope(path: string): Promise<void> {
  await invoke('grant_project_scope', { path });
}

/**
 * Opens a listed project's folder to this session, and answers whether the
 * project is still on disk.
 *
 * The host grants the recents list's folders once, at startup, from the list as
 * it stood then. An entry whose file was missing at that moment is granted
 * nothing — and the launcher still shows it, because a check it is not allowed
 * to run reads as "unknown" rather than "gone". Acting on one of those entries
 * failed at the scope instead: `path not allowed on the configured scope`,
 * against a project sitting in front of the user.
 *
 * So every action the launcher offers on a recents entry asks for it first. A
 * `false` is not a failure — it is the file being gone, which for a delete is
 * most of the work already done, and for the rest is the honest thing to say.
 *
 * A host that cannot answer is treated as "there". The action then runs as it
 * did before this existed, which is the behaviour to fall back to rather than
 * refusing a project that may be perfectly fine.
 */
export async function grantRecentProject(path: string): Promise<boolean> {
  try {
    return await invoke('grant_recent_project', { path });
  } catch (error) {
    console.warn('[recents] could not open the project folder:', error);
    return true;
  }
}

/**
 * Sets the colour this window paints where the page has not drawn yet.
 *
 * A window with no decorations is resized by dragging its own edge, and the
 * strip that appears under the pointer is window before it is page. WebView2
 * fills it with white until it is told otherwise, which on the dark theme is a
 * white band flashing along the dragged edge for the length of the drag.
 *
 * Best effort, and silent about it. The colour is a refinement on a window that
 * works either way, and every window keeps its default if this cannot be
 * delivered.
 */
export async function setWindowBackground(red: number, green: number, blue: number): Promise<void> {
  try {
    await invoke('set_window_background', { red, green, blue });
  } catch (error) {
    console.warn('[window] could not set the background colour:', error);
  }
}

/**
 * Opens the individual media files a project refers to.
 *
 * `grantProjectScope` covers what sits beside the project, which is the only
 * arrangement that worked: the asset protocol's configured scope is the easing
 * cache and nothing else, so a clip the user picked from their Videos folder
 * into a project on the Desktop resolved to a good path and an `asset:` URL the
 * protocol refused — the object loaded with no picture and no error, while the
 * same file had played perfectly when it was first added, because a dropped
 * file is shown through a `blob:` URL that never reaches the protocol at all.
 *
 * One file at a time rather than their folders: granting the folder of
 * `C:\clip.mp4` grants the drive.
 *
 * Best effort. A project must still open when a clip has been moved or deleted,
 * and the missing-asset path already reports that properly.
 */
export async function grantAssetFiles(paths: readonly string[]): Promise<void> {
  if (paths.length === 0) return;
  try {
    await invoke('grant_asset_files', { paths: [...new Set(paths)] });
  } catch (error) {
    console.warn('[project] could not open media files to the renderer:', error);
  }
}

/**
 * The project the operating system asked the application to open, if the
 * application was launched by opening a document.
 *
 * The editor pulls this once it has mounted rather than receiving it as an
 * event. A window created by the host cannot be sent an event reliably at the
 * moment of creation, because the frontend has not yet registered a listener;
 * requesting the value removes that race rather than hiding it behind a delay.
 * Returns null on an ordinary launch, and clears the value so a reload of the
 * window does not reopen the project.
 */
export async function takePendingProject(): Promise<string | null> {
  try {
    return await invoke<string | null>('take_pending_project');
  } catch (error) {
    console.error('Failed to read pending project:', error);
    return null;
  }
}

/** Claim the `.mrp` extension for this application in the user's shell. */
export async function registerFileAssociation(): Promise<void> {
  await invoke('register_file_association');
}

/** Release the `.mrp` extension. */
export async function unregisterFileAssociation(): Promise<void> {
  await invoke('unregister_file_association');
}

/** Whether this application currently owns the `.mrp` extension. */
export async function isFileAssociationRegistered(): Promise<boolean> {
  try {
    return await invoke<boolean>('is_file_association_registered');
  } catch {
    return false;
  }
}

/**
 * A curve render held on disk, keyed by the subject it belongs to and the
 * control points it was drawn from.
 */
export interface EasingCacheEntry {
  key: string;
  path: string;
}

/** Every easing preset saved under the user's application data directory. */
export async function loadEasingPresets(): Promise<string> {
  return await invoke<string>('load_easing_presets');
}

export async function saveEasingPreset(id: string, preset: string): Promise<void> {
  await invoke('save_easing_preset', { id, preset });
}

export async function deleteEasingPreset(id: string): Promise<void> {
  await invoke('delete_easing_preset', { id });
}

export async function listEasingCurveCache(): Promise<EasingCacheEntry[]> {
  return await invoke<EasingCacheEntry[]>('list_easing_curve_cache');
}

/** Stores a rendered curve and resolves to the path it was written to. */
export async function saveEasingCurveCache(key: string, image: Uint8Array): Promise<string> {
  return await invoke<string>('save_easing_curve_cache', { key, image: Array.from(image) });
}

/** Drops every render belonging to a subject, used when its preset is gone. */
export async function purgeEasingCurveCache(owner: string): Promise<void> {
  await invoke('purge_easing_curve_cache', { owner });
}

/** How large the dialog window is made, since it cannot size to its contents. */
interface DialogWindowSize {
  width: number;
  height: number;
}

const NOTICE_SIZE: DialogWindowSize = { width: 500, height: 150 };
/** A question carries a row of buttons and usually a longer sentence. */
const QUESTION_SIZE: DialogWindowSize = { width: 520, height: 190 };

/**
 * The message the dialog window has yet to collect.
 *
 * It is held rather than pushed because a window created hidden cannot be
 * handed its contents at the moment it is created: its frontend has not
 * registered a listener yet, and anything emitted before it does is dropped.
 * The window asks once it can hear the answer, which is the same handshake
 * `requestProjectSettings` and `requestExportSettings` use — and the only one
 * that does not come down to guessing how long a webview takes to boot.
 *
 * One at a time, and no longer cleared on hand-over. There is a single dialog
 * window, so a second message raised while the first was outstanding used to
 * overwrite it — and when the first was a question, that destroyed the only
 * reference to its reply channel and its caller waited for ever. `dialogQueue`
 * holds the rest back until each has settled.
 */
let pendingDialogPayload: DialogPayload | null = null;

/**
 * The dialog window this session opened.
 *
 * A convenience rather than a necessity, and the reuse path below falls back to
 * `WebviewWindow.getByLabel` for exactly that reason. The comment here used to
 * say `getByLabel` reads a snapshot taken when this page loaded and so could
 * never find a window opened since — which is the opposite of what it does: it
 * reads a list the host rewrites in every live window on each creation, and
 * filters out again on close. Ten call sites across this application depend on
 * that being true.
 *
 * What the handle does add is identity. `tauri://error` is raised on the
 * JavaScript object by the API layer itself rather than sent by the host, so
 * only the instance `new WebviewWindow` returned ever hears it — and creation
 * is not awaited, so a lookup in the same tick can still come back empty.
 */
let dialogWindow: WebviewWindow | null = null;

let dialogRequests: Promise<unknown> | null = null;

/** Whether this window is currently flashing for a dialog it raised. */
let askingForAttention = false;

/**
 * Flashes this window in the taskbar while a dialog of its waits to be read.
 *
 * A dialog can arrive while the user is in another application entirely — the
 * one that holds up closing the editor certainly can, since the close may have
 * been the last thing they did before looking away. Left to itself the dialog
 * would sit behind whatever they moved on to, and the editor would look as if
 * it had simply refused to close.
 */
async function flashForDialog(): Promise<void> {
  askingForAttention = true;
  await appWindow.requestUserAttention(UserAttentionType.Critical)
    .catch(error => console.error('[tauri] Failed to request user attention:', error));
}

/**
 * Stops the flashing.
 *
 * Called rather than left to the window manager: it is only Windows that
 * reliably stops of its own accord once the window is focused, and a taskbar
 * left flashing over a dialog that has already been answered is worse than
 * never having flashed at all.
 */
async function stopFlashing(): Promise<void> {
  if (!askingForAttention) return;
  askingForAttention = false;
  await appWindow.requestUserAttention(null)
    .catch(error => console.error('[tauri] Failed to clear user attention:', error));
}

/** Starts listening for the dialog window asking to be told what to say. */
function watchForDialogRequests(): Promise<unknown> {
  dialogRequests ??= listen(WINDOW_EVENTS.requestDialogMessage, () => {
    void handOverPendingPayload();
  }).then(async (unlisten) => {
    // A notice has no answer to wait on, so the flash it started ends when the
    // user comes back to this window — which is the whole of what it was for.
    await appWindow.onFocusChanged(({ payload: focused }) => {
      if (focused) void stopFlashing();
    }).catch(error => console.error('[tauri] Failed to watch window focus:', error));
    return unlisten;
  }).catch(error => {
    console.error('[tauri] Failed to listen for dialog requests:', error);
    // Cleared so the next dialog tries again rather than inheriting a
    // listener that was never established.
    dialogRequests = null;
  });
  return dialogRequests;
}

async function handOverPendingPayload(): Promise<void> {
  const payload = pendingDialogPayload;
  if (!payload || !dialogWindow) return;
  // Deliberately not cleared here. The push below can be dropped — the window
  // may not be listening yet — and clearing first made that unrecoverable, so
  // the window stayed blank for ever. It is the *pull* that is guaranteed, and
  // the pull can only redeliver something still readable.
  try {
    await dialogWindow.emit(WINDOW_EVENTS.dialogMessage, payload);
  } catch (error) {
    console.error('[tauri] Failed to deliver dialog message:', error);
  }
}

/**
 * The dialog window shows one thing at a time, so this is what decides which.
 *
 * The presenter settles an entry on any of three signals: the reply arriving,
 * the window failing to create, or the window being destroyed without an
 * answer. The last is the one that stops a dialog dying quietly from stranding
 * whatever is waiting on it — which is how the editor became unclosable.
 */
const dialogQueue = createDialogQueue<QueuedDialog>(
  (entry, done) => presentDialog(entry, done),
  // Two identical notices are one notice. Two identical questions are two
  // questions: each has a caller waiting on its own reply, and collapsing them
  // would answer one of them with the other's button.
  (a, b) =>
    !a.payload.replyTo
    && !b.payload.replyTo
    && a.payload.message === b.payload.message
    && a.payload.type === b.payload.type,
);

interface QueuedDialog {
  payload: DialogPayload;
  size: DialogWindowSize;
  /** Set for a question: the channel its answer comes back on. */
  replyEvent?: string;
}

/** Whether a window handle still refers to something on screen. */
async function stillOpen(candidate: WebviewWindow): Promise<boolean> {
  try {
    await candidate.isVisible();
    return true;
  } catch {
    return false;
  }
}

/**
 * Puts a payload in front of the user, reusing the dialog window if it is
 * already up and creating it otherwise.
 *
 * `onFailure` is how a caller that is waiting on an answer hears that no
 * dialog is coming. A failed creation is otherwise silent, and something
 * blocking on the reply — the editor holds its window open — would block for
 * good.
 */
async function presentDialog(
  entry: QueuedDialog,
  done: (answer: DialogAnswer) => void,
): Promise<void> {
  const { payload, size, replyEvent } = entry;

  // Registered before anything is shown: the dialog is a separate window and
  // can answer before a listener added afterwards would exist.
  const unlisten = replyEvent
    ? await listen<string | null>(replyEvent, event => finish(event.payload ?? null))
      .catch(error => {
        console.error('[tauri] Failed to listen for the dialog reply:', error);
        return undefined;
      })
    : undefined;

  function finish(answer: DialogAnswer): void {
    unlisten?.();
    void stopFlashing();
    // The slot is this entry's until it settles, so releasing it is part of
    // settling rather than of handing it over.
    if (pendingDialogPayload === payload) pendingDialogPayload = null;
    done(answer);
  }

  await watchForDialogRequests();
  await flashForDialog();
  pendingDialogPayload = payload;

  const existing = dialogWindow ?? await WebviewWindow.getByLabel(WINDOW_LABELS.dialog);
  if (existing && await stillOpen(existing)) {
    dialogWindow = existing;
    // It was opened at another size, and the buttons of a question do not fit
    // in the height a one-line notice was given.
    await existing.setSize(new LogicalSize(size.width, size.height))
      .catch(error => console.error('[tauri] Failed to resize dialog window:', error));
    await handOverPendingPayload();
    await existing.show()
      .catch(error => console.error('[tauri] Failed to show dialog window:', error));
    await existing.setFocus()
      .catch(error => console.error('[tauri] Failed to focus dialog window:', error));
    watchForDialogClose(existing, finish, replyEvent !== undefined);
    return;
  }

  const created = new WebviewWindow(WINDOW_LABELS.dialog, {
    url: 'dialog.html',
    title: payload.type === 'info' ? 'Information' : 'Warning',
    width: size.width,
    height: size.height,
    minWidth: size.width,
    minHeight: size.height,
    center: true,
    alwaysOnTop: true,
    resizable: false,
    visible: false
  });
  dialogWindow = created;

  void created.once('tauri://error', (event) => {
    console.error('[tauri] Dialog window failed to create:', event);
    if (dialogWindow === created) dialogWindow = null;
    finish(null);
  });

  watchForDialogClose(created, finish, replyEvent !== undefined);

  // Nothing is pushed at it from here. It asks once its listener is live,
  // which is the only moment either side can know the message will arrive.
}

/**
 * How long an answer from a dialog that has already closed is still accepted.
 *
 * `Dialog.tsx` sends the chosen button and *then* closes its window, so at the
 * moment the close is seen here the answer is usually still crossing the
 * process boundary. The destroy notification does not cross anything — it is
 * raised locally on this window's own handle — so it arrives first, and
 * settling on it immediately discarded every answer the user gave: the
 * unsaved-changes prompt read Save and Discard alike as Cancel and the editor
 * simply refused to close.
 *
 * The window is already off screen by then, so the wait is invisible; it only
 * has to outlast one round trip, and it is orders of magnitude longer than one.
 */
const DIALOG_REPLY_GRACE_MS = 250;

/**
 * Settles an entry if its window goes away without answering.
 *
 * The belt to the queue's braces. A dialog can be closed by its title bar, can
 * fail to mount, or can be taken down with the window that raised it — and
 * every one of those used to leave the caller waiting on a reply that could no
 * longer come. `finish` ignores a second call, so this is safe alongside a
 * reply that did arrive.
 *
 * A question is given the grace above before it is written off. A notice has no
 * answer to wait for, so its window closing *is* the end of it.
 */
function watchForDialogClose(
  window: WebviewWindow,
  finish: (answer: DialogAnswer) => void,
  awaitingReply: boolean,
): void {
  void window.once('tauri://destroyed', () => {
    if (dialogWindow === window) dialogWindow = null;
    if (!awaitingReply) {
      finish(null);
      return;
    }
    setTimeout(() => finish(null), DIALOG_REPLY_GRACE_MS);
  }).catch(error => console.error('[tauri] Failed to watch the dialog window:', error));
}

/** Tells the user something. Nothing waits on it; there is nothing to answer. */
export async function showDialogWindow(message: string, type: DialogType = 'warning'): Promise<void> {
  // Queued so it cannot displace a question that is still waiting for its
  // answer — but deliberately not awaited. The queue entry settles when the
  // user dismisses the notice, and eight callers `await` this before carrying
  // on: awaiting the settle stalled a project load, an SVG import and a save
  // behind an OK button nobody was obliged to press.
  void dialogQueue.enqueue({ payload: { message, type }, size: NOTICE_SIZE });
}


/**
 * Names the channel one question's reply comes back on.
 *
 * Two jobs. It distinguishes one question's reply from the next, so a stale
 * answer arriving late cannot be read as the answer to a question asked since.
 * And it is unguessable, which is a capability check rather than a nicety: the
 * host will forward any event from any window to any other, so a channel named
 * from a counter — `dialog-reply-launcher-0` for the first question a window
 * ever asks — could be answered by anything running in a webview, satisfying a
 * "this permanently removes the file from your disk" confirmation the user
 * never saw.
 *
 * `randomUUID` needs a secure context, which a Tauri custom-protocol page is;
 * the counter fallback keeps a dev server working rather than throwing, and is
 * no worse than what this replaced.
 */
let nextDialogRequest = 0;

function replyChannel(): string {
  const nonce = globalThis.crypto?.randomUUID?.() ?? `${nextDialogRequest++}`;
  return `dialog-reply-${appWindow.label}-${nonce}`;
}

/**
 * Asks the user to choose, and resolves with the id of what they chose.
 *
 * Resolves with null when the dialog is dismissed without an answer or never
 * appears at all, which callers should read as "carry on as you were" — the
 * one interpretation that is safe whichever of the two happened.
 */
export async function askDialogWindow(
  message: string,
  choices: DialogChoice[],
  type: DialogType = 'warning',
): Promise<string | null> {
  const replyEvent = replyChannel();

  return dialogQueue.enqueue({
    payload: { message, type, choices, replyTo: { window: appWindow.label, event: replyEvent } },
    size: QUESTION_SIZE,
    replyEvent,
  });
}

/**
 * Opens a URL in the user's default web browser.
 */
export async function openExternalUrl(url: string): Promise<void> {
  try {
    await invoke('open_url', { url });
    return;
  } catch (e) {
    console.warn('[tauri] open_url command failed, trying fallback:', e);
  }
  try {
    const { open } = await import('@tauri-apps/plugin-shell');
    await open(url);
  } catch {
    window.open(url, '_blank');
  }
}

/**
 * Opens a file or directory in the system's file manager (File Explorer on Windows, Finder on macOS).
 * Selects/highlights the target file if it exists.
 */
export async function openInExplorer(path: string): Promise<void> {
  try {
    await invoke('open_in_explorer', { path });
    return;
  } catch (e) {
    console.warn('[tauri] open_in_explorer command failed, trying fallback:', e);
  }
  try {
    const { open } = await import('@tauri-apps/plugin-shell');
    await open(path);
  } catch (err) {
    console.error('[tauri] Failed to open in explorer:', err);
  }
}