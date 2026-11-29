use aes_gcm::{
    Aes256Gcm, Nonce,
    aead::{Aead, Generate, KeyInit},
};
use zeroize::Zeroizing;

pub(super) fn protect(key: &[u8; 32], plaintext: &str) -> Result<Vec<u8>, String> {
    let cipher = Aes256Gcm::new(key.into());
    let nonce = Nonce::generate();
    let ciphertext = cipher
        .encrypt(&nonce, plaintext.as_bytes())
        .map_err(|error| error.to_string())?;
    let mut stored = nonce.to_vec();
    stored.extend(ciphertext);
    Ok(stored)
}

pub(super) fn unprotect(key: &[u8; 32], stored: &[u8]) -> Result<String, String> {
    let (nonce, ciphertext) = stored
        .split_at_checked(12)
        .ok_or("Invalid encrypted Client data")?;
    let nonce = Nonce::try_from(nonce).map_err(|error| error.to_string())?;
    let plaintext = Zeroizing::new(
        Aes256Gcm::new(key.into())
            .decrypt(&nonce, ciphertext)
            .map_err(|error| error.to_string())?,
    );
    String::from_utf8(plaintext.to_vec()).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_view_round_trips() {
        let key = [1; 32];
        let stored = protect(&key, "保存した下書き").unwrap();
        assert_eq!(unprotect(&key, &stored).unwrap(), "保存した下書き");
    }

    #[test]
    fn rejects_tampering_short_inputs_and_other_keys() {
        let key = [1; 32];
        let mut stored = protect(&key, "draft").unwrap();
        assert!(unprotect(&[2; 32], &stored).is_err());
        assert!(unprotect(&key, &stored[..11]).is_err());
        *stored.last_mut().unwrap() ^= 1;
        assert!(unprotect(&key, &stored).is_err());
    }
}
