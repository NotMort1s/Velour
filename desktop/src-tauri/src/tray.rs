use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Emitter, Manager, Wry,
};

const TRAY_ID: &str = "velour-tray";

struct TrayItems {
    show: MenuItem<Wry>,
    pause: MenuItem<Wry>,
    quit: MenuItem<Wry>,
}

pub struct TrayState {
    close_to_tray: AtomicBool,
    items: Mutex<Option<TrayItems>>,
}

impl Default for TrayState {
    fn default() -> Self {
        Self {
            close_to_tray: AtomicBool::new(true),
            items: Mutex::new(None),
        }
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

fn labels_for(language: &str) -> (&'static str, &'static str, &'static str) {
    match language {
        "zh" => ("顯示 Velour", "暫停全部下載", "結束 Velour"),
        "en" => ("Show Velour", "Pause All Downloads", "Quit Velour"),
        "ja" => ("Velour を表示", "すべてのダウンロードを一時停止", "Velour を終了"),
        "th" => ("แสดง Velour", "หยุดการดาวน์โหลดทั้งหมดชั่วคราว", "ออกจาก Velour"),
        _ => ("显示 Velour", "暂停全部下载", "退出 Velour"),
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
    let (show_label, pause_label, quit_label) = labels_for("zh-Hans");
    let show = MenuItem::with_id(app, "tray_show", show_label, true, None::<&str>)?;
    let pause = MenuItem::with_id(app, "tray_pause_all", pause_label, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tray_quit", quit_label, true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &pause, &quit])?;

    if let Ok(mut slot) = app.state::<TrayState>().items.lock() {
        *slot = Some(TrayItems { show, pause, quit });
    }

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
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
                let _ = app.emit_to("main", "velour-tray-action", "quit");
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
pub fn update_tray_locale(state: tauri::State<'_, TrayState>, language: String) {
    let (show_label, pause_label, quit_label) = labels_for(&language);
    if let Ok(guard) = state.items.lock() {
        if let Some(items) = guard.as_ref() {
            let _ = items.show.set_text(show_label);
            let _ = items.pause.set_text(pause_label);
            let _ = items.quit.set_text(quit_label);
        }
    }
}

#[tauri::command]
pub fn update_tray_status(app: AppHandle, tooltip: String) {
    let text = if tooltip.trim().is_empty() { "Velour" } else { tooltip.trim() };
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(text));
    }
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

    #[test]
    fn tray_labels_cover_all_five_languages() {
        for lang in ["zh-Hans", "zh", "en", "ja", "th"] {
            let (show, pause, quit) = labels_for(lang);
            assert!(!show.is_empty() && !pause.is_empty() && !quit.is_empty());
        }
        assert_eq!(labels_for("en").0, "Show Velour");
    }
}
