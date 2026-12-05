//! Song notification: when the song changes while Takaro is minimized or in the tray, a small
//! card (ui/toast.html) shows the cover, title and artist in the corner of the screen for a few
//! seconds. It's Takaro's own window rather than a system notification: it looks the same on every
//! system, never takes the focus, and doesn't depend on the app being installed (a portable exe's
//! Windows notifications would show up as "PowerShell"). Clicking it brings Takaro back.

use serde_json::json;
use tauri::{AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder, Window};

use crate::{mini, tray, window};

pub const TOAST: &str = "toast";
const WIDTH: f64 = 360.0;
const HEIGHT: f64 = 92.0;
const MARGIN: f64 = 16.0;

/// From the page when a new song starts. Shown only while the main window is away (minimized or
/// in the tray) and the mini player isn't open (it already shows the song).
/// (async: on Windows, creating a window from a sync command deadlocks.)
#[tauri::command]
pub async fn song_toast(app: AppHandle, title: String, artist: String, art: Option<String>) -> Result<(), String> {
    let Some(main) = window::ytm(&app) else { return Ok(()) };
    let away = main.is_minimized().unwrap_or(false) || !main.is_visible().unwrap_or(true);
    if !away || app.get_webview_window(mini::MINI).is_some() || title.trim().is_empty() {
        return Ok(());
    }
    let art = art.filter(|a| a.starts_with("https://"));
    let data = json!({ "title": title, "artist": artist, "art": art });
    // Already showing: just the new song (its timer starts over).
    if let Some(w) = app.get_webview_window(TOAST) {
        let _ = w.eval(format!("window.show?.({data})"));
        return Ok(());
    }
    let w = WebviewWindowBuilder::new(&app, TOAST, WebviewUrl::App("toast.html".into()))
        .title("Takaro")
        .inner_size(WIDTH, HEIGHT)
        .resizable(false)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false) // never steals the focus from what the user is doing
        .visible(false)
        // Must match the main window's WebView2 setup (it shares the same browser), or WebView2 refuses it.
        .browser_extensions_enabled(true)
        .background_color(tauri::window::Color(18, 18, 18, 255))
        .initialization_script(&format!("window.__TOAST__ = {data};"))
        .build()
        .map_err(|e| e.to_string())?;
    // Bottom-right corner of the screen Takaro was on, above the taskbar / dock.
    let monitor = main.current_monitor().ok().flatten().or_else(|| app.primary_monitor().ok().flatten());
    if let Some(m) = monitor {
        let scale = m.scale_factor();
        let area = m.work_area();
        let x = area.position.x + area.size.width as i32 - ((WIDTH + MARGIN) * scale) as i32;
        let y = area.position.y + area.size.height as i32 - ((HEIGHT + MARGIN) * scale) as i32;
        let _ = w.set_position(PhysicalPosition::new(x, y));
    }
    let _ = w.show();
    Ok(())
}

/// From the card: "open" (clicked) brings Takaro back; "close" when its time is up.
#[tauri::command]
pub fn toast_action(app: AppHandle, window: Window, action: String) {
    if action == "open" {
        tray::show_main(&app);
    }
    let _ = window.close();
}
