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
