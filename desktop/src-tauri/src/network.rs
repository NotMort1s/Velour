use windows::Win32::NetworkManagement::{
    IpHelper::{FreeMibTable, GetIfTable2},
    Ndis::IfOperStatusUp,
};

fn is_tun(description: &str) -> bool {
    description.to_ascii_lowercase().split(|c: char| !c.is_ascii_alphanumeric())
        .any(|s| matches!(s, "tun" | "wintun" | "wireguard" | "mihomo" | "clash" | "tailscale" | "warp")
            || s.strip_prefix("tun").is_some_and(|rest| !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit()))
            || s.strip_prefix("utun").is_some_and(|rest| rest.bytes().all(|b| b.is_ascii_digit())))
}

// Only report adapter presence. A TUN device has no HTTP proxy endpoint.
fn detect_active_tun() -> Option<bool> {
    let mut table = std::ptr::null_mut();
    // GetIfTable2 owns one allocation containing NumEntries consecutive rows.
    unsafe {
        if GetIfTable2(&mut table).is_err() || table.is_null() {
            return None;
        }
        let rows = std::slice::from_raw_parts(
            std::ptr::addr_of!((*table).Table).cast::<windows::Win32::NetworkManagement::IpHelper::MIB_IF_ROW2>(),
            (*table).NumEntries as usize,
        );
        let found = rows.iter().any(|row| {
            row.OperStatus == IfOperStatusUp && [&row.Description[..], &row.Alias[..]].iter().any(|s| {
                let name = s.split(|ch| *ch == 0).next().unwrap_or_default();
                is_tun(&String::from_utf16_lossy(name))
            })
        });
        FreeMibTable(table.cast());
        Some(found)
    }
}

#[tauri::command]
pub async fn active_tun() -> Option<bool> {
    tauri::async_runtime::spawn_blocking(detect_active_tun).await.ok().flatten()
}

#[cfg(test)]
mod tests {
    #[test]
    fn distinguishes_tun_from_unrelated_adapters() {
        assert!(super::is_tun("sing-tun Tunnel"));
        assert!(super::is_tun("Wintun Userspace Tunnel"));
        assert!(super::is_tun("tun0"));
        assert!(super::is_tun("utun3"));
        assert!(super::is_tun("Tailscale Tunnel"));
        assert!(!super::is_tun("tunnel"));
        assert!(!super::is_tun("iTunes"));
        assert!(!super::is_tun("WAN Miniport (IPv6)"));
        assert!(!super::is_tun("Hyper-V Virtual Ethernet Adapter"));
    }
}
