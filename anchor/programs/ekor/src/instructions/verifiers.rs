use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::EkorError,
    state::{Attestation, League, Verifiers},
};

#[derive(Accounts)]
pub struct SetVerifiers<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    /// Created once: an oracle can't swap its verifiers out later.
    #[account(init, payer = authority, space = 8 + Verifiers::INIT_SPACE, seeds = [VERIFIERS_SEED, authority.key().as_ref()], bump)]
    pub verifiers: Account<'info, Verifiers>,
    pub system_program: Program<'info, System>,
}

pub fn set(ctx: Context<SetVerifiers>, keys: [Pubkey; MAX_VERIFIERS], threshold: u8) -> Result<()> {
    require!(threshold >= 1 && (threshold as usize) <= MAX_VERIFIERS, EkorError::BadVerifiers);
    for i in 0..MAX_VERIFIERS {
        for j in i + 1..MAX_VERIFIERS {
            require!(keys[i] != keys[j], EkorError::BadVerifiers);
        }
    }
    let v = &mut ctx.accounts.verifiers;
    v.authority = ctx.accounts.authority.key();
    v.keys = keys;
    v.threshold = threshold;
    v.since = Clock::get()?.unix_timestamp;
    v.bump = ctx.bumps.verifiers;
    Ok(())
}

#[derive(Accounts)]
#[instruction(root: [u8; 32])]
pub struct Attest<'info> {
    #[account(mut)]
    pub verifier: Signer<'info>,
    pub league: Account<'info, League>,
    #[account(seeds = [VERIFIERS_SEED, league.authority.as_ref()], bump = verifiers.bump)]
    pub verifiers: Account<'info, Verifiers>,
    /// One per verifier, root and settlement: a corrected root needs fresh attestations.
    #[account(init, payer = verifier, space = 8 + Attestation::INIT_SPACE, seeds = [ATTEST_SEED, league.key().as_ref(), verifier.key().as_ref(), root.as_ref(), &league.settled_at.to_le_bytes()], bump)]
    pub attestation: Account<'info, Attestation>,
    pub system_program: Program<'info, System>,
}

pub fn attest(ctx: Context<Attest>, root: [u8; 32]) -> Result<()> {
    let league = &ctx.accounts.league;
    require!(league.settled_at != 0, EkorError::NotFinal);
    require!(league.root == root, EkorError::RootMismatch);
    require!(ctx.accounts.verifiers.keys.contains(&ctx.accounts.verifier.key()), EkorError::NotVerifier);
    let a = &mut ctx.accounts.attestation;
    a.league = league.key();
    a.verifier = ctx.accounts.verifier.key();
    a.root = root;
    a.settled_at = league.settled_at;
    a.bump = ctx.bumps.attestation;
    Ok(())
}

/// Counts distinct verifiers in `remaining` that attested to the league's current root.
pub fn attested(league: &Account<League>, verifiers: &Verifiers, remaining: &[AccountInfo]) -> Result<u8> {
    let mut seen: Vec<Pubkey> = Vec::new();
    for acc in remaining {
        if *acc.owner != crate::ID || acc.data_is_empty() {
            continue;
        }
        let Ok(a) = Attestation::try_deserialize(&mut &acc.try_borrow_data()?[..]) else { continue };
        if a.league == league.key() && a.root == league.root && a.settled_at == league.settled_at && verifiers.keys.contains(&a.verifier) && !seen.contains(&a.verifier) {
            seen.push(a.verifier);
        }
    }
    Ok(seen.len() as u8)
}
