//! Read-only account allowance projection. Based on the native quota endpoints
//! used by Storybook Co-Editor. The model never receives account metadata.
use super::{
    runtime::{self, Provider},
    session,
};
use serde::Serialize;
use serde_json::Value;
use std::{
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    group: String,
    label: String,
    remaining_percent: Option<f64>,
    remaining_count: Option<u64>,
    limit_count: Option<u64>,
    reset_at: Option<i64>,
    window_minutes: Option<u64>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    provider: Provider,
    windows: Vec<Window>,
    observed_at: u64,
}

fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key)?.as_str().filter(|s| !s.trim().is_empty())
}

fn codex_windows(key: Option<&str>, value: &Value) -> Result<Vec<Window>, String> {
    if !value.is_object() {
        return Err("quota_unavailable".into());
    }
    let group = text(value, "limitName")
        .or_else(|| text(value, "limitId"))
        .or(key)
        .unwrap_or("Codex");
    let mut windows = Vec::new();
    for (key, label) in [("primary", "Primary"), ("secondary", "Secondary")] {
        let window = &value[key];
        if window.is_null() {
            continue;
        }
        let used = window["usedPercent"]
            .as_f64()
            .filter(|v| v.is_finite() && *v >= 0.0)
            .ok_or("quota_unavailable")?;
        windows.push(Window {
            group: group.into(),
            label: label.into(),
            remaining_percent: Some((100.0 - used).max(0.0)),
            remaining_count: None,
            limit_count: None,
            reset_at: window["resetsAt"].as_i64().filter(|v| *v >= 0),
            window_minutes: window["windowDurationMins"].as_u64().filter(|v| *v > 0),
        });
    }
    Ok(windows)
}
fn codex(value: &Value) -> Result<Vec<Window>, String> {
    let buckets = &value["rateLimitsByLimitId"];
    if !buckets.is_null() && !buckets.is_object() {
        return Err("quota_unavailable".into());
    }
    let mut windows = Vec::new();
    if let Some(map) = buckets.as_object().filter(|m| !m.is_empty()) {
        for (key, value) in map {
            windows.extend(codex_windows(Some(key), value)?);
        }
    } else {
        windows.extend(codex_windows(None, &value["rateLimits"])?);
    }
    Ok(windows)
}

fn agy_minutes(value: &str) -> Option<u64> {
    match value {
        "weekly" => Some(10080),
        "daily" => Some(1440),
        "hourly" => Some(60),
        _ => {
            let (quantity, multiplier) = if let Some(n) = value.strip_suffix('h') {
                (n, 60)
            } else if let Some(n) = value.strip_suffix('d') {
                (n, 1440)
            } else {
                (value.strip_suffix('m')?, 1)
            };
            quantity
                .parse::<u64>()
                .ok()?
                .checked_mul(multiplier)
                .filter(|n| *n > 0)
        }
    }
}
fn agy(value: &Value) -> Result<Vec<Window>, String> {
    if value["status"] != "SUCCESS" || value["command"]["name"] != "usage" {
        return Err("quota_unavailable".into());
    }
    let groups = value
        .pointer("/command/data/groups")
        .and_then(Value::as_array)
        .ok_or("quota_unavailable")?;
    let mut windows = Vec::new();
    for group in groups {
        let name = text(group, "name").ok_or("quota_unavailable")?;
        for bucket in group["buckets"].as_array().ok_or("quota_unavailable")? {
            let label = text(bucket, "name").ok_or("quota_unavailable")?;
            let fraction = &bucket["remaining_fraction"];
            let remaining_percent = if fraction.is_null() {
                None
            } else {
                Some(
                    100.0
                        * fraction
                            .as_f64()
                            .filter(|v| (0.0..=1.0).contains(v))
                            .ok_or("quota_unavailable")?,
                )
            };
            windows.push(Window {
                group: name.into(),
                label: label.into(),
                remaining_percent,
                remaining_count: bucket["remaining_count"].as_u64(),
                limit_count: bucket["limit_count"].as_u64(),
                reset_at: text(bucket, "reset_time")
                    .and_then(|date| chrono::DateTime::parse_from_rfc3339(date).ok())
                    .map(|date| date.timestamp()),
                window_minutes: text(bucket, "window").and_then(agy_minutes),
            });
        }
    }
    Ok(windows)
}

async fn fetch(provider: Provider, binary: &Path) -> Result<Vec<Window>, String> {
    match provider {
        Provider::Codex => {
            let mut connection = session::Connection::open(binary).await?;
            codex(&connection.session.quota().await?)
        }
        Provider::Agy => {
            let cwd = tempfile::tempdir().map_err(|_| "quota_unavailable")?;
            let bytes = runtime::read_command(
                binary,
                &["usage", "--json"],
                cwd.path(),
                Duration::from_secs(30),
            )
            .await?;
            agy(&serde_json::from_slice(&bytes).map_err(|_| "quota_unavailable")?)
        }
    }
}
#[tauri::command]
pub async fn assistant_quota(
    provider: Provider,
    executable: Option<String>,
) -> Result<Snapshot, String> {
    tokio::time::timeout(Duration::from_secs(45), async {
        let runtime = runtime::resolve(provider, executable.as_deref()).await?;
        let windows = fetch(provider, &runtime.path).await?;
        let observed_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "quota_unavailable")?
            .as_secs();
        Ok(Snapshot {
            provider,
            windows,
            observed_at,
        })
    })
    .await
    .map_err(|_| "quota_unavailable")?
    .map_err(|_: String| "quota_unavailable".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn quota_read_uses_current_provider_windows() {
        let c=codex(&json!({"rateLimits":{"primary":{"usedPercent":9}},"rateLimitsByLimitId":{"one":{"limitName":"Codex","primary":{"usedPercent":27,"windowDurationMins":300}}}})).unwrap();
        assert_eq!(c.len(), 1);
        assert_eq!(c[0].remaining_percent, Some(73.0));
        assert_eq!(c[0].window_minutes, Some(300));
        let a=agy(&json!({"status":"SUCCESS","command":{"name":"usage","data":{"groups":[{"name":"Gemini Models","buckets":[{"name":"Weekly limit remaining","remaining_fraction":0.45,"window":"weekly","reset_time":"2026-12-30T00:00:00Z"}]}]}}})).unwrap();
        assert_eq!(a[0].remaining_percent, Some(45.0));
        assert_eq!(a[0].window_minutes, Some(10080));
        assert!(a[0].reset_at.is_some());
    }
}
