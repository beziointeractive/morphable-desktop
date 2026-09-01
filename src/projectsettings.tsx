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
import { ProjectSettings } from './pages/ProjectSettings';
import { installBrowserShortcutBlocker } from './lib/platform/blockBrowserShortcuts';
import './App.css';

installBrowserShortcutBlocker();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
      <ProjectSettings />
  </React.StrictMode>
);