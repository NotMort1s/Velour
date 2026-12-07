use sha2::{Digest, Sha256};
use std::{
    fmt::Write,
    fs::{File, OpenOptions},
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    os::windows::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    process::Command,
    sync::atomic::Ordering,
};
use tauri::{Emitter, Manager};

const INSTALLER_NAME: &str = "UAV_Browser_SpaceUI_x64_Setup.exe";

#[tauri::command]
pub(crate) fn desktop_update_supported() -> bool {
    std::env::current_exe().ok().is_some_and(|exe| exe.with_file_name("uninstall.exe").is_file())
}

fn verified_installer(root: &Path, package: &serde_json::Value) -> Result<(PathBuf, File), String> {
    let invalid = || "更新安装包不存在或未通过完整性检查。".to_string();
    let path = PathBuf::from(package["path"].as_str().ok_or_else(invalid)?)
        .canonicalize().map_err(|_| invalid())?;
    let base = root.join("updates").canonicalize().map_err(|_| invalid())?;
    if path.parent().and_then(Path::parent) != Some(base.as_path())
        || path.file_name().and_then(|name| name.to_str()) != Some(INSTALLER_NAME) {
        return Err(invalid());
    }
    // Keep the handle through process creation so neither writes nor replacement can
    // race verification and launching the installer.
    let mut file = OpenOptions::new().read(true).share_mode(1).open(&path).map_err(|_| invalid())?;
    let size = file.metadata().map_err(|_| invalid())?.len();
    if package["size"].as_u64() != Some(size) || size <= 3_000_000 || size > 512 * 1024 * 1024 {
        return Err(invalid());
    }
    let mut magic = [0; 2];
    file.read_exact(&mut magic).map_err(|_| invalid())?;
    if &magic != b"MZ" {
        return Err(invalid());
    }
    file.seek(SeekFrom::Start(0)).map_err(|_| invalid())?;
    let mut sha = Sha256::new();
    let mut reader = BufReader::new(&mut file);
    loop {
        let chunk = reader.fill_buf().map_err(|_| invalid())?;
        if chunk.is_empty() { break; }
        sha.update(chunk);
        let size = chunk.len();
        reader.consume(size);
    }
    let mut digest = String::with_capacity(64);
    for byte in sha.finalize() {
        write!(digest, "{byte:02x}").map_err(|_| invalid())?;
    }
    if package["sha256"].as_str() != Some(digest.as_str()) {
        return Err(invalid());
    }
    Ok((path, file))
}

#[tauri::command]
pub(crate) async fn desktop_update_install(app: tauri::AppHandle) -> Result<(), String> {
    if !desktop_update_supported() {
        return Err("免安装版请从发布页下载并解压新版本。".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let core = app.state::<crate::Core>();
        if core.closing.swap(true, Ordering::AcqRel) {
            return Err("下载服务正在关闭。".into());
        }
        let _ = app.emit("uav-closing", ());
        let result = (|| {
            let profiles = app.state::<crate::migration::Profiles>();
            let root = profiles.launch_path()?;
            let info = {
                let mut worker = core.worker.lock().map_err(|err| err.to_string())?;
                worker.as_mut().ok_or("下载服务尚未连接。")?
                    .request("updates.install-info", serde_json::json!({}))?
            };
            let (installer, _lock) = verified_installer(root, &info)?;
            crate::save_and_stop(&app)?;
            Command::new(&installer).spawn().map_err(|err| format!("无法启动更新安装程序。{err}"))?;
            app.exit(0);
            Ok(())
        })();
        if let Err(ref error) = result {
            core.closing.store(false, Ordering::Release);
            let _ = app.emit("uav-close-failed", error);
        }
        result
    }).await.map_err(|err| err.to_string())?
}
