// Koinos Tools contract templates, recognized by code fingerprint, with every option each template
// offers in plain words. Used by contract diff (what changed between two builds) and the wallet safety
// scanner (what a contract it meets can do). No dependencies beyond this repo's koilib-free files.

import { TEMPLATE_CODE as LAUNCH_CODE } from '../../token-launch/src/settings.js';
import { TEMPLATE_CODE as LOCK_CODE } from '../../token-lock/src/builds.js';

const LAUNCH_BASE = [
  'Buy and sell tax of at most 10%, only ever lowered; buys and sells only with pools the owner marks (contracts only).',
  'The owner can list tax-free addresses, change the tax wallet, lock the code, hand over or give up ownership.',
  'No pause, no blacklist, no freezing.',
];

export const TEMPLATE_OPTIONS = Object.freeze({
  'koinos-tools-launch-token/1': {
    name: 'Koinos Tools launch token, template /1',
    options: ['Every token is made at launch and mint always fails, but this version can\'t prove how many existed at launch.', ...LAUNCH_BASE],
  },
  'koinos-tools-launch-token/2': {
    name: 'Koinos Tools launch token, template /2',
    options: [
      'Supply: fixed, or capped minting by the owner until an end date (cap and date only go down; burns never make room).',
      'Team share (optional): held by the token itself, unlocking to the team wallet over at least 30 days; once the code is locked nothing else can move it.',
      'On the builds published so far, the mint cap and the team dates are the owner\'s promise, not a guarantee, and they can\'t prove how many tokens existed at launch.',
      'Launch limits (optional): most per wallet and per buy or sell, at least 0.1% of the supply, ending within 30 days; only loosened.',
      'Trading start (optional): within 30 days; only moved sooner. Before it the owner can only add to a pool; nobody can buy.',
      'Tax burn share (optional): part of each tax burned; only goes up.',
      'Logo link, website and description on chain; every change counted.',
      ...LAUNCH_BASE,
    ],
  },
  'koinos-tools-launch-token/3': {
    name: 'Koinos Tools launch token, template /3',
    options: [
      'Supply: fixed, or capped minting by the owner until an end date (cap and date only go down; burns never make room).',
      'Launches only on an address with no old data, and saves its set-up transaction: when the code was locked at launch, anyone can confirm the supply it states is all there was, and that no spending permissions came before it.',
      'Team share (optional): held by the token itself, unlocking to the team wallet over at least 30 days; once the code is locked nothing else can move it.',
      'Launch limits (optional): most per wallet and per buy or sell, at least 0.1% of the supply, ending within 30 days; only loosened.',
      'Trading start (optional): within 30 days; only moved sooner. Before it the owner can only add to a pool; nobody can buy.',
      'Tax burn share (optional): part of each tax burned; only goes up.',
      'Logo link, website and description on chain; every change counted.',
      ...LAUNCH_BASE,
    ],
  },
  'koinos-tools-token-lock/1': {
    name: 'Koinos Tools token lock, template /1',
    options: [
      'No owner, sealed at set-up: nobody can change its code or move what it holds.',
      'Locks and vesting that can not be cancelled or shortened.',
      'Staking pools with an even reward payout; the admin can add rewards but never take rewards or stakes back.',
    ],
  },
  'koinos-tools-token-lock/2': {
    name: 'Koinos Tools token lock, template /2',
    options: [
      'No owner, sealed at set-up: nobody can change its code or move what it holds.',
      'Locks and vesting that can not be cancelled or shortened.',
      'Staking pools with an even reward payout; the admin can add rewards but never take rewards or stakes back.',
      'Pool options fixed at creation: start date, even or decaying payout, a lock time per stake (up to 1 year), early exit that gives unclaimed rewards to the others, a bonus reward token.',
      'Pool limits (minimum stake, most per wallet, most in all) that the admin can only loosen.',
    ],
  },
  'koinos-tools-token-lock/3': {
    name: 'Koinos Tools token lock, template /3',
    options: [
      'No owner, sealed at set-up: nobody can change its code or move what it holds.',
      'Locks and vesting that can not be cancelled or shortened.',
      'Staking pools with an even reward payout; the admin can add rewards but never take rewards or stakes back.',
      'Pool options fixed at creation: start date, even or decaying payout, a lock time per stake (up to 1 year), early exit that gives unclaimed rewards to the others, a bonus reward token.',
      'Deposits are taken by the contract itself and only what arrives counts: tokens already there (the upload\'s spare KOIN, tokens sent by mistake) are owed to nobody.',
      'Pool limits (minimum stake, most per wallet, most in all) that the admin can only loosen.',
    ],
  },
});

/** { template, name, build, latest, options } for a Koinos Tools template build, or null. */
export function templateOf(codeSha256) {
  for (const codes of [LAUNCH_CODE, LOCK_CODE]) {
    const template = codes[codeSha256];
    if (!template) continue;
    const shas = Object.keys(codes);
    const build = shas.indexOf(codeSha256) + 1;
    const info = TEMPLATE_OPTIONS[template];
    return { template, name: `${info.name} (build ${build})`, build, latest: build === shas.length, options: info.options };
  }
  return null;
}
