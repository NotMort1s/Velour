use serde_json::{json, Value};
use std::sync::{atomic::Ordering, Mutex};
use tauri::{
    Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

const LABEL: &str = "completion";

#[derive(Default)]
pub struct Completion(Mutex<Option<Value>>);

#[tauri::command]
pub async fn show_completion(window: WebviewWindow, content: Option<Value>) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Invalid completion notification source".into());
    }
    let app = window.app_handle();
    let state = app.state::<Completion>();
    let show = content.is_some()
        && !app.state::<super::Core>().closing.load(Ordering::Acquire)
        && (!window.is_visible().unwrap_or(true)
            || window.is_minimized().map_err(|err| err.to_string())?
            || !window.is_focused().map_err(|err| err.to_string())?);
    *state.0.lock().map_err(|err| err.to_string())? = if show { content } else { None };
    if !show {
        if let Some(popup) = app.get_webview_window(LABEL) {
            let _ = popup.hide();
            let _ = popup.destroy();
        }
        return Ok(());
    }

    if app.get_webview_window(LABEL).is_some() {
        app.emit_to(LABEL, "uav-completion-changed", ()).map_err(|err| err.to_string())?;
    } else {
        WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html#completion".into()))
            .title("Velour")
            .visible(false)
            .decorations(false)
            .resizable(false)
            .focused(false)
            .focusable(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .build()
            .map_err(|err| err.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn completion_content(window: WebviewWindow) -> Option<Value> {
    if window.label() != LABEL {
        return None;
    }
    window.state::<Completion>().0.lock().ok()?.clone()
}

#[tauri::command]
pub fn present_completion(window: WebviewWindow, width: u32, height: u32) -> Result<(), String> {
    let app = window.app_handle();
    if window.label() != LABEL || app.state::<super::Core>().closing.load(Ordering::Acquire) {
        return Ok(());
    }
    let state = app.state::<Completion>();
    let content = state.0.lock().map_err(|err| err.to_string())?;
    if content.is_none() {
        return Ok(());
    }
    let main = app.get_webview_window("main").ok_or("Browser window unavailable")?;
    let monitor = main.current_monitor().map_err(|err| err.to_string())?
        .or(main.primary_monitor().map_err(|err| err.to_string())?)
        .ok_or("Display unavailable")?;
    let area = monitor.work_area();
    let pixels = |size: u32| (f64::from(size) * monitor.scale_factor()).ceil() as u32;
    let margin = pixels(16);
    let width = pixels(width.clamp(230, 420)).min(area.size.width.saturating_sub(margin));
    let height = pixels(height.clamp(52, 190)).min(area.size.height.saturating_sub(margin));
    window.set_size(PhysicalSize::new(width, height)).map_err(|err| err.to_string())?;
    window.set_position(PhysicalPosition::new(
        area.position.x + area.size.width.saturating_sub(width + margin) as i32,
        area.position.y + area.size.height.saturating_sub(height + margin) as i32,
    )).map_err(|err| err.to_string())?;
    window.show().map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn act_on_completion(window: WebviewWindow, open_tasks: bool) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("Invalid completion notification source".into());
    }
    let app = window.app_handle().clone();
    let state = app.state::<Completion>();
    let content = state.0.lock().map_err(|err| err.to_string())?.take();
    let _ = window.hide();
    let _ = window.destroy();
    if let Some(content) = content {
        if let Some(main) = app.get_webview_window("main") {
            if open_tasks {
                main.show().map_err(|err| err.to_string())?;
                main.unminimize().map_err(|err| err.to_string())?;
                main.set_focus().map_err(|err| err.to_string())?;
            }
            app.emit_to("main", "uav-completion-action", json!({
                "openTasks": open_tasks, "ids": content["ids"], "kind": content["kind"],
            }))
                .map_err(|err| err.to_string())?;
        }
    }
    Ok(())
}
