use anchor_lang::prelude::*;
use anchor_spl::token_interface::{transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::{
    constants::*,
    error::EkorError,
    state::{Challenge, League},
};

#[derive(Accounts)]
pub struct ResolveChallenge<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority, has_one = mint, has_one = vault)]
    pub league: Account<'info, League>,
    /// Closed once answered, so corrected results can be challenged again.
    #[account(mut, close = authority, has_one = league, seeds = [CHALLENGE_SEED, league.key().as_ref()], bump = challenge.bump)]
    pub challenge: Account<'info, Challenge>,
    pub mint: InterfaceAccount<'info, Mint>,
    /// Where an upheld bond goes back to.
    #[account(mut, token::mint = mint, token::authority = challenge.challenger, token::token_program = token_program)]
    pub challenger_token: InterfaceAccount<'info, TokenAccount>,
    #[account(mut)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
}

pub fn handle(ctx: Context<ResolveChallenge>, upheld: bool, root: [u8; 32], results_hash: [u8; 32]) -> Result<()> {
    require!(!ctx.accounts.challenge.resolved, EkorError::AlreadyResolved);
    require!(Clock::get()?.unix_timestamp < ctx.accounts.challenge.opened_at + RESOLVE_SECS, EkorError::ResolveTooLate);
    if upheld {
        // Corrected results, and a fresh dispute window so the correction can be checked too.
        let now = Clock::get()?.unix_timestamp;
        require!(now < ctx.accounts.league.end_ts + MAX_SETTLE_DELAY, EkorError::CorrectionTooLate);
        {
            let league = &mut ctx.accounts.league;
            league.root = root;
            league.results_hash = results_hash;
            league.settled_at = now;
        }
        let a = &ctx.accounts;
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
        )?;
    }
    let c = &mut ctx.accounts.challenge;
    c.resolved = true;
    c.upheld = upheld;
    Ok(())
}
