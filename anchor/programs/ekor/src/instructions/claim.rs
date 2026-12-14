use anchor_lang::prelude::*;
use anchor_spl::token_interface::{transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::{
    constants::*,
    error::EkorError,
    merkle,
    state::{Entry, League},
};

#[derive(Accounts)]
pub struct Claim<'info> {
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

pub fn handle(ctx: Context<Claim>, amount: u64, proof: Vec<[u8; 32]>) -> Result<()> {
    let league = &ctx.accounts.league;
    let now = Clock::get()?.unix_timestamp;
    require!(league.settled_at != 0 && now >= league.settled_at + league.dispute_secs, EkorError::NotFinal);
    require!(!ctx.accounts.entry.claimed, EkorError::AlreadyClaimed);
    require!(proof.len() <= MAX_PROOF, EkorError::ProofTooLong);
    let leaf = merkle::leaf(&ctx.accounts.entry.key().to_bytes(), amount);
    require!(merkle::verify(&proof, &league.root, leaf), EkorError::BadProof);

    ctx.accounts.entry.claimed = true;
    let id = league.id.to_le_bytes();
    let seeds: &[&[u8]] = &[LEAGUE_SEED, league.authority.as_ref(), &id, &[league.bump]];
    let a = &ctx.accounts;
    transfer_checked(
        CpiContext::new_with_signer(
            a.token_program.key(),
            TransferChecked {
                from: a.vault.to_account_info(),
                mint: a.mint.to_account_info(),
                to: a.player_token.to_account_info(),
                authority: a.league.to_account_info(),
            },
            &[seeds],
        ),
        amount,
        a.mint.decimals,
    )
}
