/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

// The native layer's unit tests, in one place. They exercise the pure, private
// core of every module — the parts a compromised webview must not be able to
// talk past — so they compile inside this crate rather than as a separate
// `tests/` integration crate, which cannot see any of it.

use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use crate::association::{
    effective_handler, holds_association, may_claim_extension_default, unregister_requested,
};
use crate::durable::{partial_path, read_stored_document, write_atomically};
use crate::easing::{
    cache_key_from_stem, easing_cache_owner, easing_paths, listing_error,
    purge_easing_cache_owner, purge_verdict, should_purge_render, validate_easing_key,
    PurgeOutcome, MAX_EASING_KEY_LEN,
};
use crate::export::{ffmpeg_mux_args, parse_progress_microseconds, write_export_bytes};
use crate::media::{
    fill_probe, identify_header_signature, identify_signature, SIGNATURE_PROBE_BYTES,
};
use crate::paths::{
    paths_collide, plain_windows_path, reject_unusable_name, resolve_read_path, resolve_write_path,
    windows_safe_file_name,
};
use crate::peaks::{is_peaks_cache_key, peaks_cache_path, PEAKS_CACHE_KEY_MAX_LEN};
use crate::projects::project_path_from_args;
use crate::scope::{
    has_project_extension, is_grantable_project, names_a_project, project_directory,
};
use crate::windowing::validate_window_label;
use crate::{
    EASING_CACHE_KEY_SEPARATOR, WINDOW_EDITORMINHEIGHT, WINDOW_EDITORMINWIDTH, WINDOW_EDITORHEIGHT,
    WINDOW_EDITORWIDTH,
};

/// A Content Security Policy split into its directives.
///
/// Here so the policy can be asserted rather than admired. A directive spelled
/// wrongly, or named twice, is *silently ignored* by every browser engine —
/// there is no error and no log line, so the only way to know a policy still
/// says what it was written to say is to read it back and check.
fn parse_csp(policy: &str) -> Vec<(String, Vec<String>)> {
    policy
        .split(';')
        .filter_map(|clause| {
            let mut parts = clause.split_whitespace();
            let name = parts.next()?;
            Some((name.to_string(), parts.map(|s| s.to_string()).collect()))
        })
        .collect()
}

/// Whether a string is a bundle identifier the platforms will accept.
///
/// Reverse domain name notation, per Tauri's own configuration contract:
/// alphanumerics, hyphens and periods, at least one period, and no empty
/// segment. There is a test asserting the shipped value passes, which is the
/// test that would have caught the bundle-identifier rename before it reached
/// a machine.
fn is_valid_bundle_identifier(value: &str) -> bool {
    if value.is_empty() || !value.contains('.') {
        return false;
    }
    if !value
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
    {
        return false;
    }
    value.split('.').all(|segment| !segment.is_empty())
}

/// A directory of this test's own, emptied first so a previous run cannot
/// decide the answer.
fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(name);
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("temp dir");
    dir
}

#[test]
fn a_bare_name_from_a_save_dialog_still_names_a_project() {
    // Not every platform appends the filter's extension, so this is what a
    // user who typed a name is handed back — and the only path the dialog
    // granted, so the only one the grant can be asked about.
    assert!(names_a_project(Path::new("/tmp/My Project")));
    assert!(names_a_project(Path::new("/tmp/My Project.mrp")));
}

#[test]
fn a_file_of_another_kind_does_not_name_a_project() {
    // Otherwise the grant would widen to the folder of every image the user
    // has ever imported, each of which the dialog has already allowed.
    assert!(!names_a_project(Path::new("/tmp/photo.png")));
    assert!(!names_a_project(Path::new("/tmp/clip.mp4")));
}

#[test]
fn a_bare_root_names_no_project() {
    assert!(!names_a_project(Path::new("/")));
}

#[test]
fn a_partial_copy_sits_beside_its_target_without_taking_a_real_name() {
    // Appended, not substituted: `movie.part` could be a file the user
    // keeps, and replacing the extension would let one write destroy it.
    assert_eq!(
        partial_path(Path::new("/tmp/movie.mp4")),
        PathBuf::from("/tmp/movie.mp4.part")
    );
    assert_eq!(
        partial_path(Path::new("/tmp/recents")),
        PathBuf::from("/tmp/recents.part")
    );
}

#[test]
fn a_whole_write_lands_the_entire_export() {
    // The export crosses in one raw-body call now; there are no chunks to
    // assemble, and the file is whole the moment the call returns.
    let dir = scratch("morphable_export_write_test");
    let target = dir.join("export.mp4");

    let written = write_export_bytes(&target, b"first-second-third").expect("write");

    assert_eq!(fs::read(&target).expect("read"), b"first-second-third");
    assert!(
        !partial_path(&target).exists(),
        "the temporary must be renamed away"
    );
    assert_eq!(written, plain_windows_path(&target.to_string_lossy()));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn an_abandoned_export_shows_nothing_under_its_real_name() {
    // The reason the export writes into the same `.part` file the atomic
    // write uses: a crash mid-write leaves the partial, and the destination
    // must not look finished until a whole write has succeeded.
    let dir = scratch("morphable_export_partial_test");
    let target = dir.join("export.mp4");

    fs::write(partial_path(&target), b"half").expect("seed partial");

    assert!(!target.exists(), "the destination must not exist yet");
    assert!(partial_path(&target).exists(), "the partial must be there");

    write_export_bytes(&target, b"half-done").expect("write");

    assert!(target.exists());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_retried_write_does_not_append_to_the_abandoned_one() {
    // The open truncates, so an export that failed part way through and
    // was started again does not produce a file with both attempts in it.
    let dir = scratch("morphable_export_retry_test");
    let target = dir.join("export.mp4");

    fs::write(partial_path(&target), b"abandoned").expect("seed partial");
    write_export_bytes(&target, b"restarted").expect("write");

    assert_eq!(fs::read(&target).expect("read"), b"restarted");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_peaks_cache_key_must_be_a_digest() {
    // The key becomes a filename in the application's own config directory.
    // Anything that is not the hex digest the frontend is handed — a path,
    // a traversal, an empty string — is refused rather than joined.
    assert!(is_peaks_cache_key("abcdef01"));
    assert!(is_peaks_cache_key("ABCDEF0123456789"));
    assert!(is_peaks_cache_key(&"a".repeat(PEAKS_CACHE_KEY_MAX_LEN)));

    assert!(!is_peaks_cache_key(""));
    assert!(!is_peaks_cache_key("short"));
    assert!(!is_peaks_cache_key("../../etc/passwd"));
    assert!(!is_peaks_cache_key("abcd ef01"));
    assert!(!is_peaks_cache_key(&"a".repeat(PEAKS_CACHE_KEY_MAX_LEN + 1)));
}

#[test]
fn a_peaks_cache_path_stays_inside_its_directory() {
    let dir = Path::new("/tmp/peaks");

    assert_eq!(
        peaks_cache_path(dir, "abcdef0123456789").expect("path"),
        PathBuf::from("/tmp/peaks/abcdef0123456789.bin")
    );

    assert!(peaks_cache_path(dir, "../../settings.json").is_err());
    assert!(peaks_cache_path(dir, "").is_err());
}

#[test]
fn an_atomic_write_leaves_no_temporary_behind() {
    let dir = scratch("morphable_atomic_write_test");
    let target = dir.join("settings.json");

    write_atomically(&target, b"{\"theme\":\"dark\"}").expect("write");

    assert_eq!(
        fs::read_to_string(&target).expect("read"),
        "{\"theme\":\"dark\"}"
    );
    assert!(
        !partial_path(&target).exists(),
        "the temporary must be renamed away"
    );

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn an_atomic_write_replaces_what_was_there() {
    // Windows refuses a plain rename onto an existing file; `fs::rename`
    // asks for the replacing form, and this is what says so.
    let dir = scratch("morphable_atomic_replace_test");
    let target = dir.join("recents.json");
    fs::write(&target, b"[1]").expect("seed");

    write_atomically(&target, b"[2]").expect("write");

    assert_eq!(fs::read_to_string(&target).expect("read"), "[2]");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_stored_document_past_the_ceiling_is_refused() {
    let dir = scratch("morphable_stored_ceiling_test");
    let target = dir.join("settings.json");
    fs::write(&target, vec![b'x'; 16 * 1024 * 1024 + 1]).expect("seed");

    assert!(read_stored_document(&target).is_err());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_stored_document_within_the_ceiling_is_read() {
    let dir = scratch("morphable_stored_read_test");
    let target = dir.join("settings.json");
    fs::write(&target, b"{}").expect("seed");

    assert_eq!(read_stored_document(&target).expect("read"), "{}");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_project_opens_the_folder_it_sits_in() {
    let project = PathBuf::from("projects").join("demo.mrp");
    assert_eq!(project_directory(&project), Some(PathBuf::from("projects")));
}

#[test]
fn a_bare_file_name_opens_nothing() {
    // `parent` answers `Some("")` here, and an empty pattern would match
    // every relative path the process could form.
    assert_eq!(project_directory(Path::new("demo.mrp")), None);
}

#[test]
fn a_filesystem_root_opens_nothing() {
    assert_eq!(project_directory(Path::new("/")), None);
}

#[test]
fn recognises_the_uninstaller_asking_to_release_the_association() {
    let args = vec![
        OsString::from("morphable.exe"),
        OsString::from("--unregister-file-association"),
    ];
    assert!(unregister_requested(&args));
}

#[test]
fn ignores_the_flag_in_the_program_name_slot() {
    // argv[0] is whatever the launcher was invoked as, never a request.
    let args = vec![OsString::from("--unregister-file-association")];
    assert!(!unregister_requested(&args));
}

#[test]
fn an_ordinary_document_launch_is_not_a_request_to_unregister() {
    let args = vec![
        OsString::from("morphable.exe"),
        OsString::from("C:/projects/demo.mrp"),
    ];
    assert!(!unregister_requested(&args));
}

/// Stands in for `PROG_ID`, which `build.rs` emits only for Windows.
///
/// The helpers below are pure and compile everywhere, and the native test
/// job runs on Linux — so naming the real constant here would red-light a
/// suite that is otherwise about security boundaries.
const TEST_PROG_ID: &str = "Morphable.Project.1";

#[test]
fn user_choice_outranks_the_extension_default() {
    // What the shell actually does since Windows 8, and the reason this app
    // must never claim to be the default just because it wrote the legacy
    // fallback value.
    assert_eq!(
        effective_handler(Some("Other.App"), Some(TEST_PROG_ID)),
        Some("Other.App")
    );
    assert_eq!(
        effective_handler(None, Some(TEST_PROG_ID)),
        Some(TEST_PROG_ID)
    );
    assert_eq!(effective_handler(None, None), None);
}

#[test]
fn compares_prog_ids_the_way_the_registry_does() {
    // Key names, so case is not significant. Comparing them exactly would
    // report "not default" for a registration this app wrote itself.
    assert!(holds_association(
        Some(&TEST_PROG_ID.to_lowercase()),
        TEST_PROG_ID
    ));
    assert!(holds_association(
        Some(&TEST_PROG_ID.to_uppercase()),
        TEST_PROG_ID
    ));
    assert!(!holds_association(Some("Other.App"), TEST_PROG_ID));
    assert!(!holds_association(None, TEST_PROG_ID));
}

#[test]
fn claims_the_extension_default_only_when_nobody_holds_it() {
    assert!(may_claim_extension_default(None));
    assert!(may_claim_extension_default(Some("")));
    assert!(may_claim_extension_default(Some("   ")));
}

#[test]
fn leaves_the_extension_default_alone_when_another_handler_owns_it() {
    // The whole of what keeps registration from trampling another
    // application: the fallback belongs to whoever claimed it first, and
    // since Windows 8 taking it wins nothing anyway because UserChoice
    // decides first.
    assert!(!may_claim_extension_default(Some("OtherApp.Project.1")));
    assert!(!may_claim_extension_default(Some(TEST_PROG_ID)));
}

#[cfg(target_os = "windows")]
#[test]
fn reclaims_the_extension_default_from_this_project_s_own_installer() {
    // The installer registers a class of its own and cannot give it a
    // document icon, so a project file draws as a copy of the application
    // until the running program corrects the mapping. Treating the installer
    // as a third party is what stopped that correction from happening, and
    // the icon in the file manager was the only visible symptom.
    assert!(may_claim_extension_default(Some(
        crate::association::INSTALLER_PROG_ID
    )));
    assert!(may_claim_extension_default(Some(
        "  Morphable Project  "
    )));
}

#[test]
fn strips_the_extended_prefix_from_a_drive_letter_path() {
    assert_eq!(
        plain_windows_path(r"\\?\C:\Users\dave\out.mp4"),
        r"C:\Users\dave\out.mp4"
    );
}

#[test]
fn turns_an_extended_unc_path_back_into_a_share_path() {
    // Stripping only the drive-letter prefix left `UNC\server\share`, which
    // is relative — FFmpeg resolved it against its own working directory
    // and failed to open it, so every export to a network share died with
    // an error that pointed at nothing.
    assert_eq!(
        plain_windows_path(r"\\?\UNC\server\share\out.mp4"),
        r"\\server\share\out.mp4"
    );
}

#[test]
fn leaves_a_path_that_carries_no_extended_prefix_alone() {
    assert_eq!(
        plain_windows_path("/home/dave/out.mp4"),
        "/home/dave/out.mp4"
    );
    assert_eq!(plain_windows_path(r"C:\out.mp4"), r"C:\out.mp4");
}

#[test]
fn accepts_known_window_labels() {
    assert!(validate_window_label("editor").is_ok());
    assert!(validate_window_label("export").is_ok());
}

#[test]
fn rejects_unknown_window_labels() {
    assert!(validate_window_label("").is_err());
    assert!(validate_window_label("../../etc").is_err());
    assert!(validate_window_label("attacker").is_err());
}

#[test]
fn muxes_mp4_with_audio_by_copying_the_video_stream() {
    let args = ffmpeg_mux_args(
        "mp4",
        Path::new("/tmp/video.mp4"),
        Some(Path::new("/tmp/audio.wav")),
        Path::new("/tmp/out.mp4"),
        &partial_path(Path::new("/tmp/out.mp4")),
    )
    .unwrap();

    assert_eq!(
        args,
        vec![
            "-y",
            "-nostats",
            "-progress",
            "pipe:1",
            "-i",
            "/tmp/video.mp4",
            "-i",
            "/tmp/audio.wav",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-shortest",
            "-movflags",
            "+faststart",
            "-f",
            "mp4",
            "/tmp/out.mp4.part",
        ]
    );
    // The destination itself never appears in the argument list. `-y` made
    // FFmpeg truncate whatever was there at output-open, before a packet
    // was written, so a cancelled or failed export destroyed the file the
    // user had chosen to overwrite — and then said no file was written.
    assert!(!args.contains(&"/tmp/out.mp4".to_string()));
}

#[test]
fn muxes_webm_with_opus_and_no_mp4_flags() {
    let args = ffmpeg_mux_args(
        "webm",
        Path::new("/tmp/video.webm"),
        Some(Path::new("/tmp/audio.wav")),
        Path::new("/tmp/out.webm"),
        &partial_path(Path::new("/tmp/out.webm")),
    )
    .unwrap();

    assert!(args.contains(&"libopus".to_string()));
    assert!(!args.contains(&"-movflags".to_string()));
    // The WebCodecs pass already produced VP9, so nothing is re-encoded.
    assert!(args.contains(&"copy".to_string()));
}

#[test]
fn remuxes_to_mov_without_an_audio_stream() {
    let args = ffmpeg_mux_args(
        "mov",
        Path::new("/tmp/video.mp4"),
        None,
        Path::new("/tmp/out.mov"),
        &partial_path(Path::new("/tmp/out.mov")),
    )
    .unwrap();

    assert_eq!(
        args,
        vec![
            "-y",
            "-nostats",
            "-progress",
            "pipe:1",
            "-i",
            "/tmp/video.mp4",
            "-c:v",
            "copy",
            "-movflags",
            "+faststart",
            "-f",
            "mov",
            "/tmp/out.mov.part",
        ]
    );
}

#[test]
fn an_export_that_reads_and_writes_one_file_is_refused() {
    assert!(paths_collide(
        Path::new(r"C:\w\a.mp4"),
        Path::new(r"C:\w\a.mp4")
    ));
    assert!(!paths_collide(
        Path::new("/tmp/v.mp4"),
        Path::new("/tmp/out.mp4")
    ));
    // Same name, different folder.
    assert!(!paths_collide(
        Path::new("/tmp/a/v.mp4"),
        Path::new("/tmp/b/v.mp4")
    ));
    // A prefix is not a match.
    assert!(!paths_collide(Path::new("/tmp/a"), Path::new("/tmp/a/b")));
}

#[test]
#[cfg(any(windows, target_os = "macos"))]
fn a_destination_spelled_differently_is_still_the_same_file() {
    // The two sides are built by different rules: a read path is
    // canonicalised whole, so the host returns the true on-disk casing,
    // while a write path keeps the caller's spelling. FFmpeg compares the
    // two as strings, so it saw two files, opened one for writing,
    // truncated it, read back what it had destroyed — and exited 0.
    //
    // macOS as well as Windows: APFS folds case by default, so the same
    // truncation was reachable there while this compared exactly.
    assert!(paths_collide(
        Path::new(r"C:\work\casetest.mp4"),
        Path::new(r"C:\WORK\CaseTest.MP4")
    ));
    assert!(paths_collide(
        Path::new("/Users/x/work/casetest.mp4"),
        Path::new("/Users/x/WORK/CaseTest.MP4")
    ));
}

#[test]
#[cfg(all(not(windows), not(target_os = "macos")))]
fn two_spellings_are_two_files_where_the_filesystem_says_so() {
    // ext4, btrfs and xfs are case-sensitive, and folding here would refuse
    // an export to a destination that is genuinely not the input.
    assert!(!paths_collide(
        Path::new("/home/x/work/casetest.mp4"),
        Path::new("/home/x/WORK/CaseTest.MP4")
    ));
}

#[test]
fn the_staging_file_is_not_mistaken_for_an_input() {
    // A `.part` sibling of an input is a different file, so the collision
    // check has to be run against the destination rather than against what
    // FFmpeg is actually handed.
    let input = Path::new("/tmp/v.mp4");

    assert!(!paths_collide(input, &partial_path(input)));
}

#[test]
fn rejects_formats_the_export_cannot_write() {
    assert!(ffmpeg_mux_args(
        "gif",
        Path::new("/tmp/v.mp4"),
        None,
        Path::new("/tmp/out.gif"),
        Path::new("/tmp/out.gif.part"),
    )
    .is_err());
}

#[test]
fn rejects_an_output_path_that_contradicts_the_format() {
    assert!(ffmpeg_mux_args(
        "webm",
        Path::new("/tmp/v.webm"),
        None,
        Path::new("/tmp/out.mp4"),
        Path::new("/tmp/out.mp4.part"),
    )
    .is_err());
    assert!(ffmpeg_mux_args(
        "mp4",
        Path::new("/tmp/v.mp4"),
        None,
        Path::new("/tmp/out"),
        Path::new("/tmp/out.part"),
    )
    .is_err());
}

/// The policy as it ships, read from the file rather than restated.
fn shipped_csp() -> Vec<(String, Vec<String>)> {
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json");
    let policy = config["app"]["security"]["csp"]
        .as_str()
        .or_else(|| config["tauri"]["security"]["csp"].as_str())
        .expect("csp");
    parse_csp(policy)
}

fn sources_for(name: &str) -> Vec<String> {
    shipped_csp()
        .into_iter()
        .find(|(directive, _)| directive == name)
        .unwrap_or_else(|| panic!("{} is not in the policy", name))
        .1
}

#[test]
fn scripts_come_only_from_the_bundle() {
    // The brake that matters: `unsafe-inline` or `unsafe-eval` added here
    // would undo the whole policy, and nothing else would notice.
    assert_eq!(sources_for("script-src"), vec!["'self'".to_string()]);
    assert_eq!(sources_for("object-src"), vec!["'none'".to_string()]);
    assert_eq!(sources_for("frame-src"), vec!["'none'".to_string()]);
    assert_eq!(sources_for("form-action"), vec!["'none'".to_string()]);
}

#[test]
fn media_is_reachable_on_both_platforms() {
    // `asset:` is the scheme on macOS and Linux, `https://asset.localhost`
    // the one on Windows. Dropping either blanks every imported image on
    // exactly one operating system, which is the kind of thing that ships.
    for directive in ["img-src", "media-src", "connect-src"] {
        let sources = sources_for(directive);
        assert!(sources.contains(&"asset:".to_string()), "{}", directive);
        assert!(
            sources.contains(&"https://asset.localhost".to_string()),
            "{}",
            directive
        );
    }
}

#[test]
fn no_directive_is_written_twice_or_spelled_wrongly() {
    const KNOWN: &[&str] = &[
        "default-src",
        "script-src",
        "style-src",
        "img-src",
        "media-src",
        "font-src",
        "connect-src",
        "object-src",
        "base-uri",
        "frame-src",
        "worker-src",
        "form-action",
        "frame-ancestors",
    ];

    let mut seen: Vec<String> = Vec::new();
    for (directive, _) in shipped_csp() {
        assert!(
            KNOWN.contains(&directive.as_str()),
            "unknown directive {}",
            directive
        );
        assert!(!seen.contains(&directive), "{} appears twice", directive);
        seen.push(directive);
    }
}

/// A reader that hands back one byte at a time, which `Read` is allowed to
/// do and a network or compressed source really does.
struct Trickle<'a>(&'a [u8]);

impl std::io::Read for Trickle<'_> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if self.0.is_empty() || buffer.is_empty() {
            return Ok(0);
        }
        buffer[0] = self.0[0];
        self.0 = &self.0[1..];
        Ok(1)
    }
}

#[test]
fn a_write_that_cannot_be_put_into_place_leaves_no_temporary() {
    // The rename was the one failure path that already cleaned up; the
    // write and the flush beside it did not, so a disk that filled left the
    // half-written copy sitting beside the file it was meant to replace.
    let dir = scratch("morphable-atomic-fail");
    // A directory where the target should be: the rename cannot replace it.
    let target = dir.join("occupied");
    fs::create_dir(&target).expect("occupy");

    assert!(write_atomically(&target, b"contents").is_err());
    assert!(!partial_path(&target).exists());
}

#[test]
fn the_probe_is_filled_however_grudgingly_the_source_gives_it_up() {
    // One `read` was trusted to fill the buffer. Four bytes back from an
    // MP4 fails the length gate that reaches `ftyp`, so a perfectly good
    // video is refused with no reason and no way to reproduce it.
    let mp4 = b"\x00\x00\x00\x20ftypisom\x00\x00\x02\x00";

    let filled = fill_probe(&mut Trickle(mp4)).expect("probe");

    assert_eq!(filled.len(), SIGNATURE_PROBE_BYTES);
    assert_eq!(identify_signature(&filled), identify_signature(mp4));
}

#[test]
fn a_file_shorter_than_the_probe_is_read_as_far_as_it_goes() {
    // Not an error: a short file is a legitimate thing to be handed, which
    // is why this is not `read_exact`.
    let filled = fill_probe(&mut Trickle(b"PK\x03\x04")).expect("probe");

    assert_eq!(filled, b"PK\x03\x04");
}

#[test]
fn an_empty_file_probes_to_nothing() {
    assert!(fill_probe(&mut Trickle(b"")).expect("probe").is_empty());
}

#[test]
fn the_editor_can_always_be_resized_back_to_its_minimum() {
    // A window built narrower than its own declared minimum, and not
    // resizable, could never be recovered by the user. A command that did
    // exactly that has been deleted; this keeps the numbers honest.
    assert!(WINDOW_EDITORMINWIDTH <= WINDOW_EDITORWIDTH);
    assert!(WINDOW_EDITORMINHEIGHT <= WINDOW_EDITORHEIGHT);
    assert!(WINDOW_EDITORMINWIDTH > 0.0);
    assert!(WINDOW_EDITORMINHEIGHT > 0.0);
}

#[test]
fn the_easing_key_is_split_on_the_separator_both_languages_compose_with() {
    // Not on a literal. The frontend builds these keys and the host takes
    // them apart; if the two parted, a purge would match nothing and report
    // success, and a deleted preset's renders would stay on disk with
    // nothing left able to name them.
    let key = format!("preset-a{}v1-1abc", EASING_CACHE_KEY_SEPARATOR);

    assert_eq!(easing_cache_owner(&key), "preset-a");
}

#[test]
fn the_shipped_bundle_identifier_is_one_the_platforms_accept() {
    // The test that would have caught the rename: the identifier decides
    // where every setting lives, and changing it to something with a space
    // in it silently moved the whole folder and left the old one behind.
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json");
    let identifier = config["identifier"]
        .as_str()
        .or_else(|| config["tauri"]["bundle"]["identifier"].as_str())
        .expect("bundle identifier");

    assert!(
        is_valid_bundle_identifier(identifier),
        "{} is not reverse domain name notation",
        identifier
    );
}

#[test]
fn rejects_the_identifier_that_moved_everyones_settings() {
    assert!(is_valid_bundle_identifier("video.morphable.community"));
    assert!(is_valid_bundle_identifier("com.x-y.z"));

    assert!(!is_valid_bundle_identifier("Morphable Community"));
    assert!(!is_valid_bundle_identifier("morphable"));
    assert!(!is_valid_bundle_identifier("com..x"));
    assert!(!is_valid_bundle_identifier(".com.x"));
    assert!(!is_valid_bundle_identifier(""));
}

#[test]
fn the_extension_is_read_the_way_the_filesystem_reads_it() {
    // Three places asked this and two answered differently, so on Windows a
    // `Project.MRP` opened by double-click could not be saved back to the
    // folder it came from and lost its media on the next launch.
    for name in ["p.mrp", "p.MRP", "p.Mrp"] {
        assert!(has_project_extension(Path::new(name)), "{}", name);
        assert!(names_a_project(Path::new(name)), "{}", name);
        assert!(
            is_grantable_project(&Path::new(r"C:\Users\x").join(name)),
            "{}",
            name
        );
    }

    assert!(!has_project_extension(Path::new("p.png")));
    assert!(!has_project_extension(Path::new("p")));
}

#[test]
fn a_remembered_project_grants_the_folder_it_sits_in() {
    // The Windows spelling only means this where `\` is a separator; on
    // POSIX it is one component with no grandparent, and refusing is right.
    #[cfg(windows)]
    assert!(is_grantable_project(Path::new(r"C:\Users\x\p.mrp")));
    assert!(is_grantable_project(Path::new("/home/x/p.mrp")));
}

#[test]
fn a_remembered_project_on_a_drive_root_grants_nothing() {
    // The whole of the escalation: the parent of `C:\x.mrp` is `C:\`, and
    // granting a directory is recursive, so one webview-written recents
    // entry opened every file on the drive to `readFile` and to `asset:`.
    assert!(!is_grantable_project(Path::new(r"C:\x.mrp")));
    assert!(!is_grantable_project(Path::new("/p.mrp")));
}

#[test]
fn a_remembered_entry_that_is_not_a_project_grants_nothing() {
    assert!(!is_grantable_project(Path::new(r"C:\Users\x\photo.png")));
    assert!(!is_grantable_project(Path::new(r"C:\Users\x\.ssh\id_rsa")));
    assert!(!is_grantable_project(Path::new(r"C:\")));
    assert!(!is_grantable_project(Path::new("/")));
}

#[test]
fn a_startup_grant_does_not_honour_the_save_dialogs_bare_name() {
    // `names_a_project` accepts an extensionless name because a save dialog
    // can return one. There is no dialog behind a startup grant, so this
    // must not follow it — and that difference is the point of the two
    // living apart.
    assert!(names_a_project(Path::new(r"C:\Users\x\bare")));
    assert!(!is_grantable_project(Path::new(r"C:\Users\x\bare")));
}

#[test]
fn a_remembered_project_deep_in_a_tree_is_still_grantable() {
    // Structurally fine; whether it exists is asked at the call site.
    #[cfg(windows)]
    assert!(is_grantable_project(Path::new(
        r"C:\Users\x\.ssh\id_rsa.mrp"
    )));
    // The same tree, spelled the way a POSIX filesystem reads it.
    assert!(is_grantable_project(Path::new("/home/x/.ssh/id_rsa.mrp")));
}

#[test]
fn presets_and_their_renders_sit_where_the_asset_scope_expects() {
    let (presets, cache) = easing_paths(Path::new("/data"));

    assert!(presets.ends_with("easing"));
    assert!(cache.ends_with(Path::new("easing").join("cache")));
    assert!(cache.starts_with(&presets));
}

#[test]
fn a_folder_that_is_not_there_yet_is_an_empty_list() {
    // First run. The reader used to create the folder it was about to read,
    // and fail the read outright when it could not — so on a machine where
    // the data directory is denied, the picker showed no saved curves and
    // said nothing about why.
    assert_eq!(
        listing_error(&io::Error::from(io::ErrorKind::NotFound)),
        None
    );
}

#[test]
fn a_folder_that_cannot_be_read_is_said_out_loud() {
    assert!(listing_error(&io::Error::from(io::ErrorKind::PermissionDenied)).is_some());
}

#[test]
fn a_render_is_listed_only_under_a_key_the_rest_of_the_api_accepts() {
    use std::ffi::OsStr;

    assert_eq!(
        cache_key_from_stem(OsStr::new("preset-a__v1-1abc")),
        Some("preset-a__v1-1abc".to_string())
    );
    // What Explorer produces when a file is duplicated.
    assert_eq!(
        cache_key_from_stem(OsStr::new("preset-a__v1-1abc - Copy")),
        None
    );
    assert_eq!(cache_key_from_stem(OsStr::new("café")), None);
}

#[test]
fn purging_one_subject_leaves_a_subject_whose_name_starts_the_same() {
    // `preset-a` and `preset-a-2` are both names the frontend produces, so
    // matching on a prefix would take the second's renders with the first.
    assert!(should_purge_render(
        "preset-a__v1-old",
        "preset-a",
        Some("preset-a__v1-new")
    ));
    assert!(!should_purge_render(
        "preset-a__v1-new",
        "preset-a",
        Some("preset-a__v1-new")
    ));
    assert!(!should_purge_render("preset-a-2__v1-x", "preset-a", None));
    assert!(should_purge_render("preset-a", "preset-a", None));
    assert!(!should_purge_render(
        "default-linear__v1-x",
        "preset-a",
        None
    ));
}

#[test]
fn a_purge_that_could_not_look_is_not_a_purge_that_found_nothing() {
    // It answered Ok after failing to list the directory, so a deleted
    // preset's renders stayed on disk for good: nothing rescans them, and
    // no later purge names that owner again.
    assert!(purge_verdict(PurgeOutcome {
        removed: 0,
        failed: 0,
        listed: false
    })
    .is_err());
    assert!(purge_verdict(PurgeOutcome {
        removed: 0,
        failed: 0,
        listed: true
    })
    .is_ok());
    assert!(purge_verdict(PurgeOutcome {
        removed: 3,
        failed: 0,
        listed: true
    })
    .is_ok());
    assert!(purge_verdict(PurgeOutcome {
        removed: 2,
        failed: 1,
        listed: true
    })
    .is_err());
}

#[test]
fn purging_a_folder_that_was_never_created_succeeds_quietly() {
    // The absence of the folder is the absence of renders, which is what
    // the purge wanted. Only a failure to *look* is worth reporting.
    let missing = scratch("morphable-purge-missing").join("never-made");

    let outcome = purge_easing_cache_owner(&missing, "preset-a", None);

    assert_eq!(outcome.removed, 0);
    assert!(purge_verdict(outcome).is_ok());
}

#[test]
fn purging_removes_one_subject_and_leaves_the_rest() {
    let dir = scratch("morphable-purge-owner");
    for name in [
        "preset-a__v1-old",
        "preset-a__v1-new",
        "preset-a-2__v1-x",
        "preset-b__v1-y",
    ] {
        fs::write(dir.join(format!("{}.png", name)), b"x").expect("write");
    }
    // Not a render, and not ours to remove.
    fs::write(dir.join("notes.txt"), b"x").expect("write");

    let outcome = purge_easing_cache_owner(&dir, "preset-a", Some("preset-a__v1-new"));

    assert_eq!(outcome.removed, 1);
    assert_eq!(outcome.failed, 0);
    assert!(purge_verdict(outcome).is_ok());
    assert!(!dir.join("preset-a__v1-old.png").exists());
    assert!(dir.join("preset-a__v1-new.png").exists());
    assert!(dir.join("preset-a-2__v1-x.png").exists());
    assert!(dir.join("preset-b__v1-y.png").exists());
    assert!(dir.join("notes.txt").exists());
}

#[test]
fn an_ordinary_export_name_is_left_alone() {
    for name in [
        "morphable export.mp4",
        "scene-01_final.webm",
        // Reserved only as a whole stem: `console` merely begins with one.
        "console.mov",
        "my.nul.file.mp4",
        // A leading space is preserved by Win32 and round-trips, so
        // changing it would rewrite a name the user is entitled to.
        " out.mp4",
    ] {
        let safe = windows_safe_file_name(name);
        assert_eq!(safe.name, name);
        assert!(safe.repair.is_none(), "{} should not be repaired", name);
    }
}

#[test]
fn repairs_a_name_that_would_write_to_a_hidden_stream() {
    // Measured: the write succeeds, the bytes read back through the same
    // verbatim path, and the folder listing shows nothing at all.
    assert_eq!(
        windows_safe_file_name("out:hidden.mp4").name,
        "out_hidden.mp4"
    );
    assert_eq!(
        windows_safe_file_name("out.mp4:hidden").name,
        "out.mp4_hidden"
    );
    assert_eq!(
        windows_safe_file_name("out.mp4:$DATA").name,
        "out.mp4_$DATA"
    );
    assert!(windows_safe_file_name("out:hidden.mp4").repair.is_some());
}

#[test]
fn repairs_a_name_windows_would_quietly_shorten() {
    // Trimmed, not substituted: this is what any ordinary Win32 path does
    // to a trailing dot, so the file lands where the user would look for it
    // rather than under a name only the verbatim path can address.
    assert_eq!(windows_safe_file_name("out.mp4.").name, "out.mp4");
    assert_eq!(windows_safe_file_name("out.mp4 ").name, "out.mp4");
    assert_eq!(windows_safe_file_name("out.mp4 . . ").name, "out.mp4");
}

#[test]
fn repairs_a_device_name_and_keeps_the_extension() {
    // The decision this replaced: `aux.mp4` used to be refused outright,
    // which lost a finished render over a naming quibble.
    assert_eq!(windows_safe_file_name("aux.mp4").name, "aux_.mp4");
    assert_eq!(windows_safe_file_name("NUL").name, "NUL_");
    assert_eq!(windows_safe_file_name("Nul.mp4").name, "Nul_.mp4");
    assert_eq!(windows_safe_file_name("LPT9.webm").name, "LPT9_.webm");
    for name in [
        "NUL",
        "nul",
        "Nul.mp4",
        "CON",
        "PRN",
        "AUX",
        "COM1",
        "LPT9.webm",
    ] {
        assert!(
            windows_safe_file_name(name).repair.is_some(),
            "{} should be repaired",
            name
        );
    }
}

#[test]
fn a_trailing_dot_cannot_hide_a_device_name() {
    // The trim runs before the stem test, so `aux.` is still recognised as
    // the device it is rather than passing as an ordinary name.
    assert_eq!(windows_safe_file_name("aux.").name, "aux_");
    assert_eq!(windows_safe_file_name("con. ").name, "con_");
}

#[test]
fn repairs_the_characters_a_windows_path_cannot_carry() {
    for name in [
        "a<b.mp4", "a>b.mp4", "a\"b.mp4", "a|b.mp4", "a?b.mp4", "a*b.mp4",
    ] {
        let safe = windows_safe_file_name(name);
        assert_eq!(safe.name, "a_b.mp4", "{}", name);
        assert!(safe.repair.is_some(), "{}", name);
    }
    assert_eq!(windows_safe_file_name("bell\u{7}.mp4").name, "bell_.mp4");
}

#[test]
fn a_name_with_nothing_left_still_produces_one() {
    // `...` trims away to nothing, so the empty check has to run last —
    // a write with no file name at all would land on the directory.
    assert_eq!(windows_safe_file_name("...").name, "_");
    assert_eq!(windows_safe_file_name("").name, "_");
    assert!(windows_safe_file_name("").repair.is_some());
}

#[test]
fn repairing_a_repaired_name_changes_nothing_further() {
    // The export window shows the repaired path, and a user who saves to it
    // again must get that same file rather than `aux__.mp4`.
    for name in ["aux.mp4", "out:hidden.mp4", "out.mp4.", "a<b.mp4", "..."] {
        let once = windows_safe_file_name(name).name;
        let twice = windows_safe_file_name(&once);
        assert_eq!(twice.name, once, "{}", name);
        assert!(twice.repair.is_none(), "{}", name);
    }
}

#[test]
fn a_read_target_is_refused_rather_than_repaired() {
    // Nothing to repair: the file has to exist under the name given, and
    // inventing another only changes which missing file is reported.
    // Refusal is the Windows rule only — see paths.rs: off-Windows a colon,
    // a trailing dot and a reserved stem are names the user is entitled to.
    #[cfg(windows)]
    {
        assert!(reject_unusable_name(std::ffi::OsStr::new("aux.mp4")).is_err());
        assert!(reject_unusable_name(std::ffi::OsStr::new("in:hidden.mp4")).is_err());
    }
    assert!(reject_unusable_name(std::ffi::OsStr::new("frames.mp4")).is_ok());
}

#[test]
fn reads_elapsed_output_time_from_a_progress_line() {
    assert_eq!(
        parse_progress_microseconds("out_time_us=9966667"),
        Some(9966667)
    );
    assert_eq!(parse_progress_microseconds("  out_time_us=42  "), Some(42));
}

#[test]
fn ignores_progress_lines_that_are_not_an_elapsed_time() {
    assert_eq!(parse_progress_microseconds("frame=300"), None);
    assert_eq!(parse_progress_microseconds("progress=end"), None);
    assert_eq!(parse_progress_microseconds("out_time_us=N/A"), None);
    // FFmpeg reports a negative sentinel before the first packet lands.
    assert_eq!(
        parse_progress_microseconds("out_time_us=-9223372036854775807"),
        None
    );
}

#[test]
fn rejects_traversal_and_relative_read_paths() {
    assert!(resolve_read_path("").is_err());
    assert!(resolve_read_path("relative/input.mp4").is_err());
    assert!(resolve_read_path("/tmp/../etc/passwd").is_err());
}

#[test]
fn rejects_traversal_and_relative_write_paths() {
    assert!(resolve_write_path("").is_err());
    assert!(resolve_write_path("relative/output.mp4").is_err());
    assert!(resolve_write_path("/tmp/../etc/passwd").is_err());
}

/// The resolver has to *apply* the repair, not merely know the rule.
///
/// Without this the whole change is inert in exactly the way that costs
/// something: every unit test above still passes while the destination goes
/// back to naming a device, and the render is written where no folder
/// listing shows it.
#[cfg(windows)]
#[test]
fn a_write_destination_is_repaired_rather_than_refused() {
    let dir = scratch("morphable-write-name");

    for (asked, expected) in [
        ("aux.mp4", "aux_.mp4"),
        ("out:hidden.mp4", "out_hidden.mp4"),
        ("out.mp4.", "out.mp4"),
    ] {
        let resolved = resolve_write_path(&dir.join(asked).to_string_lossy())
            .unwrap_or_else(|e| panic!("{} should resolve, not fail with {}", asked, e));
        assert_eq!(
            resolved.file_name().and_then(|n| n.to_str()),
            Some(expected),
            "{} should be written as {}",
            asked,
            expected
        );
    }

    // And an ordinary name reaches the disk exactly as the user spelled it.
    let plain = resolve_write_path(&dir.join("scene 01.mp4").to_string_lossy()).expect("plain");
    assert_eq!(
        plain.file_name().and_then(|n| n.to_str()),
        Some("scene 01.mp4")
    );
}

#[test]
fn identifies_media_by_signature() {
    assert_eq!(
        identify_signature(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]),
        "png"
    );
    assert_eq!(identify_signature(&[0xFF, 0xD8, 0xFF, 0xE0]), "jpeg");
    assert_eq!(identify_signature(b"GIF89a..."), "gif");
    assert_eq!(identify_signature(b"RIFF____WEBP"), "webp");
    assert_eq!(identify_signature(b"____ftypisom"), "mp4");
    assert_eq!(identify_signature(&[0x1A, 0x45, 0xDF, 0xA3]), "matroska");
    assert_eq!(identify_signature(b"OggS"), "ogg");
}

#[test]
fn identifies_mp3_across_frame_header_variants() {
    // ID3-tagged, and bare frame headers for MPEG-1/2/2.5 across layers.
    assert_eq!(identify_signature(b"ID3\x04\x00"), "mp3");
    for second in [0xFBu8, 0xF3, 0xF2, 0xFA, 0xE3, 0xE2] {
        assert_eq!(
            identify_signature(&[0xFF, second, 0x00, 0x00]),
            "mp3",
            "0xFF{:02X} is a valid MP3 sync word",
            second
        );
    }
}

#[test]
fn does_not_mistake_jpeg_for_mp3() {
    // JPEG also begins 0xFF, so ordering of the checks matters.
    assert_eq!(identify_signature(&[0xFF, 0xD8, 0xFF, 0xE0]), "jpeg");
}

#[test]
fn ignores_launch_arguments_that_are_not_projects() {
    // The first argument is always the executable and must never be taken
    // as a document, whatever it is called.
    let args: Vec<OsString> = vec!["morphable.exe".into()];
    assert!(project_path_from_args(&args).is_none());

    let args: Vec<OsString> = vec!["morphable.exe".into(), "--flag".into(), "notes.txt".into()];
    assert!(project_path_from_args(&args).is_none());
}

#[test]
#[cfg(windows)]
fn survives_a_launch_argument_that_is_not_valid_unicode() {
    use std::os::windows::ffi::OsStringExt;

    // What this pins is narrow, and worth stating because it is easy to
    // read as more: the argument list is `OsString`, so a name that is not
    // valid Unicode can be *held* and inspected without panicking. 0xD800
    // is an unpaired high surrogate.
    //
    // The crash itself was in `std::env::args()`, one frame above this, and
    // is not reachable from a unit test — `args_os()` in `main` is the fix
    // and only launching the process exercises it. This argument also names
    // no file, so it returns at the `is_file` check before the conversion
    // below it; a file with such a name cannot be created to test that half.
    let broken = OsString::from_wide(&[
        0x0043, 0x003A, 0x005C, 0xD800, 0x002E, 0x006D, 0x0072, 0x0070,
    ]);
    let args: Vec<OsString> = vec!["morphable.exe".into(), broken];

    assert!(project_path_from_args(&args).is_none());
}

#[test]
fn refuses_to_resolve_a_write_through_a_symbolic_link() {
    // Canonicalising the parent says nothing about the name joined onto it.
    // Only assert where a link could actually be created; on Windows that
    // needs either developer mode or elevation, so a failure to link is
    // "cannot test here" rather than a failed assertion.
    let dir = std::env::temp_dir().join("morphable_symlink_test");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("temp dir");

    let real = dir.join("real.mp4");
    fs::write(&real, b"x").expect("temp file");
    let link = dir.join("link.mp4");

    #[cfg(windows)]
    let linked = std::os::windows::fs::symlink_file(&real, &link).is_ok();
    #[cfg(not(windows))]
    let linked = std::os::unix::fs::symlink(&real, &link).is_ok();

    if linked {
        let result = resolve_write_path(&link.to_string_lossy());
        assert!(result.is_err(), "a symlinked target must be refused");
    }

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn ignores_a_project_path_that_does_not_exist() {
    // A path can be supplied by anything, including a stale shortcut. The
    // file has to be there before the editor is opened against it.
    let args: Vec<OsString> = vec![
        "morphable.exe".into(),
        "C:\\does\\not\\exist\\ghost.mrp".into(),
    ];
    assert!(project_path_from_args(&args).is_none());
}

#[test]
fn accepts_an_existing_project_path_case_insensitively() {
    let dir = std::env::temp_dir().join("morphable_assoc_test");
    let _ = fs::create_dir_all(&dir);

    for name in ["scene.mrp", "SCENE_UPPER.MRP"] {
        let file = dir.join(name);
        fs::write(&file, "MRPK0:e30=").expect("temp project");

        let args: Vec<OsString> = vec!["morphable.exe".into(), file.clone().into_os_string()];
        assert_eq!(
            project_path_from_args(&args),
            Some(file.to_string_lossy().to_string()),
            "should accept {}",
            name
        );

        let _ = fs::remove_file(&file);
    }
}

#[test]
fn selects_the_project_from_among_other_arguments() {
    let dir = std::env::temp_dir().join("morphable_assoc_test");
    let _ = fs::create_dir_all(&dir);
    let file = dir.join("mixed.mrp");
    fs::write(&file, "MRPK0:e30=").expect("temp project");

    let args: Vec<OsString> = vec![
        "morphable.exe".into(),
        "--some-flag".into(),
        file.clone().into_os_string(),
    ];
    assert_eq!(
        project_path_from_args(&args),
        Some(file.to_string_lossy().to_string())
    );

    let _ = fs::remove_file(&file);
}

#[test]
fn reports_unrecognised_content_as_unknown() {
    // A PNG-named file whose bytes are an executable header must not pass.
    assert_eq!(identify_signature(b"MZ\x90\x00"), "unknown");
    assert_eq!(identify_signature(&[]), "unknown");
}

#[test]
fn a_dropped_header_is_identified_the_same_way_a_path_is() {
    // One signature table, reached two ways. A dropped file has no path, so
    // the frontend slices its header and sends the bytes; if this answered
    // differently from the path form, the dropzone and the picker would
    // disagree about the same file.
    for header in [
        b"\x89PNG\r\n\x1a\n".to_vec(),
        b"GIF89a".to_vec(),
        b"MZ\x90\x00".to_vec(),
    ] {
        assert_eq!(
            identify_header_signature(header.clone()),
            identify_signature(&header)
        );
    }
}

#[test]
fn a_generous_slice_is_bounded_rather_than_refused() {
    // The frontend sends whatever it sliced. Longer than the probe is fine;
    // an over-long buffer must not change the answer or index past the end.
    let mut long = b"\x89PNG\r\n\x1a\n".to_vec();
    long.extend(std::iter::repeat(0u8).take(512));

    assert_eq!(identify_header_signature(long), "png");
    assert_eq!(identify_header_signature(Vec::new()), "unknown");
}

#[test]
fn accepts_easing_identifiers_that_name_a_file_safely() {
    assert!(validate_easing_key("soft-pop-a1b2c3").is_ok());
    assert!(validate_easing_key("default-easeInQuad__v1").is_ok());
}

#[test]
fn rejects_easing_identifiers_that_could_escape_the_folder() {
    assert!(validate_easing_key("").is_err());
    assert!(validate_easing_key("../settings").is_err());
    assert!(validate_easing_key("nested/preset").is_err());
    assert!(validate_easing_key("preset.json").is_err());
    assert!(validate_easing_key(&"a".repeat(MAX_EASING_KEY_LEN + 1)).is_err());
}

#[test]
fn reads_the_subject_of_a_cache_key_from_its_signature() {
    assert_eq!(
        easing_cache_owner("preset-soft-pop__v1-8fa2"),
        "preset-soft-pop"
    );
    assert_eq!(easing_cache_owner("default-linear__v1"), "default-linear");
    assert_eq!(easing_cache_owner("unsigned"), "unsigned");
}

#[test]
#[cfg(windows)]
    fn rgb_to_colorref_byte_order_is_0x00bbggrr() {
        use crate::windowing::borderless::rgb_to_colorref;
        assert_eq!(rgb_to_colorref(255, 0, 0), 0x000000FF);
        assert_eq!(rgb_to_colorref(0, 255, 0), 0x0000FF00);
        assert_eq!(rgb_to_colorref(0, 0, 255), 0x00FF0000);
        assert_eq!(rgb_to_colorref(0x12, 0x34, 0x56), 0x00563412);
    }
