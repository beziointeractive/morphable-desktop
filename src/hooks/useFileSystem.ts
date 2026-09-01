/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { open, save } from '@tauri-apps/plugin-dialog';
import { readTextFile, exists } from '@tauri-apps/plugin-fs';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { writeFileAtomically } from '@/lib/project/atomicWrite';
import { join, dirname } from '@tauri-apps/api/path';
import { convertFileSrc } from '@tauri-apps/api/core';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useProjectStore } from '@/stores/projectStore';
import { useHistoryStore } from '@/stores/historyStore';
import { useEditorStore } from '@/stores/editorStore';
import { leaveScene } from '@/engine/commands/refreshEditor';
import { useTimelineStore } from '@/stores/timelineStore';
import { useViewportStore } from '@/stores/viewportStore';
import { DEFAULT_PROJECT_VIEW, ProjectSettings, type ProjectView } from '@/types/project';
import { normaliseProjectView } from '@/lib/project/projectView';
import { RuntimeState, type SceneState, type ObjectProps } from '@/engine/Types';
import type Runtime from '@/engine/Runtime';
import { resetMissingAssetReports } from '@/lib/media/missingAsset';
import { validateProjectFile } from '@/lib/project/projectValidation';
import { formatStamp, readerTooOld, writingBuild } from '@/lib/project/projectFormatVersion';
import { unknownKeys } from '@/lib/core/unknownKeys';
import { askDialogWindow, grantAssetFiles, grantProjectScope, showDialogWindow } from '@/lib/platform/tauri';
import { UNSAVED_WORK_CHOICES, unsavedWorkMessage, type DiscardingAction } from '@/lib/project/unsavedWork';
import { ProjectContainerError, encodeProjectFile, decodeProjectFile } from '@/lib/project/projectFormat';
import { toPortableSrc, fromPortableSrc } from '@/lib/media/assetPaths';
import { sanitizeSvg } from '@/lib/svg/svgSanitizer';
import { PROJECT_FILE_EXTENSION } from '@/lib/core/constants';
import { migrateSceneState } from '@/lib/scene/sceneMigration';
import { registerOpenedProject } from '@/lib/project/recentProjects';
import { cloneDataAsync, parseJsonAsync, serializeJsonAsync } from '@/lib/project/projectWorkerClient';
const appWindow = getCurrentWebviewWindow()

const PROJECT_FILE_FILTER = {
  name: 'Morphable Project',
  extensions: [PROJECT_FILE_EXTENSION],
};

/**
 * Guarantee a save path carries the project extension.
 *
 * The extension is what the operating system associates with the application,
 * so a file saved without it opens in whatever the shell guesses instead of the
 * editor. Comparison is case-insensitive because a user who typed `.MRP` has
 * supplied the extension and should not receive a second one.
 */
function ensureProjectExtension(path: string): string {
  const suffix = `.${PROJECT_FILE_EXTENSION}`;
  return path.toLowerCase().endsWith(suffix) ? path : `${path}${suffix}`;
}

interface ProjectFile {
  scene: RuntimeState;
  settings: ProjectSettings;
  /** Absent in every project written before the view was saved. */
  view?: ProjectView;
}

/**
 * The blocks this build knows how to write.
 *
 * Listed rather than derived because a document has no defaults object to take
 * the names from. Anything else the file carries is a block from a later
 * release: it is set aside on load and written back underneath these, so a
 * round trip through this build does not delete it. The two version numbers are
 * here because the writer restates them itself.
 */
const DOCUMENT_BLOCKS = ['scene', 'settings', 'view', 'formatVersion', 'minReader'] as const;

/** The ids of the objects in the scene the document opens on. */
function activeSceneObjectIds(state: RuntimeState): Set<string> {
  const active = (state.scenes ?? []).find(scene => scene.id === state.activeSceneId);
  return new Set(Object.keys(active?.objects ?? {}));
}

/**
 * Puts the editor back where the saved view says it was looking.
 *
 * Called with a view even when the file carried none, because the defaults are
 * what re-fits the canvas and rewinds the playhead. Without that, opening a
 * second project would inherit wherever the first one had been left — which is
 * what the editor did: a load moved the scene under a playhead that stayed where
 * the previous project's had been, so the timeline and the canvas disagreed
 * about which frame was on screen. A project written before the view was saved
 * therefore opens at frame zero now rather than at whatever the last one showed.
 */
function restoreProjectView(view: ProjectView, state: RuntimeState, runtime: Runtime): void {
  useViewportStore.getState().restore(view);

  // Before the seek below: design mode evaluates the authored baseline instead
  // of the playhead, so the mode has to be settled before the frame is chosen.
  // Through the store's own setter, which is what tells the runtime which of the
  // two to evaluate and stops a playback that would have nothing to show.
  useEditorStore.getState().setEditorMode(view.editorMode);

  const timeline = useTimelineStore.getState();
  // Before the tracks are built from the incoming animations, so the rows the
  // user locked or collapsed come back locked and collapsed rather than being
  // reset and then corrected a frame later.
  timeline.setTrackStates(view.trackStates);
  timeline.setZoom(view.timelineZoom);
  timeline.setLoop(view.loop);
  timeline.setSnapToGrid(view.snapToGrid);
  timeline.setSnapToEdges(view.snapToEdges);
  // Before the seek, because the seek clamps against it. The timeline panel
  // mirrors the scene's duration in an effect of its own, which has not run at
  // this point in a load — so without this the clamp was applied against the
  // *previous* project's duration, and a playhead saved past it was silently
  // pulled back to that value.
  const opening = (state.scenes ?? []).find(scene => scene.id === state.activeSceneId);
  if (opening) timeline.setDuration(opening.duration);
  timeline.seek(view.playhead);
  // The store holds the playhead; the runtime is what evaluates the scene at it.
  // Without this the objects would draw at time zero under a playhead that says
  // otherwise, which is also what the saved `props` were captured at.
  runtime.seekAll(useTimelineStore.getState().currentTime);

  // An id naming an object this document does not contain would select nothing
  // and leave the property panel describing something that is not there.
  const present = activeSceneObjectIds(state);
  const restorable = view.selectedIds.filter(id => present.has(id));
  if (restorable.length > 0) useEditorStore.getState().selectMany(restorable);
}

/**
 * Every property bag on a serialized object that can hold an asset reference or
 * embedded markup: the values at the saved playhead position, and the authored
 * baseline underneath them.
 */
function propBags(entry: SceneState['objects'][string]): Partial<ObjectProps>[] {
  return entry.baseProps ? [entry.props, entry.baseProps] : [entry.props];
}

/**
 * Every object in the document, whichever scene it belongs to.
 *
 * Asset rewriting and sanitisation apply to the whole file, not to the scene the
 * user happens to be looking at — a reference left absolute in a background
 * scene is just as unportable, and unsanitised markup just as unchecked.
 */
function allDocumentObjects(state: RuntimeState): SceneState['objects'][string][] {
  return (state.scenes ?? []).flatMap(scene => Object.values(scene.objects ?? {}));
}

export function useFileSystem() {
  const { runtime, refreshObjects, refreshAnimations, refreshScenes } = useRuntimeStore();
  const {
    fetchProjectSettings,
    setProjectSettings,
    setCurrentProjectPath,
    setCarriedOver,
    markSaved,
  } = useProjectStore();

  /**
   * Rewrite every asset reference into its portable form.
   *
   * Runs on a structural clone rather than in place: the runtime keeps holding
   * live asset URLs, and only the document written to disk carries the portable
   * references. Mutating the runtime here would blank every image on screen the
   * moment the user pressed save.
   */
  const toPortableScene = async (scene: RuntimeState, projectDir: string | null): Promise<RuntimeState> => {
    // Structural clone of the whole document. On the worker when one exists —
    // this is the deep copy the autosave interval pays for, and on a project
    // with thousands of keyframes it is heavy enough to hitch the UI.
    const portable: RuntimeState = await cloneDataAsync(scene);
    for (const entry of allDocumentObjects(portable)) {
      // An object carries the same asset reference twice — once in the values
      // the playhead is showing and once in its authored baseline. Rewriting
      // only the first leaves an absolute path from this machine in the file.
      for (const props of propBags(entry)) {
        if (typeof props.src === 'string') {
          props.src = toPortableSrc(props.src, projectDir);
        }
      }
    }
    return portable;
  };

  /**
   * Rehydrate a scene arriving from disk.
   *
   * Two transformations, both of which treat the document as untrusted.
   *
   * Portable references are resolved back into asset URLs the renderer can
   * load. An unresolvable reference is left as-is so the missing-asset
   * placeholder reports it, rather than being silently dropped.
   *
   * Embedded SVG markup is sanitised. Import sanitises markup on its way in,
   * but a project file is meant to be shared, so markup can also arrive from a
   * document this installation never wrote — and that path bypassed the import
   * sanitiser entirely. Rasterisation means such markup was never inserted into
   * a live document and so could not execute, but relying on that alone leaves
   * the protection contingent on a rendering decision rather than enforced at
   * the boundary the content crosses.
   */
  const fromPortableScene = (
    scene: RuntimeState,
    projectDir: string | null,
    /**
     * Collects every media file the document actually refers to.
     *
     * The asset protocol serves only what its scope allows, and the scope
     * covers the project's own directory. Media the user kept elsewhere — a
     * clip picked from their Videos folder into a project on the Desktop —
     * resolved to a perfectly good path and an `asset:` URL the protocol then
     * refused, so the object loaded with no picture and no error. These are
     * handed to the host to be opened one file at a time.
     */
    referenced: string[] = [],
  ): RuntimeState => {
    const strippedFrom: string[] = [];

    for (const entry of allDocumentObjects(scene)) {
      // Both bags cross the boundary, so both are resolved and sanitised.
      // Markup reached the scene unchecked through the baseline otherwise.
      for (const props of propBags(entry)) {
        if (typeof props.src === 'string') {
          const resolved = fromPortableSrc(props.src, projectDir);
          if (resolved) {
            referenced.push(resolved);
            props.src = convertFileSrc(resolved);
          }
        }

        if (typeof props.svgSource === 'string') {
          const { markup, removed } = sanitizeSvg(props.svgSource);
          if (removed.length > 0) {
            props.svgSource = markup;
            strippedFrom.push(`${entry.id}: ${removed.join(', ')}`);
          }
        }
      }
    }

    if (strippedFrom.length > 0) {
      console.warn('[Project load] Removed unsafe SVG constructs from', strippedFrom);
    }

    return scene;
  };

  /** Serializes the current scene + settings to disk. Shared by dialog save and autosave. */
  const writeProjectFile = async (path: string): Promise<void> => {
    if (!runtime) throw new Error('Runtime not initialised');

    // Assets inside the project's own tree are recorded relative to it.
    // Anything outside falls back to an absolute path — home directory and all
    // — with nothing said about it; see `leaksLocalPath`, which is the check
    // that would notice and which nothing calls.
    let projectDir: string | null = null;
    try {
      projectDir = await dirname(path);
    } catch {
      projectDir = null;
    }

    // Editor state rather than document state, saved for the same reason
    // `activeSceneId` is. It is read from the stores at this moment rather than
    // tracked as an edit, so panning a project never marks it unsaved.
    const viewport = useViewportStore.getState();
    const timeline = useTimelineStore.getState();
    const view: ProjectView = {
      center: viewport.center,
      zoom: viewport.zoom,
      timelineZoom: timeline.zoom,
      playhead: timeline.currentTime,
      selectedIds: useEditorStore.getState().selectedIds,
      loop: timeline.loop,
      snapToGrid: timeline.snapToGrid,
      snapToEdges: timeline.snapToEdges,
      editorMode: useEditorStore.getState().editorMode,
      trackStates: timeline.trackStates,
    };

    // Whatever the open document carried that this build has no reader for,
    // spread underneath so a block it does understand always wins. Empty unless
    // the file came from a later release.
    const { carriedOver } = useProjectStore.getState();

    // Serialized on the worker when one exists: this stringify is the actual
    // large-document cost of every save, autosave included.
    const saveData = await serializeJsonAsync({
      ...carriedOver.document,
      ...formatStamp(),
      scene: await toPortableScene(runtime.getState(), projectDir),
      settings: fetchProjectSettings(),
      view: { ...carriedOver.view, ...view },
    });

    await writeFileAtomically(path, await encodeProjectFile(saveData));
  };

  /** Reads a project file and swaps the whole editor state over to it. */
  const readProjectIntoRuntime = async (projectPath: string): Promise<boolean> => {
    if (!runtime) return false;

    // Before the first read: the document's media resolves against this folder,
    // and a project reached through a dialog was granted as a single file.
    await grantProjectScope(projectPath);

    if (!(await exists(projectPath))) {
      console.error('Invalid Project File');
      return false;
    }

    // A project file is meant to be shared, so the application cannot assume it
    // wrote the file it is opening. Parse and validate before any part of the
    // document reaches the runtime — a partially applied load leaves the
    // runtime, history and timeline mutually inconsistent.
    let parsed: unknown;
    try {
      // Accepts the current container, the uncompressed fallback, and bare JSON
      // written by earlier releases. The container decode stays on the main
      // thread — that is where ProjectContainerError is raised, and its
      // "newer build / platform cannot decompress" diagnosis must survive as a
      // typed error rather than a worker's plain Error. The parse of the
      // decoded document is the part worth offloading; its failures are
      // corruption, which is exactly what the generic message below covers.
      const raw = await readTextFile(projectPath);
      parsed = await parseJsonAsync<unknown>(await decodeProjectFile(raw));
    } catch (error) {
      console.error('Project file could not be read:', error);
      // The container reader's own diagnosis wherever it has one. A file from a
      // later release, or one this platform cannot decompress, is not damaged,
      // and saying it is sends the user looking for a backup they do not need.
      await showDialogWindow(
        error instanceof ProjectContainerError
          ? error.message
          : 'That project file is damaged and could not be read.',
        'error',
      );
      return false;
    }

    // Before validation, so a document from a later release is turned away for
    // the reason it was actually turned away for. Left to the validator it comes
    // back as "Object x has unknown type", which is true of one field and
    // misleading about the file.
    const tooOld = readerTooOld(parsed);
    if (tooOld) {
      console.error('Project file needs a newer build:', tooOld);
      await showDialogWindow(tooOld, 'error');
      return false;
    }

    const validation = validateProjectFile(parsed);
    if (!validation.valid) {
      console.error('Project file rejected:', validation.errors);
      await showDialogWindow(
        `That project file could not be opened: ${validation.errors[0]}`,
        'error',
      );
      return false;
    }

    const json = parsed as ProjectFile;

    // Set aside before anything is rebuilt from it. Replaced on every load, so
    // one project's leftovers can never reach another project's file.
    const carriedOver = {
      document: unknownKeys(parsed, DOCUMENT_BLOCKS),
      view: unknownKeys(json.view, Object.keys(DEFAULT_PROJECT_VIEW)),
    };
    setCarriedOver(carriedOver);

    // Said out loud, because a document holding blocks this build has no reader
    // for is exactly the case where knowing which build wrote it matters — and
    // both facts are already in hand. The stamp is the file's own claim rather
    // than anything verified, which is all it is being used for.
    const unrecognised = Object.keys(carriedOver.document).length
      + Object.keys(carriedOver.view).length;
    if (unrecognised > 0) {
      console.log(
        `[project] carried over ${unrecognised} field(s) written by`,
        writingBuild(parsed) ?? 'an unnamed build',
      );
    }

    // Portable references resolve against the directory the project lives in,
    // so a project moved together with its assets still finds them.
    let projectDir: string | null = null;
    try {
      projectDir = await dirname(projectPath);
    } catch {
      projectDir = null;
    }

    // A new scene's assets get their own chance to alert
    resetMissingAssetReports();
    // The store completes whatever the document left out, so everything below
    // reads the settings back from it rather than second-guessing the file.
    setProjectSettings(json.settings);
    const settings = useProjectStore.getState().projectSettings;
    // The selection names objects in the project being closed. Cleared before
    // the swap so nothing can resolve one of them against the incoming scene —
    // and through `leaveScene`, because `editingShapeId` names one of those
    // objects too and survived a plain `clearSelection` into the new document.
    leaveScene();
    refreshObjects();
    // Validated first, then migrated: a hostile document is rejected on what it
    // actually says, not on what the migrator made of it.
    //
    // A document written before scenes existed keeps its duration and canvas
    // size in the project settings, so those are handed over as the values its
    // one scene is given.
    // Collected on the way through and granted before anything renders: an
    // `<img>` or `<video>` that is refused once does not retry.
    const referenced: string[] = [];
    const portable = fromPortableScene(json.scene, projectDir, referenced);
    await grantAssetFiles(referenced);

    const { scene, report } = migrateSceneState(portable, {
      defaultDuration: settings.defaultDuration,
      aspectRatio: settings.aspectRatio,
    });
    if (report.synthesisedGroups > 0 || report.droppedParentRefs > 0 || report.wrappedLegacyScene
      || report.retunedTextAnimations > 0 || report.unknownCanvasSizes > 0
      || report.removedEmptyGroups > 0 || report.droppedAnimations > 0
      || report.renamedObjects > 0) {
      console.log('[project] migrated scene', report);
    }
    runtime.setState(scene);
    refreshObjects();
    refreshAnimations();
    refreshScenes();
    // After the refreshes: restoring the selection looks its primary object up
    // in the runtime store, which is only populated once they have run.
    restoreProjectView(normaliseProjectView(json.view), scene, runtime);
    setCurrentProjectPath(projectPath);
    // Applying the document counts as a change everywhere that tracks one —
    // settings were replaced, the scene was swapped — so the flag is cleared
    // last, once the editor holds exactly what the file holds.
    markSaved();
    // Commands on the stack reference objects/animations from the previous
    // scene, so undoing across a load would apply edits to nothing.
    useHistoryStore.getState().clearHistory();
    // Every load funnels through here: the open dialog, and a document the
    // shell handed us on launch. Registering here rather than at each call
    // site is what puts a project opened by double-clicking its file into the
    // recents list, which it never reached before.
    await registerOpenedProject(projectPath);
    console.log('Project loaded:', projectPath);
    return true;
  };

  /**
   * Writes the project to a file the user picks, and continues editing that
   * file from then on.
   *
   * This is both the Save As command and what a first save of an untitled
   * project falls back to, since neither has a path to write to yet.
   */
  const saveProjectAs = async (): Promise<{ error: boolean, path?: string }> => {
    if (!runtime) return { error: true };

    try {
      const chosen = await save({
        filters: [PROJECT_FILE_FILTER],
        // Opens beside the project being copied rather than in whatever
        // directory the dialog last remembered.
        defaultPath: useProjectStore.getState().currentProjectPath ?? undefined,
      });
      if (chosen) {
        // The dialog grants the one path it returned, and the two writes below
        // both use a different one: the extension is appended here, and the
        // save lands on a temporary beside the target before it is renamed
        // into place. Granting the folder the user just chose covers both, and
        // is the same grant opening a project makes.
        await grantProjectScope(chosen);
        // Native save dialogs do not all append the filter's extension when the
        // user types a bare name, and the behaviour differs between platforms.
        // A project saved without its extension loses its file association, so
        // double-clicking it would no longer open the editor.
        const path = ensureProjectExtension(chosen);
        await writeProjectFile(await join(path));
        setCurrentProjectPath(path);
        markSaved();
        // The new file is a project in its own right, and the user reaches it
        // from the launcher next time rather than from the one it was copied
        // from.
        await registerOpenedProject(path);
        console.log('Project saved:', path);
        return { error: false, path };
      }
    } catch (error) {
      // Only a real failure lands here — cancelling the dialog resolves with no
      // path — so it is worth telling the user their work did not reach disk.
      console.error('Error saving project:', error);
      await showDialogWindow('The project could not be saved to that location.', 'error');
    }

    return { error: true };
  };

  /**
   * Asks before an action drops work the user has not saved.
   *
   * Returns whether to go ahead. The same question the window's X raises, from
   * the same place, because losing a document to File > Open is losing it just
   * as thoroughly — and that path asked nothing at all.
   */
  const mayDiscardUnsavedWork = async (action: DiscardingAction): Promise<boolean> => {
    const { isDirty, currentProjectPath } = useProjectStore.getState();
    if (!isDirty) return true;

    const answer = await askDialogWindow(
      unsavedWorkMessage(currentProjectPath, action),
      UNSAVED_WORK_CHOICES,
    );

    if (answer === 'save') {
      return currentProjectPath
        ? await saveProjectToPath(currentProjectPath)
        : !(await saveProjectAs()).error;
    }
    // Anything but an explicit discard — including dismissing the dialog — is
    // read as Cancel, which is the only reading that cannot lose anything.
    return answer === 'discard';
  };

  const loadProject = async (): Promise<{ error: boolean, path?: string }> => {
    if (!runtime) return { error: true };
    if (!(await mayDiscardUnsavedWork('opening'))) return { error: true };

    try {
      const selected = await open({ filters: [PROJECT_FILE_FILTER] });
      if (selected && typeof selected === 'string') {
        const loaded = await readProjectIntoRuntime(selected);
        return loaded ? { error: false, path: selected } : { error: true };
      }
    } catch (error) {
      console.error('Error loading project:', error);
    }

    return { error: true };
  };

  /**
   * Closes the editor window safely, prompting the user with the unsaved changes
   * dialog if the project has unsaved changes.
   */
  const requestClose = async (): Promise<boolean> => {
    const canClose = await mayDiscardUnsavedWork('closing');
    if (!canClose) return false;
    try {
      try {
        await appWindow.destroy();
      } catch {
        await appWindow.close();
      }
      return true;
    } catch (err) {
      console.error('Error closing window:', err);
      return false;
    }
  };

  const loadProjectFromPath = async (projectPath: string): Promise<boolean> => {
    try {
      return await readProjectIntoRuntime(projectPath);
    } catch (error) {
      console.error('Error loading project:', error);
      return false;
    }
  };

  const saveProjectToPath = async (path: string): Promise<boolean> => {
    if (!runtime) return false;
    try {
      await writeProjectFile(path);
      markSaved();
      console.log('Project auto-saved:', path);
      return true;
    } catch (error) {
      console.error('Error auto-saving project:', error);
      return false;
    }
  };

  return {
    saveProjectAs,
    loadProject,
    loadProjectFromPath,
    saveProjectToPath,
    mayDiscardUnsavedWork,
    requestClose,
  };
}