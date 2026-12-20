use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    env, fs, os::windows::process::CommandExt, path::PathBuf, process::Command, sync::Mutex,
};

const CURRENT: &str = env!("SLNCANVAS_VERSION");
const FILE: &str = "SlnCanvas.exe";
const LIMIT: u64 = 96 * 1024 * 1024;

fn version(s: &str) -> Result<[u16; 4]> {
    let mut out = [0; 4];
    let mut parts = s.split('.');
    for part in &mut out {
        let text = parts.next().context("Incomplete release version")?;
        *part = text.parse()?;
        ensure!(part.to_string() == text, "Invalid release version");
    }
    ensure!(parts.next().is_none(), "Invalid build number");
    Ok(out)
}

struct Release {
    version: String,
    hash: String,
    size: u64,
    staged: Option<Vec<u8>>,
}

impl Release {
    fn parse(data: &Value, current: &str) -> Result<Option<Self>> {
        if data.is_null() {
            return Ok(None);
        }
        ensure!(
            data["draft"] == false && data["prerelease"] == false,
            "Unpublished release"
        );
        let next = data["tag_name"]
            .as_str()
            .and_then(|tag| tag.strip_prefix('v'))
            .context("Invalid tag")?;
        if version(next)? <= version(current)? {
            return Ok(None);
        }
        let asset = data["assets"]
            .as_array()
            .and_then(|assets| {
                assets
                    .iter()
                    .find(|a| a["name"] == FILE && a["state"] == "uploaded")
            })
            .context("Missing Windows executable")?;
        let hash = asset["digest"]
            .as_str()
            .and_then(|s| s.strip_prefix("sha256:"))
            .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
            .context("Missing GitHub SHA-256")?;
        let size = asset["size"].as_u64().context("Missing file size")?;
        ensure!((1..=LIMIT).contains(&size), "Unexpected download size");
        Ok(Some(Self {
            version: next.into(),
            hash: hash.to_ascii_lowercase(),
            size,
            staged: None,
        }))
    }

    fn verify(&self, data: &[u8]) -> Result<()> {
        ensure!(data.len() as u64 == self.size, "Incomplete download");
        ensure!(
            format!("{:x}", Sha256::digest(data)) == self.hash,
            "SHA-256 mismatch"
        );
        Ok(())
    }
}

fn helper(operation: &str) -> Result<Command> {
    let system = PathBuf::from(env::var_os("SystemRoot").context("SystemRoot missing")?);
    let mut ps = Command::new(system.join(r"System32\WindowsPowerShell\v1.0\powershell.exe"));
    ps.creation_flags(0x08000000)
        // PowerShell 7 can pass its own module paths to a child running Windows PowerShell 5.1.
        // Load the matching, built-in cmdlets regardless of how the GUI was started.
        .env(
            "PSModulePath",
            system.join(r"System32\WindowsPowerShell\v1.0\Modules"),
        )
        .current_dir(system.join("System32"))
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            include_str!("update.ps1"),
        ])
        .env("SLNCANVAS_OP", operation);
    Ok(ps)
}

fn run(cmd: &mut Command) -> Result<Vec<u8>> {
    let output = cmd.output()?;
    ensure!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
            .lines()
            .next()
            .unwrap_or("Update failed")
    );
    Ok(output.stdout)
}

#[derive(Default)]
pub struct Updater(Mutex<Option<Release>>);

impl Updater {
    pub fn check(&self) -> Result<Value> {
        let mut guard = self
            .0
            .try_lock()
            .map_err(|_| anyhow::anyhow!("Update busy"))?;
        let data = serde_json::from_slice(&run(&mut helper("check")?)?)?;
        *guard = Release::parse(&data, CURRENT)?;
        Ok(match guard.as_ref() {
            Some(r) => json!({"version":r.version,"size":r.size,"sha256":r.hash}),
            None => Value::Null,
        })
    }

    pub fn download(&self, requested: &str) -> Result<Value> {
        let mut guard = self
            .0
            .try_lock()
            .map_err(|_| anyhow::anyhow!("Update busy"))?;
        let release = guard
            .as_mut()
            .filter(|r| r.version == requested)
            .context("Check again")?;
        let data = run(helper("download")?
            .env("SLNCANVAS_NEXT", &release.version)
            .env("SLNCANVAS_SIZE", release.size.to_string()))?;
        release.verify(&data)?;
        release.staged = Some(data);
        Ok(Value::Null)
    }

    pub fn apply(&self, requested: &str, solution: Option<&str>) -> Result<Value> {
        let mut guard = self
            .0
            .try_lock()
            .map_err(|_| anyhow::anyhow!("Update busy"))?;
        let release = guard
            .as_mut()
            .filter(|r| r.version == requested)
            .context("Check again")?;
        let data = release
            .staged
            .take()
            .context("Download the release first")?;
        let app = env::current_exe()?;
        let work = tempfile::Builder::new()
            .prefix(".slncanvas-update-")
            .tempdir_in(app.parent().context("Application folder")?)?;
        let file = work.path().join(FILE);
        fs::write(&file, data)?;
        run(helper("apply")?
            .env("SLNCANVAS_APP", &app)
            .env("SLNCANVAS_CURRENT", CURRENT)
            .env("SLNCANVAS_NEXT", &release.version)
            .env("SLNCANVAS_HASH", &release.hash)
            .env("SLNCANVAS_FILE", &file))?;
        if let Err(e) = Command::new(&app).args(solution).spawn() {
            let mut backup = app.as_os_str().to_owned();
            backup.push(".previous");
            fs::rename(backup, &app).context("Restore the .previous executable")?;
            return Err(e.into());
        }
        Ok(Value::Null)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Value {
        json!({"tag_name":"v0.7.0.10","draft":false,"prerelease":false,
        "assets":[{"name":FILE,"state":"uploaded","size":3,
        "digest":format!("sha256:{:x}",Sha256::digest(b"abc"))}]})
    }

    #[test]
    fn windows_verifier_rejects_a_changed_file_before_replacing() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let file = temp.path().join(FILE);
        let installed = temp.path().join("installed.exe");
        fs::write(&file, b"altered")?;
        fs::write(&installed, b"original")?;
        let result = run(helper("apply")?
            .env("SLNCANVAS_APP", &installed)
            .env("SLNCANVAS_HASH", "0".repeat(64))
            .env("SLNCANVAS_FILE", &file));
        let message = result.unwrap_err().to_string();
        assert!(message.contains("Downloaded file changed"), "{message}");
        assert_eq!(fs::read(installed)?, b"original");
        Ok(())
    }

    #[test]
    fn accepts_only_newer_canonical_builds() {
        let mut data = fixture();
        assert!(Release::parse(&data, "0.7.0.9").unwrap().is_some());
        for current in ["0.7.0.10", "0.7.0.11", "0.8.0.0"] {
            assert!(Release::parse(&data, current).unwrap().is_none());
        }
        for bad in [
            "v0.7.0.11/../",
            "v0.7.0.11-beta",
            "v0.7.0.011",
            "v0.7.0.65536",
            "v1.2.3.4.5",
        ] {
            data["tag_name"] = json!(bad);
            assert!(Release::parse(&data, "0.7.0.9").is_err());
        }
    }

    #[test]
    fn rejects_incomplete_untrusted_or_corrupt_assets() -> Result<()> {
        let mut data = fixture();
        for key in [
            "/prerelease",
            "/draft",
            "/assets/0/digest",
            "/assets/0/name",
            "/assets/0/size",
            "/assets/0/state",
        ] {
            let mut bad = data.clone();
            *bad.pointer_mut(key).unwrap() = json!(true);
            assert!(Release::parse(&bad, "0.7.0.0").is_err());
        }
        data["assets"][0]["size"] = json!(LIMIT + 1);
        assert!(Release::parse(&data, "0.7.0.0").is_err());
        let release = Release::parse(&fixture(), "0.7.0.0")?.unwrap();
        release.verify(b"abc")?;
        for invalid in ["ab", "abd"] {
            assert!(release.verify(invalid.as_bytes()).is_err());
        }
        Ok(())
    }
}
