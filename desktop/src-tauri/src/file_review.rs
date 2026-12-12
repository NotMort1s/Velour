// Only the Windows picker and WebView2 File objects may supply local paths.
use super::{communicate, pick_paths, PickerKind};
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{Emitter, Manager};
use webview2_com::{
    Microsoft::Web::WebView2::Win32::{ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs2},
    CoTaskMemPWSTR, WebMessageReceivedEventHandler,
};
use windows::core::{Interface, PWSTR};

#[derive(Default)]
pub struct Pending(Mutex<(u64, Vec<String>)>);

fn stage(window: &tauri::WebviewWindow, paths: Vec<String>) -> Result<(), String> {
    if paths.is_empty() { return Ok(()); }
    let state = window.state::<Pending>();
    let mut pending = state.0.lock().map_err(|_| "文件预览不可用")?;
    pending.0 += 1;
    pending.1 = paths;
    window.emit("uav-file-review", json!({"id": pending.0, "paths": pending.1}))
        .map_err(|err| err.to_string())
}

pub fn install(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    let app = window.app_handle().clone();
    window.with_webview(move |view| unsafe {
        let Ok(core) = view.controller().CoreWebView2() else { return };
        let mut token = 0;
        let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let Ok(objects) = args.cast::<ICoreWebView2WebMessageReceivedEventArgs2>() else { return Ok(()) };
            let Ok(files) = objects.AdditionalObjects() else { return Ok(()) };
            let mut count = 0;
            files.Count(&mut count)?;
            if count == 0 { return Ok(()); }
            let mut value = PWSTR::null();
            if args.TryGetWebMessageAsString(&mut value).is_err() { return Ok(()); }
            if CoTaskMemPWSTR::from(value).to_string() != "uav-file-drop" { return Ok(()); }
            let mut source = PWSTR::null();
            args.Source(&mut source)?;
            let origin = CoTaskMemPWSTR::from(source).to_string();
            if !origin.starts_with("http://tauri.localhost/") && !origin.starts_with("https://tauri.localhost/")
                && !(cfg!(debug_assertions) && origin.starts_with("http://127.0.0.1:1437/")) {
                return Ok(());
            }
            let mut paths = Vec::new();
            for index in 0..count {
                let file = files.GetValueAtIndex(index)?.cast::<ICoreWebView2File>()?;
                let mut path = PWSTR::null();
                file.Path(&mut path)?;
                let path = CoTaskMemPWSTR::from(path).to_string();
                if !path.is_empty() { paths.push(path); }
            }
            if let Some(main) = app.get_webview_window("main") {
                let _ = stage(&main, paths);
            }
            Ok(())
        }));
        if core.add_WebMessageReceived(&handler, &mut token).is_err() {
            eprintln!("Could not initialize file drops");
        }
    })
}

#[tauri::command]
pub async fn pick_files(window: tauri::WebviewWindow, language: Option<String>) -> Result<(), String> {
    let paths = pick_paths(window.clone(), PickerKind::Mixed, language).await?;
    stage(&window, paths)
}

#[tauri::command]
pub async fn finish_files(app: tauri::AppHandle, id: u64, accepted: bool, destination: Option<String>) -> Result<Value, String> {
    let paths = {
        let state = app.state::<Pending>();
        let mut pending = state.0.lock().map_err(|_| "文件预览不可用")?;
        if pending.0 != id || pending.1.is_empty() { return Err("文件预览已失效".into()); }
        std::mem::take(&mut pending.1)
    };
    if !accepted { return Ok(Value::Null); }
    tauri::async_runtime::spawn_blocking(move || {
        communicate(&app, "tasks.import-files", json!({"paths": paths, "destination": destination}))
    }).await.map_err(|err| err.to_string())?
}
