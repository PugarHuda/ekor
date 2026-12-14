use anchor_lang::prelude::*;

use crate::{error::EkorError, state::League};

#[derive(Accounts)]
pub struct Settle<'info> {
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority)]
    pub league: Account<'info, League>,
}

pub fn handle(ctx: Context<Settle>, root: [u8; 32], results_hash: [u8; 32]) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let league = &mut ctx.accounts.league;
    require!(now >= league.end_ts, EkorError::NotEnded);
    // The oracle may correct results only inside the dispute window, which is
    // fixed from the first settle so it can't be pushed back.
    if league.settled_at != 0 {
        require!(now < league.settled_at + league.dispute_secs, EkorError::SettlementFinal);
    } else {
        league.settled_at = now;
    }
    league.root = root;
    league.results_hash = results_hash;
    Ok(())
}
