use anchor_lang::prelude::*;
use anchor_spl::token_interface::{transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::{constants::*, error::EkorError, instructions::settle::open_challenge_check, state::{League, Rake}};

/// Ekor's cut of a paid league: at most RAKE_BPS of the entry fees (never of a sponsor's or the house's pot),
/// taken once, after the results are posted and before anyone can claim. The Rake PDA makes a second call fail.
#[derive(Accounts)]
pub struct TakeRake<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(has_one = authority, has_one = mint, has_one = vault)]
    pub league: Account<'info, League>,
    #[account(init, payer = authority, space = 8 + Rake::INIT_SPACE, seeds = [RAKE_SEED, league.key().as_ref()], bump)]
    pub rake: Account<'info, Rake>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    /// Ekor's own token account: the oracle's, nobody else's.
    #[account(mut, token::mint = mint, token::authority = authority, token::token_program = token_program)]
    pub treasury: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: the league's challenge PDA; no rake while a challenge is open.
    #[account(seeds = [CHALLENGE_SEED, league.key().as_ref()], bump)]
    pub challenge: UncheckedAccount<'info>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

pub fn max_rake(entries: u32, entry_fee: u64) -> Option<u64> {
    (entries as u128).checked_mul(entry_fee as u128)?.checked_mul(RAKE_BPS as u128)?.checked_div(10_000)?.try_into().ok()
}

pub fn handle(ctx: Context<TakeRake>) -> Result<()> {
    let league = &ctx.accounts.league;
    let now = Clock::get()?.unix_timestamp;
    require!(league.settled_at != 0 && now < league.settled_at + league.dispute_secs, EkorError::NotFinal);
    open_challenge_check(&ctx.accounts.challenge)?;
    let amount = max_rake(league.entries, league.entry_fee).ok_or(EkorError::Overflow)?;
    let r = &mut ctx.accounts.rake;
    r.league = league.key();
    r.amount = amount;
    r.bump = ctx.bumps.rake;
    if amount == 0 {
        return Ok(());
    }
    let id = league.id.to_le_bytes();
    let seeds: &[&[u8]] = &[LEAGUE_SEED, league.authority.as_ref(), &id, &[league.bump]];
    let a = &ctx.accounts;
    transfer_checked(
        CpiContext::new_with_signer(
            a.token_program.key(),
            TransferChecked { from: a.vault.to_account_info(), mint: a.mint.to_account_info(), to: a.treasury.to_account_info(), authority: a.league.to_account_info() },
            &[seeds],
        ),
        amount,
        a.mint.decimals,
    )
}

#[cfg(test)]
mod tests {
    use super::max_rake;
    #[test]
    fn rake_is_five_percent_of_fees() {
        assert_eq!(max_rake(4, 10_000_000), Some(2_000_000)); // 4 x 10 tokens (6 decimals): 5% is 2 tokens
        assert_eq!(max_rake(0, 10_000_000), Some(0));
        assert_eq!(max_rake(10, 0), Some(0)); // free league: nothing
    }
}
