/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execSync, execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// A real digest is a 64-character hex SHA-256. Anything else — including the
// historical "pinned" placeholder, which used to mean "skip verification
// silently" — is an unpinned entry, and what an unpinned entry does is decided
// by the strictness policy below, never by the value it holds.
const SHA256_PATTERN = /^[0-9a-f]{64}$/;

function getSha256(filePath) {
  const buffer = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function hasRealDigest(targetSpec) {
  return !!targetSpec && typeof targetSpec.sha256 === 'string' && SHA256_PATTERN.test(targetSpec.sha256);
}

function loadProvenanceManifest() {
  const manifestPath = path.resolve(__dirname, 'ffmpeg-provenance.json');
  if (fs.existsSync(manifestPath)) {
    try {
      return JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    } catch {
      return null;
    }
  }
  return null;
}

function hasFlag(name) {
  return process.argv.slice(2).includes(name);
}

function getExplicitTarget() {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--target' || args[i] === '-t') {
      return args[i + 1] || null;
    }
    if (args[i].startsWith('--target=')) {
      return args[i].split('=')[1] || null;
    }
  }
  return process.env.TARGET_TRIPLE || process.env.TAURI_ENV_TARGET_TRIPLE || null;
}

function isVerifyOnly() {
  return hasFlag('--verify');
}

// The digest-collection workflow bootstraps the manifest itself: it runs on
// each architecture precisely to PRODUCE the digest that entry is missing, so
// it cannot be required to already have one.
function isAllowUnpinned() {
  return hasFlag('--allow-unpinned') || process.env.FFMPEG_ALLOW_UNPINNED === '1';
}

// GitHub Actions sets CI=true. Release builds run there, and a release build
// is exactly the thing that must never ship an unverified sidecar — so CI is
// where an unpinned entry stops the build instead of warning.
function runningInCI() {
  return process.env.CI === 'true' || process.env.CI === '1';
}

function getTargetTriple() {
  const explicit = getExplicitTarget();
  if (explicit) {
    return explicit.trim();
  }

  try {
    const output = execSync('rustc -vV', { encoding: 'utf-8' });
    const match = output.match(/host:\s*(.+)/);
    if (match && match[1]) {
      return match[1].trim();
    }
  } catch (err) {
    console.error('Failed to get rustc target. Is rustc in PATH?');
  }

  // Fallback heuristic based on Node's os and process modules
  const arch = process.arch === 'x64' ? 'x86_64' : process.arch === 'arm64' ? 'aarch64' : process.arch;
  const platform = process.platform;

  if (platform === 'win32') return `${arch}-pc-windows-msvc`;
  if (platform === 'darwin') return `${arch}-apple-darwin`;
  if (platform === 'linux') return `${arch}-unknown-linux-gnu`;

  throw new Error(`Unsupported platform: ${platform}`);
}

function verifySidecar(binDir, sidecarName, targetTriple, manifest) {
  const filePath = path.join(binDir, sidecarName);
  if (!fs.existsSync(filePath)) {
    return { name: sidecarName, ok: false, error: 'File missing' };
  }

  const hash = getSha256(filePath);
  const targetSpec = manifest?.targets?.[targetTriple];

  if (!hasRealDigest(targetSpec)) {
    return {
      name: sidecarName,
      ok: false,
      error: `No pinned SHA-256 in the manifest for ${targetTriple} — the sidecar cannot be verified`,
    };
  }

  if (targetSpec.sha256 !== hash) {
    return {
      name: sidecarName,
      ok: false,
      error: `Hash mismatch (expected ${targetSpec.sha256}, got ${hash})`,
    };
  }

  return { name: sidecarName, ok: true, hash };
}

function findFile(rootDir, name) {
  const stack = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.name === name) {
        return full;
      }
    }
  }
  return null;
}

// Every release target's sidecar comes from a pinned GPL archive named by its
// manifest entry: BtbN/FFmpeg-Builds static GPL builds for Windows and Linux,
// Martin Riedl's signed static GPL builds for macOS. Both publishers are
// GPL-licensed (BtbN builds with --enable-gpl --enable-version3), which is
// what keeps the shipped sidecar license-clean for commercial distribution.
// Archives are pinned to immutable dated releases — never a moving "latest"
// URL — so a digest, once committed, stays valid until deliberately bumped.

function extractArchive(archivePath, extractDir) {
  // Both tar branches below hand it an absolute path, and on Windows that
  // path carries a drive letter — "C:\...". bsdtar treats `-f`'s argument as
  // possibly a remote-archive spec (`[user@]host:file`), and a single letter
  // before a colon matches that pattern, so without `--force-local` it tries
  // to open a remote connection to a host named "C" instead of reading the
  // local file. The same colon confuses it a second time on `-C`'s argument
  // even with `--force-local` set — that flag only disables the inference for
  // `-f` — so the extraction directory is passed as `cwd` instead of `-C`,
  // sidestepping the parser entirely rather than fighting it twice.
  //
  // Windows only, though. macOS ships a bsdtar that rejects `--force-local`
  // outright, and a POSIX temp path (/tmp/..., /var/folders/...) never
  // contains a colon, so there is nothing there for the flag to disarm.
  const tarArgs = process.platform === 'win32' ? ['--force-local', '-xf'] : ['-xf'];
  const lower = archivePath.toLowerCase();
  if (lower.endsWith('.tar.xz') || lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) {
    execFileSync('tar', [...tarArgs, archivePath], { cwd: extractDir, stdio: 'inherit' });
    return;
  }
  if (lower.endsWith('.zip')) {
    if (process.platform === 'win32') {
      execSync(
        `powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -LiteralPath '${archivePath}' -DestinationPath '${extractDir}' -Force"`,
        { stdio: 'inherit' }
      );
    } else if (process.platform === 'darwin') {
      // macOS tar is bsdtar, which extracts zip archives natively.
      execFileSync('tar', [...tarArgs, archivePath], { cwd: extractDir, stdio: 'inherit' });
    } else {
      execFileSync('unzip', ['-o', archivePath, '-d', extractDir], { stdio: 'inherit' });
    }
    return;
  }
  throw new Error(
    `Unsupported archive format: ${path.basename(archivePath)}. ` +
    `The manifest fetchUrl must point at a .zip or a .tar.gz/.tar.xz.`
  );
}

async function fetchFromManifest(targetSpec, destPath, targetTriple) {
  const url = targetSpec?.fetchUrl;
  if (!url) {
    throw new Error(
      `The manifest entry for this target declares no fetchUrl, so there is no archive to fetch from.`
    );
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffmpeg-fetch-'));
  const archiveName = url.split('/').pop().split('?')[0] || 'ffmpeg-archive';
  const archivePath = path.join(workDir, archiveName);
  const extractDir = path.join(workDir, 'extracted');

  try {
    console.log(`Fetching FFmpeg sidecar from ${url}`);
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Fetching the sidecar failed: HTTP ${response.status} for ${url}`);
    }
    fs.writeFileSync(archivePath, Buffer.from(await response.arrayBuffer()));

    // Gate 1: the archive must match the digest the upstream builder published
    // for it — checked before a single byte is extracted.
    if (typeof targetSpec.archiveSha256 === 'string' && SHA256_PATTERN.test(targetSpec.archiveSha256)) {
      const archiveHash = getSha256(archivePath);
      if (archiveHash !== targetSpec.archiveSha256) {
        throw new Error(
          `Fetched archive checksum verification failed for ${targetTriple}!\n` +
          `Expected: ${targetSpec.archiveSha256}\n` +
          `Actual:   ${archiveHash}`
        );
      }
      console.log(`Archive checksum verified (SHA-256: ${archiveHash})`);
    } else {
      console.warn(
        'WARNING: the manifest entry records no archiveSha256 — the archive itself is ' +
        'unverified; only the extracted binary will be checked.'
      );
    }

    fs.mkdirSync(extractDir, { recursive: true });
    extractArchive(archivePath, extractDir);

    // The binary's name follows the TARGET, not the host: a CI machine on one
    // OS routinely installs sidecars for another.
    const binaryName = targetTriple.includes('windows') ? 'ffmpeg.exe' : 'ffmpeg';
    const binary = findFile(extractDir, binaryName);
    if (!binary) {
      throw new Error(`The fetched archive contained no ${binaryName}: ${url}`);
    }
    fs.copyFileSync(binary, destPath);
  } finally {
    // Cleaned up after the awaited work, not when the promise is created.
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function setup() {
  const manifest = loadProvenanceManifest();
  const binDir = path.resolve(__dirname, '../src-tauri/bin');

  if (isVerifyOnly()) {
    console.log('Auditing FFmpeg sidecars in', binDir);
    if (!fs.existsSync(binDir)) {
      console.error('No sidecar directory found.');
      process.exitCode = 1;
      return;
    }
    const files = fs.readdirSync(binDir).filter(f => f.startsWith('ffmpeg-') && !f.endsWith('.json'));
    if (files.length === 0) {
      console.error('No sidecars found to audit.');
      process.exitCode = 1;
      return;
    }
    let failed = false;
    for (const file of files) {
      const match = file.match(/^ffmpeg-([a-zA-Z0-9_\-]+?)(\.exe)?$/);
      const triple = match ? match[1] : 'unknown';
      const res = verifySidecar(binDir, file, triple, manifest);
      if (res.ok) {
        console.log(`[PASS] ${file} (SHA256: ${res.hash})`);
      } else {
        failed = true;
        console.error(`[FAIL] ${file}: ${res.error}`);
      }
    }
    // A digest drift must fail the gate that ran this audit, not just print.
    if (failed) {
      process.exitCode = 1;
    }
    return;
  }

  console.log('Setting up FFmpeg sidecar...');

  const targetTriple = getTargetTriple();
  console.log(`Detected target triple: ${targetTriple}`);

  if (!fs.existsSync(binDir)) {
    fs.mkdirSync(binDir, { recursive: true });
  }

  const isWindows = targetTriple.includes('windows') || (process.platform === 'win32' && !targetTriple.includes('apple') && !targetTriple.includes('linux'));
  const ext = isWindows ? '.exe' : '';
  const sidecarName = `ffmpeg-${targetTriple}${ext}`;
  const destPath = path.join(binDir, sidecarName);

  const targetSpec = manifest?.targets?.[targetTriple];
  let source;

  if (!targetSpec?.fetchUrl) {
    throw new Error(
      `The manifest declares no fetchUrl for ${targetTriple} — every target must ` +
      `name the exact archive its sidecar comes from.`
    );
  }

  // The manifest is the only source: fetching the pinned archive rather than
  // trusting whatever a local package happens to have resolved keeps the host
  // from quietly supplying the wrong architecture's binary (npm_config_arch).
  await fetchFromManifest(targetSpec, destPath, targetTriple);
  source = targetSpec.upstream || targetSpec.fetchUrl;

  if (!isWindows) {
    fs.chmodSync(destPath, '755');
  }

  // Calculate and verify SHA256 checksum. `verified` records whether a real
  // comparison ran and passed — an unpinned entry installs with the flag set
  // to false, so the provenance record describes what actually happened.
  const actualHash = getSha256(destPath);
  let verified = false;

  if (!hasRealDigest(targetSpec)) {
    const message =
      `No pinned SHA-256 in scripts/ffmpeg-provenance.json for ${targetTriple}. ` +
      `The sidecar is installed but UNVERIFIED.`;
    if (runningInCI() && !isAllowUnpinned()) {
      throw new Error(
        `${message}\n` +
        `CI builds refuse an unverified sidecar. Run the ffmpeg-digests workflow for this ` +
        `architecture, commit the digest it prints into scripts/ffmpeg-provenance.json, ` +
        `or pass --allow-unpinned to bootstrap the manifest.`
      );
    }
    console.warn(`WARNING: ${message}`);
  } else if (targetSpec.sha256 !== actualHash) {
    fs.unlinkSync(destPath);
    throw new Error(
      `FFmpeg binary checksum verification failed for ${targetTriple}!\n` +
      `Expected: ${targetSpec.sha256}\n` +
      `Actual:   ${actualHash}`
    );
  } else {
    verified = true;
  }

  const provenanceRecord = {
    target: targetTriple,
    filename: sidecarName,
    sha256: actualHash,
    version: manifest?.version || '9.0.1',
    source,
    installedAt: new Date().toISOString(),
    verified,
  };
  fs.writeFileSync(
    path.join(binDir, `ffmpeg-${targetTriple}.provenance.json`),
    JSON.stringify(provenanceRecord, null, 2)
  );

  console.log(
    `FFmpeg sidecar setup complete for ${targetTriple}! SHA-256: ${actualHash}` +
    (verified ? ' (verified against the manifest)' : ' (UNVERIFIED — no pinned digest)')
  );
}

setup().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
