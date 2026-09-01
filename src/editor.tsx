/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import React from 'react';
import ReactDOM from 'react-dom/client';
import { Editor } from './pages/Editor';
import { ErrorBoundary } from './components/ErrorBoundary';
import { restrictDragToPrimaryButton } from './lib/interaction/konvaHelpers';
import { installBrowserShortcutBlocker } from './lib/platform/blockBrowserShortcuts';
import './App.css';

installBrowserShortcutBlocker();

// Before anything mounts, because Konva reads this inside its own mousedown
// listener and the editor's pan gesture is a middle-drag.
restrictDragToPrimaryButton();

ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <ErrorBoundary showDetails={import.meta.env.DEV}>
            <Editor />
        </ErrorBoundary>
    </React.StrictMode>
);