use anchor_lang::prelude::*;
use anchor_spl::token_interface::{transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::{
    constants::*,
    error::EkorError,
    sgt,
    state::{Entry, League},
};

#[derive(Accounts)]
pub struct Enter<'info> {
    /// Pays rent and fees, so a player with an empty wallet can still enter (the server sponsors it).
    #[account(mut)]
    pub payer: Signer<'info>,
    pub player: Signer<'info>,
    #[account(mut, has_one = mint, has_one = vault)]
    pub league: Account<'info, League>,
    /// CHECK: the SGT mint when the league requires one, otherwise the player. Checked in `handle`.
    pub identity: UncheckedAccount<'info>,
    /// CHECK: the player's Token-2022 account holding the SGT. Checked in `sgt::check`.
    pub sgt_account: Option<UncheckedAccount<'info>>,
    #[account(
        init,
        payer = payer,
        space = 8 + Entry::INIT_SPACE,
        seeds = [ENTRY_SEED, league.key().as_ref(), identity.key().as_ref()],
        bump
    )]
    pub entry: Account<'info, Entry>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, token::mint = mint, token::authority = player, token::token_program = token_program)]
    pub player_token: Option<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

pub fn handle(ctx: Context<Enter>, picks: [Pubkey; PICKS], captain: u8) -> Result<()> {
    let a = &ctx.accounts;
    let league = &a.league;
    require!(Clock::get()?.unix_timestamp < league.lock_ts, EkorError::LeagueLocked);
    require!(league.entries < league.max_entries, EkorError::LeagueFull);
    require!((captain as usize) < PICKS, EkorError::BadCaptain);
    for i in 0..PICKS {
        for j in i + 1..PICKS {
            require!(picks[i] != picks[j], EkorError::DuplicatePick);
        }
    }

    // One Seeker, one entry: the entry PDA is seeded by the SGT mint, so a second
    // wallet on the same device can't enter again.
    if league.require_sgt {
        let sgt_account = a.sgt_account.as_ref().ok_or(EkorError::SgtRequired)?;
        sgt::check(&a.player.key(), &a.identity, sgt_account)?;
    } else {
        require_keys_eq!(a.identity.key(), a.player.key(), EkorError::BadIdentity);
    }

    if league.entry_fee > 0 {
        let from = a.player_token.as_ref().ok_or(EkorError::MissingTokenAccount)?;
        transfer_checked(
            CpiContext::new(
                a.token_program.key(),
                TransferChecked {
                    from: from.to_account_info(),
                    mint: a.mint.to_account_info(),
                    to: a.vault.to_account_info(),
                    authority: a.player.to_account_info(),
                },
            ),
            league.entry_fee,
            a.mint.decimals,
        )?;
    }

    let league_key = ctx.accounts.league.key();
    ctx.accounts.entry.set_inner(Entry {
        league: league_key,
        player: ctx.accounts.player.key(),
        identity: ctx.accounts.identity.key(),
        picks,
        captain,
        claimed: false,
        bump: ctx.bumps.entry,
    });
    ctx.accounts.league.entries += 1;
    Ok(())
}
