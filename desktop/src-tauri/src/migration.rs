use serde_json::{json, Value};
use std::{fs, io::ErrorKind, os::windows::process::CommandExt, path::{Path, PathBuf}, process::Command};
use tauri::Manager;

const PROFILE_MARKER: &str = ".uav-migrated-profile";
const STARTUP_MARKER: &str = "use-migrated-profile";

pub(crate) struct Profiles {
    pub(crate) original: PathBuf,
    pub(crate) current: PathBuf,
    migrated: PathBuf,
    explicit: bool,
}

impl Profiles {
    pub(crate) fn new(original: PathBuf, explicit: Option<PathBuf>) -> Self {
        let migrated = original.with_extension("uav-browser-preview-migrated");
        let current = explicit.clone().unwrap_or_else(|| {
            if original.join(STARTUP_MARKER).is_file() && migrated.join(PROFILE_MARKER).is_file() {
                migrated.clone()
            } else {
                original.clone()
            }
        });
        Self { original, current, migrated, explicit: explicit.is_some() }
    }

    pub(crate) fn launch_path(&self) -> Result<&Path, String> {
        if self.current != self.original && !self.current.join(PROFILE_MARKER).is_file() {
            return Err("找不到已迁移的预览数据目录。".into());
        }
        Ok(&self.current)
    }

    fn status(&self) -> Value {
        let report = fs::read(self.migrated.join("migration-report.json")).ok()
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
        json!({
            "current": if self.current == self.original { "original" } else { "migrated" },
            "next": if self.original.join(STARTUP_MARKER).is_file() && self.migrated.join(PROFILE_MARKER).is_file() {
                "migrated"
            } else { "original" },
            "ready": self.migrated.join(PROFILE_MARKER).is_file(),
            "managed": !self.explicit,
            "report": report,
            "source": std::env::var_os("APPDATA").map(|root| PathBuf::from(root).join("UAV Downloader").join("download_queue.csv")),
        })
    }
}

#[tauri::command]
pub(crate) fn migration_status(app: tauri::AppHandle) -> Value {
    app.state::<Profiles>().status()
}

#[tauri::command]
pub(crate) async fn migration_prepare(app: tauri::AppHandle, queue: PathBuf, include_credentials: bool) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let profile = app.state::<Profiles>();
        if profile.explicit || profile.migrated.exists() {
            return Err("已存在迁移副本。请先在副本中核对数据。".into());
        }
        if !queue.is_absolute() || !queue.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("csv")) {
            return Err("请选择旧版 Browser 的下载记录 CSV 文件。".into());
        }
        let mut command = Command::new(crate::core_executable()?);
        command.args(["--prepare-legacy-profile"]).arg(queue)
            .arg("--profile").arg(&profile.migrated)
            .args(["--hold-startup", "--migration-report"])
            .env("PYTHONUTF8", "1")
            .creation_flags(0x08000000);
        if include_credentials {
            command.arg("--include-credentials");
        }
        let output = command.output().map_err(|err| err.to_string())?;
        let report: Value = serde_json::from_slice(&output.stdout)
            .map_err(|_| "迁移服务未返回可读报告。请检查数据目录权限后重试。".to_string())?;
        if !output.status.success() {
            return Err(report["error"].as_str().unwrap_or("复制失败，请关闭旧版 Browser 后重试。").into());
        }
        Ok(report)
    }).await.map_err(|err| err.to_string())?
}

#[tauri::command]
pub(crate) fn migration_select(app: tauri::AppHandle, migrated: bool) -> Result<Value, String> {
    let profiles = app.state::<Profiles>();
    if profiles.explicit {
        return Err("当前从单独指定的配置启动，请使用默认启动入口切换。".into());
    }
    let marker = profiles.original.join(STARTUP_MARKER);
    if migrated {
        if !profiles.migrated.join(PROFILE_MARKER).is_file() {
            return Err("请先建立迁移副本。".into());
        }
        fs::create_dir_all(&profiles.original).map_err(|err| err.to_string())?;
        fs::OpenOptions::new().create(true).write(true).truncate(false).open(marker)
            .map_err(|err| err.to_string())?;
    } else if let Err(err) = fs::remove_file(marker) {
        if err.kind() != ErrorKind::NotFound {
            return Err(err.to_string());
        }
    }
    Ok(profiles.status())
}
