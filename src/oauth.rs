//! OpenAI OSS registration with a single-use, loopback-only PKCE callback.
use crate::vault::{self, Account, Session, identifier, now, random};
use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header, jwk::JwkSet};
use reqwest::{
    blocking::{Client, Response},
    redirect::Policy,
};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    net::{Ipv4Addr, TcpListener},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
use url::Url;

const AUTH: &str = "https://auth.openai.com/api/accounts/authorize";
const TOKEN: &str = "https://auth.openai.com/api/accounts/oauth/token";
const RESOURCE: &str = "https://api.openai.com/v1";
const ISSUER: &str = "https://auth.openai.com";
const DYNAMIC: &str = "dynamic_agent_client";
pub const USAGE: &str = "https://chatgpt.com/settings/usage";
pub const API_USAGE: &str = "https://platform.openai.com/usage";
pub fn endpoint(url: &str) -> String {
    #[cfg(test)]
    if let Some(port) = std::env::var("SLNCANVAS_TEST_AUTH_PORT")
        .ok()
        .and_then(|p| p.parse::<u16>().ok())
    {
        return format!("http://127.0.0.1:{port}{}", Url::parse(url).unwrap().path());
    }
    url.to_owned()
}
pub fn http() -> Result<Client> {
    Client::builder()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(22))
        .build()
        .ok()
        .context("HTTPS 초기화 실패")
}
pub fn read_json(response: Response) -> Result<Value> {
    let mut data = Vec::new();
    response
        .take(2_000_001)
        .read_to_end(&mut data)
        .ok()
        .context("서버 응답 읽기 실패")?;
    ensure!(data.len() < 2_000_001, "응답 크기 초과");
    serde_json::from_slice(&data)
        .ok()
        .context("OpenAI 응답 형식 오류")
}
fn field<'a>(v: &'a Value, name: &str) -> Result<&'a str> {
    v[name]
        .as_str()
        .filter(|s| !s.is_empty())
        .context("인증 응답에 필수 항목이 없습니다.")
}
#[cfg(not(test))]
pub fn browser(url: &str) -> Result<()> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    ensure!(
        url.starts_with(&format!("{AUTH}?")) || url == USAGE || url == API_USAGE,
        "인증 URL 오류"
    );
    let uri: Vec<u16> = url.encode_utf16().chain([0]).collect();
    let opened = unsafe { ShellExecuteW(null_mut(), null(), uri.as_ptr(), null(), null(), 1) };
    ensure!(opened as isize > 32, "기본 브라우저를 열 수 없습니다.");
    Ok(())
}
#[cfg(test)]
pub fn browser(url: &str) -> Result<()> {
    ensure!(
        url.starts_with("http://127.0.0.1:"),
        "모의 로그인만 허용됩니다."
    );
    http()?.get(url).send().ok().context("인증 테스트 실패")?;
    Ok(())
}
fn callback(target: &str, state: &str, saved: &str) -> Result<(String, String)> {
    let query = target
        .strip_prefix("/auth/callback?")
        .context("잘못된 콜백 경로")?;
    let mut fields = std::collections::HashMap::new();
    for (k, v) in url::form_urlencoded::parse(query.as_bytes()) {
        ensure!(fields.insert(k, v).is_none(), "중복 콜백 값");
    }
    ensure!(
        fields.get("state").is_some_and(|s| s == state),
        "로그인 요청 확인 실패"
    );
    ensure!(
        !fields.contains_key("error"),
        "로그인이 거절되었거나 취소되었습니다."
    );
    let code = fields
        .get("code")
        .filter(|s| !s.is_empty())
        .context("로그인 코드 누락")?;
    let id = fields.get("client_id").map_or(saved, |s| s.as_ref());
    ensure!(
        !id.is_empty() && id != DYNAMIC && (saved.is_empty() || id == saved),
        "등록된 계정과 일치하지 않습니다."
    );
    Ok((code.to_string(), id.to_owned()))
}
fn receive(
    listener: TcpListener,
    state: &str,
    saved: &str,
    stop: &AtomicBool,
) -> Result<(String, String)> {
    listener.set_nonblocking(true)?;
    let until = Instant::now() + Duration::from_secs(240);
    let local = listener.local_addr()?.to_string();
    while Instant::now() < until {
        ensure!(!stop.load(Ordering::Acquire), "로그인 취소");
        let (mut stream, peer) = match listener.accept() {
            Ok(pair) => pair,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(80));
                continue;
            }
            Err(_) => bail!("로그인 콜백을 받을 수 없습니다."),
        };
        if !peer.ip().is_loopback() {
            continue;
        }
        stream.set_nonblocking(false)?;
        stream.set_read_timeout(Some(Duration::from_secs(2)))?;
        let mut buf = [0; 16384];
        let mut size = 0;
        while size < buf.len() && !buf[..size].windows(4).any(|w| w == b"\r\n\r\n") {
            let Ok(n) = stream.read(&mut buf[size..]) else {
                break;
            };
            if n == 0 {
                break;
            }
            size += n;
        }
        let Ok(req) = std::str::from_utf8(&buf[..size]) else {
            continue;
        };
        if !req.contains("\r\n\r\n")
            || !req
                .lines()
                .any(|l| l.eq_ignore_ascii_case(&format!("Host: {local}")))
        {
            continue;
        }
        let Some(target) = req
            .lines()
            .next()
            .and_then(|l| l.strip_prefix("GET "))
            .and_then(|l| l.split_whitespace().next())
            .filter(|s| s.starts_with("/auth/callback?"))
        else {
            continue;
        };
        let result = callback(target, state, saved);
        let ok = result.is_ok();
        let text = if ok {
            "SlnCanvas에서 인증 결과를 확인하세요. 이 창은 닫아도 됩니다."
        } else {
            "로그인을 완료하지 못했습니다. SlnCanvas로 돌아가세요."
        };
        let _ = write!(
            stream,
            "HTTP/1.1 {}\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'none'\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{text}",
            if ok { "200 OK" } else { "400 Bad Request" }
        );
        return result;
    }
    bail!("로그인 시간이 만료되었습니다. 다시 시도하세요.")
}
fn validate(id: &str, client: &str, nonce: Option<&str>) -> Result<Value> {
    let err = "OpenAI ID 토큰 확인 실패";
    let h = decode_header(id).ok().context(err)?;
    ensure!(h.alg == Algorithm::RS256, err);
    let response = http()?
        .get(endpoint("https://auth.openai.com/.well-known/jwks.json"))
        .send()
        .ok()
        .filter(|r| r.status().is_success())
        .context("공개 키를 가져오지 못했습니다.")?;
    let keys: JwkSet = serde_json::from_value(read_json(response)?)
        .ok()
        .context(err)?;
    let jwk = keys.find(h.kid.as_deref().context(err)?).context(err)?;
    let key = DecodingKey::from_jwk(jwk).ok().context(err)?;
    let mut policy = Validation::new(Algorithm::RS256);
    policy.set_audience(&[client]);
    policy.set_issuer(&[ISSUER]);
    policy.set_required_spec_claims(&["iss", "aud", "sub", "exp"]);
    policy.leeway = 0;
    policy.validate_nbf = true;
    let claims = decode::<Value>(id, &key, &policy).ok().context(err)?.claims;
    if let Some(n) = nonce {
        ensure!(claims["nonce"] == n, err)
    }
    if let Some(azp) = claims.get("azp") {
        ensure!(azp == client, err)
    }
    field(&claims, "sub")?;
    Ok(claims)
}
fn credentials(v: &Value, old: Option<&Session>) -> Result<Session> {
    ensure!(
        field(v, "token_type")?.eq_ignore_ascii_case("bearer"),
        "인증 토큰 유형 오류"
    );
    let get = |key: &str, previous: Option<&String>| {
        v[key]
            .as_str()
            .map(str::to_owned)
            .or_else(|| previous.cloned())
            .unwrap_or_default()
    };
    Ok(Session {
        access: field(v, "access_token")?.to_owned(),
        refresh: get("refresh_token", old.map(|s| &s.refresh)),
        id_token: get("id_token", old.map(|s| &s.id_token)),
        expires: now().saturating_add(
            v["expires_in"]
                .as_u64()
                .filter(|n| *n > 0)
                .context("인증 만료 정보 누락")?,
        ),
        scope: get("scope", old.map(|s| &s.scope)),
    })
}

#[derive(Default)]
pub struct Login(Mutex<Option<Arc<AtomicBool>>>);
impl Login {
    pub fn cancel(&self) {
        if let Some(flag) = self.0.lock().unwrap().as_ref() {
            flag.store(true, Ordering::Release)
        }
    }
    pub fn start(&self, id: &str) -> Result<()> {
        let flag = Arc::new(AtomicBool::new(false));
        {
            let mut pending = self.0.lock().unwrap();
            ensure!(pending.is_none(), "이미 로그인을 진행 중입니다.");
            *pending = Some(flag.clone())
        }
        let result = authorize(id, &flag);
        self.0.lock().unwrap().take();
        result
    }
}
fn authorize(account: &str, stop: &AtomicBool) -> Result<()> {
    let (host, saved) = vault::access(true, |v| {
        if v.host.is_empty() {
            v.host = format!("urn:uuid:{}", identifier()?)
        }
        Ok((
            v.host.clone(),
            if account.is_empty() {
                String::new()
            } else {
                let a = v.account(account)?;
                ensure!(!a.api(), "API 계정입니다.");
                a.client.clone()
            },
        ))
    })?;
    let (client, session, nonce) = exchange(&host, &saved, stop, true)?;
    let identity = validate(&session.id_token, &client, Some(&nonce))?;
    save_registration(account, client, session, identity, stop)
}

fn exchange(
    host: &str,
    saved: &str,
    stop: &AtomicBool,
    retry: bool,
) -> Result<(String, Session, String)> {
    ensure!(!stop.load(Ordering::Acquire), "로그인 취소");
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .context("로그인 수신 포트를 열 수 없습니다.")?;
    let redirect = format!("http://{}/auth/callback", listener.local_addr()?);
    let state = B64.encode(random::<32>()?);
    let nonce = B64.encode(random::<32>()?);
    let verifier = B64.encode(random::<48>()?);
    let challenge = B64.encode(Sha256::digest(verifier.as_bytes()));
    let mut url = Url::parse(&endpoint(AUTH))?;
    url.query_pairs_mut().extend_pairs([
        ("client_id", if saved.is_empty() { DYNAMIC } else { saved }),
        ("ext_agent_host_id", host),
        ("response_type", "code"),
        ("redirect_uri", &redirect),
        (
            "scope",
            "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
        ),
        ("resource", RESOURCE),
        ("state", &state),
        ("nonce", &nonce),
        ("code_challenge_method", "S256"),
        ("code_challenge", &challenge),
    ]);
    if saved.is_empty() {
        url.query_pairs_mut()
            .append_pair("agent_name_hint", "SlnCanvas");
    }
    browser(url.as_str())?;
    let (code, client) = receive(listener, &state, saved, stop)?;
    ensure!(!stop.load(Ordering::Acquire), "로그인 취소");
    let r = http()?
        .post(endpoint(TOKEN))
        .form(&[
            ("grant_type", "authorization_code"),
            ("client_id", client.as_str()),
            ("code", &code),
            ("code_verifier", &verifier),
            ("redirect_uri", &redirect),
            ("resource", RESOURCE),
        ])
        .send()
        .ok()
        .context("로그인 서버 연결 실패")?;
    if retry && r.status().as_u16() == 400 {
        let error = read_json(r)?;
        if error["error"] == "invalid_grant" || error["error"]["code"] == "invalid_grant" {
            // Keep the registration but start fresh with a new code, verifier, state and nonce.
            return exchange(host, &client, stop, false);
        }
        bail!("인증 코드 교환 실패. 다시 로그인하세요.")
    }
    ensure!(
        r.status().is_success(),
        "인증 코드 교환 실패. 다시 로그인하세요."
    );
    let session = credentials(&read_json(r)?, None)?;
    Ok((client, session, nonce))
}
fn save_registration(
    account: &str,
    client: String,
    session: Session,
    identity: Value,
    stop: &AtomicBool,
) -> Result<()> {
    let sub = field(&identity, "sub")?;
    let email = identity["email"].as_str().unwrap_or("ChatGPT");
    vault::access(true, |v| {
        ensure!(!stop.load(Ordering::Acquire), "로그인 취소");
        let existing = v.accounts.iter().position(|a| a.client == client);
        if existing.is_none() {
            ensure!(account.is_empty(), "계정 정보가 변경됐습니다.");
            v.accounts.push(Account {
                id: identifier()?,
                client,
                sub: sub.to_owned(),
                ..Account::default()
            });
        }
        let index = existing.unwrap_or(v.accounts.len() - 1);
        let a = &mut v.accounts[index];
        ensure!(
            a.sub == sub && (account.is_empty() || a.id == account),
            "기존 계정과 일치하지 않습니다."
        );
        a.email = email.to_owned();
        a.session = Some(session);
        v.active = a.id.clone();
        Ok(())
    })
}

pub fn renew(a: &mut Account, force: bool) -> Result<bool> {
    let s = a.session.as_ref().context("다시 로그인하세요.")?;
    if a.api() || (!force && s.expires > now() + 90) {
        return Ok(true);
    }
    if s.refresh.is_empty() {
        return Ok(!force && s.expires > now());
    }
    let r = http()?
        .post(endpoint(TOKEN))
        .form(&[
            ("grant_type", "refresh_token"),
            ("client_id", &a.client),
            ("refresh_token", &s.refresh),
            ("resource", RESOURCE),
        ])
        .send()
        .ok()
        .context("계정 갱신 연결 실패")?;
    if matches!(r.status().as_u16(), 400 | 401) {
        a.session = None;
        return Ok(false);
    }
    ensure!(
        r.status().is_success(),
        "일시적으로 계정을 갱신할 수 없습니다."
    );
    let v = read_json(r)?;
    let next = credentials(&v, Some(s))?;
    if v.get("id_token").is_some() {
        let claims = validate(&next.id_token, &a.client, None)?;
        ensure!(claims["sub"] == a.sub, "갱신 계정이 일치하지 않습니다.");
    }
    a.session = Some(next);
    Ok(true)
}
pub fn revoke(a: &Account) -> bool {
    let Some(s) = a.session.as_ref() else {
        return true;
    };
    if a.api() {
        return true;
    }
    if s.refresh.is_empty() {
        return false;
    }
    let Ok(net) = http() else { return false };
    for n in 0..3 {
        if n > 0 {
            thread::sleep(Duration::from_millis(300 * n))
        }
        if let Ok(r) = net
            .post(endpoint(
                "https://auth.openai.com/api/accounts/oauth/revoke",
            ))
            .timeout(Duration::from_secs(6))
            .form(&[
                ("token", s.refresh.as_str()),
                ("token_type_hint", "refresh_token"),
                ("client_id", &a.client),
            ])
            .send()
            && !r.status().is_server_error()
        {
            return r.status().as_u16() == 200;
        }
    }
    false
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn callback_is_bound_to_attempt_and_registration() {
        let url = "/auth/callback?state=s&code=abc&client_id=test";
        assert_eq!(callback(url, "s", "").unwrap().1, "test");
        assert!(callback(url, "other", "").is_err());
        assert!(callback(url, "s", "another").is_err());
        assert!(callback(&format!("{url}&state=s"), "s", "").is_err());
        assert!(callback("/auth/callback?state=s&code=abc", "s", "").is_err());
        assert_eq!(
            callback("/auth/callback?state=s&code=abc", "s", "existing")
                .unwrap()
                .1,
            "existing"
        );
        assert!(
            callback(
                "/auth/callback?error=access_denied&state=s",
                "s",
                "existing"
            )
            .is_err()
        );
    }
}
