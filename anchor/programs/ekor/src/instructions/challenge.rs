use anchor_lang::prelude::*;
use anchor_spl::token_interface::{transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::{
    constants::*,
    error::EkorError,
    state::{Challenge, League},
};

#[derive(Accounts)]
pub struct OpenChallenge<'info> {
    /// Pays rent, so the server can sponsor it like every other transaction.
    #[account(mut)]
    pub payer: Signer<'info>,
    pub challenger: Signer<'info>,
    #[account(has_one = mint, has_one = vault)]
    pub league: Account<'info, League>,
    #[account(init, payer = payer, space = 8 + Challenge::INIT_SPACE, seeds = [CHALLENGE_SEED, league.key().as_ref()], bump)]
    pub challenge: Account<'info, Challenge>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, token::mint = mint, token::authority = challenger, token::token_program = token_program)]
    pub challenger_token: InterfaceAccount<'info, TokenAccount>,
    #[account(mut)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

pub fn handle(ctx: Context<OpenChallenge>, reason_hash: [u8; 32]) -> Result<()> {
    let league = &ctx.accounts.league;
    let now = Clock::get()?.unix_timestamp;
    require!(league.settled_at != 0 && now < league.settled_at + league.dispute_secs, EkorError::NotInDisputeWindow);
    require_keys_neq!(ctx.accounts.challenger.key(), league.authority, EkorError::SelfChallenge);

    let a = &ctx.accounts;
    let bond = CHALLENGE_BOND
        .checked_mul(10u64.checked_pow(a.mint.decimals as u32).ok_or(EkorError::BondOverflow)?)
        .ok_or(EkorError::BondOverflow)?;
    transfer_checked(
        CpiContext::new(
            a.token_program.key(),
            TransferChecked {
                from: a.challenger_token.to_account_info(),
                mint: a.mint.to_account_info(),
                to: a.vault.to_account_info(),
                authority: a.challenger.to_account_info(),
            },
        ),
        bond,
        a.mint.decimals,
    )?;

    let c = &mut ctx.accounts.challenge;
    c.league = league.key();
    c.challenger = ctx.accounts.challenger.key();
    c.bond = bond;
    c.reason_hash = reason_hash;
    c.opened_at = now;
    c.resolved = false;
    c.upheld = false;
    c.bump = ctx.bumps.challenge;
    Ok(())
}
