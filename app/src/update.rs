//! Den's signed update check. It never installs by itself: the page asks, the user clicks.

use std::time::Duration;

use den_core::api::UpdateInfo;
use tauri::AppHandle;
use tauri_plugin_updater::{Update, UpdaterExt};

/// Where releases are announced. The artifact itself is signed with Den's key.
const ENDPOINT: &str = "https://raw.githubusercontent.com/margarian-labs/den-app/main/latest.json";
/// Den's real key comes before the first public release; an empty key turns the check off.
const PUBKEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEVBMkExRThFOUUzRUIyNkYKUldSdnNqNmVqaDRxNmtlS08rL1pYbHVQM2RHTlFyMGdzYzFMaVNVYUk3a3dqNjJvMXBFZHVBcG4K";
const TIMEOUT: Duration = Duration::from_secs(20);

/// Looks for a newer Den. `None` when there is none, the check is off, or the server cannot be
/// reached (quietly: no error for the page to show).
#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    if !check_enabled() {
        return Ok(None);
    }
    let Some((endpoint, pubkey)) = source() else {
        eprintln!("Den: update check skipped: no update key yet");
        return Ok(None);
    };
    match check(&app, &endpoint, &pubkey).await {
        Ok(Some(update)) => Ok(Some(UpdateInfo {
            version: update.version,
            notes: update.body,
            date: update.date.map(|date| date.to_string()),
        })),
        Ok(None) => Ok(None),
        Err(error) => {
            eprintln!("Den: update check failed: {error}");
            Ok(None)
        }
    }
}

/// Downloads, checks the signature, installs and restarts Den. Only after the user's click.
#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), String> {
    if !check_enabled() {
        return Err("no update".into());
    }
    let Some((endpoint, pubkey)) = source() else {
        return Err("no update".into());
    };
    let Some(update) = check(&app, &endpoint, &pubkey)
        .await
        .map_err(|error| error.to_string())?
    else {
        return Err("no update".into());
    };
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|error| error.to_string())?;
    app.restart();
}

/// The endpoint and public key to use. Debug and `measure` builds let `DEN_UPDATE_URL` and
/// `DEN_UPDATE_PUBKEY` replace the constants; in every build an empty key means "no check".
fn source() -> Option<(String, String)> {
    #[cfg(any(debug_assertions, feature = "measure"))]
    let (endpoint, pubkey) = (
        std::env::var("DEN_UPDATE_URL").unwrap_or_else(|_| ENDPOINT.to_string()),
        std::env::var("DEN_UPDATE_PUBKEY").unwrap_or_else(|_| PUBKEY.to_string()),
    );
    #[cfg(not(any(debug_assertions, feature = "measure")))]
    let (endpoint, pubkey) = (ENDPOINT.to_string(), PUBKEY.to_string());
    if pubkey.is_empty() {
        return None;
    }
    Some((endpoint, pubkey))
}

/// Whether the user lets Den check for updates. A store that will not open does not turn it off.
fn check_enabled() -> bool {
    match den_core::store::Store::open() {
        Ok(store) => store.load_den().options.update_check,
        Err(_) => true,
    }
}

/// Asks the endpoint for a release newer than this build.
async fn check(
    app: &AppHandle,
    endpoint: &str,
    pubkey: &str,
) -> tauri_plugin_updater::Result<Option<Update>> {
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint.parse()?])?
        .pubkey(pubkey)
        .timeout(TIMEOUT)
        .build()?;
    updater.check().await
}

#[cfg(all(test, any(debug_assertions, feature = "measure")))]
mod tests {
    use super::*;

    #[test]
    fn source_reads_the_environment_when_set() {
        unsafe {
            std::env::remove_var("DEN_UPDATE_URL");
            std::env::remove_var("DEN_UPDATE_PUBKEY");
        }
        assert_eq!(source(), Some((ENDPOINT.to_string(), PUBKEY.to_string())));

        unsafe { std::env::set_var("DEN_UPDATE_PUBKEY", "key") };
        assert_eq!(source(), Some((ENDPOINT.to_string(), "key".to_string())));

        unsafe { std::env::set_var("DEN_UPDATE_URL", "http://127.0.0.1:9/latest.json") };
        assert_eq!(
            source(),
            Some((
                "http://127.0.0.1:9/latest.json".to_string(),
                "key".to_string()
            ))
        );

        unsafe {
            std::env::remove_var("DEN_UPDATE_URL");
            std::env::remove_var("DEN_UPDATE_PUBKEY");
        }
        assert_eq!(source(), Some((ENDPOINT.to_string(), PUBKEY.to_string())));
    }
}
