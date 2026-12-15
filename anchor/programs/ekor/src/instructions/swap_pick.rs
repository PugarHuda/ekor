use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::EkorError,
    state::{Bench, Entry, League},
};

/// Late swap: change one pick before the league locks. The oracle re-checks the lineup rules off-chain.
#[derive(Accounts)]
pub struct SwapPick<'info> {
    pub player: Signer<'info>,
    pub league: Account<'info, League>,
    #[account(mut, has_one = league, has_one = player)]
    pub entry: Account<'info, Entry>,
    /// CHECK: the entry's bench PDA, which may not exist; a pick can't become the bench token. Checked in `handle`.
    #[account(seeds = [BENCH_SEED, entry.key().as_ref()], bump)]
    pub bench: UncheckedAccount<'info>,
}

pub fn handle(ctx: Context<SwapPick>, index: u8, token: Pubkey) -> Result<()> {
    require!(Clock::get()?.unix_timestamp < ctx.accounts.league.lock_ts, EkorError::LeagueLocked);
    require!((index as usize) < PICKS, EkorError::BadIndex);
    let e = &mut ctx.accounts.entry;
    require!(!e.picks.contains(&token), EkorError::SwapDuplicate);
    let b = &ctx.accounts.bench;
    if !b.data_is_empty() && *b.owner == crate::ID {
        require_keys_neq!(Bench::try_deserialize(&mut &b.try_borrow_data()?[..])?.token, token, EkorError::SwapDuplicate);
    }
    e.picks[index as usize] = token;
    Ok(())
}
