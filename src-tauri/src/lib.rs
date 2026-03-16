use tauri_plugin_updater::UpdaterExt;
use tauri::Emitter;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_updater::Builder::new().build())
    .plugin(tauri_plugin_process::init())
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }

      // 后台异步检查更新，结果通过事件推送到前端
      let handle = app.handle().clone();
      tauri::async_runtime::spawn(async move {
        if let Ok(updater) = handle.updater() {
          match updater.check().await {
            Ok(Some(update)) => {
              let _ = handle.emit("update-available", serde_json::json!({
                "version": update.version,
                "currentVersion": update.current_version,
                "body": update.body,
              }));
            }
            Ok(None) => {
              // 已是最新版本，无需通知
            }
            Err(e) => {
              log::warn!("更新检查失败: {:?}", e);
            }
          }
        }
      });

      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}

