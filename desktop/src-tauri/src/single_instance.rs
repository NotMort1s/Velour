use std::path::Path;
use sha2::{Digest, Sha256};
use windows::{
    core::{w, HSTRING},
    Win32::{
        Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, HANDLE},
        System::Threading::CreateMutexW,
        UI::WindowsAndMessaging::{FindWindowW, SetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOW},
    },
};

pub struct InstanceGuard(HANDLE);

impl Drop for InstanceGuard {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

fn mutex_name(profile: Option<&Path>) -> String {
    match profile {
        None => "Local\\VelourDesktopSingleInstance".to_string(),
        Some(path) => {
            let mut hasher = Sha256::new();
            hasher.update(path.to_string_lossy().to_lowercase().as_bytes());
            let hex: String = hasher.finalize().iter().take(8).map(|b| format!("{b:02x}")).collect();
            format!("Local\\VelourDesktopSingleInstance_{hex}")
        }
    }
}

fn wake_existing_window() {
    unsafe {
        if let Ok(hwnd) = FindWindowW(None, w!("Velour")) {
            if !hwnd.0.is_null() {
                let _ = ShowWindow(hwnd, SW_SHOW);
                let _ = ShowWindow(hwnd, SW_RESTORE);
                let _ = SetForegroundWindow(hwnd);
            }
        }
    }
}

/// Acquire a per-profile Windows named mutex. Returns `None` when another
/// Velour instance is already running (after waking its main window).
pub fn acquire(profile: Option<&Path>) -> Option<InstanceGuard> {
    let name = HSTRING::from(mutex_name(profile));
    unsafe {
        let handle = CreateMutexW(None, false, &name).ok()?;
        if GetLastError() == ERROR_ALREADY_EXISTS {
            let _ = CloseHandle(handle);
            wake_existing_window();
            return None;
        }
        Some(InstanceGuard(handle))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mutex_name_isolates_preview_profiles_from_production() {
        let prod = mutex_name(None);
        let a = mutex_name(Some(Path::new(r"C:\Temp\ProfileA")));
        let b = mutex_name(Some(Path::new(r"C:\Temp\ProfileB")));
        assert_eq!(prod, "Local\\VelourDesktopSingleInstance");
        assert_ne!(prod, a);
        assert_ne!(a, b);
    }
}
