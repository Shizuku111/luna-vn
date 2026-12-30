use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{copy, Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::AppHandle;

const GITHUB_REPO: &str = "Shizuku111/luna-vn";
const GITHUB_API_LATEST: &str =
    "https://api.github.com/repos/Shizuku111/luna-vn/releases/latest";
const RELEASE_PATH_PREFIX: &str = "/Shizuku111/luna-vn/releases/download/";
const USER_AGENT: &str = "luna-vn-updater";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub download_url: Option<String>,
    pub release_name: Option<String>,
    pub html_url: Option<String>,
}

#[derive(Debug, serde::Deserialize)]
struct GithubRelease {
    tag_name: String,
    name: Option<String>,
    html_url: Option<String>,
    draft: bool,
    prerelease: bool,
    assets: Vec<GithubAsset>,
}

#[derive(Debug, serde::Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
    digest: Option<String>,
}

fn normalize_version(raw: &str) -> String {
    raw.trim().trim_start_matches(['v', 'V']).trim().to_string()
}

fn parse_version_parts(raw: &str) -> Vec<u64> {
    normalize_version(raw)
        .split('.')
        .map(|part| {
            part.chars()
                .take_while(|ch| ch.is_ascii_digit())
                .collect::<String>()
                .parse::<u64>()
                .unwrap_or(0)
        })
        .collect()
}

fn is_newer_version(latest: &str, current: &str) -> bool {
    let latest_parts = parse_version_parts(latest);
    let current_parts = parse_version_parts(current);
    let len = latest_parts.len().max(current_parts.len());
    for index in 0..len {
        let left = latest_parts.get(index).copied().unwrap_or(0);
        let right = current_parts.get(index).copied().unwrap_or(0);
        if left > right {
            return true;
        }
        if left < right {
            return false;
        }
    }
    false
}

fn is_windows_installer_name(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    name.ends_with(".msi")
        || name.ends_with("-setup.exe")
        || name.ends_with("_x64-setup.exe")
}

fn pick_windows_installer(assets: &[GithubAsset]) -> Option<&GithubAsset> {
    let msi = assets.iter().find(|asset| {
        let name = asset.name.to_ascii_lowercase();
        name.ends_with(".msi") && !name.contains(".sig")
    });
    if msi.is_some() {
        return msi;
    }
    assets
        .iter()
        .find(|asset| is_windows_installer_name(&asset.name))
}

fn parse_https_url(url: &str) -> Option<reqwest::Url> {
    let parsed = reqwest::Url::parse(url.trim()).ok()?;
    if parsed.scheme() != "https"
        || parsed.port_or_known_default() != Some(443)
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return None;
    }
    Some(parsed)
}

fn is_release_asset_url(url: &str) -> bool {
    let Some(parsed) = parse_https_url(url) else {
        return false;
    };
    if parsed.host_str() != Some("github.com")
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return false;
    }
    let Some(rest) = parsed.path().strip_prefix(RELEASE_PATH_PREFIX) else {
        return false;
    };
    let mut segments = rest.split('/');
    let Some(tag) = segments.next() else {
        return false;
    };
    let Some(file_name) = segments.next() else {
        return false;
    };
    if tag.is_empty()
        || file_name.is_empty()
        || segments.next().is_some()
        || tag == ".."
        || file_name == ".."
    {
        return false;
    }
    is_windows_installer_name(file_name)
}

fn is_allowed_redirect_url(url: &str) -> bool {
    let Some(parsed) = parse_https_url(url) else {
        return false;
    };
    matches!(
        parsed.host_str(),
        Some(
            "github.com"
                | "api.github.com"
                | "objects.githubusercontent.com"
                | "release-assets.githubusercontent.com"
        )
    )
}

fn update_redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 8 {
            return attempt.error("重定向次数过多");
        }
        if is_allowed_redirect_url(attempt.url().as_str()) {
            attempt.follow()
        } else {
            attempt.error("不允许重定向到非白名单地址")
        }
    })
}

fn http_client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .redirect(update_redirect_policy())
        .user_agent(USER_AGENT)
        .build()
        .map_err(|err| format!("创建更新客户端失败：{}", err))
}

fn fetch_latest_release(client: &reqwest::blocking::Client) -> Result<GithubRelease, String> {
    let response = client
        .get(GITHUB_API_LATEST)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .send()
        .map_err(|err| format!("检查更新失败：{}", err))?;

    if response.status().as_u16() == 404 {
        return Err("尚未发布任何版本".to_string());
    }
    if !response.status().is_success() {
        return Err(format!("检查更新失败：HTTP {}", response.status()));
    }

    response
        .json::<GithubRelease>()
        .map_err(|err| format!("解析更新信息失败：{}", err))
}

fn installer_temp_path(file_name: &str) -> Result<PathBuf, String> {
    let safe_name = PathBuf::from(file_name)
        .file_name()
        .map(|name| name.to_os_string())
        .ok_or_else(|| "安装包文件名无效".to_string())?;
    let dir = std::env::temp_dir().join(format!("luna-vn-update-{}", GITHUB_REPO.replace('/', "-")));
    std::fs::create_dir_all(&dir).map_err(|err| format!("创建临时目录失败：{}", err))?;
    Ok(dir.join(safe_name))
}

fn installer_file_name(url: &str) -> Result<String, String> {
    reqwest::Url::parse(url)
        .ok()
        .and_then(|parsed| {
            parsed
                .path_segments()
                .and_then(|mut segments| segments.next_back().map(|s| s.to_string()))
        })
        .filter(|name| !name.is_empty())
        .ok_or_else(|| "安装包文件名无效".to_string())
}

fn download_installer(
    client: &reqwest::blocking::Client,
    url: &str,
    dest: &PathBuf,
) -> Result<(), String> {
    if !is_release_asset_url(url) {
        return Err("不允许从此地址下载更新".to_string());
    }

    let mut response = client
        .get(url)
        .send()
        .map_err(|err| format!("下载更新失败：{}", err))?;
    if !response.status().is_success() {
        return Err(format!("下载更新失败：HTTP {}", response.status()));
    }

    let mut file = File::create(dest).map_err(|err| format!("写入安装包失败：{}", err))?;
    copy(&mut response, &mut file).map_err(|err| format!("保存安装包失败：{}", err))?;
    file.flush()
        .map_err(|err| format!("保存安装包失败：{}", err))?;
    Ok(())
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|err| format!("读取安装包失败：{}", err))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|err| format!("读取安装包失败：{}", err))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

fn expected_sha256(digest: Option<&str>) -> Result<String, String> {
    let digest = digest
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "发布资产缺少校验摘要，已取消安装".to_string())?;
    let hex = digest
        .strip_prefix("sha256:")
        .ok_or_else(|| "发布资产校验摘要格式无效".to_string())?
        .trim()
        .to_ascii_lowercase();
    if hex.len() != 64 || !hex.chars().all(|ch| ch.is_ascii_hexdigit()) {
        return Err("发布资产校验摘要格式无效".to_string());
    }
    Ok(hex)
}

fn verify_asset_digest(path: &Path, digest: Option<&str>) -> Result<(), String> {
    let expected = expected_sha256(digest)?;
    let actual = sha256_file(path)?;
    if actual != expected {
        let _ = std::fs::remove_file(path);
        return Err("安装包校验失败，已取消安装".to_string());
    }
    Ok(())
}

fn launch_installer(path: &PathBuf) -> Result<(), String> {
    let extension = path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    #[cfg(windows)]
    {
        if extension == "msi" {
            Command::new("msiexec")
                .arg("/i")
                .arg(path)
                .spawn()
                .map_err(|err| format!("启动安装程序失败：{}", err))?;
        } else {
            Command::new(path)
                .spawn()
                .map_err(|err| format!("启动安装程序失败：{}", err))?;
        }
        Ok(())
    }

    #[cfg(not(windows))]
    {
        let _ = extension;
        Err("当前平台暂不支持自动安装更新".to_string())
    }
}

#[tauri::command]
pub async fn check_app_update(app: AppHandle) -> Result<AppUpdateInfo, String> {
    let current_version = app.package_info().version.to_string();
    let current_version_for_compare = current_version.clone();

    let release = tauri::async_runtime::spawn_blocking(|| {
        let client = http_client()?;
        fetch_latest_release(&client)
    })
    .await
    .map_err(|err| format!("检查更新失败：{}", err))??;

    if release.draft || release.prerelease {
        return Ok(AppUpdateInfo {
            current_version,
            latest_version: normalize_version(&release.tag_name),
            update_available: false,
            download_url: None,
            release_name: release.name,
            html_url: release.html_url,
        });
    }

    let latest_version = normalize_version(&release.tag_name);
    let update_available = is_newer_version(&latest_version, &current_version_for_compare);
    let download_url = if update_available {
        pick_windows_installer(&release.assets)
            .filter(|asset| is_release_asset_url(&asset.browser_download_url))
            .map(|asset| asset.browser_download_url.clone())
    } else {
        None
    };

    if update_available && download_url.is_none() {
        return Err("发现新版本，但未找到可用的 Windows 安装包".to_string());
    }

    Ok(AppUpdateInfo {
        current_version,
        latest_version,
        update_available,
        download_url,
        release_name: release.name,
        html_url: release.html_url,
    })
}

#[tauri::command]
pub async fn download_and_install_update(app: AppHandle) -> Result<(), String> {
    let current_version = app.package_info().version.to_string();

    let dest = tauri::async_runtime::spawn_blocking(move || -> Result<PathBuf, String> {
        let client = http_client()?;
        let release = fetch_latest_release(&client)?;
        if release.draft || release.prerelease {
            return Err("当前没有可安装的正式版本".to_string());
        }
        let latest_version = normalize_version(&release.tag_name);
        if !is_newer_version(&latest_version, &current_version) {
            return Err("当前已是最新版本".to_string());
        }
        let asset = pick_windows_installer(&release.assets)
            .ok_or_else(|| "发现新版本，但未找到可用的 Windows 安装包".to_string())?;
        let url = asset.browser_download_url.trim();
        if !is_release_asset_url(url) {
            return Err("不允许从此地址下载更新".to_string());
        }
        let file_name = installer_file_name(url)?;
        let dest = installer_temp_path(&file_name)?;
        download_installer(&client, url, &dest)?;
        verify_asset_digest(&dest, asset.digest.as_deref())?;
        Ok(dest)
    })
    .await
    .map_err(|err| format!("下载更新失败：{}", err))??;

    launch_installer(&dest)?;

    // Quit after the installer starts so app files are not locked.
    let app_handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(800));
        app_handle.exit(0);
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_versions() {
        assert!(is_newer_version("0.2.0", "0.1.0"));
        assert!(is_newer_version("v1.0.0", "0.9.9"));
        assert!(!is_newer_version("0.1.0", "0.1.0"));
        assert!(!is_newer_version("0.1.0", "0.2.0"));
    }

    #[test]
    fn restricts_release_assets_to_this_repository() {
        assert!(is_release_asset_url(
            "https://github.com/Shizuku111/luna-vn/releases/download/v0.2.0/LunaVN_0.2.0_x64-setup.exe"
        ));
        assert!(is_release_asset_url(
            "https://github.com/Shizuku111/luna-vn/releases/download/v0.2.0/LunaVN_0.2.0_x64_en-US.msi"
        ));
        assert!(!is_release_asset_url(
            "https://github.com/other/repo/releases/download/v0.2.0/app.msi"
        ));
        assert!(!is_release_asset_url(
            "http://github.com/Shizuku111/luna-vn/releases/download/v0.2.0/app.msi"
        ));
        assert!(!is_release_asset_url(
            "https://github.com/Shizuku111/luna-vn/releases/download/v0.2.0/app.exe"
        ));
        assert!(!is_release_asset_url("https://evil.test/a.exe"));
        assert!(is_allowed_redirect_url(
            "https://release-assets.githubusercontent.com/github-production-release-asset/1/2"
        ));
        assert!(!is_allowed_redirect_url("https://evil.test/a.exe"));
    }

    #[test]
    fn validates_asset_digest() {
        let valid = format!("sha256:{}", "a".repeat(64));
        assert!(expected_sha256(Some(&valid)).is_ok());
        assert!(expected_sha256(None).is_err());
        assert!(expected_sha256(Some("md5:abcd")).is_err());
        assert!(expected_sha256(Some("sha256:xyz")).is_err());
    }
}
