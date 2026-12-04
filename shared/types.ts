export const AVATAR_IDS = ['crab', 'lobster', 'shrimp', 'oyster', 'whelk'] as const;

export type Avatar = typeof AVATAR_IDS[number];

export const AVATARS: Record<Avatar, { emoji: string; name: string }> = {
  crab: { emoji: '🦀', name: 'Crab' },
  lobster: { emoji: '🦞', name: 'Lobster' },
  shrimp: { emoji: '🦐', name: 'Shrimp' },
  oyster: { emoji: '🦪', name: 'Oyster' },
  whelk: { emoji: '🐚', name: 'Whelk' },
};

export function isAvatar(value: unknown): value is Avatar {
  return AVATAR_IDS.some(avatar => avatar === value);
}

export interface User {
  id: string;
  username: string;
  avatar: Avatar;
  numberOfClicks: number;
  totalTimeClaimed: number;
}

export type LeaderboardEntry = Pick<User, 'username' | 'avatar' | 'numberOfClicks' | 'totalTimeClaimed'>;

export interface Claim {
  id: string;
  userId: string;
  username: string;
  avatar: Avatar;
  startedAt: number;
}

export const SEAGULL_TIMINGS = {
  approach: 900, hoverApproach: 1100, hoverMove: 360, hoverPause: 600,
  hoverExit: 1000, orbit: 650, descent: 850, peck: 90,
} as const;
const flight = SEAGULL_TIMINGS.approach + 4 * SEAGULL_TIMINGS.orbit + SEAGULL_TIMINGS.descent + SEAGULL_TIMINGS.peck;
export const SEAGULL_FLIGHT_MS = {
  dive: flight,
  snatch: flight,
  hover: flight - SEAGULL_TIMINGS.approach + SEAGULL_TIMINGS.hoverApproach +
    2 * SEAGULL_TIMINGS.hoverMove + SEAGULL_TIMINGS.hoverPause + SEAGULL_TIMINGS.hoverExit,
} as const;
export const SEAGULL_SHOT_MS = 1000;
export type SeagullBehavior = keyof typeof SEAGULL_FLIGHT_MS;

export interface Seagull {
  id: string;
  claimId: string;
  behavior: SeagullBehavior;
  startsAt: number;
  pecksAt: number;
  shotAt: number | null;
}

export interface Snapshot {
  revision: number;
  serverTime: number;
  claim: Claim | null;
  seagull: Seagull | null;
  lastTimeClaimed: number | null;
  longestTimeClaimed: number | null;
  leaderboard: LeaderboardEntry[];
}
