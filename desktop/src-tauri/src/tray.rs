use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Emitter, Manager,
};

pub struct TrayState {
    close_to_tray: AtomicBool,
}

impl Default for TrayState {
    fn default() -> Self {
        Self { close_to_tray: AtomicBool::new(true) }
    }
}

impl TrayState {
    pub fn should_hide_to_tray(&self) -> bool {
        self.close_to_tray.load(Ordering::Acquire)
    }

    pub fn set_close_to_tray(&self, enabled: bool) {
        self.close_to_tray.store(enabled, Ordering::Release);
    }
}

pub fn restore_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn install(app: &App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "tray_show", "显示 Velour", true, None::<&str>)?;
    let pause = MenuItem::with_id(app, "tray_pause_all", "暂停全部下载", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tray_quit", "退出 Velour", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &pause, &quit])?;

    let mut builder = TrayIconBuilder::with_id("velour-tray")
        .menu(&menu)
        .tooltip("Velour")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray_show" => restore_main_window(app),
            "tray_pause_all" => {
                let _ = app.emit_to("main", "velour-tray-action", "pause-all");
            }
            "tray_quit" => {
                restore_main_window(app);
                super::request_close(app.clone());
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                restore_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

#[tauri::command]
pub fn set_close_to_tray(state: tauri::State<'_, TrayState>, enabled: bool) {
    state.set_close_to_tray(enabled);
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    super::request_close(app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn close_to_tray_defaults_enabled_and_toggles() {
        let state = TrayState::default();
        assert!(state.should_hide_to_tray());
        state.set_close_to_tray(false);
        assert!(!state.should_hide_to_tray());
        state.set_close_to_tray(true);
        assert!(state.should_hide_to_tray());
    }
}
