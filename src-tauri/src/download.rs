use std::io::Read;
use std::sync::{Condvar, Mutex, OnceLock};

pub const APP_USER_AGENT: &str = concat!("luna-vn/", env!("LUNA_VN_VERSION"));
pub const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024;
const MAX_CONCURRENT_DOWNLOADS: usize = 4;

static ACTIVE_DOWNLOADS: Mutex<usize> = Mutex::new(0);
static DOWNLOAD_AVAILABLE: Condvar = Condvar::new();
static HTTP_CLIENT: OnceLock<Result<reqwest::blocking::Client, String>> = OnceLock::new();

fn is_allowed_download_url(url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(url.trim()) else {
        return false;
    };
    if parsed.scheme() != "https"
        || parsed.port_or_known_default() != Some(443)
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let host = host.to_ascii_lowercase();
    host == "bgm.tv" || host.ends_with(".bgm.tv")
}

pub fn assert_allowed_download_url(url: &str) -> Result<(), String> {
    if is_allowed_download_url(url) {
        Ok(())
    } else {
        Err("不允许从此地址下载图片".to_string())
    }
}

pub fn download_redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("重定向次数过多");
        }
        if is_allowed_download_url(attempt.url().as_str()) {
            attempt.follow()
        } else {
            attempt.error("不允许重定向到非白名单地址")
        }
    })
}

fn shared_client() -> Result<reqwest::blocking::Client, String> {
    let result = HTTP_CLIENT.get_or_init(|| {
        reqwest::blocking::Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .redirect(download_redirect_policy())
            .user_agent(APP_USER_AGENT)
            .build()
            .map_err(|err| format!("创建下载客户端失败：{}", err))
    });
    result.clone()
}

struct DownloadSlot;

impl Drop for DownloadSlot {
    fn drop(&mut self) {
        let mut active = ACTIVE_DOWNLOADS
            .lock()
            .unwrap_or_else(|err| err.into_inner());
        *active = active.saturating_sub(1);
        DOWNLOAD_AVAILABLE.notify_one();
    }
}

fn acquire_download_slot() -> DownloadSlot {
    let mut active = ACTIVE_DOWNLOADS
        .lock()
        .unwrap_or_else(|err| err.into_inner());
    while *active >= MAX_CONCURRENT_DOWNLOADS {
        active = DOWNLOAD_AVAILABLE
            .wait(active)
            .unwrap_or_else(|err| err.into_inner());
    }
    *active += 1;
    DownloadSlot
}

pub fn download_image_bytes(url: &str, label: &str) -> Result<Vec<u8>, String> {
    assert_allowed_download_url(url)?;
    let client = shared_client()?;
    let _slot = acquire_download_slot();

    let mut response = client
        .get(url)
        .send()
        .map_err(|err| format!("下载{label}失败：{}", err))?;
    if !response.status().is_success() {
        return Err(format!("下载{label}失败：HTTP {}", response.status()));
    }
    if let Some(length) = response.content_length() {
        if length > MAX_IMAGE_BYTES as u64 {
            return Err(format!("{label}文件过大，已取消下载"));
        }
    }

    let mut bytes = Vec::new();
    let mut chunk = [0u8; 64 * 1024];
    loop {
        let read = response
            .read(&mut chunk)
            .map_err(|err| format!("读取{label}数据失败：{}", err))?;
        if read == 0 {
            break;
        }
        if bytes.len() + read > MAX_IMAGE_BYTES {
            return Err(format!("{label}文件过大，已取消下载"));
        }
        bytes.extend_from_slice(&chunk[..read]);
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_bgm_hosts() {
        assert!(is_allowed_download_url("https://lain.bgm.tv/pic/cover/l/ab/cd.jpg"));
        assert!(is_allowed_download_url("https://bgm.tv/img.png"));
        assert!(assert_allowed_download_url("https://api.bgm.tv/x").is_ok());
    }

    #[test]
    fn rejects_other_hosts() {
        assert!(!is_allowed_download_url("https://example.com/a.png"));
        assert!(!is_allowed_download_url("javascript:alert(1)"));
        assert!(!is_allowed_download_url("http://lain.bgm.tv/a.png"));
        assert!(assert_allowed_download_url("http://evil.test/a").is_err());
    }
}
