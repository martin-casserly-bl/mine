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

export interface Snapshot {
  revision: number;
  serverTime: number;
  claim: Claim | null;
  lastTimeClaimed: number | null;
  longestTimeClaimed: number | null;
  leaderboard: LeaderboardEntry[];
}
