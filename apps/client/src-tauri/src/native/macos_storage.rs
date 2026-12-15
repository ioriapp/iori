use iroh::SecretKey;
use zeroize::Zeroizing;

pub(super) const KEYCHAIN_READ_ERROR: &str = "Cannot read iori's key from the macOS Keychain.";
const KEYCHAIN_ACCESS_ERROR: &str = "Cannot access the macOS Keychain. You can try again.";
const KEYCHAIN_CANCELLED: &str = "Keychain access was cancelled. You can try again.";
const ITEM_NOT_FOUND: i32 = -25300;
const USER_CANCELLED: i32 = -128;

fn access_error(code: i32) -> &'static str {
    if code == USER_CANCELLED {
        KEYCHAIN_CANCELLED
    } else {
        KEYCHAIN_ACCESS_ERROR
    }
}

fn keychain_result<T>(result: Result<T, i32>) -> Result<Option<T>, &'static str> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(ITEM_NOT_FOUND) => Ok(None),
        Err(code) => Err(access_error(code)),
    }
}

fn parse_keys(text: &[u8]) -> Result<(SecretKey, Zeroizing<[u8; 32]>), &'static str> {
    let text: &[u8; 128] = text.try_into().map_err(|_| KEYCHAIN_READ_ERROR)?;
    let mut keys = Zeroizing::new([[0; 32]; 2]);
    for (key, encoded) in keys.iter_mut().zip(text.as_chunks::<64>().0) {
        for (byte, pair) in key.iter_mut().zip(encoded.as_chunks::<2>().0) {
            let high = iori_client_core::hex_nibble(pair[0]).map_err(|_| KEYCHAIN_READ_ERROR)?;
            let low = iori_client_core::hex_nibble(pair[1]).map_err(|_| KEYCHAIN_READ_ERROR)?;
            *byte = high << 4 | low;
        }
    }
    Ok((SecretKey::from_bytes(&keys[0]), Zeroizing::new(keys[1])))
}

#[cfg(target_os = "macos")]
mod keychain {
    use super::*;
    use aes_gcm::aead::Generate;
    use core_foundation::data::CFData;
    use security_framework::{
        item::{ItemAddOptions, ItemAddValue, ItemClass},
        passwords::{PasswordOptions, delete_generic_password_options, generic_password},
    };
    use std::{path::Path, process::Command, sync::Arc};

    const ACCOUNT: &str = "client-keys";
    const DUPLICATE_ITEM: i32 = -25299;

    fn read(identifier: &str) -> Result<Option<Zeroizing<Vec<u8>>>, &'static str> {
        let options = PasswordOptions::new_generic_password(identifier, ACCOUNT);
        keychain_result(
            generic_password(options)
                .map(Zeroizing::new)
                .map_err(|e| e.code()),
        )
    }

    pub(in crate::native) fn identity(
        identifier: &str,
        data: &Path,
    ) -> Result<(SecretKey, Zeroizing<[u8; 32]>), String> {
        let has_database = data
            .join(iori_client_core::DATABASE_FILE)
            .try_exists()
            .map_err(|e| e.to_string())?;
        if let Some(secret) = read(identifier)? {
            return Ok(parse_keys(&secret)?);
        }
        if has_database {
            return Err(KEYCHAIN_READ_ERROR.into());
        }

        let keys = Zeroizing::new(<[u8; 64]>::try_generate().map_err(|_| KEYCHAIN_ACCESS_ERROR)?);
        let text = Arc::new(Zeroizing::new(iori_client_core::encode_hex(
            keys.as_slice(),
        )));
        // SecItemAdd without kSecUseDataProtectionKeychain uses the file keychain.
        // Add only: a second Client starting up must retain the first Client's keys.
        let mut item = ItemAddOptions::new(ItemAddValue::Data {
            class: ItemClass::generic_password(),
            data: CFData::from_arc(text.clone()),
        });
        match item
            .set_service(identifier)
            .set_account_name(ACCOUNT)
            .set_label("iori Client")
            .add()
        {
            Ok(()) => Ok(parse_keys(text.as_bytes())?),
            Err(error) if error.code() == DUPLICATE_ITEM => {
                let stored = read(identifier)?.ok_or(KEYCHAIN_ACCESS_ERROR)?;
                Ok(parse_keys(&stored)?)
            }
            Err(error) => Err(access_error(error.code()).into()),
        }
    }

    pub(in crate::native) fn reset(identifier: &str) -> Result<(), String> {
        let options = PasswordOptions::new_generic_password(identifier, ACCOUNT);
        keychain_result(delete_generic_password_options(options).map_err(|e| e.code()))?;
        Ok(())
    }

    pub(in crate::native) fn device_name() -> String {
        Command::new("/usr/sbin/scutil")
            .args(["--get", "ComputerName"])
            .output()
            .ok()
            .filter(|output| output.status.success())
            .and_then(|output| String::from_utf8(output.stdout).ok())
            .map(|name| name.trim().to_owned())
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| "Mac".into())
    }
}

#[cfg(target_os = "macos")]
pub(super) use keychain::{device_name, identity, reset};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_missing_items_are_absent_and_access_failures_are_retryable() {
        assert_eq!(keychain_result(Ok(7)), Ok(Some(7)));
        assert_eq!(keychain_result::<()>(Err(-25300)), Ok(None));
        assert_eq!(keychain_result::<()>(Err(-128)), Err(KEYCHAIN_CANCELLED));
        for status in [-25293, -25308, -36] {
            assert_eq!(
                keychain_result::<()>(Err(status)),
                Err(KEYCHAIN_ACCESS_ERROR)
            );
        }
    }

    #[test]
    fn stored_keys_preserve_identity_and_view_key_order() {
        let (identity, view) =
            parse_keys(format!("{}{}", "aF".repeat(32), "01".repeat(32)).as_bytes()).unwrap();
        assert_eq!(identity.to_bytes(), [0xaf; 32]);
        assert_eq!(*view, [1; 32]);
    }

    #[test]
    fn invalid_length_or_non_hexadecimal_key_allows_registration_reset() {
        for invalid in [&[b'0'; 126][..], &[b'0'; 130], &[b'x'; 128], &[0xff; 128]] {
            assert_eq!(parse_keys(invalid).unwrap_err(), KEYCHAIN_READ_ERROR);
        }
    }
}
