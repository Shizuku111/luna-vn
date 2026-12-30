use super::LibraryGame;
use std::collections::HashMap;
use std::path::PathBuf;

pub(crate) fn luna_vn_dir(launch_path: &str) -> Option<std::path::PathBuf> {
    std::path::Path::new(launch_path)
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .map(|parent| parent.join(".LunaVN"))
}

const LUNA_VN_NOTICE_FILE: &str = "当前文件夹为Luna VN生成，请不要删除.txt";

pub(crate) fn ensure_luna_vn_notice(meta_dir: &std::path::Path) {
    let notice_path = meta_dir.join(LUNA_VN_NOTICE_FILE);
    if notice_path.is_file() {
        return;
    }
    let _ = std::fs::write(notice_path, "此目录由 Luna VN 生成，请不要删除。\n");
}

fn games_cover_dir() -> Option<std::path::PathBuf> {
    crate::image_cache::games_dir()
}

const COVER_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "webp", "gif"];

fn find_cover_in_dir(dir: &std::path::Path, bangumi_id: i64) -> Option<std::path::PathBuf> {
    if !dir.is_dir() {
        return None;
    }
    COVER_EXTENSIONS.iter().find_map(|ext| {
        let path = dir.join(format!("{bangumi_id}.{ext}"));
        path.is_file().then_some(path)
    })
}

pub(crate) fn find_local_cover(bangumi_id: i64) -> Option<std::path::PathBuf> {
    find_cover_in_dir(&games_cover_dir()?, bangumi_id)
}

pub(crate) fn local_cover_map() -> HashMap<i64, PathBuf> {
    let Some(dir) = games_cover_dir() else {
        return HashMap::new();
    };
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return HashMap::new();
    };
    let mut covers: HashMap<i64, PathBuf> = HashMap::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(ext) = path
            .extension()
            .and_then(|value| value.to_str())
            .map(|value| value.to_ascii_lowercase())
        else {
            continue;
        };
        let Some(rank) = COVER_EXTENSIONS.iter().position(|item| *item == ext) else {
            continue;
        };
        let Some(stem) = path.file_stem().and_then(|value| value.to_str()) else {
            continue;
        };
        let Ok(bangumi_id) = stem.parse::<i64>() else {
            continue;
        };
        let should_insert = match covers.get(&bangumi_id) {
            Some(existing) => {
                let existing_ext = existing
                    .extension()
                    .and_then(|value| value.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let existing_rank = COVER_EXTENSIONS
                    .iter()
                    .position(|item| *item == existing_ext)
                    .unwrap_or(usize::MAX);
                rank < existing_rank
            }
            None => true,
        };
        if should_insert {
            covers.insert(bangumi_id, path);
        }
    }
    covers
}

pub(crate) fn attach_cover_paths(mut games: Vec<LibraryGame>) -> Vec<LibraryGame> {
    let covers = local_cover_map();
    for game in &mut games {
        game.cover_path = covers
            .get(&game.bangumi_id)
            .map(|path| path.to_string_lossy().into_owned());
    }
    games
}

pub(crate) fn new_local_cover_stem(bangumi_id: i64) -> Option<(std::path::PathBuf, String)> {
    games_cover_dir().map(|dir| (dir, bangumi_id.to_string()))
}

pub(crate) fn remove_cover_file(path: &std::path::Path) {
    let _ = std::fs::remove_file(path);
}

pub(crate) fn remove_local_covers(bangumi_id: i64) {
    let Some(dir) = games_cover_dir() else {
        return;
    };
    for ext in COVER_EXTENSIONS {
        let path = dir.join(format!("{bangumi_id}.{ext}"));
        if path.is_file() {
            remove_cover_file(&path);
        }
    }
}

pub(crate) fn remove_local_covers_except(bangumi_id: i64, keep: &std::path::Path) {
    let Some(dir) = games_cover_dir() else {
        return;
    };
    for ext in COVER_EXTENSIONS {
        let path = dir.join(format!("{bangumi_id}.{ext}"));
        if path != keep && path.is_file() {
            remove_cover_file(&path);
        }
    }
}

pub(crate) fn remote_cover_url(game: &LibraryGame) -> Option<String> {
    let images = game.images.as_ref().and_then(|value| value.as_object());
    if let Some(images) = images {
        for key in ["large", "common", "medium", "small"] {
            if let Some(url) = images
                .get(key)
                .and_then(|value| value.as_str())
                .map(str::trim)
                .filter(|value| !value.is_empty())
            {
                return Some(url.to_string());
            }
        }
    }

    game.image
        .as_ref()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(|value| value.to_string())
}

fn download_cover_bytes(url: &str) -> Result<Vec<u8>, String> {
    crate::download::download_image_bytes(url, "封面")
}

pub(crate) fn download_cover_to_dir(
    url: &str,
    dir: &std::path::Path,
    stem: &str,
) -> Result<std::path::PathBuf, String> {
    std::fs::create_dir_all(dir).map_err(|err| {
        format!("无法创建封面目录（{}）：{}", dir.display(), err)
    })?;
    let bytes = download_cover_bytes(url)?;
    let dest = crate::image_util::save_image_bytes(dir, stem, &bytes)?;
    Ok(dest)
}

pub(crate) fn read_cover_source(source: &str) -> Result<Vec<u8>, String> {
    let source_path = std::path::Path::new(source);
    if !source_path.is_file() {
        return Err("封面文件不存在".to_string());
    }
    let extension = source_path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !COVER_EXTENSIONS.contains(&extension.as_str()) {
        return Err("封面文件格式不受支持".to_string());
    }
    let length = std::fs::metadata(source_path)
        .map_err(|err| format!("读取封面失败（{}）：{}", source_path.display(), err))?
        .len();
    if length > crate::download::MAX_IMAGE_BYTES as u64 {
        return Err("封面文件过大".to_string());
    }
    std::fs::read(source_path)
        .map_err(|err| format!("读取封面失败（{}）：{}", source_path.display(), err))
}

pub(crate) fn install_cover_bytes(
    bangumi_id: i64,
    bytes: &[u8],
) -> Result<Option<std::path::PathBuf>, String> {
    let Some((dir, stem)) = new_local_cover_stem(bangumi_id) else {
        return Ok(None);
    };
    std::fs::create_dir_all(&dir).map_err(|err| {
        format!("无法创建封面目录（{}）：{}", dir.display(), err)
    })?;
    let dest = crate::image_util::save_image_bytes(&dir, &stem, bytes)?;
    Ok(Some(dest))
}

pub(crate) fn install_cover_from_path(
    source: &str,
    dir: &std::path::Path,
    stem: &str,
) -> Result<std::path::PathBuf, String> {
    let bytes = read_cover_source(source)?;
    std::fs::create_dir_all(dir).map_err(|err| {
        format!("无法创建封面目录（{}）：{}", dir.display(), err)
    })?;

    let dest = crate::image_util::save_image_bytes(dir, stem, &bytes)?;
    Ok(dest)
}

fn ensure_local_cover(game: &LibraryGame) {
    if find_local_cover(game.bangumi_id).is_some() {
        return;
    }
    let Some((dir, stem)) = new_local_cover_stem(game.bangumi_id) else {
        return;
    };
    let Some(url) = remote_cover_url(game) else {
        return;
    };
    let _ = download_cover_to_dir(&url, &dir, &stem);
}

pub(crate) fn attach_cover_path(mut game: LibraryGame) -> LibraryGame {
    if let Some(path) = find_local_cover(game.bangumi_id) {
        game.cover_path = Some(path.to_string_lossy().into_owned());
    } else {
        game.cover_path = None;
    }
    game
}

pub(crate) fn finalize_game_cover(game: LibraryGame) -> LibraryGame {
    ensure_local_cover(&game);
    attach_cover_path(game)
}

pub(crate) fn relocate_local_cover(previous_bangumi_id: i64, next_bangumi_id: i64) {
    if previous_bangumi_id == next_bangumi_id {
        return;
    }
    let Some(old_path) = find_local_cover(previous_bangumi_id) else {
        return;
    };
    let Some((dir, stem)) = new_local_cover_stem(next_bangumi_id) else {
        return;
    };
    let ext = old_path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("jpg");
    let new_path = dir.join(format!("{stem}.{ext}"));
    if old_path == new_path {
        return;
    }
    let _ = std::fs::create_dir_all(&dir);
    let moved = std::fs::rename(&old_path, &new_path).is_ok()
        || (std::fs::copy(&old_path, &new_path).is_ok() && std::fs::remove_file(&old_path).is_ok());
    if moved {
        remove_local_covers(previous_bangumi_id);
        for ext in COVER_EXTENSIONS {
            let path = dir.join(format!("{next_bangumi_id}.{ext}"));
            if path != new_path && path.is_file() {
                let _ = std::fs::remove_file(&path);
            }
        }
    }
}

pub(crate) fn remove_luna_vn_dir(launch_path: &str) {
    let Some(meta_dir) = luna_vn_dir(launch_path) else {
        return;
    };
    if meta_dir.is_dir() {
        let _ = std::fs::remove_dir_all(meta_dir);
    }
}
