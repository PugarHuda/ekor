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

    /// Entry fee back to the player if the league was never settled, a week after it ended.
    pub fn refund(ctx: Context<Refund>) -> Result<()> {
        instructions::refund::handle(ctx)
    }

    /// Withdraw a pending verifier proposal.
    pub fn cancel_verifiers(ctx: Context<CancelVerifiers>) -> Result<()> {
        instructions::verifiers::cancel(ctx)
    }

    /// Take Ekor's 5% of a paid league's entry fees, once, after settling and before claims open.
    pub fn take_rake(ctx: Context<TakeRake>) -> Result<()> {
        instructions::rake::handle(ctx)
    }

    pub fn claim(ctx: Context<Claim>, amount: u64, proof: Vec<[u8; 32]>) -> Result<()> {
        instructions::claim::handle(ctx, amount, proof)
    }

    /// Anyone can dispute posted results inside the dispute window by posting a bond. Claims wait for the oracle.
    pub fn open_challenge(ctx: Context<OpenChallenge>, reason_hash: [u8; 32]) -> Result<()> {
        instructions::challenge::handle(ctx, reason_hash)
    }

    /// The oracle answers a challenge. Upheld: new results are posted, the dispute window restarts, the bond is refunded.
    /// Rejected: the bond stays in the vault.
    pub fn resolve_challenge(ctx: Context<ResolveChallenge>, upheld: bool, root: [u8; 32], results_hash: [u8; 32]) -> Result<()> {
        instructions::resolve_challenge::handle(ctx, upheld, root, results_hash)
    }

    /// After the oracle's time to answer has passed, anyone can close a challenge: results stand, the bond goes back.
    pub fn expire_challenge(ctx: Context<ExpireChallenge>) -> Result<()> {
        instructions::expire_challenge::handle(ctx)
    }

    /// Sets an oracle's independent verifiers, once. From then on prizes need `threshold` attestations.
    pub fn set_verifiers(ctx: Context<SetVerifiers>, keys: [Pubkey; MAX_VERIFIERS], threshold: u8) -> Result<()> {
        instructions::verifiers::set(ctx, keys, threshold)
    }

    /// Propose a new verifier set; it applies only after a 3-day public timelock.
    pub fn propose_verifiers(ctx: Context<ProposeVerifiers>, keys: [Pubkey; MAX_VERIFIERS], threshold: u8) -> Result<()> {
        instructions::verifiers::propose(ctx, keys, threshold)
    }

    /// Apply a proposed verifier set once its timelock has passed (anyone can call it).
    pub fn apply_verifiers(ctx: Context<ApplyVerifiers>) -> Result<()> {
        instructions::verifiers::apply(ctx)
    }

    /// A verifier confirms that the posted root matches the published snapshots and entries.
    pub fn attest(ctx: Context<Attest>, root: [u8; 32]) -> Result<()> {
        instructions::verifiers::attest(ctx, root)
    }

    /// Change one pick before the league locks.
    pub fn swap_pick(ctx: Context<SwapPick>, index: u8, token: Pubkey) -> Result<()> {
        instructions::swap_pick::handle(ctx, index, token)
    }

    /// One bench pick per entry, set before the league locks.
    pub fn set_bench(ctx: Context<SetBench>, token: Pubkey) -> Result<()> {
        instructions::set_bench::handle(ctx, token)
    }
}
