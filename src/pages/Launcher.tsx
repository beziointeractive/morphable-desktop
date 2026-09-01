/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect, useState } from 'react';
import { RecentProjects } from '@/components/launcher/RecentProjects';
import { SettingsPanel } from '@/components/launcher/SettingsPanel';
import { LauncherMenuBar } from '@/components/launcher/LauncherMenuBar';
import { useRecentProjects } from '@/hooks/useRecentProjects';
import { open } from '@tauri-apps/plugin-dialog';
import { remove } from '@tauri-apps/plugin-fs';
import { emit } from '@tauri-apps/api/event';
import {
  askDialogWindow,
  showDialogWindow,
  grantRecentProject,
} from '@/lib/platform/tauri';
import { FolderOpen, Settings, VectorSquare, Loader2 } from 'lucide-react';
import { ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn, getProjectName } from '@/lib/core/utils';
import { useSettings } from '@/hooks/useSettings';
import { useWindowCommunication } from '@/hooks/useWindowCommunication';
import { useWindowReveal } from '@/hooks/useWindowReveal';
import { IS_APPLE_PLATFORM } from '@/lib/interaction/shortcuts';
import type { Project } from '@/types/project';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { APP_VERSION, WINDOW_EVENTS, WINDOW_LABELS, WINDOW_SIZES } from '@/lib/core/constants';

export function Launcher() {
  const [activeTab, setActiveTab] = useState('recent');
  const { recentProjects, addRecentProject, removeRecentProject, renameRecentProject, duplicateRecentProject, refreshRecentProjects } = useRecentProjects();

  // Matched against the name shown under each folder, which is the same rule
  // the editor's own filters use — part of a name finds it, everywhere.
  const [query, setQuery] = useState('');
  const search = query.trim().toLowerCase();
  const visibleProjects = search
    ? recentProjects.filter((project) => project.name.toLowerCase().includes(search))
    : recentProjects;
  const { appSettings, loading: settingsLoading, themeReady } = useSettings();
  useWindowReveal(!settingsLoading && themeReady);
  const { listenToEvent } = useWindowCommunication();

  /**
    * `restart-required` is the state that was missing.
    *
    * Installing and relaunching are two steps, and only the first one changes
    * anything on disk. Treating a failed relaunch as a failed update told the
    * user their update had not happened when it had — and the next launch would
    * then be the new version, contradicting the message they were just given.
    */
  type UpdateStatus =
    | 'idle'
    | 'checking'
    | 'update-available'
    | 'installing'
    | 'restart-required'
    | 'up-to-date'
    | 'error';
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>('idle');
  const [updateErrorMessage, setUpdateErrorMessage] = useState<string>('');
  const [pendingUpdate, setPendingUpdate] = useState<Update | null>(null);
  const [versionInfo, setVersionInfo] = useState<any>(null);

  useEffect(() => {
    const unlistenPromise = listenToEvent(WINDOW_EVENTS.refreshProjects, () => {
      refreshRecentProjects();
    }).catch(err => {
      console.error(`Error listening for ${WINDOW_EVENTS.refreshProjects}:`, err);
      return null;
    });

    return () => {
      unlistenPromise.then(unlisten => unlisten?.());
    };
  }, []);

  const onRemoveRecentProject = async (path: string) => {
    try {
      // Cancel sits last because that is the button the dialog focuses, and a
      // deletion off the disk is not something Enter should be able to do.
      const answer = await askDialogWindow(
        `Delete "${getProjectName(path)}"?\n\nThis permanently removes the file from your disk.`,
        [
          { id: 'delete', label: 'Delete', tone: 'destructive' },
          { id: 'cancel', label: 'Cancel' },
        ],
      );

      if (answer === 'delete') {
        // The file only if the file is there. A stale entry is exactly the one
        // a user reaches for this control to be rid of, and it was the one case
        // that could not work: its folder was never opened to this session — the
        // host grants the recents list's folders at startup and skips a project
        // that is not on disk — so `removeFile` was refused at the scope, and
        // the entry survived the deletion that was supposed to remove it.
        //
        // Nothing to delete is not a failure to delete. The list entry goes
        // either way, which is the part of this the user can still see.
        if (await grantRecentProject(path)) {
          await remove(path);
        }
        await removeRecentProject(path);
        // Its own list, directly. This used to be addressed to the editor, and
        // arrived back here only because Tauri v1's emit is a filtered
        // broadcast rather than a delivery: it goes to every window holding a
        // listener for the name, and the launcher is the only window that has
        // one. Naming a window it was never going to reach made the code read
        // as if the editor were being told something.
        await refreshRecentProjects();
      }
    } catch (error) {
      console.error('Error deleting project file:', error);
      await showDialogWindow(`Failed to delete project file: ${error}`, 'error').catch(err => console.error('Error showing dialog:', err));
    }
  };

  const handleRemoveFromRecents = async (path: string) => {
    try {
      await removeRecentProject(path);
      await refreshRecentProjects();
    } catch (error) {
      console.error('Error removing project from recents:', error);
      await showDialogWindow(`Failed to remove project from recents: ${error}`, 'error').catch(err => console.error('Error showing dialog:', err));
    }
  };

  const openEditorWindow = async (projectName: string, projectPath?: string) => {
    try {
      const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
      const { currentMonitor } = await import('@tauri-apps/api/window');

      // An editor that is already open is raised and told what to load. The
      // launcher does not close itself, so a second project could always be
      // clicked — and that click asked for a label that already existed, which
      // Tauri answers with a `tauri://error`. The handler below logged it and
      // did nothing else: no new window, no focus change, not even a message.
      // The project simply did not open, and nothing said so.
      const open = await WebviewWindow.getByLabel(WINDOW_LABELS.editor);
      if (open) {
        await open.show();
        await open.setFocus();
        if (projectPath) await open.emit(WINDOW_EVENTS.loadProject, projectPath);
        return;
      }

      let width: number = WINDOW_SIZES.editorWidth;
      let height: number = WINDOW_SIZES.editorHeight;
      let minWidth: number = WINDOW_SIZES.editorMinWidth;
      let minHeight: number = WINDOW_SIZES.editorMinHeight;

      try {
        const monitor = await currentMonitor();
        if (monitor) {
          const screenW = monitor.size.width / monitor.scaleFactor;
          const screenH = monitor.size.height / monitor.scaleFactor;
          // Ensure the window never spans or overflows smaller desktop displays
          width = Math.min(width, Math.round(screenW * 0.88));
          height = Math.min(height, Math.round(screenH * 0.85));
          minWidth = Math.min(minWidth, width);
          minHeight = Math.min(minHeight, height);
        }
      } catch (err) {
        console.warn('[Launcher] could not determine monitor dimensions:', err);
      }

      const win = new WebviewWindow(WINDOW_LABELS.editor, {
        url: projectPath
          ? `editor.html?projectPath=${encodeURIComponent(projectPath)}`
          : 'editor.html',
        title: `Morphable - ${projectName}`,
        width,
        height,
        minWidth,
        minHeight,
        resizable: true,
        center: true,
        decorations: IS_APPLE_PLATFORM,
        titleBarStyle: IS_APPLE_PLATFORM ? 'overlay' : undefined,
        hiddenTitle: IS_APPLE_PLATFORM,
        visible: false,
      });

      // Window creation happens asynchronously — without this listener a
      // failure (e.g. the label already exists) would be completely silent.
      win.once('tauri://error', (e) => {
        console.error('[Launcher] Editor window failed to create:', e);
      });

    } catch (error) {
      console.error('Error opening editor:', error);
    }
  };

  // The host routes an OS-opened document into an already-running app by asking
  // the launcher to open it (macOS `RunEvent::Opened`). The launcher is the one
  // window guaranteed to exist for this: the editor may be closed, and there has
  // to be somewhere sensible for the routing to land. Reusing `openEditorWindow`
  // keeps the sizing, focus and create-or-raise behaviour identical to what a
  // user opening a project from the launcher gets.
  useEffect(() => {
    const unlistenPromise = listenToEvent<string>(WINDOW_EVENTS.openProject, (path) => {
      if (path) void openEditorWindow(getProjectName(path), path);
    }).catch((err) => {
      console.error(`Error listening for ${WINDOW_EVENTS.openProject}:`, err);
      return null;
    });

    return () => {
      unlistenPromise.then((unlisten) => unlisten?.());
    };
    // openEditorWindow is stable enough across renders via closure capture.
    // Deliberately not in the dependency array: the listener must not flap.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleNewProject = async () => {
    await openEditorWindow("Untitled Project");
  };

  const handleOpenProject = async () => {
    try {
      const projectPath = await open({
        filters: [
          {
            name: 'Morphable Project',
            extensions: ['mrp'],
          },
        ],
        title: 'Open Morphable Motion Project',
      });

      if (projectPath && typeof projectPath === 'string') {
        const projectName = projectPath.split(/[/\\]/).pop()?.split('.')[0] || projectPath;
        console.log(projectName, projectPath)

        await addRecentProject(projectPath, projectName);
        await openEditorWindow(projectName, projectPath);
      }
    } catch (error) {
      console.error('Error opening project:', error);
    }
  };

  const handleOpenRecent = async (project: Project) => {
    try {
      // Opens the project's folder to this session, and says whether the
      // project is still in it — rather than opening an editor onto a file
      // that is not there.
      //
      // A no takes the entry out of the list. The background verification pass
      // deliberately does not do this: it cannot tell a deleted project from an
      // unplugged drive, and pruning on that would empty the list of everything
      // on a volume that is coming back. This is the other case. The user
      // pointed at one entry, the host looked for that one file and did not
      // find it, and leaving the entry behind only offers the same dead click
      // again.
      if (!(await grantRecentProject(project.path))) {
        await removeRecentProject(project.path);
        await showDialogWindow(
          `"${project.name}" is no longer at ${project.path}, so it has been removed from your recent projects.`,
          'warning',
        );
        return;
      }

      await addRecentProject(project.path, project.name);
      await openEditorWindow(project.name, project.path);
      // Its own list; see the note in the delete handler above.
      await refreshRecentProjects();
    } catch (error) {
      console.error('Error opening recent project:', error);
    }
  };

  const handleCheckUpdate = async () => {
    try {
      setUpdateStatus('checking');
      setUpdateErrorMessage('');
      const update = await check();
      if (update) {
        setPendingUpdate(update);
        setVersionInfo({ version: update.version, body: update.body, date: update.date });
        setUpdateStatus('update-available');
      } else {
        setPendingUpdate(null);
        setUpdateStatus('up-to-date');
        setTimeout(() => {
          setUpdateStatus('idle');
        }, 3000);
      }
    } catch (error: any) {
      console.error('Failed to check for updates:', error);
      setUpdateErrorMessage(error?.toString() || 'Unknown error');
      setUpdateStatus('error');
    }
  };

  const handleInstallUpdate = async () => {
    setUpdateStatus('installing');
    setUpdateErrorMessage('');

    try {
      if (pendingUpdate) {
        await pendingUpdate.downloadAndInstall();
      }
    } catch (error) {
      console.error('Failed to install update:', error);
      setUpdateErrorMessage(error instanceof Error ? error.message : String(error));
      setUpdateStatus('error');
      return;
    }

    // Past this point the update is on disk. A relaunch that does not happen is
    // an inconvenience — the next start picks it up — so it must not be
    // reported as the update having failed.
    try {
      await relaunch();
    } catch (error) {
      console.error('Update installed, but the relaunch failed:', error);
      setUpdateStatus('restart-required');
    }
  };

  return (
    <div className={`flex h-screen flex-col bg-background text-foreground overflow-hidden ${appSettings.theme}`} onContextMenu={(e) => e.preventDefault()}>
      <LauncherMenuBar />

      <ResizablePanelGroup orientation="horizontal" className="h-full w-full">
        <ResizablePanel
          defaultSize={250}
          minSize={200}
          maxSize={400}
          id="left-sidebar"
        >
          <div className="flex h-full flex-col border-r border-border/40 bg-transparent p-3 pt-4">
            <div className="flex flex-col gap-1 mt-12 px-2">
              <div
                className={cn(
                  'flex items-center gap-3 rounded-lg px-3 py-2 transition-colors cursor-pointer text-sm font-medium',
                  activeTab === 'recent' ? 'bg-secondary text-secondary-foreground' : 'hover:bg-secondary/50 text-muted-foreground hover:text-foreground'
                )}
                onClick={() => setActiveTab("recent")}
              >
                <VectorSquare className='w-4 h-4' />
                <span>Projects</span>
              </div>
              <div
                className={cn(
                  'flex items-center gap-3 rounded-lg px-3 py-2 transition-colors cursor-pointer text-sm font-medium',
                  activeTab === 'settings' ? 'bg-secondary text-secondary-foreground' : 'hover:bg-secondary/50 text-muted-foreground hover:text-foreground'
                )}
                onClick={() => setActiveTab("settings")}
              >
                <Settings className='w-4 h-4' />
                <span>Settings</span>
              </div>
            </div>

          </div>
        </ResizablePanel>

        <ResizablePanel id="main" className="flex min-h-0 flex-col overflow-hidden bg-background">
          <div className='flex shrink-0 flex-col gap-4 px-8 pt-8 pb-4 border-b border-transparent'>
            <h2 className="text-[22px] font-semibold tracking-tight text-foreground">
              {activeTab === 'recent' ? 'Recent Projects' : 'Settings'}
            </h2>
            {activeTab === 'recent' && (
              <div className="flex items-center justify-between gap-4">
                <SearchInput
                  value={query}
                  onChange={setQuery}
                  placeholder="Search projects..."
                  aria-label="Filter projects"
                  className="w-64"
                  inputClassName="h-9"
                />
                <div className="flex shrink-0 items-center gap-2">
                  <Button onClick={handleOpenProject} size="sm" variant="secondary" className="h-9 px-4 gap-2 font-medium shadow-sm">
                    <FolderOpen className="w-4 h-4" />
                    Open Existing
                  </Button>
                  <Button onClick={handleNewProject} size="sm" className="h-9 px-4 gap-2 font-medium shadow-sm">
                    <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                    </svg>
                    New Project
                  </Button>
                </div>
              </div>
            )}
          </div>

          <div className="flex min-h-0 flex-1 flex-col px-4">
            <div className={activeTab !== "recent" ? "hidden" : "flex min-h-0 flex-1 flex-col pt-2"}>
              <RecentProjects
                projects={visibleProjects}
                onOpen={handleOpenRecent}
                onRemove={onRemoveRecentProject}
                onRemoveFromRecents={handleRemoveFromRecents}
                onRename={renameRecentProject}
                onDuplicate={duplicateRecentProject}
                isFiltered={search.length > 0}
                appSettings={appSettings}
              />
            </div>

            {/* The scrolling is the app's own scrollbar rather than the
                platform one, as everywhere else a panel scrolls. `hidden`
                still keeps the tab mounted, so its scroll position and the
                update check's state survive a trip to Projects and back. */}
            <ScrollArea
              className={activeTab !== "settings" ? "hidden" : "min-h-0 flex-1"}
              fitWidth
            >
              <div className="pt-4 pb-10 pl-4 pr-6 space-y-8">
                {/* Announced to every window rather than to the editor alone:
                    they all read the same settings file, and the ones that were
                    not told — the dialog above all, which outlives the change
                    that was made behind it — kept wearing the old theme. This
                    window hears it too, so it no longer refreshes itself by
                    hand. */}
                <SettingsPanel onSettingChange={() => {
                  void emit(WINDOW_EVENTS.refreshAppSettings);
                }} />

                <div className="space-y-4 max-w-3xl">
                  <div className="px-1">
                    <h3 className="text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">Software Updates</h3>
                    <p className="text-[13px] text-muted-foreground/70 mt-1">Keep your application up to date</p>
                  </div>
                
                  <div className="bg-card/50 text-card-foreground border border-border/40 rounded-xl overflow-hidden shadow-sm backdrop-blur-sm p-5 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-4">
                        <Button 
                          onClick={updateStatus === 'update-available' ? handleInstallUpdate : handleCheckUpdate}
                          disabled={
                            updateStatus === 'checking'
                            || updateStatus === 'installing'
                            || updateStatus === 'restart-required'
                            || updateStatus === 'up-to-date'
                          }
                          variant="secondary"
                          className="shadow-sm"
                        >
                          {updateStatus === 'checking' && (
                            <>
                              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              Checking...
                            </>
                          )}
                          {updateStatus === 'installing' && (
                            <>
                              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              Installing...
                            </>
                          )}
                          {updateStatus === 'update-available' && "Install & Restart"}
                          {updateStatus === 'restart-required' && "Restart to finish"}
                          {updateStatus === 'up-to-date' && "Up to date"}
                          {(updateStatus === 'idle' || updateStatus === 'error') && "Check for Updates"}
                        </Button>
                      
                        {updateStatus === 'update-available' && versionInfo && (
                          <span className="text-sm font-medium text-foreground">
                            Version {versionInfo.version} available
                          </span>
                        )}
                      </div>
                    
                      <div className="text-[13px] text-muted-foreground/60 font-medium">
                        v{APP_VERSION}
                      </div>
                    </div>
                  
                    {updateStatus === 'error' && (
                      <p className="text-[13px] text-destructive font-medium">{updateErrorMessage}</p>
                    )}

                    {updateStatus === 'restart-required' && (
                      <p className="text-[13px] text-muted-foreground font-medium">
                        The update is installed. Close and reopen Morphable to start using it.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </ScrollArea>
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  );
}