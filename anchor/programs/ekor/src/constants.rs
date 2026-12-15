use anchor_lang::prelude::*;

#[constant]
pub const LEAGUE_SEED: &[u8] = b"league";
#[constant]
pub const ENTRY_SEED: &[u8] = b"entry";

#[constant]
pub const CHALLENGE_SEED: &[u8] = b"challenge";
#[constant]
pub const BENCH_SEED: &[u8] = b"bench";
#[constant]
pub const VERIFIERS_SEED: &[u8] = b"verifiers";
#[constant]
pub const ATTEST_SEED: &[u8] = b"attest";
pub const MAX_VERIFIERS: usize = 3;
#[constant]
pub const RAKE_SEED: &[u8] = b"rake";
/// Ekor's cut of a paid league's entry fees, in basis points (5%).
pub const RAKE_BPS: u64 = 500;
#[constant]
pub const PENDING_VERIFIERS_SEED: &[u8] = b"pending-verifiers";
/// A new verifier set takes effect only this long after it is proposed, in public, onchain.
pub const VERIFIER_TIMELOCK: i64 = 3 * 24 * 3600;
/// A proposal not applied within this long after its timelock expires and can only be cancelled.
pub const VERIFIER_PROPOSAL_TTL: i64 = 7 * 24 * 3600;

pub const PICKS: usize = 5;
/// Bond to challenge a settlement, in whole tokens of the league mint. Refunded if the challenge is upheld.
pub const CHALLENGE_BOND: u64 = 10;
/// The oracle must answer a challenge within this time. After it, anyone can expire the challenge: the posted
/// results stand and the bond goes back, so a silent oracle can't freeze the pot.
pub const RESOLVE_SECS: i64 = 2 * 24 * 3600;
/// Upheld challenges restart the dispute window, but never past this long after the league ends,
/// so a run of challenges can't hold the pot forever.
pub const MAX_SETTLE_DELAY: i64 = 7 * 24 * 3600;
pub const MAX_PROOF: usize = 20;

/// Seeker Genesis Token collection (Token-2022 group). One SGT per Seeker device.
pub const SGT_GROUP: Pubkey = pubkey!("GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te");
pub const TOKEN_2022: Pubkey = pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
