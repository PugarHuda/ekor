use anchor_lang::prelude::*;

#[constant]
pub const LEAGUE_SEED: &[u8] = b"league";
#[constant]
pub const ENTRY_SEED: &[u8] = b"entry";

#[constant]
pub const CHALLENGE_SEED: &[u8] = b"challenge";
#[constant]
pub const BENCH_SEED: &[u8] = b"bench";

pub const PICKS: usize = 5;
/// Bond to challenge a settlement, in whole tokens of the league mint. Refunded if the challenge is upheld.
pub const CHALLENGE_BOND: u64 = 10;
pub const MAX_PROOF: usize = 20;

/// Seeker Genesis Token collection (Token-2022 group). One SGT per Seeker device.
pub const SGT_GROUP: Pubkey = pubkey!("GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te");
pub const TOKEN_2022: Pubkey = pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
