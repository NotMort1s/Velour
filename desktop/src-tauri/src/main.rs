#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{atomic::{AtomicBool, Ordering}, mpsc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};
mod file_review;
mod migration;
mod launch;
mod network;
mod update_install;
mod completion;
mod tray;
mod single_instance;

const SAVED_WORKER_EXIT_TIMEOUT: Duration = Duration::from_secs(25);

#[derive(Default)]
struct Core {
    worker: Mutex<Option<Worker>>,
    closing: AtomicBool,
    close_failed: AtomicBool,
}

fn core_executable() -> Result<PathBuf, String> {
    let mut executable = std::env::current_exe().map_err(|err| err.to_string())?;
    executable.set_file_name("velour-core.exe");
    Ok(executable)
}

struct Worker {
    child: Child,
    input: ChildStdin,
    lines: mpsc::Receiver<String>,
    next_id: u64,
    awaiting: Option<u64>,
    shutdown_request: Option<u64>,
    saved: bool,
}

impl Worker {
    fn launch(mode: &migration::LaunchMode<'_>, version: &str) -> Result<Self, String> {
        let (log_dir, work_dir) = match mode {
            migration::LaunchMode::Production { data_dir, log_dir, .. } => (*log_dir, *data_dir),
            migration::LaunchMode::Isolated { profile } => (*profile, *profile),
        };
        std::fs::create_dir_all(log_dir).map_err(|err| err.to_string())?;
        std::fs::create_dir_all(work_dir).map_err(|err| err.to_string())?;
        let errlog = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(log_dir.join("service.log"))
            .map_err(|err| err.to_string())?;
        let mut command = Command::new(core_executable()?);
        match mode {
            migration::LaunchMode::Production { app_dir, .. } => {
                if let Some(dir) = app_dir {
                    command.arg("--app-dir").arg(dir);
                }
            }
            migration::LaunchMode::Isolated { profile } => {
                command.arg("--profile").arg(profile);
            }
        }
        let mut child = command
            .args(["--desktop-version", version])
            .current_dir(work_dir)
            .env("PYTHONUTF8", "1")
            .creation_flags(0x08000000)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(errlog)
            .spawn()
            .map_err(|err| format!("无法启动下载服务。{err}"))?;
        let input = child.stdin.take().expect("piped stdin");
        let output = child.stdout.take().expect("piped stdout");
        let (sender, lines) = mpsc::sync_channel(2);
        thread::spawn(move || {
            for line in BufReader::new(output).lines().map_while(Result::ok) {
                if sender.send(line).is_err() {
                    break;
                }
            }
        });
        Ok(Self { child, input, lines, next_id: 0, awaiting: None, shutdown_request: None, saved: false })
    }

    fn receive(&mut self, id: u64) -> Result<Value, String> {
        let line = self.lines.recv_timeout(Duration::from_secs(30)).map_err(|err| {
            if err == mpsc::RecvTimeoutError::Timeout {
                "下载服务仍在处理。请稍后重试。"
            } else {
                "下载服务已断开。请重新连接。"
            }.to_string()
        })?;
        self.awaiting = None;
        let value: Value = serde_json::from_str(&line).map_err(|_| "下载服务返回了无法读取的消息。")?;
        if value["id"] != id {
            return Err("下载服务返回了不匹配的消息。".into());
        }
        if let Some(error) = value["error"].as_str() {
            return Err(error.to_owned());
        }
        value.get("result").cloned().ok_or_else(|| "下载服务没有返回结果。".into())
    }

    fn request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        if let Some(prior) = self.awaiting {
            let _ = self.receive(prior);
            if self.awaiting.is_some() {
                return Err("上一次操作仍未返回。请稍后核对任务状态。".into());
            }
        }
        self.next_id += 1;
        let id = self.next_id;
        let message = json!({"id": id, "method": method, "params": params}).to_string();
        if message.len() >= 2 * 1024 * 1024 {
            return Err("操作的数据量过大。请减少本次处理的任务数量。".into());
        }
        writeln!(self.input, "{message}").and_then(|_| self.input.flush())
            .map_err(|_| "无法向下载服务发送操作。".to_string())?;
        self.awaiting = Some(id);
        self.receive(id)
    }

    fn shutdown(&mut self) -> Result<(), String> {
        if self.child.try_wait().map_err(|err| err.to_string())?.is_some() {
            if let Some(id) = self.shutdown_request.take() {
                let result = self.receive(id)?;
                self.confirm_saved(result)?;
            }
            return if self.saved { Ok(()) } else { Err("下载服务已退出，未收到保存确认。".into()) };
        }
        if !self.saved {
            let result = if let Some(id) = self.shutdown_request {
                let result = self.receive(id);
                self.shutdown_request = self.awaiting;
                result
            } else {
                let next = self.next_id + 1;
                let result = self.request("app.shutdown", json!({}));
                self.shutdown_request = self.awaiting.filter(|id| *id == next);
                result
            };
            self.confirm_saved(result?)?;
        }
        // The save acknowledgement precedes Python and PyInstaller process cleanup.
        let deadline = Instant::now() + SAVED_WORKER_EXIT_TIMEOUT;
        while self.child.try_wait().map_err(|err| err.to_string())?.is_none() {
            if Instant::now() >= deadline {
                return Err("下载队列已保存，服务仍在退出。".into());
            }
            thread::sleep(Duration::from_millis(50));
        }
        Ok(())
    }

    fn confirm_saved(&mut self, result: Value) -> Result<(), String> {
        if result["saved"] != true {
            return Err("下载服务未确认队列已保存。".into());
        }
        self.saved = true;
        Ok(())
    }

    fn abandon(&mut self) -> Result<(), String> {
        if self.child.try_wait().map_err(|err| err.to_string())?.is_some() {
            return Ok(());
        }
        // Terminate this worker and its descendants (PyInstaller, FFmpeg, and subtitle tools).
        let system = std::env::var_os("SystemRoot").ok_or("无法定位 Windows 系统目录。")?;
        let status = Command::new(PathBuf::from(system).join("System32").join("taskkill.exe"))
            .args(["/PID", &self.child.id().to_string(), "/T", "/F"])
            .creation_flags(0x08000000).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
            .status().map_err(|err| err.to_string())?;
        if !status.success() && self.child.try_wait().map_err(|err| err.to_string())?.is_none() {
            return Err("无法结束下载服务，请重试关闭。".into());
        }
        self.child.wait().map_err(|err| err.to_string())?;
        Ok(())
    }
}

fn communicate(app: &tauri::AppHandle, method: &str, params: Value) -> Result<Value, String> {
    let core = app.state::<Core>();
    let mut worker = core.worker.lock().map_err(|err| err.to_string())?;
    if core.closing.load(Ordering::Acquire) || core.close_failed.load(Ordering::Acquire) {
        return Err("下载服务正在关闭。".into());
    }
    if let Some(current) = worker.as_mut() {
        if current.child.try_wait().map_err(|err| err.to_string())?.is_some() {
            *worker = None;
        } else if current.saved || current.shutdown_request.is_some() {
            return Err("下载服务正在退出，请再次关闭窗口。".into());
        }
    }
    if worker.is_none() {
        if method != "hello" {
            return Err("下载服务尚未连接。".into());
        }
        let profiles = app.state::<migration::Profiles>();
        let mode = profiles.launch_mode()?;
        *worker = Some(Worker::launch(&mode, &app.package_info().version.to_string())?);
    }
    worker.as_mut().expect("worker is initialized").request(method, params)
}

#[tauri::command]
async fn core_request(app: tauri::AppHandle, method: String, params: Value) -> Result<Value, String> {
    if !matches!(method.as_str(), "hello" | "tasks.snapshot" | "tasks.add" | "tasks.submit-draft" | "tasks.action"
        | "tasks.confirm-creator" | "tasks.product" | "tasks.undo-remove" | "tasks.save" | "tasks.open-destination"
        | "browse.previous" | "browse.filters" | "browse.scan" | "browse.scan-status"
        | "browse.options" | "browse.load" | "browse.status" | "browse.credits" | "browse.cancel"
        | "browse.select" | "browse.submit" | "browse.open" | "browse.open-site" | "browse.creator"
        | "tracking.status" | "tracking.refresh" | "tracking.check" | "tracking.cancel"
        | "tracking.identify" | "tracking.scan" | "tracking.resolve" | "tracking.apply"
        | "tracking.author" | "tracking.clear" | "tracking.submit" | "tracking.ignore"
        | "tracking.settings" | "tracking.assign"
        | "settings.get" | "settings.save" | "settings.system-proxy"
        | "settings.translation" | "settings.save-translation" | "settings.site" | "settings.save-site" | "settings.test-site"
        | "updates.startup" | "updates.status" | "updates.check" | "updates.open"
        | "updates.download" | "updates.cancel") {
        return Err("此操作没有开放给界面。".into());
    }
    tauri::async_runtime::spawn_blocking(move || communicate(&app, &method, params))
        .await.map_err(|err| err.to_string())?
}

#[tauri::command]
async fn choose_download_folder(window: tauri::WebviewWindow, language: Option<String>) -> Result<Option<String>, String> {
    pick_path(window, PickerKind::Folder, language).await
}

#[tauri::command]
async fn choose_migration_queue(window: tauri::WebviewWindow, language: Option<String>) -> Result<Option<String>, String> {
    pick_path(window, PickerKind::LegacyQueue, language).await
}

#[tauri::command]
async fn export_queue(app: tauri::AppHandle, window: tauri::WebviewWindow, language: Option<String>) -> Result<Option<Value>, String> {
    let Some(path) = pick_path(window, PickerKind::QueueExport, language).await? else { return Ok(None) };
    tauri::async_runtime::spawn_blocking(move || communicate(&app, "tasks.export", json!({ "path": path })))
        .await.map_err(|err| err.to_string())?.map(Some)
}

#[tauri::command]
async fn export_backup(app: tauri::AppHandle, window: tauri::WebviewWindow, language: Option<String>) -> Result<Option<Value>, String> {
    let Some(path) = pick_path(window, PickerKind::BackupExport, language).await? else { return Ok(None) };
    tauri::async_runtime::spawn_blocking(move || communicate(&app, "settings.export-backup", json!({ "path": path })))
        .await.map_err(|err| err.to_string())?.map(Some)
}

#[tauri::command]
async fn import_backup(app: tauri::AppHandle, window: tauri::WebviewWindow, language: Option<String>) -> Result<Option<Value>, String> {
    let Some(path) = pick_path(window, PickerKind::BackupImport, language).await? else { return Ok(None) };
    tauri::async_runtime::spawn_blocking(move || communicate(&app, "settings.import-backup", json!({ "path": path })))
        .await.map_err(|err| err.to_string())?.map(Some)
}

#[tauri::command]
async fn read_link_files(app: tauri::AppHandle, window: tauri::WebviewWindow, language: Option<String>) -> Result<Option<Value>, String> {
    let paths = pick_paths(window, PickerKind::LinkLists, language).await?;
    if paths.is_empty() { return Ok(None) }
    tauri::async_runtime::spawn_blocking(move || communicate(&app, "tasks.read-link-files", json!({ "paths": paths })))
        .await.map_err(|err| err.to_string())?.map(Some)
}

#[tauri::command]
async fn subtitle_local_files(app: tauri::AppHandle, window: tauri::WebviewWindow, language: Option<String>) -> Result<Option<Value>, String> {
    let paths = pick_paths(window, PickerKind::LocalVideos, language).await?;
    if paths.is_empty() { return Ok(None) }
    tauri::async_runtime::spawn_blocking(move || communicate(&app, "tasks.local-subtitles", json!({ "paths": paths })))
        .await.map_err(|err| err.to_string())?.map(Some)
}

#[derive(Clone, Copy)]
enum PickerKind { Folder, LegacyQueue, QueueExport, BackupExport, BackupImport, LinkLists, LocalVideos, Mixed }

async fn pick_path(window: tauri::WebviewWindow, kind: PickerKind, language: Option<String>) -> Result<Option<String>, String> {
    Ok(pick_paths(window, kind, language).await?.into_iter().next())
}

async fn pick_paths(window: tauri::WebviewWindow, kind: PickerKind, language: Option<String>) -> Result<Vec<String>, String> {
    let locale = match language.as_deref() {
        Some("zh") => 1,
        Some("en") => 2,
        Some("ja") => 3,
        Some("th") => 4,
        _ => 0,
    };
    let failure = ["无法打开 Windows 对话框。", "無法開啟 Windows 對話方塊。", "Could not open the Windows dialog.",
        "Windows ダイアログを開けませんでした。", "เปิดกล่องโต้ตอบของ Windows ไม่ได้"][locale];
    let owner = window.hwnd().map_err(|_| failure)?.0 as isize;
    let (send, mut receive) = tauri::async_runtime::channel(1);
    window.run_on_main_thread(move || {
        let _ = send.try_send(show_picker(owner, kind, locale));
    }).map_err(|_| failure)?;
    receive.recv().await.ok_or(failure)?
        .map_err(|err| format!("{failure} ({})", err.code()))
}

fn show_picker(owner: isize, kind: PickerKind, locale: usize) -> windows::core::Result<Vec<String>> {
    use windows::{
        core::{w, HRESULT, Interface},
        Win32::{
            Foundation::HWND,
            System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_INPROC_SERVER},
            UI::Shell::{
                Common::COMDLG_FILTERSPEC, FileOpenDialog, FileSaveDialog, IFileDialog, IFileOpenDialog, IShellItem,
                FOS_ALLOWMULTISELECT, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FOS_OVERWRITEPROMPT, FOS_PATHMUSTEXIST,
                FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
            },
        },
    };
    const CANCELLED: HRESULT = HRESULT(0x800704C7_u32 as i32);
    // The Tauri window thread already owns the STA and remains alive until the dialog closes.
    unsafe {
        let class = if matches!(kind, PickerKind::QueueExport | PickerKind::BackupExport) { &FileSaveDialog } else { &FileOpenDialog };
        let picker: IFileDialog = CoCreateInstance(class, None, CLSCTX_INPROC_SERVER)?;
        let options = match kind {
            PickerKind::Folder => FOS_PICKFOLDERS,
            PickerKind::LegacyQueue | PickerKind::BackupImport => FOS_FILEMUSTEXIST,
            PickerKind::QueueExport | PickerKind::BackupExport => FOS_OVERWRITEPROMPT,
            PickerKind::Mixed | PickerKind::LinkLists | PickerKind::LocalVideos => FOS_FILEMUSTEXIST | FOS_ALLOWMULTISELECT,
        };
        picker.SetOptions(picker.GetOptions()? | options | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST)?;
        let title = match kind {
            PickerKind::Folder => [
                w!("选择下载目录"), w!("選擇下載目錄"), w!("Choose download folder"),
                w!("ダウンロード先を選択"), w!("เลือกโฟลเดอร์ดาวน์โหลด"),
            ],
            PickerKind::LegacyQueue => [
                w!("选择旧版下载记录"), w!("選擇舊版下載記錄"), w!("Choose legacy download history"),
                w!("旧版のダウンロード履歴を選択"), w!("เลือกประวัติการดาวน์โหลดเวอร์ชันเดิม"),
            ],
            PickerKind::QueueExport => [
                w!("导出任务记录"), w!("匯出任務記錄"), w!("Export task records"),
                w!("タスク履歴をエクスポート"), w!("ส่งออกประวัติงาน"),
            ],
            PickerKind::BackupExport => [
                w!("导出配置备份"), w!("匯出設定備份"), w!("Export Velour backup"),
                w!("バックアップをエクスポート"), w!("ส่งออกข้อมูลสำรอง"),
            ],
            PickerKind::BackupImport => [
                w!("导入配置备份"), w!("匯入設定備份"), w!("Import Velour backup"),
                w!("バックアップをインポート"), w!("นำเข้าข้อมูลสำรอง"),
            ],
            PickerKind::Mixed => [
                w!("添加文件"), w!("新增檔案"), w!("Add files"), w!("ファイルを追加"), w!("เพิ่มไฟล์"),
            ],
            PickerKind::LinkLists => [
                w!("从文件读入链接"), w!("從檔案讀入連結"), w!("Import links from files"),
                w!("ファイルからリンクを読み込む"), w!("นำเข้าลิงก์จากไฟล์"),
            ],
            PickerKind::LocalVideos => [
                w!("为本地视频生成字幕"), w!("為本機影片產生字幕"), w!("Generate subtitles for local videos"),
                w!("ローカル動画から字幕を作成"), w!("สร้างคำบรรยายให้วิดีโอในเครื่อง"),
            ],
        };
        picker.SetTitle(title[locale])?;
        match kind {
            PickerKind::Folder => (),
            PickerKind::LegacyQueue => {
                let label = [w!("Browser 下载记录"), w!("Browser 下載記錄"), w!("Browser download history"),
                    w!("Browser ダウンロード履歴"), w!("ประวัติการดาวน์โหลด Browser")][locale];
                picker.SetFileTypes(&[COMDLG_FILTERSPEC { pszName: label, pszSpec: w!("*.csv") }])?;
            }
            PickerKind::QueueExport => {
                picker.SetFileTypes(&[
                    COMDLG_FILTERSPEC { pszName: w!("CSV"), pszSpec: w!("*.csv") },
                    COMDLG_FILTERSPEC { pszName: w!("JSON"), pszSpec: w!("*.json") },
                ])?;
                picker.SetDefaultExtension(w!("csv"))?;
                picker.SetFileName(w!("Velour-tasks"))?;
            }
            PickerKind::BackupExport | PickerKind::BackupImport => {
                picker.SetFileTypes(&[COMDLG_FILTERSPEC { pszName: w!("Velour Backup JSON"), pszSpec: w!("*.json") }])?;
                if matches!(kind, PickerKind::BackupExport) {
                    picker.SetDefaultExtension(w!("json"))?;
                    picker.SetFileName(w!("Velour-backup"))?;
                }
            }
            PickerKind::Mixed => {
                picker.SetFileTypes(&[COMDLG_FILTERSPEC { pszName: w!("Lists / Videos"),
                    pszSpec: w!("*.txt;*.csv;*.json;*.mp4;*.mkv;*.ts;*.mov;*.m4v;*.webm;*.avi") }])?;
            }
            PickerKind::LinkLists => {
                picker.SetFileTypes(&[COMDLG_FILTERSPEC { pszName: w!("TXT / CSV / JSON"), pszSpec: w!("*.txt;*.csv;*.json") }])?;
            }
            PickerKind::LocalVideos => {
                let label = [w!("视频文件"), w!("影片檔案"), w!("Video files"), w!("動画ファイル"), w!("ไฟล์วิดีโอ")][locale];
                picker.SetFileTypes(&[COMDLG_FILTERSPEC { pszName: label, pszSpec: w!("*.mp4;*.mkv;*.ts;*.mov;*.m4v;*.webm;*.avi") }])?;
            }
        }
        match picker.Show(Some(HWND(owner as *mut _))) {
            Err(err) if err.code() == CANCELLED => return Ok(Vec::new()),
            result => result?,
        }
        let path_of = |item: IShellItem| -> windows::core::Result<String> {
            let name = item.GetDisplayName(SIGDN_FILESYSPATH)?;
            let path = name.to_string();
            CoTaskMemFree(Some(name.0.cast()));
            path.map_err(Into::into)
        };
        if matches!(kind, PickerKind::Mixed | PickerKind::LinkLists | PickerKind::LocalVideos) {
            let items = picker.cast::<IFileOpenDialog>()?.GetResults()?;
            return (0..items.GetCount()?).map(|index| path_of(items.GetItemAt(index)?)).collect();
        }
        Ok(vec![path_of(picker.GetResult()?)?])
    }
}

fn save_and_stop(app: &tauri::AppHandle) -> Result<(), String> {
    let core = app.state::<Core>();
    let mut worker = core.worker.lock().map_err(|err| err.to_string())?;
    if let Some(current) = worker.as_mut() {
        current.shutdown()?;
    }
    *worker = None;
    Ok(())
}

fn request_close(app: tauri::AppHandle) {
    if app.state::<Core>().closing.swap(true, Ordering::AcqRel) {
        return;
    }
    let _ = app.emit("uav-closing", ());
    tauri::async_runtime::spawn_blocking(move || match save_and_stop(&app) {
        Ok(()) => app.exit(0),
        Err(error) => {
            let core = app.state::<Core>();
            let (saved, waiting) = core.worker.lock().ok().and_then(|worker| {
                worker.as_ref().map(|current| (current.saved, current.awaiting.is_some()))
            }).unwrap_or_default();
            core.close_failed.store(true, Ordering::Release);
            core.closing.store(false, Ordering::Release);
            let _ = app.emit("uav-close-failed", json!({"message": error, "saved": saved, "waiting": waiting}));
        }
    });
}

#[tauri::command]
async fn resolve_close(app: tauri::AppHandle, abandon: bool) -> Result<(), String> {
    let core = app.state::<Core>();
    if !core.close_failed.load(Ordering::Acquire) {
        return Err("没有待处理的关闭失败。".into());
    }
    if !abandon {
        request_close(app);
        return Ok(());
    }
    if core.closing.swap(true, Ordering::AcqRel) {
        return Err("下载服务正在关闭。".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let core = app.state::<Core>();
        let result = (|| {
            let mut worker = core.worker.lock().map_err(|err| err.to_string())?;
            if let Some(current) = worker.as_mut() {
                current.abandon()?;
            }
            *worker = None;
            Ok(())
        })();
        if result.is_ok() {
            app.exit(0);
        } else {
            core.closing.store(false, Ordering::Release);
        }
        result
    }).await.map_err(|err| err.to_string())?
}

#[derive(Default)]
struct StartupDraft(Mutex<Option<Value>>);

#[tauri::command]
fn take_startup_draft(draft: tauri::State<'_, StartupDraft>) -> Option<Value> {
    draft.0.lock().ok()?.take()
}

#[tauri::command]
fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[tauri::command]
fn window_minimize(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Ok(());
    }
    window.minimize().map_err(|err| err.to_string())
}

#[tauri::command]
fn window_toggle_maximize(window: tauri::WebviewWindow) -> Result<bool, String> {
    if window.label() != "main" {
        return Ok(false);
    }
    let next = !window.is_maximized().unwrap_or(false);
    if next {
        window.maximize().map_err(|err| err.to_string())?;
    } else {
        window.unmaximize().map_err(|err| err.to_string())?;
    }
    Ok(next)
}

#[tauri::command]
fn window_is_maximized(window: tauri::WebviewWindow) -> bool {
    window.label() == "main" && window.is_maximized().unwrap_or(false)
}

#[tauri::command]
fn window_start_drag(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Ok(());
    }
    window.start_dragging().map_err(|err| err.to_string())
}

#[tauri::command]
fn window_close(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Ok(());
    }
    window.close().map_err(|err| err.to_string())
}

#[tauri::command]
fn set_window_theme(window: tauri::WebviewWindow, theme: String) -> Result<(), String> {
    if window.label() != "main" {
        return Ok(());
    }
    let target = match theme.as_str() {
        "light" => Some(tauri::Theme::Light),
        "dark" => Some(tauri::Theme::Dark),
        _ => None,
    };
    window.set_theme(target).map_err(|err| err.to_string())
}

fn main() {
    let launch::LaunchOptions { profile, url, destination } = launch::LaunchOptions::parse(std::env::args_os().skip(1));
    let Some(_instance_guard) = single_instance::acquire(profile.as_deref()) else {
        return;
    };
    let initial = (url.is_some() || destination.is_some()).then(|| json!({"url": url, "destination": destination}));
    tauri::Builder::default()
        .manage(Core::default())
        .manage(file_review::Pending::default())
        .manage(completion::Completion::default())
        .manage(tray::TrayState::default())
        .manage(StartupDraft(Mutex::new(initial)))
        .setup(move |app| {
            if let Some(window) = app.get_webview_window("main") {
                file_review::install(&window)?;
            }
            tray::install(app)?;
            let app_dir = std::env::current_exe().ok().and_then(|exe| exe.parent().map(Path::to_path_buf));
            app.manage(migration::Profiles::new(app.path().app_local_data_dir()?, profile, app_dir));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            network::active_tun,
            app_version, window_minimize, window_toggle_maximize, window_is_maximized,
            window_start_drag, window_close, set_window_theme,
            file_review::pick_files, file_review::finish_files,
            core_request, choose_download_folder, choose_migration_queue, export_queue, export_backup, import_backup, read_link_files, subtitle_local_files,
            resolve_close, take_startup_draft,
            migration::migration_status, migration::migration_prepare, migration::migration_select,
            update_install::desktop_update_supported, update_install::desktop_update_install,
            completion::show_completion, completion::completion_content, completion::present_completion,
            completion::act_on_completion,
            tray::set_close_to_tray, tray::update_tray_locale, tray::update_tray_status, tray::quit_app,
        ])
        .on_window_event(|window, event| {
            if window.label() == "main" {
                match event {
                    tauri::WindowEvent::Resized(_) => {
                        let maximized = window.is_maximized().unwrap_or(false);
                        let _ = window.emit("velour-window-maximized", maximized);
                    }
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let app = window.app_handle();
                        if app.state::<tray::TrayState>().should_hide_to_tray()
                            && !app.state::<Core>().closing.load(Ordering::Acquire)
                        {
                            let _ = window.hide();
                        } else {
                            let _ = app.emit_to("main", "velour-tray-action", "quit");
                        }
                    }
                    _ => {}
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("Unable to run Velour");
}
