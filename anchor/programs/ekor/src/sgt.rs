use anchor_lang::prelude::*;

use crate::{constants::*, error::EkorError};

// Minimal Token-2022 reads, checked against a real SGT on mainnet:
// account type byte at 165 (1 = mint), then TLV extensions (u16 type, u16 len).
const ACCOUNT_TYPE_OFFSET: usize = 165;
const MINT_TYPE: u8 = 1;
const EXT_TOKEN_GROUP_MEMBER: u16 = 23; // value: mint(32) group(32) member_number(8)

fn group_of(mint_data: &[u8]) -> Option<Pubkey> {
    if mint_data.get(ACCOUNT_TYPE_OFFSET) != Some(&MINT_TYPE) {
        return None;
    }
    let mut i = ACCOUNT_TYPE_OFFSET + 1;
    while i + 4 <= mint_data.len() {
        let ty = u16::from_le_bytes([mint_data[i], mint_data[i + 1]]);
        let len = u16::from_le_bytes([mint_data[i + 2], mint_data[i + 3]]) as usize;
        let val = mint_data.get(i + 4..i + 4 + len)?;
        if ty == EXT_TOKEN_GROUP_MEMBER && len >= 64 {
            return Pubkey::try_from(&val[32..64]).ok();
        }
        if ty == 0 {
            return None;
        }
        i += 4 + len;
    }
    None
}

/// The player holds exactly one unit of `mint`, and `mint` is a Seeker Genesis Token.
pub fn check(player: &Pubkey, sgt_mint: &AccountInfo, sgt_account: &AccountInfo) -> Result<()> {
    require_keys_eq!(*sgt_mint.owner, TOKEN_2022, EkorError::InvalidSgt);
    require_keys_eq!(*sgt_account.owner, TOKEN_2022, EkorError::InvalidSgt);
    require!(group_of(&sgt_mint.try_borrow_data()?) == Some(SGT_GROUP), EkorError::InvalidSgt);

    let acc = sgt_account.try_borrow_data()?;
    require!(acc.len() >= 72, EkorError::InvalidSgt);
    require!(acc[0..32] == sgt_mint.key.to_bytes(), EkorError::InvalidSgt);
    require!(acc[32..64] == player.to_bytes(), EkorError::InvalidSgt);
    require!(u64::from_le_bytes(acc[64..72].try_into().unwrap()) == 1, EkorError::InvalidSgt);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mint_with_member(group: Pubkey) -> Vec<u8> {
        let mut d = vec![0u8; 166];
        d[ACCOUNT_TYPE_OFFSET] = MINT_TYPE;
        d.extend_from_slice(&18u16.to_le_bytes()); // metadata pointer, skipped
        d.extend_from_slice(&64u16.to_le_bytes());
        d.extend_from_slice(&[7u8; 64]);
        d.extend_from_slice(&EXT_TOKEN_GROUP_MEMBER.to_le_bytes());
        d.extend_from_slice(&72u16.to_le_bytes());
        d.extend_from_slice(&[9u8; 32]);
        d.extend_from_slice(group.as_ref());
        d.extend_from_slice(&20u64.to_le_bytes());
        d
    }

    #[test]
    fn finds_group_after_other_extensions() {
        assert_eq!(group_of(&mint_with_member(SGT_GROUP)), Some(SGT_GROUP));
        let mut not_mint = mint_with_member(SGT_GROUP);
        not_mint[ACCOUNT_TYPE_OFFSET] = 2;
        assert_eq!(group_of(&not_mint), None);
        assert_eq!(group_of(&[0u8; 10]), None);
        let mut truncated = mint_with_member(SGT_GROUP);
        truncated.truncate(200);
        assert_eq!(group_of(&truncated), None);
    }
}
