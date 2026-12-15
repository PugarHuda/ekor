use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::EkorError,
    state::{Entry, League},
};

/// Late swap: change one pick before the league locks. The oracle re-checks the lineup rules off-chain.
#[derive(Accounts)]
pub struct SwapPick<'info> {
    pub player: Signer<'info>,
    pub league: Account<'info, League>,
    #[account(mut, has_one = league, has_one = player)]
    pub entry: Account<'info, Entry>,
}

pub fn handle(ctx: Context<SwapPick>, index: u8, token: Pubkey) -> Result<()> {
    require!(Clock::get()?.unix_timestamp < ctx.accounts.league.lock_ts, EkorError::LeagueLocked);
    require!((index as usize) < PICKS, EkorError::BadIndex);
    let e = &mut ctx.accounts.entry;
    require!(!e.picks.contains(&token), EkorError::SwapDuplicate);
    e.picks[index as usize] = token;
    Ok(())
}
