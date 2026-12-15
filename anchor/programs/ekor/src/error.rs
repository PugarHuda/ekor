use anchor_lang::prelude::*;

#[error_code]
pub enum EkorError {
    #[msg("League times must satisfy now < lock < end")]
    BadSchedule,
    #[msg("The league is locked; entries are closed")]
    LeagueLocked,
    #[msg("The league is full")]
    LeagueFull,
    #[msg("Captain must be one of the five picks")]
    BadCaptain,
    #[msg("Picks must be five different tokens")]
    DuplicatePick,
    #[msg("This league needs a Seeker Genesis Token")]
    SgtRequired,
    #[msg("Not a valid Seeker Genesis Token held by this player")]
    InvalidSgt,
    #[msg("Entry identity must be the player when no SGT is required")]
    BadIdentity,
    #[msg("A token account is needed to pay the entry fee")]
    MissingTokenAccount,
    #[msg("The league has not ended yet")]
    NotEnded,
    #[msg("The dispute window has closed; results are final")]
    SettlementFinal,
    #[msg("Results are not final yet")]
    NotFinal,
    #[msg("Already claimed")]
    AlreadyClaimed,
    #[msg("Merkle proof does not match the posted results")]
    BadProof,
    #[msg("Proof is too long")]
    ProofTooLong,
    #[msg("Results can only be challenged inside the dispute window")]
    NotInDisputeWindow,
    #[msg("A challenge of these results is still open")]
    ChallengeOpen,
    #[msg("This challenge is already resolved")]
    AlreadyResolved,
    #[msg("The bench pick must be a token that is not already in the team")]
    BenchInPicks,
    #[msg("Bond amount overflows")]
    BondOverflow,
    #[msg("The oracle can't challenge its own results")]
    SelfChallenge,
    #[msg("The oracle's time to answer this challenge is over")]
    ResolveTooLate,
    #[msg("The oracle still has time to answer this challenge")]
    ResolveNotDue,
    #[msg("Too late to correct these results; they stand")]
    CorrectionTooLate,
    #[msg("Not one of this oracle's verifiers")]
    NotVerifier,
    #[msg("Not enough verifiers have attested to these results")]
    NotAttested,
    #[msg("The verifier set is invalid")]
    BadVerifiers,
    #[msg("The attested root is not the posted root")]
    RootMismatch,
    #[msg("That token is already in the team")]
    SwapDuplicate,
    #[msg("Pick index out of range")]
    BadIndex,
    #[msg("The new verifier set is still in its timelock")]
    TimelockActive,
    #[msg("Amount overflow")]
    Overflow,
    #[msg("Refunds open only if the league was never settled, a week after it ended")]
    NotRefundable,
    #[msg("This verifier proposal expired; cancel it and propose again")]
    ProposalExpired,
}
