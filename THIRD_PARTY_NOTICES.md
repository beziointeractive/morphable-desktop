# Third-party notices

Notices for the third-party components Morphable bundles and ships. The exact
version, download URL and checksums of every binary artefact named below are
recorded in `scripts/ffmpeg-provenance.json`, which is updated whenever the
bundled artefact changes.

## FFmpeg

Morphable bundles unmodified `ffmpeg` binaries and invokes them as separate
child processes, passing export parameters on the command line and reading
progress from their standard output; the application does not link against
FFmpeg's libraries in any form.

The application only ever asks FFmpeg to stream-copy the video track it has
already encoded and to mux it with a mixed audio track; it never asks FFmpeg
to re-encode video, and it never invokes FFmpeg's H.264 software encoder.
Video is encoded by the hardware encoders of the user's device through the
browser's WebCodecs API, and the FFmpeg step copies that stream into the
chosen container.

- **Windows and Linux**: static GPL builds from the BtbN/FFmpeg-Builds
  project (https://github.com/BtbN/FFmpeg-Builds). These builds are compiled
  with `--enable-gpl` and distributed under GPL-3.0-or-later.
- **macOS**: static builds by Martin Riedl
  (https://ffmpeg.martin-riedl.de). These builds include GPL components
  (x264, x265) and are distributed under GPL-2.0-or-later.

FFmpeg source code is licensed LGPL-2.1-or-later; because the bundled binaries
are compiled with GPL components, the binaries themselves are distributed
under the GPL as noted above. The complete corresponding source for each
shipped binary — the FFmpeg source for the exact version recorded in
`scripts/ffmpeg-provenance.json`, together with the build scripts that
produced it — is published by the respective upstream project and referenced
from the entries in that manifest. A copy of the GNU General Public License
is bundled with the application alongside this file.

## Fonts

The application bundles TikTok Sans, Montserrat, Inter and Roboto
(`public/fonts/`), distributed under their respective upstream licenses —
the SIL Open Font License 1.1 (TikTok Sans, Montserrat, Inter) and the
Apache License 2.0 (Roboto). The full license texts are published by each
font's upstream project.
