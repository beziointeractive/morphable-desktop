/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::KNOWN_WINDOW_LABELS;
use crate::{
    WINDOW_EDITORMINHEIGHT, WINDOW_EDITORMINWIDTH, WINDOW_EDITORHEIGHT, WINDOW_LABEL_EDITOR,
    WINDOW_EDITORWIDTH,
};

// ===== WINDOW MANAGEMENT =====
//
// The host builds exactly one window: the editor, when a project is
// double-clicked and there is no launcher to build it from. Everything else is
// built by the window that asks for it.
//
// It used to offer four commands for this — open the editor, open the export
// window, open the launcher, close a window — and **none of them had a caller**.
// The frontend had four `invoke` wrappers for them and imported none. They were
// not merely unused: they had drifted from what the frontend actually builds,
// so anything that started calling them would have got a different application.
// The editor was 200px narrower, the export window a quarter taller, and the
// launcher 900 wide and not resizable, against a configured minimum width of
// 1024 — a window the user could never have got back to a usable size.
//
// `open_editor_window` also emitted the project path at a window it had just
// built. Tauri v1 filters an emit to windows that already hold a listener for
// that name, so the payload went nowhere at all: the webview had not navigated,
// let alone registered anything. `PendingProject` and `take_pending_project`
// exist precisely because a pull cannot race a listener the way a push does,
// and the surviving path uses them.

pub(crate) fn validate_window_label(label: &str) -> Result<(), String> {
    if KNOWN_WINDOW_LABELS.contains(&label) {
        Ok(())
    } else {
        Err(format!("Unknown window label: {}", label))
    }
}

/// Paint the webview's own background the colour the page is about to draw.
///
/// A window with `decorations: false` is resized by dragging its edge, and the
/// strip of window that appears under the pointer exists before the page has
/// rendered anything into it. Something has to fill it in the meantime, and
/// WebView2's answer — until it is told otherwise — is white. On the default
/// dark theme that is a white band flashing along whichever edge is being
/// dragged, on every frame of the drag.
///
/// The page's own background does not cover this. It is what the *renderer*
/// paints, and the renderer is the part that has not caught up yet; this is
/// what the compositor puts down first, and it is the only colour under the
/// pointer until a frame arrives.
///
/// The colour comes from the frontend rather than being written here because
/// the palette is in the stylesheet and has two themes in it. The caller reads
/// what the theme actually resolved to and sends the bytes, so the two cannot
/// drift apart — see `applyWindowTheme`.
///
/// `ICoreWebView2Controller2` is the interface that carries this; it has been
/// in every WebView2 runtime since 1.0.774, which is well below the version
/// Tauri already requires, and a runtime without it simply keeps the default.
#[cfg(windows)]
#[tauri::command]
pub fn set_window_background(
    window: tauri::WebviewWindow,
    red: u8,
    green: u8,
    blue: u8,
) -> Result<(), String> {
    borderless::set_paint_colour(red, green, blue);

    borderless::setup_window(&window.as_ref().window());

    let _ = window.set_background_color(Some(tauri::window::Color(red, green, blue, 255)));
    Ok(())
}

/// Nothing to do away from Windows.
///
/// WebKitGTK and WKWebView both take their pre-paint colour from the page, so
/// the stylesheet change that goes with this is the whole of the fix there. The
/// command still exists so the frontend has one path rather than a platform
/// test at every call.
#[cfg(not(windows))]
#[tauri::command]
pub fn set_window_background(
    _window: tauri::WebviewWindow,
    _red: u8,
    _green: u8,
    _blue: u8,
) -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
pub(crate) mod borderless {
    use std::cell::RefCell;
    use std::sync::atomic::{AtomicU32, Ordering};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        CreateSolidBrush, DeleteObject, FillRect, GetDC, ReleaseDC, HBRUSH, HDC,
    };
    use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClientRect, WM_ERASEBKGND, WM_NCDESTROY, WM_SIZE,
    };

    // Stored as COLORREF: 0x00BBGGRR
    // Initialised to black (0x00000000) because default theme is dark, so an
    // intermediate unpainted strip is dark rather than a flashing white rectangle.
    pub static PAINT_COLOUR: AtomicU32 = AtomicU32::new(0x00000000);

    pub fn rgb_to_colorref(r: u8, g: u8, b: u8) -> u32 {
        (r as u32) | ((g as u32) << 8) | ((b as u32) << 16)
    }

    pub fn set_paint_colour(r: u8, g: u8, b: u8) {
        PAINT_COLOUR.store(rgb_to_colorref(r, g, b), Ordering::Release);
    }

    thread_local! {
        static CACHED_BRUSH: RefCell<Option<(u32, HBRUSH)>> = RefCell::new(None);
    }

    fn get_cached_brush(colorref: u32) -> HBRUSH {
        CACHED_BRUSH.with(|cell| {
            let mut cache = cell.borrow_mut();
            if let Some((cached_color, brush)) = *cache {
                if cached_color == colorref {
                    return brush;
                }
                unsafe { let _ = DeleteObject(brush.into()); };
            }
            let brush = unsafe { CreateSolidBrush(windows::Win32::Foundation::COLORREF(colorref)) };
            *cache = Some((colorref, brush));
            brush
        })
    }

    const SUBCLASS_ID: usize = 0xB04D; // "BORD"

    unsafe extern "system" fn borderless_subclass_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _uidsubclass: usize,
        _refdata: usize,
    ) -> LRESULT {
        match msg {
            WM_ERASEBKGND => {
                let hdc = HDC(wparam.0 as _);
                let mut rect = RECT::default();
                if GetClientRect(hwnd, &mut rect).is_ok() {
                    let color = PAINT_COLOUR.load(Ordering::Acquire);
                    let brush = get_cached_brush(color);
                    if !brush.is_invalid() {
                        FillRect(hdc, &rect, brush);
                        return LRESULT(1);
                    }
                }
                DefSubclassProc(hwnd, msg, wparam, lparam)
            }
            WM_SIZE => {
                // Pre-size fill: child is still at old bounds while GetClientRect
                // already reports new bounds. Fills newly exposed strip immediately.
                let hdc = GetDC(Some(hwnd));
                if !hdc.is_invalid() {
                    let mut rect = RECT::default();
                    if GetClientRect(hwnd, &mut rect).is_ok() {
                        let color = PAINT_COLOUR.load(Ordering::Acquire);
                        let brush = get_cached_brush(color);
                        if !brush.is_invalid() {
                            FillRect(hdc, &rect, brush);
                        }
                    }
                    ReleaseDC(Some(hwnd), hdc);
                }
                DefSubclassProc(hwnd, msg, wparam, lparam)
            }
            WM_NCDESTROY => {
                let _ = RemoveWindowSubclass(hwnd, Some(borderless_subclass_proc), SUBCLASS_ID);
                DefSubclassProc(hwnd, msg, wparam, lparam)
            }
            _ => DefSubclassProc(hwnd, msg, wparam, lparam),
        }
    }

    pub fn install_borderless_paint(hwnd: HWND) {
        unsafe {
            if !SetWindowSubclass(hwnd, Some(borderless_subclass_proc), SUBCLASS_ID, 0).as_bool() {
                eprintln!("[borderless] SetWindowSubclass failed for HWND {:?}", hwnd);
            }
        }
    }

    #[allow(dead_code)]
    pub fn enable_rounded_corners(_hwnd: HWND) {
        // Reverted: DWMWA_WINDOW_CORNER_PREFERENCE on borderless WebView2 windows
        // causes DWM's composition shader to re-antialiase the window boundaries
        // on child invalidations, resulting in visible UI jitter/scaling when
        // buttons and interactive elements are hovered.
    }

    pub fn setup_window(window: &tauri::Window) {
        let _ = window.set_shadow(true);
        if let Ok(hwnd) = window.hwnd() {
            install_borderless_paint(hwnd);
        }
    }
}

#[cfg(not(windows))]
pub(crate) mod borderless {
    pub fn setup_window(window: &tauri::Window) {
        #[cfg(target_os = "macos")]
        {
            let _ = window.set_shadow(true);
        }
    }
}

/// Hand a payload to another window.
///
/// A window that is not open is now an error rather than silence. Every caller
/// today already survives the message not arriving, and each says so in its own
/// comment — a fallback timer, a grace period, a `finally` that shows the window
/// anyway — so nothing changes for them; what changes is that the next caller
/// has to decide, rather than inheriting a success that did not happen.
///
/// Worth knowing before relying on the target: in Tauri v1 `emit` is a
/// *filtered broadcast*, not a delivery. It walks every window and skips any
/// that holds no listener for the name — so a window that exists but has not
/// registered yet is silently dropped, and a window that was not named but does
/// listen receives it anyway. `validate_window_label` and `get_window` bound who
/// may be addressed; they do not make the delivery exclusive.
#[tauri::command]
pub fn send_to_window(
    app: tauri::AppHandle,
    target: String,
    event: String,
    payload: serde_json::Value,
) -> Result<(), String> {
    validate_window_label(&target)?;

    if event.trim().is_empty() || event.len() > 128 {
        return Err("Invalid event name".to_string());
    }

    // The internal namespace drives window lifecycle. Nothing in the frontend
    // has any business emitting one at another window, and a forged
    // `tauri://close-requested` is a window closed out from under the user.
    if event.starts_with("tauri://") {
        return Err("Reserved event namespace".to_string());
    }

    let window = app
        .get_webview_window(&target)
        .ok_or_else(|| format!("No window named {} is open", target))?;

    window.emit(&event, payload).map_err(|e| e.to_string())
}

// ===== EDITOR WINDOW =====
//
// The host builds the editor itself when a project is opened and no window is
// up to do it. This configuration used to be written out twice — once for the
// argv cold start in `main`, once for OS-routed opens in `projects` — and the
// two had drifted 200px apart, so a project opened by double-click was a
// different size from the same project opened from the launcher.

/// Build the editor window for a project being opened, sized from the same
/// constants the frontend declares.
///
/// The caller decides what happens after: the OS-routed path paints the window
/// immediately, the setup path leaves it to the catch-all pass over the
/// windows that already exist.
pub fn build_editor_window(
    app: &tauri::AppHandle,
    project_name: &str,
) -> Result<tauri::WebviewWindow, tauri::Error> {
    #[cfg(target_os = "macos")]
    let builder = WebviewWindowBuilder::new(
        app,
        WINDOW_LABEL_EDITOR,
        WebviewUrl::App("editor.html".into()),
    )
    .title(format!("Morphable - {}", project_name))
    .inner_size(WINDOW_EDITORWIDTH, WINDOW_EDITORHEIGHT)
    .min_inner_size(WINDOW_EDITORMINWIDTH, WINDOW_EDITORMINHEIGHT)
    .resizable(true)
    .center()
    .decorations(true)
    .hidden_title(true)
    .title_bar_style(tauri::TitleBarStyle::Overlay)
    .visible(false);

    #[cfg(not(target_os = "macos"))]
    let builder = WebviewWindowBuilder::new(
        app,
        WINDOW_LABEL_EDITOR,
        WebviewUrl::App("editor.html".into()),
    )
    .title(format!("Morphable - {}", project_name))
    .inner_size(WINDOW_EDITORWIDTH, WINDOW_EDITORHEIGHT)
    .min_inner_size(WINDOW_EDITORMINWIDTH, WINDOW_EDITORMINHEIGHT)
    .resizable(true)
    .center()
    .decorations(false)
    .visible(false);

    builder.build()
}
