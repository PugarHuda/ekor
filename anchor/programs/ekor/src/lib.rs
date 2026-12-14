#![allow(ambiguous_glob_reexports)]
pub mod constants;
pub mod error;
pub mod instructions;
pub mod merkle;
pub mod sgt;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("8112auQSY2y23xnPnPtQ81YwDSPcu3tcErmhQ6UhkK3c");

/// Ekor: weekly fantasy leagues for long-tail Solana tokens.
/// The program holds the pot and the picks; an oracle posts a merkle root of
/// payouts computed from published CoinGecko snapshots; winners claim with a proof.
#[program]
pub mod ekor {
    use super::*;

    pub fn create_league(ctx: Context<CreateLeague>, args: CreateLeagueArgs) -> Result<()> {
        instructions::create_league::handle(ctx, args)
    }

    /// Anyone (a sponsor, the league creator) can add to the prize pot.
    pub fn fund(ctx: Context<Fund>, amount: u64) -> Result<()> {
        instructions::fund::handle(ctx, amount)
    }

    pub fn enter(ctx: Context<Enter>, picks: [Pubkey; PICKS], captain: u8) -> Result<()> {
        instructions::enter::handle(ctx, picks, captain)
    }

    pub fn settle(ctx: Context<Settle>, root: [u8; 32], results_hash: [u8; 32]) -> Result<()> {
        instructions::settle::handle(ctx, root, results_hash)
    }

    pub fn claim(ctx: Context<Claim>, amount: u64, proof: Vec<[u8; 32]>) -> Result<()> {
        instructions::claim::handle(ctx, amount, proof)
    }
}
