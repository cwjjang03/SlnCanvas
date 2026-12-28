//! Per-Windows-user account records. The WebView never receives OAuth credentials.
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs,
    io::Write,
    ptr,
    time::{SystemTime, UNIX_EPOCH},
};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    },
};

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
pub fn random<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|_| anyhow::anyhow!("Windows 난수 생성 실패"))?;
    Ok(bytes)
}
pub fn identifier() -> Result<String> {
    let mut b = random::<16>()?;
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h = format!("{:032x}", u128::from_be_bytes(b));
    Ok(format!(
        "{}-{}-{}-{}-{}",
        &h[..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..]
    ))
}

fn protect(input: &[u8], seal: bool) -> Result<Vec<u8>> {
    ensure!(
        !input.is_empty() && input.len() < 8 * 1024 * 1024,
        "계정 저장소 크기 오류"
    );
    let src = CRYPT_INTEGER_BLOB {
        cbData: input.len() as u32,
        pbData: input.as_ptr().cast_mut(),
    };
    let mut dest = CRYPT_INTEGER_BLOB::default();
    // DPAPI allocates the returned blob. No machine-wide scope and no interactive prompts.
    unsafe {
        let ok = if seal {
            CryptProtectData(
                &src,
                ptr::null(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut dest,
            )
        } else {
            CryptUnprotectData(
                &src,
                ptr::null_mut(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut dest,
            )
        };
        ensure!(
            ok != 0 && !dest.pbData.is_null(),
            "Windows 계정 저장소를 열 수 없습니다."
        );
        let data = std::slice::from_raw_parts(dest.pbData, dest.cbData as usize).to_vec();
        LocalFree(dest.pbData.cast());
        Ok(data)
    }
}

#[derive(Default, Serialize, Deserialize)]
pub struct Session {
    pub access: String,
    pub refresh: String,
    pub id_token: String,
    pub expires: u64,
    pub scope: String,
}
impl Session {
    pub fn permits(&self) -> bool {
        self.scope
            .split_ascii_whitespace()
            .any(|s| s == "chatgpt.tokens.use.direct")
    }
}
#[derive(Default, Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub client: String,
    pub sub: String,
    pub email: String,
    pub session: Option<Session>,
    pub welcome: bool,
    pub requests: u64,
    pub input: u64,
    pub output: u64,
}
impl Account {
    pub fn api(&self) -> bool {
        self.client.is_empty()
    }
    pub fn provider(&self) -> &str {
        if self.api() { "apiKey" } else { "chatgpt" }
    }
    pub fn ready(&self) -> bool {
        self.session.as_ref().is_some_and(|s| {
            (self.api() || s.permits())
                && !s.access.is_empty()
                && (s.expires > now() || !s.refresh.is_empty())
        })
    }
    fn public(&self) -> Value {
        json!({"id":self.id,"name":self.email,"type":self.provider(),
            "connected":self.session.is_some(),"enabled":self.ready(),"welcome":self.welcome,
            "requests":self.requests,"input":self.input,"output":self.output})
    }
}
#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Grant {
    pub account: String,
    pub model: String,
    pub find: bool,
    pub explain: bool,
    pub investigate: bool,
}
impl Grant {
    pub fn allows(&self, mode: &str) -> bool {
        match mode {
            "find" => self.find,
            "explain" => self.explain,
            "investigate" => self.investigate,
            _ => false,
        }
    }
}
#[derive(Serialize, Deserialize, Default)]
pub struct Vault {
    pub host: String,
    pub active: String,
    pub accounts: Vec<Account>,
    pub grants: BTreeMap<String, Grant>,
}
impl Vault {
    pub fn account(&self, id: &str) -> Result<&Account> {
        self.accounts
            .iter()
            .find(|a| a.id == id)
            .context("계정을 선택하세요.")
    }
    pub fn account_mut(&mut self, id: &str) -> Result<&mut Account> {
        self.accounts
            .iter_mut()
            .find(|a| a.id == id)
            .context("계정을 선택하세요.")
    }
    pub fn summary(&self, project: &str) -> Value {
        json!({"active":self.active,"accounts":self.accounts.iter().map(Account::public).collect::<Vec<_>>(),
            "grant":self.grants.get(project)})
    }
}

// Cross-process lock includes rotating refreshes. Never write plaintext, even to a temp file.
pub fn access<T>(change: bool, action: impl FnOnce(&mut Vault) -> Result<T>) -> Result<T> {
    let root = crate::app_dir().join("Accounts");
    fs::create_dir_all(&root)
        .ok()
        .context("계정 폴더를 열 수 없습니다.")?;
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(root.join("session.lock"))
        .ok()
        .context("계정 저장소 잠금 실패")?;
    lock.lock().ok().context("계정 저장소 잠금 실패")?;
    let path = root.join("accounts.v1");
    let mut v: Vault = match fs::read(&path) {
        Ok(data) => serde_json::from_slice(&protect(&data, false)?)
            .ok()
            .context("계정 데이터 오류")?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vault::default(),
        _ => anyhow::bail!("계정 저장소 읽기 실패"),
    };
    let result = action(&mut v)?;
    if change {
        let data = protect(&serde_json::to_vec(&v)?, true)?;
        let mut file = tempfile::NamedTempFile::new_in(root)?;
        file.write_all(&data)?;
        file.as_file().sync_all()?;
        file.persist(path).ok().context("계정 저장 실패")?;
    }
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dpapi_user_roundtrip() {
        let data = b"sample-not-a-real-token";
        let mut blob = protect(data, true).unwrap();
        assert!(!blob.windows(data.len()).any(|s| s == data));
        assert_eq!(protect(&blob, false).unwrap(), data);
        blob[0] ^= 1;
        assert!(protect(&blob, false).is_err());
    }
}
