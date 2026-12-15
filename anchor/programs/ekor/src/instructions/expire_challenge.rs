use anchor_lang::prelude::*;
use anchor_spl::token_interface::{transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::{
    constants::*,
    error::EkorError,
    state::{Challenge, League},
};

/// Anyone can call this once the oracle's time to answer has passed: the posted results stand, the bond goes
/// back to the challenger, and the challenge account closes so claims go ahead.
#[derive(Accounts)]
pub struct ExpireChallenge<'info> {
    #[account(has_one = mint, has_one = vault)]
    pub league: Account<'info, League>,
    #[account(mut, close = rent_to, has_one = league, seeds = [CHALLENGE_SEED, league.key().as_ref()], bump = challenge.bump)]
    pub challenge: Account<'info, Challenge>,
    /// CHECK: rent goes back to the league authority, which sponsored it.
    #[account(mut, address = league.authority)]
    pub rent_to: UncheckedAccount<'info>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, token::mint = mint, token::authority = challenge.challenger, token::token_program = token_program)]
    pub challenger_token: InterfaceAccount<'info, TokenAccount>,
    #[account(mut)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
}

pub fn handle(ctx: Context<ExpireChallenge>) -> Result<()> {
    let a = &ctx.accounts;
    require!(!a.challenge.resolved, EkorError::AlreadyResolved);
    require!(Clock::get()?.unix_timestamp >= a.challenge.opened_at + RESOLVE_SECS, EkorError::ResolveNotDue);
    let id = a.league.id.to_le_bytes();
    let seeds: &[&[u8]] = &[LEAGUE_SEED, a.league.authority.as_ref(), &id, &[a.league.bump]];
    transfer_checked(
        CpiContext::new_with_signer(
            a.token_program.key(),
            TransferChecked {
                from: a.vault.to_account_info(),
                mint: a.mint.to_account_info(),
                to: a.challenger_token.to_account_info(),
                authority: a.league.to_account_info(),
            },
            &[seeds],
        ),
        a.challenge.bond,
        a.mint.decimals,
    )
}
