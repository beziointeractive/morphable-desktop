/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from 'path';
import fs from 'fs';

/** The port the dev server binds, and the origin of its HMR websocket. */
const DEV_PORT = 1420;

/**
 * The development Content Security Policy, derived from the production one.
 *
 * The development build had **no** Content Security Policy at all.
 *
 * The one in `tauri.conf.json` is injected by the host's own asset handler,
 * and that handler only serves `tauri://`. With `devUrl` set to this server the
 * document and every subresource come from Vite instead, so the handler never
 * runs — and `security.devCsp` does not help either, because it is read by the
 * same code path. The policy was present exactly where the developer never
 * looks.
 *
 * That matters because the CSP is what backstops the SVG sanitizer: an
 * imported `<image>` pointing at a remote host, or at a local `file://`
 * picture, is refused by `img-src` in a packaged build and fetched in dev.
 * Same input, same code, two different outcomes.
 *
 * Read from `tauri.conf.json` rather than restated. The two were separate
 * hand-written copies until they drifted: this one was written for Tauri v1
 * and survived the v2 migration unchanged, which broke both things v2 moved.
 * `convertFileSrc` yields `http://asset.localhost/...` on Windows now rather
 * than `https://` — the scheme follows `useHttpsScheme`, which defaults off —
 * so a policy naming only the `https` form refused every image, video and
 * audio file; on the canvas that is indistinguishable from the file being
 * gone, so the missing-asset dialog reported the whole project. And IPC is a
 * `fetch` to `http://ipc.localhost` rather than a `postMessage`, so a
 * `connect-src` without it blocks every command — Tauri falls back to
 * `postMessage`, which is why that surfaced as console noise rather than as a
 * failure. Both were invisible in a packaged build, where the production
 * policy applies and was correct.
 *
 * Deriving means production is the only place either has to be fixed, and
 * `contentSecurityPolicy.test.ts` holds the sources this depends on. Two
 * relaxations are applied on top, both forced by the dev server: `script-src`
 * takes `'unsafe-inline'` because the React plugin injects an inline module
 * preamble and Fast Refresh dies without it, and `connect-src` names the HMR
 * websocket, which is a different scheme from `'self'` and so is not covered
 * by it.
 */
function developmentCsp(port: number): string {
  const configPath = path.resolve(__dirname, 'src-tauri/tauri.conf.json');
  const production: string = JSON.parse(fs.readFileSync(configPath, 'utf-8')).app.security.csp;

  const directives = new Map<string, string[]>(
    production
      .split(';')
      .map(directive => directive.trim())
      .filter(Boolean)
      .map(directive => {
        const [name, ...sources] = directive.split(/\s+/);
        return [name, sources] as [string, string[]];
      }),
  );

  // Appended rather than assigned, so a directive production has already
  // widened keeps everything it had, and a source it already carries is not
  // repeated. The dev policy may only ever be looser than production — were it
  // tighter, dev would refuse what a packaged build allows and the difference
  // would be found by a user rather than by a developer.
  const allow = (name: string, ...sources: string[]) => {
    const present = directives.get(name) ?? [];
    directives.set(name, [...present, ...sources.filter(source => !present.includes(source))]);
  };

  allow('script-src', "'unsafe-inline'");
  allow('connect-src', `ws://localhost:${port}`);

  return [...directives]
    .map(([name, sources]) => [name, ...sources].join(' '))
    .join('; ');
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const isProduction = mode === 'production';

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        '@/components': path.resolve(__dirname, './src/components'),
        '@/engine': path.resolve(__dirname, './src/engine'),
        '@/hooks': path.resolve(__dirname, './src/hooks'),
        '@/lib': path.resolve(__dirname, './src/lib'),
        '@/types': path.resolve(__dirname, './src/types'),
        '@/stores': path.resolve(__dirname, './src/stores'),
      },
    },

    // Workers are emitted as ES modules rather than the default IIFE.
    //
    // The container muxer imports mp4-muxer and webm-muxer, which Rollup splits
    // into a shared chunk; an IIFE bundle cannot express that, so the build
    // failed at the muxer worker with "UMD and IIFE output formats are not
    // supported for code-splitting builds". Module workers carry the split
    // fine, and every webview Tauri targets has supported them for years.
    worker: {
      format: 'es',
    },

    build: {
      minify: 'esbuild',
      rollupOptions: {
        input: {
          launcher: path.resolve(__dirname, 'index.html'),
          editor: path.resolve(__dirname, 'editor.html'),
          export: path.resolve(__dirname, 'export.html'),
          dialog: path.resolve(__dirname, 'dialog.html'),
          projectsettings: path.resolve(__dirname, 'projectsettings.html'),
        },
      },
    },

    esbuild: {
      // Diagnostics go; error reporting stays. `drop: ['console']` took every
      // console call with it, and 126 `console.error` sites are the only
      // handling on their path — a failed asset load, a rejected IPC call, a
      // decoder that refused a file. In a packaged build those failures became
      // silent, which is the opposite of what dropping logs is meant to buy.
      //
      // `pure` rather than `drop`: it marks the call side-effect free, so the
      // minifier removes it wherever its result is unused, which for a bare
      // statement is everywhere.
      pure: isProduction ? ['console.log', 'console.debug', 'console.trace'] : [],
      drop: isProduction ? ['debugger'] : [],
    },

    // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
    clearScreen: false,
    server: {
      port: DEV_PORT,
      strictPort: true,
      headers: {
        'Content-Security-Policy': developmentCsp(DEV_PORT),
      },
      watch: {
        ignored: ["**/src-tauri/**"],
      },
    },
    envPrefix: ['VITE_', 'TAURI_'],
  };
});
