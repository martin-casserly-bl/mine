export interface User {
  id: string;
  username: string;
  numberOfClicks: number;
  totalTimeClaimed: number;
}

export type LeaderboardEntry = Omit<User, 'id'>;

export interface Claim {
  id: string;
  userId: string;
  username: string;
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
