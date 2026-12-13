use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use semver::Version;
use sha2::{Digest, Sha256};
use std::{
    fmt::Write,
    ffi::OsString,
    fs::{File, OpenOptions},
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    os::windows::fs::OpenOptionsExt,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::Command,
    sync::atomic::Ordering,
};
use tauri::{Emitter, Manager};

const INSTALLER_NAME: &str = "Velour_x64_Setup.exe";
const SIGNATURE_NAME: &str = "Velour_x64_Setup.exe.sig";
const UPDATE_KEY: Option<&str> = option_env!("VELOUR_UPDATE_PUBLIC_KEY");

fn decode_envelope(value: &str) -> Result<String, ()> {
    let bytes = STANDARD.decode(value.trim()).map_err(|_| ())?;
    String::from_utf8(bytes).map_err(|_| ())
}

fn release_key() -> Option<PublicKey> {
    PublicKey::decode(&decode_envelope(UPDATE_KEY?).ok()?).ok()
}

#[tauri::command]
pub(crate) fn desktop_update_supported() -> &'static str {
    let installed = std::env::current_exe().ok().is_some_and(|exe| exe.with_file_name("uninstall.exe").is_file());
    if !installed { "portable" }
    else if release_key().is_some() { "signed" }
    else { "unconfigured" }
}

fn verified_installer(root: &Path, package: &serde_json::Value, key: &PublicKey, current: &Version) -> Result<(PathBuf, File), String> {
    let invalid = || "更新安装包不存在或未通过完整性检查。".to_string();
    let signature_invalid = || "更新安装包未通过发布签名校验。".to_string();
    let expect_version = package["version"].as_str().ok_or_else(signature_invalid)?;
    let version = Version::parse(expect_version).map_err(|_| signature_invalid())?;
    if &version <= current || !version.pre.is_empty() || !version.build.is_empty() {
        return Err("更新版本必须高于当前安装版本。".into());
    }
    let path = PathBuf::from(package["path"].as_str().ok_or_else(invalid)?)
        .canonicalize().map_err(|_| invalid())?;
    let base = root.join("updates").canonicalize().map_err(|_| invalid())?;
    if path.parent().and_then(Path::parent) != Some(base.as_path())
        || path.file_name().and_then(|name| name.to_str()) != Some(INSTALLER_NAME) {
        return Err(invalid());
    }
    let signature_path = path.with_file_name(SIGNATURE_NAME);
    if signature_path.canonicalize().map_err(|_| signature_invalid())? != signature_path {
        return Err(signature_invalid());
    }
    let mut signature_text = String::new();
    File::open(signature_path).map_err(|_| signature_invalid())?.take(4097)
        .read_to_string(&mut signature_text).map_err(|_| signature_invalid())?;
    if signature_text.len() > 4096 {
        return Err(signature_invalid());
    }
    let signature_data = decode_envelope(&signature_text).map_err(|_| signature_invalid())?;
    let signature = Signature::decode(&signature_data).map_err(|_| signature_invalid())?;
    let mut verifier = key.verify_stream(&signature).map_err(|_| signature_invalid())?;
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
        verifier.update(chunk);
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
    verifier.finalize().map_err(|_| signature_invalid())?;
    let trusted = signature.trusted_comment();
    let versions: Vec<_> = trusted.split('\t').filter_map(|field| field.strip_prefix("version:")).collect();
    let files: Vec<_> = trusted.split('\t').filter_map(|field| field.strip_prefix("file:")).collect();
    if versions != [expect_version] || files != [INSTALLER_NAME] {
        return Err("安装包签名中的版本或文件名与发布记录不一致。".into());
    }
    Ok((path, file))
}

#[tauri::command]
pub(crate) async fn desktop_update_install(app: tauri::AppHandle) -> Result<(), String> {
    match desktop_update_supported() {
        "portable" => return Err("免安装版请从发布页下载并解压新版本。".into()),
        "unconfigured" => return Err("当前构建没有配置发布签名公钥，请从发布页获取新版本。".into()),
        _ => {}
    }
    tauri::async_runtime::spawn_blocking(move || {
        let core = app.state::<crate::Core>();
        if core.close_failed.load(Ordering::Acquire) || core.closing.swap(true, Ordering::AcqRel) {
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
            let key = release_key().ok_or("缺少有效的发布签名公钥。")?;
            let (installer, _lock) = verified_installer(root, &info, &key, &app.package_info().version)?;
            let executable = std::env::current_exe().map_err(|err| err.to_string())?;
            let folder = executable.parent().ok_or("无法定位当前安装目录。")?;
            // NSIS requires /D= to be last and unquoted, including on paths with spaces.
            let mut destination = OsString::from("/D=");
            destination.push(folder.as_os_str());
            crate::save_and_stop(&app)?;
            // /P runs NSIS in passive mode (single progress bar, zero wizard clicks,
            // automatic overwrite and relaunch); /UPDATE preserves update semantics.
            Command::new(&installer).args(["/P", "/UPDATE"]).raw_arg(destination).spawn()
                .map_err(|err| format!("无法启动更新安装程序。{err}"))?;
            app.exit(0);
            Ok(())
        })();
        if let Err(ref error) = result {
            core.closing.store(false, Ordering::Release);
            let _ = app.emit("uav-update-close-failed", error);
        }
        result
    }).await.map_err(|err| err.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passive_update_flags_and_names_match_release_assets() {
        assert_eq!(INSTALLER_NAME, "Velour_x64_Setup.exe");
        assert_eq!(SIGNATURE_NAME, "Velour_x64_Setup.exe.sig");
    }
}
