const fs = require('fs');
const path = require('path');

const licenseText = `/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
`;

const extensions = ['.js', '.jsx', '.ts', '.tsx', '.css', '.scss', '.rs'];
const ignoreDirs = ['node_modules', '.git', 'dist', 'build', 'target', 'public', '.vscode', '.agents', '.claude'];

function processDirectory(directory) {
  const files = fs.readdirSync(directory);
  for (const file of files) {
    const fullPath = path.join(directory, file);
    const stat = fs.statSync(fullPath);
    
    if (stat.isDirectory()) {
      if (!ignoreDirs.includes(file)) {
        processDirectory(fullPath);
      }
    } else {
      const ext = path.extname(fullPath);
      // Ignore config files in the root that are typically generated or not 'codebase' files if desired
      // But we can just apply it to all extensions matching
      if (extensions.includes(ext)) {
        let content = fs.readFileSync(fullPath, 'utf8');
        if (!content.includes('Morphable — Community Edition')) {
          fs.writeFileSync(fullPath, licenseText + content, 'utf8');
          console.log('Prepended to: ' + fullPath);
        }
      }
    }
  }
}

// Ensure we don't accidentally modify the script itself if it matched the extension
// The script is .js, so it will be picked up, but that's fine since it will just have the license on top.
// Or we can just ignore it.
const scriptName = path.basename(__filename);

processDirectory(__dirname);
