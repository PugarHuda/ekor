use anchor_lang::prelude::*;

use crate::{constants::*, error::EkorError, state::{Challenge, League}};

#[derive(Accounts)]
pub struct Settle<'info> {
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority)]
    pub league: Account<'info, League>,
    /// CHECK: the league's challenge PDA. While a challenge is open the oracle answers it with resolve_challenge,
    /// not by quietly re-settling (which would keep the challenger's bond).
    #[account(seeds = [CHALLENGE_SEED, league.key().as_ref()], bump)]
    pub challenge: UncheckedAccount<'info>,
}

pub fn handle(ctx: Context<Settle>, root: [u8; 32], results_hash: [u8; 32]) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    open_challenge_check(&ctx.accounts.challenge)?;
    let league = &mut ctx.accounts.league;
    require!(now >= league.end_ts, EkorError::NotEnded);
    // The oracle may correct results only inside the dispute window. A correction restarts the window, so a
    // last-second change still gets a full window to be challenged, and voids attestations of the old root.
    // Past MAX_SETTLE_DELAY refunds may have started, so no settlement (first or corrected) can be posted.
    require!(now < league.end_ts + MAX_SETTLE_DELAY, EkorError::CorrectionTooLate);
    if league.settled_at != 0 {
        require!(now < league.settled_at + league.dispute_secs, EkorError::SettlementFinal);
    }
    league.settled_at = now;
    league.root = root;
    league.results_hash = results_hash;
    Ok(())
}

/// An open (unresolved) challenge blocks settle and take_rake.
pub fn open_challenge_check(ch: &UncheckedAccount) -> Result<()> {
    if !ch.data_is_empty() {
        require_keys_eq!(*ch.owner, crate::ID, EkorError::ChallengeOpen);
        let c = Challenge::try_deserialize(&mut &ch.try_borrow_data()?[..])?;
        require!(c.resolved, EkorError::ChallengeOpen);
    }
    Ok(())
}
