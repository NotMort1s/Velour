from velour.core import config, preferences
from velour.entrypoints.workbench import Workbench


def test_tracking_auto_check_and_tray_preferences_persist(tmp_path, monkeypatch):
    monkeypatch.setenv("APPDATA", str(tmp_path / "roaming"))
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "local"))

    app = Workbench(tmp_path / "profile", isolated=True)
    try:
        hello = app.execute("hello", {"protocol": 5})
        assert hello["closeToTray"] is True
        assert hello["notifyOnTrackingNew"] is True

        initial = app.execute("settings.get", {})
        assert initial["subscription_auto_check_minutes"] == 0
        assert initial["close_to_tray"] is True
        assert initial["notify_on_tracking_new"] is True

        # Wait for initial startup tracking task to settle before saving tracking group
        tracking = app._tracking()
        if tracking.active is not None:
            tracking.active.result(timeout=5)
            tracking._collect()

        saved_tracking = app.execute(
            "settings.save",
            {"group": "tracking", "values": {"subscription_auto_check_minutes": 60}},
        )
        assert saved_tracking["subscription_auto_check_minutes"] == 60
        status = tracking.status(None)
        assert status["nextAutoCheckAt"] is not None

        saved_notif = app.execute(
            "settings.save",
            {
                "group": "notifications",
                "values": {"close_to_tray": False, "notify_on_tracking_new": False},
            },
        )
        assert saved_notif["close_to_tray"] is False
        assert saved_notif["notify_on_tracking_new"] is False
        assert config.get_close_to_tray() is False
        assert config.get_notify_on_tracking_new() is False

        # Turning off auto-check clears the scheduled timer
        saved_off = app.execute(
            "settings.save",
            {"group": "tracking", "values": {"subscription_auto_check_minutes": 0}},
        )
        assert saved_off["subscription_auto_check_minutes"] == 0
        assert tracking.status(None)["nextAutoCheckAt"] is None
    finally:
        app.execute("app.shutdown", {})


def test_settings_backup_export_and_import_roundtrip(tmp_path, monkeypatch):
    monkeypatch.setenv("APPDATA", str(tmp_path / "roaming"))
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "local"))

    backup_file = tmp_path / "velour-backup.json"
    app = Workbench(tmp_path / "profile", isolated=True)
    try:
        app.execute("hello", {"protocol": 5})
        app.execute(
            "settings.save",
            {"group": "notifications", "values": {"close_to_tray": False, "notify_on_tracking_new": False}},
        )
        exported = app.execute("settings.export-backup", {"path": str(backup_file)})
        assert exported["path"] == str(backup_file)
        assert backup_file.is_file()

        # Mutate prefs then restore from backup
        app.execute(
            "settings.save",
            {"group": "notifications", "values": {"close_to_tray": True, "notify_on_tracking_new": True}},
        )
        restored = app.execute("settings.import-backup", {"path": str(backup_file)})
        assert restored["preferences"]["close_to_tray"] is False
        assert restored["preferences"]["notify_on_tracking_new"] is False
    finally:
        app.execute("app.shutdown", {})
