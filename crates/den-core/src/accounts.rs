//! The Claude logins Den knows: the default account plus the ones in `den.json` `accounts`, the
//! environment a session of each one gets, and `claude auth status --json`.

use std::path::Path;

use serde_json::Value;

use crate::api::AccountInfo;
use crate::store::Account;

/// The default account first, then each stored one. `signed_in`, `email` and `plan` stay `None`
/// here; `with_status` fills them.
pub fn list(stored: &[Account], home: &Path) -> Vec<AccountInfo> {
    let _ = home;
    let mut accounts = vec![AccountInfo {
        id: "default".to_string(),
        name: "Default".to_string(),
        config_dir: None,
        signed_in: None,
        email: None,
        plan: None,
    }];
    accounts.extend(stored.iter().map(|account| AccountInfo {
        id: account.config_dir.display().to_string(),
        name: account.name.clone(),
        config_dir: Some(account.config_dir.display().to_string()),
        signed_in: None,
        email: None,
        plan: None,
    }));
    accounts
}

/// The environment a session of `account` gets: `CLAUDE_CONFIG_DIR` for a non-default account,
/// nothing for the default one.
pub fn env(account: &AccountInfo) -> Vec<(String, String)> {
    match &account.config_dir {
        Some(dir) => vec![("CLAUDE_CONFIG_DIR".to_string(), dir.clone())],
        None => Vec::new(),
    }
}

/// `account` with what `claude auth status --json` printed. Text that does not parse, and keys
/// that are missing or of another type, leave their field as it was.
pub fn with_status(mut account: AccountInfo, status_json: &str) -> AccountInfo {
    let Ok(Value::Object(status)) = serde_json::from_str::<Value>(status_json) else {
        return account;
    };
    if let Some(signed_in) = status.get("loggedIn").and_then(Value::as_bool) {
        account.signed_in = Some(signed_in);
    }
    if let Some(email) = status.get("email").and_then(Value::as_str) {
        account.email = Some(email.to_string());
    }
    if let Some(plan) = status.get("subscriptionType").and_then(Value::as_str) {
        account.plan = Some(capitalize(plan));
    }
    account
}

/// `text` with its first character upper-cased.
fn capitalize(text: &str) -> String {
    let mut chars = text.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

/// The arguments for a terminal that signs `account` in or out.
pub fn sign_args(sign_in: bool) -> Vec<String> {
    let verb = if sign_in { "login" } else { "logout" };
    vec!["auth".to_string(), verb.to_string()]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account() -> AccountInfo {
        AccountInfo {
            id: "C:\\Users\\alex\\.claude-work".to_string(),
            name: "Work".to_string(),
            config_dir: Some("C:\\Users\\alex\\.claude-work".to_string()),
            signed_in: None,
            email: None,
            plan: None,
        }
    }

    #[test]
    fn a_signed_in_status_fills_the_fields() {
        let status = r#"{
            "loggedIn": true,
            "authMethod": "oauth",
            "apiProvider": "anthropic",
            "email": "alex@example.com",
            "orgId": "org_1",
            "orgName": "Northwind",
            "subscriptionType": "max",
            "planTier": "max",
            "configDirectory": "C:\\Users\\alex\\.claude",
            "loginExpiresAt": "2027-01-01T00:00:00Z"
        }"#;
        let filled = with_status(account(), status);
        assert_eq!(filled.signed_in, Some(true));
        assert_eq!(filled.email.as_deref(), Some("alex@example.com"));
        assert_eq!(filled.plan.as_deref(), Some("Max"));
        assert_eq!(filled.id, account().id);
        assert_eq!(filled.name, "Work");
        assert_eq!(filled.config_dir, account().config_dir);
    }

    #[test]
    fn a_logged_out_status_leaves_the_other_fields() {
        let before = AccountInfo {
            signed_in: Some(true),
            email: Some("alex@example.com".to_string()),
            plan: Some("Max".to_string()),
            ..account()
        };
        let after = with_status(before.clone(), r#"{ "loggedIn": false }"#);
        assert_eq!(after.signed_in, Some(false));
        assert_eq!(after.email, before.email);
        assert_eq!(after.plan, before.plan);
    }

    #[test]
    fn text_that_is_not_json_changes_nothing() {
        let before = AccountInfo {
            signed_in: Some(true),
            email: Some("alex@example.com".to_string()),
            plan: Some("Max".to_string()),
            ..account()
        };
        assert_eq!(
            with_status(before.clone(), "claude: command failed"),
            before
        );
    }
}
