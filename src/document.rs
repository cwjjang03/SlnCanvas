use anyhow::{Context, Result, bail, ensure};
use encoding_rs::EUC_KR;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{fs, io::Write, path::Path};
use tempfile::NamedTempFile;

const LIMIT: u64 = 4 * 1024 * 1024;

#[derive(Serialize, Debug)]
pub struct Document {
    pub text: String,
    pub hash: String,
    pub encoding: &'static str,
    pub eol: &'static str,
}

pub fn decode(data: &[u8]) -> Result<(String, &'static str)> {
    if let Some(rest) = data.strip_prefix(&[239, 187, 191]) {
        return Ok((std::str::from_utf8(rest)?.into(), "UTF-8 BOM"));
    }
    for (bom, tag) in [([255, 254], "UTF-16 LE"), ([254, 255], "UTF-16 BE")] {
        if let Some(rest) = data.strip_prefix(&bom) {
            let (pairs, trailing) = rest.as_chunks::<2>();
            ensure!(trailing.is_empty(), "잘못된 UTF-16 파일입니다.");
            let units = pairs
                .iter()
                .map(|&pair| {
                    if bom[0] == 255 {
                        u16::from_le_bytes(pair)
                    } else {
                        u16::from_be_bytes(pair)
                    }
                })
                .collect::<Vec<_>>();
            return Ok((String::from_utf16(&units)?, tag));
        }
    }
    ensure!(!data.contains(&0), "바이너리 파일은 지원하지 않습니다.");
    if let Ok(value) = std::str::from_utf8(data) {
        return Ok((value.into(), "UTF-8"));
    }
    let (v, bad) = EUC_KR.decode_without_bom_handling(data);
    ensure!(
        !bad && EUC_KR.encode(&v).0.as_ref() == data,
        "손실 없이 읽을 수 없는 인코딩입니다."
    );
    Ok((v.into_owned(), "CP949"))
}

fn encode(value: &str, tag: &str) -> Result<Vec<u8>> {
    let mut out = vec![];
    match tag {
        "UTF-8" => out.extend(value.as_bytes()),
        "UTF-8 BOM" => {
            out.extend([239, 187, 191]);
            out.extend(value.as_bytes());
        }
        "UTF-16 LE" => {
            out.extend([255, 254]);
            out.extend(value.encode_utf16().flat_map(u16::to_le_bytes));
        }
        "UTF-16 BE" => {
            out.extend([254, 255]);
            out.extend(value.encode_utf16().flat_map(u16::to_be_bytes));
        }
        "CP949" => {
            let (raw, _, bad) = EUC_KR.encode(value);
            ensure!(
                !bad && EUC_KR.decode_without_bom_handling(&raw).0 == value,
                "CP949에 없는 문자가 있어 저장하지 않았습니다."
            );
            out.extend_from_slice(&raw);
        }
        _ => bail!("지원하지 않는 인코딩입니다."),
    }
    Ok(out)
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub fn read(path: &Path) -> Result<Document> {
    ensure!(
        fs::metadata(path)?.len() <= LIMIT,
        "편집 가능한 크기는 4 MiB까지입니다."
    );
    let data = fs::read(path)?;
    let (text, encoding) = decode(&data)?;
    let stripped = text.replace("\r\n", "");
    let eol = match (
        text.contains("\r\n"),
        stripped.contains('\n'),
        stripped.contains('\r'),
    ) {
        (true, false, false) => "CRLF",
        (false, _, false) => "LF",
        (false, false, true) => "CR",
        _ => "혼합",
    };
    Ok(Document {
        text: text.replace("\r\n", "\n").replace('\r', "\n"),
        encoding,
        eol,
        hash: digest(&data),
    })
}

pub fn save(path: &Path, hash: &str, text: &str) -> Result<Document> {
    let before = read(path)?;
    let conflict =
        "다른 프로그램에서 파일이 변경됐습니다. 편집 내용을 복사한 뒤 파일을 다시 여세요.";
    ensure!(before.hash == hash, conflict);
    if before.text == text {
        return Ok(before);
    }
    ensure!(
        !fs::metadata(path)?.permissions().readonly(),
        "읽기 전용 파일입니다."
    );
    let body = match before.eol {
        "CRLF" => text.replace('\n', "\r\n"),
        "CR" => text.replace('\n', "\r"),
        "LF" => text.to_owned(),
        _ => bail!("여러 종류의 줄바꿈이 섞여 있어 원본 보호를 위해 저장을 중단했습니다."),
    };
    let bytes = encode(&body, before.encoding)?;
    ensure!(
        bytes.len() as u64 <= LIMIT,
        "저장 가능한 크기는 4 MiB까지입니다."
    );
    let mut tmp = NamedTempFile::new_in(path.parent().context("잘못된 경로")?)?;
    tmp.write_all(&bytes)?;
    tmp.as_file().sync_all()?;
    ensure!(digest(&fs::read(path)?) == hash, conflict);
    tmp.persist(path).context("원본 교체 실패")?;
    read(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_truncated_utf16() {
        for enc in ["UTF-16 LE", "UTF-16 BE"] {
            let mut data = encode("한글", enc).unwrap();
            data.pop();
            assert!(decode(&data).is_err());
        }
    }

    #[test]
    fn preserves_encoding_and_newlines() {
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join("한글.cs");
        for enc in ["UTF-8", "UTF-8 BOM", "UTF-16 LE", "UTF-16 BE", "CP949"] {
            fs::write(&f, encode("내 코드\r\n", enc).unwrap()).unwrap();
            let d = read(&f).unwrap();
            assert_eq!(d.encoding, enc);
            save(&f, &d.hash, "새 코드\n").unwrap();
            assert_eq!(fs::read(&f).unwrap(), encode("새 코드\r\n", enc).unwrap());
        }
    }
    #[test]
    fn conflicting_writes_are_blocked() {
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join("sample.cs");
        fs::write(&f, "original").unwrap();
        let d = read(&f).unwrap();
        fs::write(&f, "external").unwrap();
        assert!(save(&f, &d.hash, "modified").is_err());
        assert_eq!(fs::read_to_string(&f).unwrap(), "external");
    }
}
