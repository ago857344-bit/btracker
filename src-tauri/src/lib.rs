mod domain;

use chrono::Utc;
use domain::{summarize_syllabus, DocumentEnvelope, SyllabusSeed, SyllabusSummary};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const TRAY_ID: &str = "btracker-tray";
const MAIN_WINDOW: &str = "main";
const HUD_WINDOW: &str = "mini-hud";
const DEFAULT_TRAY_TOOLTIP: &str = "BTracker — JEE Prep";
const MAX_DAILY_BACKUPS: usize = 7;

struct Repository(Mutex<()>);

fn backups_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("backups");
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    Ok(directory)
}

fn is_safe_backup_name(name: &str) -> bool {
    let Some(rest) = name.strip_prefix("tracker-state-") else {
        return false;
    };
    let Some(date) = rest.strip_suffix(".json") else {
        return false;
    };
    date.len() == 10
        && date
            .bytes()
            .enumerate()
            .all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() })
        && chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").is_ok()
}

fn write_daily_backup(dir: &Path, date_key: &str, encoded: &[u8]) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let name = format!("tracker-state-{date_key}.json");
    if !is_safe_backup_name(&name) {
        return Err("Invalid backup date key".into());
    }
    let target = dir.join(name);
    if !target.exists() {
        write_state_file(&target, encoded)?;
    }
    prune_backups(dir, MAX_DAILY_BACKUPS);
    Ok(())
}

fn list_backup_names(dir: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .filter_map(Result::ok)
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| is_safe_backup_name(name))
        .collect();
    names.sort();
    names.reverse();
    names
}

fn prune_backups(dir: &Path, keep: usize) {
    let names = list_backup_names(dir);
    for stale in names.into_iter().skip(keep) {
        let _ = fs::remove_file(dir.join(stale));
    }
}

fn open_directory(path: &Path) {
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("open").arg(path).spawn();
    #[cfg(target_os = "windows")]
    let _ = std::process::Command::new("explorer").arg(path).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let _ = std::process::Command::new("xdg-open").arg(path).spawn();
}

fn state_path(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    Ok(directory.join("tracker-state.json"))
}

fn read_envelope(path: &Path) -> Result<DocumentEnvelope, String> {
    let source = fs::read_to_string(path).map_err(|error| error.to_string())?;
    serde_json::from_str(&source).map_err(|error| format!("Saved tracker data is invalid: {error}"))
}

/// Reads the document, falling back to the in-flight temp file if a crash left
/// the primary file unreadable after the new bytes were already fsynced.
fn load_envelope(path: &Path) -> Result<DocumentEnvelope, String> {
    match read_envelope(path) {
        Ok(envelope) => Ok(envelope),
        Err(primary_error) => {
            let temporary = path.with_extension("json.tmp");
            if temporary.exists() {
                if let Ok(envelope) = read_envelope(&temporary) {
                    let _ = fs::rename(&temporary, path);
                    return Ok(envelope);
                }
            }
            Err(primary_error)
        }
    }
}

/// Atomically replaces the state document: fsync the temp file, rename it over
/// the target, then fsync the directory so the rename itself survives a crash.
fn write_state_file(path: &Path, encoded: &[u8]) -> Result<(), String> {
    let temporary = path.with_extension("json.tmp");
    let mut file = fs::File::create(&temporary).map_err(|error| error.to_string())?;
    if let Err(error) = file.write_all(encoded).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&temporary);
        return Err(error.to_string());
    }
    drop(file);
    fs::rename(&temporary, path).map_err(|error| error.to_string())?;
    #[cfg(unix)]
    if let Some(directory) = path.parent() {
        if let Ok(handle) = fs::File::open(directory) {
            let _ = handle.sync_all();
        }
    }
    Ok(())
}

#[tauri::command]
fn load_state(
    app: AppHandle,
    repository: State<'_, Repository>,
) -> Result<Option<serde_json::Value>, String> {
    let _guard = repository
        .0
        .lock()
        .map_err(|_| "State repository lock failed")?;
    let path = state_path(&app)?;
    if !path.exists() && !path.with_extension("json.tmp").exists() {
        return Ok(None);
    }
    let envelope = load_envelope(&path)?;
    Ok(Some(envelope.payload))
}

#[tauri::command]
fn save_state(
    app: AppHandle,
    state: serde_json::Value,
    repository: State<'_, Repository>,
) -> Result<(), String> {
    if !state.is_object() {
        return Err("Tracker state must be a JSON object".into());
    }
    let _guard = repository
        .0
        .lock()
        .map_err(|_| "State repository lock failed")?;
    let version = state
        .get("stateVersion")
        .and_then(serde_json::Value::as_u64)
        .and_then(|v| u32::try_from(v).ok())
        .unwrap_or(4);
    let envelope = DocumentEnvelope {
        state_version: version,
        saved_at: Utc::now().to_rfc3339(),
        payload: state,
    };
    let encoded = serde_json::to_vec_pretty(&envelope).map_err(|error| error.to_string())?;
    let path = state_path(&app)?;
    write_state_file(&path, &encoded)?;
    if let Ok(dir) = backups_dir(&app) {
        let date_key = Utc::now().format("%Y-%m-%d").to_string();
        let _ = write_daily_backup(&dir, &date_key, &encoded);
    }
    Ok(())
}

#[tauri::command]
fn list_backups(app: AppHandle) -> Result<Vec<String>, String> {
    let dir = backups_dir(&app)?;
    Ok(list_backup_names(&dir))
}

#[tauri::command]
fn restore_backup(
    app: AppHandle,
    filename: String,
    repository: State<'_, Repository>,
) -> Result<serde_json::Value, String> {
    if !is_safe_backup_name(&filename) {
        return Err("Invalid backup filename".into());
    }
    let _guard = repository
        .0
        .lock()
        .map_err(|_| "State repository lock failed")?;
    let dir = backups_dir(&app)?;
    let backup_path = dir.join(&filename);
    if !backup_path.exists() {
        return Err("Backup file not found".into());
    }
    let envelope = load_envelope(&backup_path)?;
    let encoded = serde_json::to_vec_pretty(&envelope).map_err(|error| error.to_string())?;
    let path = state_path(&app)?;
    write_state_file(&path, &encoded)?;
    Ok(envelope.payload)
}

#[tauri::command]
fn summarize_syllabus_command(seed: SyllabusSeed) -> SyllabusSummary {
    summarize_syllabus(seed)
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct DistractionCheckResult {
    pub blocked: bool,
    pub frontmost_app: String,
    pub window_title: String,
    pub matched_term: String,
}

#[cfg(any(target_os = "macos", test))]
fn parse_frontmost_output(combined: &str) -> (String, String) {
    match combined.split_once("|||") {
        Some((app_name, title)) => (app_name.trim().to_string(), title.trim().to_string()),
        None => (combined.trim().to_string(), String::new()),
    }
}

#[cfg(target_os = "macos")]
fn run_osascript_with_timeout(script: &str, timeout: std::time::Duration) -> Option<String> {
    use std::io::Read;
    use std::process::{Command, Stdio};
    use std::time::Instant;

    let mut child = Command::new("osascript")
        .arg("-e")
        .arg(script)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    };

    if !status.success() {
        return None;
    }

    let mut stdout = child.stdout.take()?;
    let mut buf = Vec::new();
    let _ = stdout.by_ref().take(16 * 1024).read_to_end(&mut buf);
    Some(String::from_utf8_lossy(&buf).trim().to_string())
}

#[cfg(target_os = "macos")]
static DISTRACTION_CHECK_IN_FLIGHT: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

#[cfg(target_os = "macos")]
struct InFlightGuard;

#[cfg(target_os = "macos")]
impl Drop for InFlightGuard {
    fn drop(&mut self) {
        DISTRACTION_CHECK_IN_FLIGHT.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

#[tauri::command]
async fn check_distraction_and_refocus(
    app: AppHandle,
    custom_blacklist: Option<Vec<String>>,
) -> Result<DistractionCheckResult, String> {
    #[cfg(target_os = "macos")]
    {
        if DISTRACTION_CHECK_IN_FLIGHT
            .compare_exchange(
                false,
                true,
                std::sync::atomic::Ordering::SeqCst,
                std::sync::atomic::Ordering::SeqCst,
            )
            .is_err()
        {
            return Ok(DistractionCheckResult {
                blocked: false,
                frontmost_app: String::new(),
                window_title: String::new(),
                matched_term: String::new(),
            });
        }

        tauri::async_runtime::spawn_blocking(move || {
            let _in_flight = InFlightGuard;
            let script = r#"
                tell application "System Events"
                    set frontApp to ""
                    set winTitle to ""
                    try
                        set frontApp to name of first application process whose frontmost is true
                    end try
                    try
                        set winTitle to title of window 1 of (first application process whose frontmost is true)
                    end try
                    return frontApp & "|||" & winTitle
                end tell
            "#;

            let (frontmost_app, window_title) = match run_osascript_with_timeout(
                script,
                std::time::Duration::from_millis(1600),
            ) {
                Some(combined) => parse_frontmost_output(&combined),
                None => (String::new(), String::new()),
            };

            let app_lower = frontmost_app.to_lowercase();
            let title_lower = window_title.to_lowercase();

            // Default blacklisted applications during Deep Work
            let default_blocked_apps = [
                "discord", "steam", "slack", "telegram", "whatsapp", "spotify",
                "twitter", "reddit", "league of legends", "valorant", "csgo",
                "counter-strike", "minecraft", "roblox", "battle.net", "epic games",
                "dota 2", "tiktok", "netflix", "twitch"
            ];

            // Default blacklisted window title keywords
            let default_blocked_titles = [
                "youtube", "shorts", "twitter", "x.com", "instagram", "reddit",
                "tiktok", "netflix", "twitch.tv", "anime", "facebook", "hulu", "disney+"
            ];

            let mut matched_term = String::new();
            let mut is_blocked = false;

            // Never self-block BTracker or our own windows
            let is_self = app_lower.contains("btracker") || app_lower.contains("tauri") || title_lower.contains("btracker");

            if !is_self {
                for item in &default_blocked_apps {
                    if app_lower.contains(item) {
                        is_blocked = true;
                        matched_term = item.to_string();
                        break;
                    }
                }

                if !is_blocked {
                    for item in &default_blocked_titles {
                        if title_lower.contains(item) {
                            is_blocked = true;
                            matched_term = item.to_string();
                            break;
                        }
                    }
                }

                if !is_blocked {
                    if let Some(custom) = custom_blacklist {
                        for item in custom {
                            let item_clean = item.trim().to_lowercase();
                            if !item_clean.is_empty() && (app_lower.contains(&item_clean) || title_lower.contains(&item_clean)) {
                                is_blocked = true;
                                matched_term = item_clean;
                                break;
                            }
                        }
                    }
                }
            }

            // If distraction detected, force BTracker window back to foreground
            if is_blocked {
                let app_for_focus = app.clone();
                let _ = app.run_on_main_thread(move || {
                    focus_main_window(&app_for_focus);
                });
                let _ = run_osascript_with_timeout(
                    "tell application \"BTracker Next\" to activate",
                    std::time::Duration::from_millis(1200),
                );
            }

            Ok(DistractionCheckResult {
                blocked: is_blocked,
                frontmost_app,
                window_title,
                matched_term,
            })
        })
        .await
        .map_err(|error| error.to_string())?
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, custom_blacklist);
        Ok(DistractionCheckResult {
            blocked: false,
            frontmost_app: String::new(),
            window_title: String::new(),
            matched_term: String::new(),
        })
    }
}

fn focus_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn toggle_mini_hud(app: &AppHandle) {
    let Some(hud) = app.get_webview_window(HUD_WINDOW) else {
        return;
    };
    if hud.is_visible().unwrap_or(false) {
        let _ = hud.hide();
    } else {
        let _ = hud.show();
        let _ = hud.set_focus();
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Dashboard", true, None::<&str>)?;
    let start_focus = MenuItem::with_id(app, "start_focus", "Start 25m Focus", true, None::<&str>)?;
    let toggle_timer = MenuItem::with_id(app, "toggle_timer", "Pause / Resume Timer", true, None::<&str>)?;
    let quick_log = MenuItem::with_id(app, "quick_log", "Quick Log +10 Questions", true, None::<&str>)?;
    let formula_drill = MenuItem::with_id(app, "formula_drill", "2-Min Formula Drill", true, None::<&str>)?;
    let toggle_hud = MenuItem::with_id(app, "toggle_hud", "Toggle Floating HUD", true, None::<&str>)?;
    let open_backups = MenuItem::with_id(app, "open_backups", "Open Auto-Backups Folder", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &open,
            &start_focus,
            &toggle_timer,
            &quick_log,
            &formula_drill,
            &toggle_hud,
            &open_backups,
            &separator,
            &quit,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip(DEFAULT_TRAY_TOOLTIP)
        .menu(&menu)
        .show_menu_on_left_click(false);
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => focus_main_window(app),
            "start_focus" => {
                let _ = app.emit_to(MAIN_WINDOW, "tray-start-focus", ());
            }
            "toggle_timer" => {
                let _ = app.emit_to(MAIN_WINDOW, "tray-toggle-timer", ());
            }
            "quick_log" => {
                let _ = app.emit_to(MAIN_WINDOW, "tray-quick-log", ());
            }
            "formula_drill" => {
                focus_main_window(app);
                let _ = app.emit_to(MAIN_WINDOW, "tray-formula-drill", ());
            }
            "toggle_hud" => toggle_mini_hud(app),
            "open_backups" => {
                if let Ok(dir) = backups_dir(app) {
                    open_directory(&dir);
                }
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                focus_main_window(tray.app_handle());
            }
        })
        .build(app)?;

    Ok(())
}

fn register_global_hotkeys(app: &AppHandle) {
    if let Err(error) = app.global_shortcut().on_shortcut(
        "CommandOrControl+Shift+B",
        |app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                toggle_mini_hud(app);
                let _ = app.emit_to(MAIN_WINDOW, "global-hotkey", "toggle-hud");
            }
        },
    ) {
        eprintln!("BTracker: could not register the HUD shortcut: {error}");
    }

    if let Err(error) = app.global_shortcut().on_shortcut(
        "CommandOrControl+Shift+Space",
        |app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                let _ = app.emit_to(MAIN_WINDOW, "global-hotkey", "toggle-timer");
            }
        },
    ) {
        eprintln!("BTracker: could not register the timer shortcut: {error}");
    }
}

#[tauri::command]
fn update_tray_status(app: AppHandle, title: String, is_running: bool) -> Result<(), String> {
    let tray = app
        .tray_by_id(TRAY_ID)
        .ok_or_else(|| "System tray is not available".to_string())?;

    let label = title.trim();
    if label.is_empty() {
        tray.set_title(None::<&str>).map_err(|error| error.to_string())?;
        tray.set_tooltip(Some(DEFAULT_TRAY_TOOLTIP))
            .map_err(|error| error.to_string())?;
        return Ok(());
    }

    tray.set_title(Some(label)).map_err(|error| error.to_string())?;
    let state = if is_running { "" } else { " · paused" };
    tray.set_tooltip(Some(format!("BTracker — {label}{state}")))
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .manage(Repository(Mutex::new(())))
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            summarize_syllabus_command,
            check_distraction_and_refocus,
            update_tray_status,
            list_backups,
            restore_backup
        ])
        .on_window_event(|window, event| match (window.label(), event) {
            (HUD_WINDOW, tauri::WindowEvent::CloseRequested { api, .. }) => {
                api.prevent_close();
                let _ = window.hide();
            }
            (MAIN_WINDOW, tauri::WindowEvent::Destroyed) => {
                if let Some(hud) = window.app_handle().get_webview_window(HUD_WINDOW) {
                    let _ = hud.destroy();
                }
            }
            _ => {}
        })
        .setup(|app| {
            build_tray(app.handle())?;
            register_global_hotkeys(app.handle());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running BTracker Next");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    static NEXT_ID: AtomicU64 = AtomicU64::new(0);

    fn scratch_dir() -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let sequence = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        let directory = std::env::temp_dir().join(format!(
            "btracker-rust-test-{}-{nanos}-{sequence}",
            std::process::id()
        ));
        fs::create_dir_all(&directory).unwrap();
        directory
    }

    fn encoded(version: u32, value: i64) -> Vec<u8> {
        let envelope = DocumentEnvelope {
            state_version: version,
            saved_at: "2026-05-20T10:00:00Z".into(),
            payload: serde_json::json!({ "value": value }),
        };
        serde_json::to_vec(&envelope).unwrap()
    }

    #[test]
    fn atomically_writes_and_reads_a_document() {
        let directory = scratch_dir();
        let path = directory.join("tracker-state.json");

        write_state_file(&path, &encoded(5, 42)).unwrap();

        let envelope = load_envelope(&path).unwrap();
        assert_eq!(envelope.state_version, 5);
        assert_eq!(envelope.payload["value"], 42);
        assert!(!directory.join("tracker-state.json.tmp").exists());

        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn overwrites_the_previous_document() {
        let directory = scratch_dir();
        let path = directory.join("tracker-state.json");

        write_state_file(&path, &encoded(4, 1)).unwrap();
        write_state_file(&path, &encoded(5, 2)).unwrap();

        let envelope = load_envelope(&path).unwrap();
        assert_eq!(envelope.state_version, 5);
        assert_eq!(envelope.payload["value"], 2);

        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn recovers_the_temp_file_when_the_primary_is_corrupt() {
        let directory = scratch_dir();
        let path = directory.join("tracker-state.json");
        fs::write(&path, b"{ truncated").unwrap();
        fs::write(path.with_extension("json.tmp"), encoded(5, 77)).unwrap();

        let envelope = load_envelope(&path).unwrap();

        assert_eq!(envelope.payload["value"], 77);
        assert!(!path.with_extension("json.tmp").exists());
        assert!(read_envelope(&path).is_ok());

        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn reports_corruption_when_neither_copy_is_valid() {
        let directory = scratch_dir();
        let path = directory.join("tracker-state.json");
        fs::write(&path, b"not json").unwrap();
        fs::write(path.with_extension("json.tmp"), b"also not json").unwrap();

        let error = load_envelope(&path).unwrap_err();
        assert!(error.contains("invalid"));

        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn validates_backup_filenames() {
        assert!(is_safe_backup_name("tracker-state-2026-12-22.json"));
        assert!(!is_safe_backup_name("../tracker-state-2026-12-22.json"));
        assert!(!is_safe_backup_name("tracker-state-bad.json"));
        assert!(!is_safe_backup_name("tracker-state-9999-99-99.json"));
        assert!(!is_safe_backup_name("tracker-state-2026-02-30.json"));
        assert!(!is_safe_backup_name("other.json"));
    }

    #[test]
    fn parses_frontmost_output_preserving_delimiters_in_title() {
        let (app, title) = parse_frontmost_output("Safari|||Part 1 ||| Part 2");
        assert_eq!(app, "Safari");
        assert_eq!(title, "Part 1 ||| Part 2");

        let (app_only, empty_title) = parse_frontmost_output("Finder");
        assert_eq!(app_only, "Finder");
        assert_eq!(empty_title, "");
    }

    #[test]
    fn creates_daily_backups_and_prunes_beyond_limit() {
        let directory = scratch_dir();
        let data = encoded(5, 99);
        for day in 1..=10 {
            let key = format!("2026-12-{day:02}");
            write_daily_backup(&directory, &key, &data).unwrap();
        }
        let names = list_backup_names(&directory);
        assert_eq!(names.len(), MAX_DAILY_BACKUPS);
        assert_eq!(names[0], "tracker-state-2026-12-10.json");
        assert_eq!(names[MAX_DAILY_BACKUPS - 1], "tracker-state-2026-12-04.json");
        let _ = fs::remove_dir_all(directory);
    }
}
