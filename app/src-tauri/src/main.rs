// Release builds are GUI apps: no console window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod browser;
mod commands;
mod manager;
mod log;
mod media;
mod native_host;
mod settings;
mod torrent;
mod batch;
mod debrid;
mod extract;
mod ftp;
mod rpc;
mod phone;
mod power;
mod mcp;
mod grabber;
mod i18n;
mod metalink;
mod official;
mod stream;
mod update;
mod webseed;
mod windows;

use manager::DownloadManager;
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

pub fn show_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        // A restored maximized window is maximized only now that it is
        // shown: maximizing it while hidden left Windows no normal rect
        // to return to on un-maximize (see windows::restore_main).
        windows::maximize_main_if_pending(app);
        let _ = w.set_focus();
    }
}

/// Sets the main window's interface size, in percent (80-160).
pub fn main_zoom(app: &AppHandle, percent: u32) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_zoom(windows::zoom_factor(percent));
    }
}

fn tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    use i18n::tr;
    let open = MenuItem::with_id(app, "open", tr("Open SwiftDL"), true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", tr("Quit SwiftDL"), true, None::<&str>)?;
    let off = app.state::<Arc<DownloadManager>>().limit_is_off();
    let nolimit = tauri::menu::CheckMenuItem::with_id(app, "nolimit", tr("Ignore speed limit"), true, off, None::<&str>)?;
    Menu::with_items(app, &[&open, &nolimit, &PredefinedMenuItem::separator(app)?, &quit])
}

/// The tray menu again, after the language changed.
pub fn refresh_tray(app: &AppHandle) {
    if let (Some(tray), Ok(menu)) = (app.tray_by_id("main"), tray_menu(app)) {
        let _ = tray.set_menu(Some(menu));
    }
}

/// SwiftDL lives in the tray like IDM: closing the main window keeps
/// downloads (and browser integration) running.
fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = tray_menu(app)?;
    let mut tray = TrayIconBuilder::with_id("main").tooltip("SwiftDL").menu(&menu).show_menu_on_left_click(false);
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.on_menu_event(|app, event| match event.id().as_ref() {
        "open" => show_main_window(app),
        "nolimit" => {
            app.state::<Arc<DownloadManager>>().toggle_limit();
        }
        "quit" => {
            windows::remember_main(app, true);
            app.state::<Arc<DownloadManager>>().save();
            app.exit(0);
        }
        _ => {}
    })
    .on_tray_icon_event(|tray, event| {
        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
            show_main_window(tray.app_handle());
        }
    })
    .build(app)?;
    Ok(())
}

fn main() {
    log::install_panic_hook();
    let args: Vec<String> = std::env::args().collect();
    if native_host::is_native_host_launch(&args) {
        native_host::run();
        return;
    }
    // Started by an AI assistant as its MCP server.
    if mcp::is_mcp_launch(&args) {
        mcp::run();
        return;
    }

    tauri::Builder::default()
        // Must be first: a second launch (e.g. from the extension) hands its
        // args to this window and exits.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(inc) = native_host::parse_prepare_arg(&args) {
                app.state::<Arc<DownloadManager>>().prepare(&inc);
            } else if let Some(inc) = native_host::parse_add_arg(&args).or_else(|| torrent::parse_open_arg(&args)) {
                app.state::<Arc<DownloadManager>>().incoming(inc);
            } else if !args.iter().any(|a| a == "--background") {
                show_main_window(app);
            }
        }))
        // Started by the computer with --background: stay in the tray.
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec!["--background"])))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .setup(move |app| {
            log::line(&format!("SwiftDL {} starting on {} {}", env!("CARGO_PKG_VERSION"), std::env::consts::OS, std::env::consts::ARCH));
            let data_dir = app.path().app_data_dir()?;
            let downloads = app.path().download_dir().unwrap_or_else(|_| data_dir.join("Downloads"));
            let mgr = DownloadManager::new(app.handle().clone(), data_dir.clone(), downloads)?;
            if let Err(e) = browser::register(&data_dir) {
                crate::log::line(&format!("browser integration not registered: {e:#}"));
            }
            if let Err(e) = torrent::register_handlers() {
                crate::log::line(&format!("magnet and .torrent handlers not registered: {e:#}"));
            }
            if let Err(e) = browser::offer_extension(mgr.settings().offer_extension) {
                crate::log::line(&format!("could not offer the browser extension: {e:#}"));
            }
            app.manage(mgr.clone());
            if let Some(main) = app.get_webview_window("main") {
                windows::polish(&main);
            }
            // Before the window is shown, so it opens where it was left.
            windows::restore_main(app.handle());
            main_zoom(app.handle(), mgr.settings().ui_scale);
            windows::set_card_zoom(app.handle(), mgr.settings().ui_scale);
            if let Err(e) = build_tray(app.handle()) {
                crate::log::line(&format!("tray icon not available: {e:#}"));
            }
            mgr.apply_autostart();
            mgr.start_ticker();
            mgr.start_update_checker();
            rpc::start(&mgr);
            // Launched by the browser extension: show only the small
            // download window, like IDM. Otherwise open the main window.
            // Started only to look a video up: stay out of sight (tray).
            if let Some(inc) = native_host::parse_prepare_arg(&args) {
                mgr.prepare(&inc);
                return Ok(());
            }
            match native_host::parse_add_arg(&args).or_else(|| torrent::parse_open_arg(&args)) {
                Some(inc) => mgr.incoming(inc),
                None if args.iter().any(|a| a == "--background") => {}
                None => show_main_window(app.handle()),
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_state,
            commands::language,
            commands::set_zoom,
            commands::set_window_border,
            commands::phone_link,
            commands::connect_phone,
            commands::restart_app,
            commands::ai_setup,
            commands::probe_url,
            commands::probe_media,
            commands::probe_note,
            commands::add_links,
            commands::is_playlist_url,
            commands::probe_playlist,
            commands::add_playlist,
            commands::set_url,
            commands::grab_page,
            commands::add_metalink,
            commands::download_next,
            commands::set_queue,
            commands::open_in_browser,
            commands::is_media_url,
            commands::is_torrent_url,
            commands::probe_torrent,
            commands::open_new_download,
            commands::default_dir,
            commands::add_download,
            commands::pause,
            commands::resume,
            commands::show_download_window,
            commands::restart,
            commands::remove,
            commands::check_files_exists,
            commands::missing_downloads,
            commands::open_file,
            commands::open_folder,
            commands::set_settings,
            commands::cancel_power,
            commands::set_skipped_update_version,
            commands::snooze_update_version,
            commands::open_url,
            commands::extension_dir,
            commands::open_extension_folder,
            commands::open_extensions_page,
            commands::open_log,
            commands::pick_folder,
            commands::integration_status,
            commands::open_store,
            commands::get_item,
            commands::rename_download,
            commands::confirm_info,
            commands::forget_confirm,
            commands::show_main,
            commands::show_item,
            commands::fit_window,
            commands::check_update,
            commands::get_update,
            commands::install_update,
        ])
        .on_window_event(|window, event| match event {
            // The main window remembers where it is; the cards do not.
            tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_)
                if window.label() == "main" =>
            {
                windows::remember_main(window.app_handle(), false);
            }
            tauri::WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
                let mgr = window.app_handle().state::<Arc<DownloadManager>>();
                windows::remember_main(window.app_handle(), true);
                mgr.save();
                if mgr.settings().close_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
            // A native close of the update card (Alt+F4, the taskbar) is
            // "Later" too: snooze it so the checker tick doesn't reopen
            // it a second later. The close itself goes ahead.
            tauri::WindowEvent::CloseRequested { .. }
                if window.label() == windows::UPDATE_LABEL =>
            {
                window
                    .app_handle()
                    .state::<Arc<DownloadManager>>()
                    .note_update_card_closed();
            }
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("error while starting SwiftDL")
        .run(|_app, _event| {
            // Safety net for every other way out (restart, update install):
            // the close and tray-quit paths above already save, so this
            // only matters where the app is asked to exit underneath them.
            if matches!(
                _event,
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
            ) {
                windows::remember_main(_app, true);
            }
            // macOS hands over magnet links and .torrent files as an event,
            // not as arguments.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                for url in urls {
                    let link = if url.scheme() == "file" {
                        url.to_file_path().ok().map(|p| p.to_string_lossy().into_owned())
                    } else {
                        Some(url.to_string())
                    };
                    if let (Some(link), Some(mgr)) = (link, _app.try_state::<Arc<DownloadManager>>()) {
                        if torrent::is_torrent(&link, None) {
                            mgr.incoming(manager::Incoming { url: link, filename: None, referrer: None, cookies: None, user_agent: None, qualities: None, pick: None });
                        }
                    }
                }
            }
        });
}
