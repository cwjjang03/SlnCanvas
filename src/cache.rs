//! Local, versioned analysis snapshots. Never persist editor buffers.
use serde::{Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};
use std::{fs, path::PathBuf};
use tempfile::NamedTempFile;

pub fn path(group: &str, key: &str) -> PathBuf {
    crate::app_dir().join("Index").join(format!(
        "{}-{}-{:x}.json",
        env!("CARGO_PKG_VERSION"),
        group,
        Sha256::digest(key)
    ))
}
pub fn read<T: DeserializeOwned + Default>(file: &std::path::Path) -> T {
    fs::metadata(file)
        .ok()
        .filter(|s| s.len() < 192 * 1024 * 1024)
        .and_then(|_| fs::read(file).ok())
        .and_then(|raw| serde_json::from_slice(&raw).ok())
        .unwrap_or_default()
}
pub fn put(file: &std::path::Path, value: &impl Serialize) {
    let store = || -> anyhow::Result<()> {
        let parent = file.parent().unwrap();
        fs::create_dir_all(parent)?;
        let mut tmp = NamedTempFile::new_in(parent)?;
        let data = serde_json::to_vec(value)?;
        if data.len() > 192 * 1024 * 1024 {
            return Ok(());
        }
        std::io::Write::write_all(&mut tmp, &data)?;
        tmp.persist(file)?;
        Ok(())
    };
    let _ = store();
}
