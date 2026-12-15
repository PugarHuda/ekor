use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::EkorError,
    state::{Bench, Entry, League},
};

#[derive(Accounts)]
pub struct SetBench<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub player: Signer<'info>,
    pub league: Account<'info, League>,
    #[account(has_one = league, has_one = player)]
    pub entry: Account<'info, Entry>,
    #[account(init, payer = payer, space = 8 + Bench::INIT_SPACE, seeds = [BENCH_SEED, entry.key().as_ref()], bump)]
    pub bench: Account<'info, Bench>,
    pub system_program: Program<'info, System>,
}

pub fn handle(ctx: Context<SetBench>, token: Pubkey) -> Result<()> {
    require!(Clock::get()?.unix_timestamp < ctx.accounts.league.lock_ts, EkorError::LeagueLocked);
    require!(!ctx.accounts.entry.picks.contains(&token), EkorError::BenchInPicks);
    let b = &mut ctx.accounts.bench;
    b.league = ctx.accounts.league.key();
    b.entry = ctx.accounts.entry.key();
    b.token = token;
    b.bump = ctx.bumps.bench;
    Ok(())
}
