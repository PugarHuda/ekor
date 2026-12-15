use anchor_lang::prelude::*;

use crate::constants::PICKS;

#[account]
#[derive(InitSpace)]
pub struct League {
    /// The oracle that posts results.
    pub authority: Pubkey,
    pub id: u64,
    /// Token for entry fees and prizes (SKR on mainnet).
    pub mint: Pubkey,
    pub vault: Pubkey,
    pub entry_fee: u64,
    pub lock_ts: i64,
    pub end_ts: i64,
    /// Seconds after a settle during which the oracle may correct it and nobody can claim.
    pub dispute_secs: i64,
    pub max_entries: u32,
    pub entries: u32,
    /// When true, each entry is keyed by a Seeker Genesis Token: one device, one entry.
    pub require_sgt: bool,
    pub root: [u8; 32],
    /// sha256 of the published results file, so anyone can recompute the root.
    pub results_hash: [u8; 32],
    pub settled_at: i64,
    pub bump: u8,
}

/// An open dispute of a league's posted results. Claims wait until the oracle resolves it.
/// A separate PDA, so League accounts created before challenges existed keep their layout.
#[account]
#[derive(InitSpace)]
pub struct Challenge {
    pub league: Pubkey,
    pub challenger: Pubkey,
    pub bond: u64,
    /// sha256 of the challenger's written reason (published off-chain).
    pub reason_hash: [u8; 32],
    pub opened_at: i64,
    pub resolved: bool,
    pub upheld: bool,
    pub bump: u8,
}

/// Independent checkers for an oracle's results: once set, prizes pay only when `threshold` of these keys
/// have attested to the posted root. Set once per oracle and never changed.
#[account]
#[derive(InitSpace)]
pub struct Verifiers {
    pub authority: Pubkey,
    pub keys: [Pubkey; 3],
    pub threshold: u8,
    /// When the set was created: leagues settled before it keep paying without attestations.
    pub since: i64,
    pub bump: u8,
}

/// A proposed replacement for an oracle's verifier set, applicable by anyone once `ready_at` has passed.
#[account]
#[derive(InitSpace)]
pub struct PendingVerifiers {
    pub authority: Pubkey,
    pub keys: [Pubkey; 3],
    pub threshold: u8,
    pub ready_at: i64,
    pub bump: u8,
}

/// Marks that a league's rake was taken, and how much.
#[account]
#[derive(InitSpace)]
pub struct Rake {
    pub league: Pubkey,
    pub amount: u64,
    pub bump: u8,
}

/// One verifier's attestation that a league's posted root matches the published data.
#[account]
#[derive(InitSpace)]
pub struct Attestation {
    pub league: Pubkey,
    pub verifier: Pubkey,
    pub root: [u8; 32],
    /// The settlement it attests to: a later correction, even back to the same root, needs a fresh attestation.
    pub settled_at: i64,
    pub bump: u8,
}

/// An entry's bench pick: steps in for a pick that gets rugged (the oracle applies it when scoring).
#[account]
#[derive(InitSpace)]
pub struct Bench {
    pub league: Pubkey,
    pub entry: Pubkey,
    pub token: Pubkey,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Entry {
    pub league: Pubkey,
    pub player: Pubkey,
    /// The SGT mint when the league requires one, otherwise the player.
    pub identity: Pubkey,
    pub picks: [Pubkey; PICKS],
    pub captain: u8,
    pub claimed: bool,
    pub bump: u8,
}
