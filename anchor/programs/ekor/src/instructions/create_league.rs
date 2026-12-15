use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token_interface::{Mint, TokenAccount, TokenInterface},
};

use crate::{constants::*, error::EkorError, state::League};

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CreateLeagueArgs {
    pub id: u64,
    pub entry_fee: u64,
    pub lock_ts: i64,
    pub end_ts: i64,
    pub dispute_secs: i64,
    pub max_entries: u32,
    pub require_sgt: bool,
}

#[derive(Accounts)]
#[instruction(args: CreateLeagueArgs)]
pub struct CreateLeague<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        space = 8 + League::INIT_SPACE,
        seeds = [LEAGUE_SEED, authority.key().as_ref(), &args.id.to_le_bytes()],
        bump
    )]
    pub league: Account<'info, League>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(
        init,
        payer = authority,
        associated_token::mint = mint,
        associated_token::authority = league,
        associated_token::token_program = token_program
    )]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handle(ctx: Context<CreateLeague>, args: CreateLeagueArgs) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(now < args.lock_ts && args.lock_ts < args.end_ts && (60..=7 * 24 * 3600).contains(&args.dispute_secs), EkorError::BadSchedule);

    ctx.accounts.league.set_inner(League {
        authority: ctx.accounts.authority.key(),
        id: args.id,
        mint: ctx.accounts.mint.key(),
        vault: ctx.accounts.vault.key(),
        entry_fee: args.entry_fee,
        lock_ts: args.lock_ts,
        end_ts: args.end_ts,
        dispute_secs: args.dispute_secs,
        max_entries: args.max_entries,
        entries: 0,
        require_sgt: args.require_sgt,
        root: [0; 32],
        results_hash: [0; 32],
        settled_at: 0,
        bump: ctx.bumps.league,
    });
    Ok(())
}
