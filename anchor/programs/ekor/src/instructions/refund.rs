use anchor_lang::prelude::*;
use anchor_spl::token_interface::{transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::{constants::*, error::EkorError, state::{Entry, League}};

/// If the oracle never posts results, players are not stuck: once MAX_SETTLE_DELAY has passed after the end
/// with no settlement, each entry takes its entry fee back. Settle is closed from then on (see settle.rs).
#[derive(Accounts)]
pub struct Refund<'info> {
    pub player: Signer<'info>,
    #[account(has_one = mint, has_one = vault)]
    pub league: Account<'info, League>,
    #[account(mut, has_one = league, has_one = player)]
    pub entry: Account<'info, Entry>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, token::mint = mint, token::authority = player, token::token_program = token_program)]
    pub player_token: InterfaceAccount<'info, TokenAccount>,
    #[account(mut)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
}

pub fn handle(ctx: Context<Refund>) -> Result<()> {
    let league = &ctx.accounts.league;
    let now = Clock::get()?.unix_timestamp;
    require!(league.settled_at == 0 && now >= league.end_ts + MAX_SETTLE_DELAY, EkorError::NotRefundable);
    require!(!ctx.accounts.entry.claimed, EkorError::AlreadyClaimed);
    ctx.accounts.entry.claimed = true;
    if league.entry_fee == 0 {
        return Ok(());
    }
    let id = league.id.to_le_bytes();
    let seeds: &[&[u8]] = &[LEAGUE_SEED, league.authority.as_ref(), &id, &[league.bump]];
    let a = &ctx.accounts;
    transfer_checked(
        CpiContext::new_with_signer(
            a.token_program.key(),
            TransferChecked { from: a.vault.to_account_info(), mint: a.mint.to_account_info(), to: a.player_token.to_account_info(), authority: a.league.to_account_info() },
            &[seeds],
        ),
        league.entry_fee,
        a.mint.decimals,
    )
}
