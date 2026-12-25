import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuth } from '../hooks/useAuth';
import { useApiRequest } from '../hooks/useApiRequest';
import * as api from '../services/api';
import Avatar from '../components/common/Avatar';
import StatusBadge from '../components/common/StatusBadge';

export type PeriodType = 'all' | 'month' | 'week' | 'today';

interface LeaderboardUser {
  user_id: string;
  username: string;
  full_name: string;
  avatar_url?: string;
  impact_score: number;
  streak_count: number;
  recent_activity: number;
  team_id?: string;
}

const PERIOD_OPTIONS: { id: PeriodType; label: string }[] = [
  { id: 'all', label: 'All Time' },
  { id: 'month', label: 'This Month' },
  { id: 'week', label: 'This Week' },
  { id: 'today', label: 'Today' },
];

const LEADERBOARD_GUIDE_STORAGE_KEY = 'leaderboardGuideDismissed';

export default function Grid() {
  const { user } = useAuth();
  const [activePeriod, setActivePeriod] = useState<PeriodType>('all');
  const [guideDismissed, setGuideDismissed] = useState<boolean>(() => {
    return localStorage.getItem(LEADERBOARD_GUIDE_STORAGE_KEY) === 'true';
  });

  const {
    data: leaderboardData,
    loading,
    error,
    execute: loadLeaderboard,
  } = useApiRequest<LeaderboardUser[]>(
    () => api.getLeaderboard(activePeriod).then((res) => res.data.data),
    { initialLoading: true }
  );

  const leaderboard: LeaderboardUser[] = leaderboardData ?? [];

  useEffect(() => {
    loadLeaderboard().catch((err) => console.error('Failed to load leaderboard:', err));
    const interval = setInterval(() => {
      loadLeaderboard().catch((err) => console.error('Failed to poll leaderboard:', err));
    }, 60000);
    return () => clearInterval(interval);
  }, [activePeriod]);

  const handlePeriodChange = (period: PeriodType) => {
    if (period === activePeriod) return;
    setActivePeriod(period);
  };

  const dismissGuide = () => {
    setGuideDismissed(true);
    localStorage.setItem(LEADERBOARD_GUIDE_STORAGE_KEY, 'true');
  };

  const userIndex = leaderboard.findIndex((u) => u.user_id === user?.user_id);
  const myRank = userIndex >= 0 ? userIndex + 1 : 0;
  const currentUserData = userIndex >= 0 ? leaderboard[userIndex] : null;

  // Derive summary metrics truthfully from API dataset
  const activeContributorsCount = leaderboard.length;
  const activeStreaksCount = leaderboard.filter((u) => u.streak_count >= 3).length;
  const avgImpactScore = leaderboard.length
    ? Math.round(leaderboard.reduce((sum, u) => sum + u.impact_score, 0) / leaderboard.length)
    : 0;

  // Podium users: #1 Center, #2 Left, #3 Right
  const top1 = leaderboard.length >= 1 ? leaderboard[0] : null;
  const top2 = leaderboard.length >= 2 ? leaderboard[1] : null;
  const top3 = leaderboard.length >= 3 ? leaderboard[2] : null;

  return (
    <div className="min-h-full text-[#3B3552] pb-12">
      <div className="max-w-clean mx-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-5 sm:space-y-6">
        {/* HERO BANNER & PERIOD SELECTOR */}
        <div className="rounded-[20px] bg-gradient-to-br from-[#3B3552] via-[#4E4380] to-[#2E5B84] p-4 sm:p-6 text-white shadow-clean-raised relative overflow-hidden">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-[#F3D98E] text-xs font-semibold uppercase tracking-wider">
                <svg className="w-3.5 h-3.5 text-[#F3D98E]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
                LEADERBOARD
              </div>
              <h1 className="text-[28px] font-semibold tracking-tight text-white leading-tight">
                Top contributors drive real progress
              </h1>
              <p className="text-sm text-slate-300 leading-normal max-w-xl">
                See who's making an impact across CommandCenter. Higher contribution, stronger teams.
              </p>
            </div>

            <div className="flex items-center gap-4 shrink-0 self-end md:self-center">
              <img
                src="/illustrations/leaderboard-trophy.svg"
                alt="Leaderboard trophy and podium"
                className="w-28 h-24 object-contain"
              />
            </div>
          </div>

          {/* Integrated Period Tabs */}
          <div className="mt-4 sm:mt-5 pt-3.5 sm:pt-4 border-t border-white/15 flex items-center gap-2 overflow-x-auto no-scrollbar flex-nowrap sm:flex-wrap">
            {PERIOD_OPTIONS.map((opt) => {
              const isActive = activePeriod === opt.id;
              return (
                <button
                  key={opt.id}
                  onClick={() => handlePeriodChange(opt.id)}
                  type="button"
                  className={`px-4 py-2 rounded-full text-xs font-semibold transition-all whitespace-nowrap cursor-pointer min-h-[38px] ${
                    isActive
                      ? 'bg-white text-[#1F1D2B]'
                      : 'bg-white/10 text-slate-200 hover:bg-white/20 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* TWO-COLUMN LAYOUT: MAIN (8 cols) & SIDEBAR (4 cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* MAIN AREA */}
          <div className="lg:col-span-8 space-y-6">
            {/* SUMMARY METRICS ROW */}
            <div className="grid grid-cols-3 gap-2 sm:gap-4">
              {/* Metric 1 */}
              <div className="rounded-[18px] border border-[#A9CFEF]/80 bg-[#E6F2FC] p-3 sm:p-5 flex items-center justify-between gap-2 shadow-clean-raised">
                <div className="min-w-0">
                  <div className="text-[10px] sm:text-xs font-semibold text-[#2E5B84] uppercase tracking-wider leading-tight">Active Contributors</div>
                  <div className="text-[20px] sm:text-[28px] font-semibold text-[#3B3552] mt-1 leading-none">{loading ? '...' : activeContributorsCount}</div>
                  <div className="hidden sm:block text-xs text-[#2E5B84] mt-1">Team members with activity</div>
                </div>
                <img src="/illustrations/team-hub.png" alt="" aria-hidden="true" className="hidden sm:block w-12 h-12 object-contain shrink-0" />
              </div>

              {/* Metric 2 */}
              <div className="rounded-[18px] border border-[#F3D98E]/80 bg-[#FEF6DF] p-3 sm:p-5 flex items-center justify-between gap-2 shadow-clean-raised">
                <div className="min-w-0">
                  <div className="text-[10px] sm:text-xs font-semibold text-[#9A6010] uppercase tracking-wider leading-tight">Active Streaks</div>
                  <div className="text-[20px] sm:text-[28px] font-semibold text-[#3B3552] mt-1 leading-none">{loading ? '...' : activeStreaksCount}</div>
                  <div className="hidden sm:block text-xs text-[#9A6010] mt-1">Members with 3+ day streak</div>
                </div>
                <img src="/illustrations/card-daily-log.png" alt="" aria-hidden="true" className="hidden sm:block w-12 h-12 object-contain shrink-0" />
              </div>

              {/* Metric 3 */}
              <div className="rounded-[18px] border border-[#B8DFC6]/80 bg-[#EAF7EE] p-3 sm:p-5 flex items-center justify-between gap-2 shadow-clean-raised">
                <div className="min-w-0">
                  <div className="text-[10px] sm:text-xs font-semibold text-[#28734B] uppercase tracking-wider leading-tight">Avg Impact Score</div>
                  <div className="text-[20px] sm:text-[28px] font-semibold text-[#3B3552] mt-1 leading-none">{loading ? '...' : avgImpactScore}</div>
                  <div className="hidden sm:block text-xs text-[#28734B] mt-1">Mean score for period</div>
                </div>
                <img src="/illustrations/card-analytics.png" alt="" aria-hidden="true" className="hidden sm:block w-12 h-12 object-contain shrink-0" />
              </div>
            </div>

            {/* COMPACT TOP CONTRIBUTORS PODIUM */}
            {!loading && !Boolean(error) && leaderboard.length >= 1 && (
              <div className="cc-card-clean p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-[20px] font-semibold text-[#3B3552]">Top Contributors</h3>
                    <p className="text-xs text-[#5A5373]">Highest impact scores in the selected period</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end pt-1">
                  {/* #2 Rank (Left) */}
                  {top2 ? (
                    <motion.div
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="bg-[#E6F2FC]/80 rounded-xl border border-[#A9CFEF]/80 p-4 text-center relative"
                    >
                      <div className="w-7 h-7 rounded-full bg-white border border-[#A9CFEF] text-[#2E5B84] font-semibold text-xs flex items-center justify-center mx-auto mb-2">
                        #2
                      </div>
                      <div className="flex justify-center mb-1.5">
                        <Avatar name={top2.full_name} src={top2.avatar_url} size="md" />
                      </div>
                      <h4 className="font-semibold text-[#3B3552] text-sm truncate">{top2.full_name}</h4>
                      <p className="text-xs text-[#5A5373]">@{top2.username}</p>

                      <div className="mt-2.5 pt-2 border-t border-[#A9CFEF]/50">
                        <div className="text-[11px] text-[#2E5B84] font-medium">Impact Score</div>
                        <div className="text-xl font-semibold text-[#3B3552]">{top2.impact_score}</div>
                      </div>

                      <div className="mt-2 grid grid-cols-2 gap-1.5 text-xs bg-white/90 rounded-xl p-2 border border-[#A9CFEF]/40">
                        <div>
                          <span className="text-[#5A5373] block text-[10px]">Streak</span>
                          <span className="font-semibold text-[#9A6010]">{top2.streak_count}d</span>
                        </div>
                        <div>
                          <span className="text-[#5A5373] block text-[10px]">Recent Logs</span>
                          <span className="font-semibold text-[#28734B]">{top2.recent_activity}</span>
                        </div>
                      </div>
                    </motion.div>
                  ) : (
                    <div className="hidden sm:block" />
                  )}

                  {/* #1 Rank (Center - Prominent) */}
                  {top1 && (
                    <motion.div
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="bg-[#FEF6DF] rounded-xl border-2 border-[#F3D98E] p-5 text-center relative sm:-translate-y-1 order-first sm:order-none"
                    >
                      <div className="w-8 h-8 rounded-full bg-[#1F1D2B] text-[#F3D98E] font-semibold text-xs flex items-center justify-center mx-auto mb-2">
                        #1
                      </div>
                      <div className="flex justify-center mb-1.5">
                        <Avatar name={top1.full_name} src={top1.avatar_url} size="lg" />
                      </div>
                      <h4 className="font-semibold text-[#3B3552] text-sm truncate">{top1.full_name}</h4>
                      <p className="text-xs text-[#9A6010]">@{top1.username}</p>

                      <div className="mt-2.5 pt-2 border-t border-[#F3D98E]/60">
                        <div className="text-[11px] text-[#9A6010] font-medium">Impact Score</div>
                        <div className="text-2xl font-semibold text-[#3B3552]">{top1.impact_score}</div>
                      </div>

                      <div className="mt-2 grid grid-cols-2 gap-1.5 text-xs bg-white/90 rounded-xl p-2 border border-[#F3D98E]/60">
                        <div>
                          <span className="text-[#5A5373] block text-[10px]">Streak</span>
                          <span className="font-semibold text-[#9A6010]">{top1.streak_count}d</span>
                        </div>
                        <div>
                          <span className="text-[#5A5373] block text-[10px]">Recent Logs</span>
                          <span className="font-semibold text-[#28734B]">{top1.recent_activity}</span>
                        </div>
                      </div>
                    </motion.div>
                  )}

                  {/* #3 Rank (Right) */}
                  {top3 ? (
                    <motion.div
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="bg-[#F2EEFC]/80 rounded-xl border border-[#C1B7E6]/80 p-4 text-center relative"
                    >
                      <div className="w-7 h-7 rounded-full bg-white border border-[#C1B7E6] text-[#4E4380] font-semibold text-xs flex items-center justify-center mx-auto mb-2">
                        #3
                      </div>
                      <div className="flex justify-center mb-1.5">
                        <Avatar name={top3.full_name} src={top3.avatar_url} size="md" />
                      </div>
                      <h4 className="font-semibold text-[#3B3552] text-sm truncate">{top3.full_name}</h4>
                      <p className="text-xs text-[#5A5373]">@{top3.username}</p>

                      <div className="mt-2.5 pt-2 border-t border-[#C1B7E6]/50">
                        <div className="text-[11px] text-[#4E4380] font-medium">Impact Score</div>
                        <div className="text-xl font-semibold text-[#3B3552]">{top3.impact_score}</div>
                      </div>

                      <div className="mt-2 grid grid-cols-2 gap-1.5 text-xs bg-white/90 rounded-xl p-2 border border-[#C1B7E6]/40">
                        <div>
                          <span className="text-[#5A5373] block text-[10px]">Streak</span>
                          <span className="font-semibold text-[#9A6010]">{top3.streak_count}d</span>
                        </div>
                        <div>
                          <span className="text-[#5A5373] block text-[10px]">Recent Logs</span>
                          <span className="font-semibold text-[#28734B]">{top3.recent_activity}</span>
                        </div>
                      </div>
                    </motion.div>
                  ) : (
                    <div className="hidden sm:block" />
                  )}
                </div>
              </div>
            )}

            {/* SKELETON LOADING STATE */}
            {loading && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="h-44 bg-slate-200/80 rounded-xl animate-pulse" />
                  <div className="h-48 bg-slate-200/80 rounded-xl animate-pulse sm:-translate-y-1" />
                  <div className="h-44 bg-slate-200/80 rounded-xl animate-pulse" />
                </div>
                <div className="bg-white rounded-2xl p-5 border border-slate-200 space-y-2.5">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <div key={i} className="h-10 bg-slate-100 rounded-xl animate-pulse" />
                  ))}
                </div>
              </div>
            )}

            {/* ERROR STATE */}
            {Boolean(error) && !loading && (
              <div className="bg-white rounded-2xl border border-red-200 p-6 text-center shadow-xs max-w-md mx-auto my-4">
                <div className="w-10 h-10 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto mb-2">
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                  </svg>
                </div>
                <h3 className="text-sm font-bold text-slate-900">Leaderboard couldn't be loaded</h3>
                <p className="text-xs text-slate-600 mt-0.5">We couldn't retrieve the latest leaderboard data.</p>
                <button
                  onClick={() => loadLeaderboard()}
                  type="button"
                  className="mt-3 px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-xs transition-colors cursor-pointer"
                >
                  Try Again
                </button>
              </div>
            )}

            {/* EMPTY STATE */}
            {!loading && !Boolean(error) && leaderboard.length === 0 && (
              <div className="cc-card-clean p-12 text-center my-3">
                <img src="/illustrations/leaderboard-trophy.svg" alt="No ranking data" className="w-28 h-24 object-contain mx-auto mb-4" />
                <h3 className="text-base font-semibold text-[#3B3552]">No ranking data yet</h3>
                <p className="text-sm text-[#5A5373] mt-1 max-w-xs mx-auto">
                  Complete work and log activity to appear on the leaderboard.
                </p>
              </div>
            )}

            {/* DENSE ALL RANKINGS TABLE */}
            {!loading && !Boolean(error) && leaderboard.length > 0 && (
              <div className="cc-card-clean p-6 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h3 className="text-[20px] font-semibold text-[#3B3552]">All Rankings</h3>
                    <p className="text-xs text-[#5A5373]">Showing all contributors for the selected period</p>
                  </div>
                  <span className="text-xs font-semibold text-[#4E4380] bg-[#F2EEFC] border border-[#C1B7E6]/70 px-3 py-1 rounded-full">
                    {leaderboard.length} Contributors
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="text-[10px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-100">
                        <th className="py-2 px-2.5 w-10 text-center">#</th>
                        <th className="py-2 px-2.5">Member</th>
                        <th className="py-2 px-2.5 text-right">Impact Score ↓</th>
                        <th className="py-2 px-2.5 text-right">Streak</th>
                        <th className="py-2 px-2.5 text-right">Recent Logs</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {leaderboard.map((player, index) => {
                        const rank = index + 1;
                        const isCurrentUser = player.user_id === user?.user_id;

                        return (
                          <tr
                            key={player.user_id}
                            className={`transition-colors ${
                              isCurrentUser
                                ? 'bg-indigo-50/70 border-l-4 border-indigo-600 font-semibold'
                                : rank === 1
                                ? 'bg-amber-50/30'
                                : 'hover:bg-slate-50/60'
                            }`}
                          >
                            <td className="py-2.5 px-2.5 text-center">
                              <span
                                className={`inline-flex items-center justify-center w-5.5 h-5.5 rounded-full font-bold text-[10px] ${
                                  rank === 1
                                    ? 'bg-amber-400 text-slate-950 font-extrabold'
                                    : rank === 2
                                    ? 'bg-slate-200 text-slate-800'
                                    : rank === 3
                                    ? 'bg-amber-800/20 text-amber-950 font-bold'
                                    : 'text-slate-500 font-medium'
                                }`}
                              >
                                {rank}
                              </span>
                            </td>
                            <td className="py-2.5 px-2.5">
                              <div className="flex items-center gap-2.5">
                                <Avatar name={player.full_name} src={player.avatar_url} size="sm" />
                                <div className="min-w-0">
                                  <div className="font-bold text-slate-900 flex items-center gap-1.5 truncate">
                                    <span className="truncate">{player.full_name}</span>
                                    {isCurrentUser && <StatusBadge status="You" />}
                                  </div>
                                  <div className="text-[10px] text-slate-400 font-normal">@{player.username}</div>
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-extrabold text-indigo-600 text-xs">
                              {player.impact_score}
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-semibold text-amber-600">
                              {player.streak_count}d
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-semibold text-emerald-600">
                              {player.recent_activity}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* RIGHT SIDEBAR: YOUR POSITION (FIRST) & ONBOARDING GUIDE (SECOND) */}
          <div className="lg:col-span-4 space-y-5">
            {/* 1. YOUR POSITION CARD (TOP OF SIDEBAR) */}
            <div className="cc-card-clean p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="text-base font-semibold text-[#3B3552]">Your Position</h3>
              </div>

              {currentUserData ? (
                <div className="space-y-3">
                  {/* Rank User Header */}
                  <div className="bg-[#F2EEFC] p-3.5 rounded-xl border border-[#C1B7E6]/80 flex items-center gap-3">
                    <div
                      className={`w-9 h-9 rounded-xl font-semibold text-xs flex items-center justify-center shrink-0 ${
                        myRank === 1
                          ? 'bg-[#F3D98E] text-[#1F1D2B] border border-[#E2C265]'
                          : 'bg-[#1F1D2B] text-white'
                      }`}
                    >
                      #{myRank}
                    </div>
                    <Avatar name={currentUserData.full_name} src={currentUserData.avatar_url} size="md" />
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-[#3B3552] text-xs flex items-center gap-1.5 truncate">
                        <span className="truncate">{currentUserData.full_name}</span>
                        <StatusBadge status="You" />
                      </div>
                      <div className="text-[11px] text-[#5A5373]">@{currentUserData.username}</div>
                    </div>
                  </div>

                  {/* 3 Metric Tiles */}
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="bg-[#E6F2FC]/80 p-2.5 rounded-xl border border-[#A9CFEF]/60">
                      <div className="text-[9px] font-semibold text-[#2E5B84] uppercase">Impact Score</div>
                      <div className="text-sm font-semibold text-[#3B3552] mt-0.5">{currentUserData.impact_score}</div>
                    </div>

                    <div className="bg-[#FEF6DF]/90 p-2.5 rounded-xl border border-[#F3D98E]/70">
                      <div className="text-[9px] font-semibold text-[#9A6010] uppercase">Streak</div>
                      <div className="text-sm font-semibold text-[#3B3552] mt-0.5">{currentUserData.streak_count}d</div>
                    </div>

                    <div className="bg-[#EAF7EE]/90 p-2.5 rounded-xl border border-[#B8DFC6]/70">
                      <div className="text-[9px] font-semibold text-[#28734B] uppercase">Recent Logs</div>
                      <div className="text-sm font-semibold text-[#3B3552] mt-0.5">{currentUserData.recent_activity}</div>
                    </div>
                  </div>

                  {/* Dynamic Status / Subtitle Banner */}
                  <div className="bg-[#E6F2FC]/60 border border-[#A9CFEF]/70 rounded-xl p-3 text-xs text-[#2E5B84] flex items-center gap-2">
                    <svg className="w-4 h-4 text-[#2E5B84] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
                    </svg>
                    <span className="text-xs font-medium leading-tight">
                      {myRank === 1
                        ? "You're currently #1! Keep going and maintain your momentum."
                        : `Currently ranked #${myRank} among ${leaderboard.length} contributors.`}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="text-center py-4 text-[#5A5373] text-xs">
                  <p>Log activity to appear on the leaderboard and see your position.</p>
                </div>
              )}
            </div>

            {/* 2. HOW TO USE LEADERBOARD ONBOARDING CARD (BELOW YOUR POSITION) */}
            {!guideDismissed && (
              <AnimatePresence>
                <motion.div
                  key="leaderboard-guide-card"
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  className="cc-card-clean p-5 relative space-y-3"
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-2.5">
                      <img src="/illustrations/card-suggestions.png" alt="Leaderboard guide" className="w-9 h-9 object-contain shrink-0" />
                      <div>
                        <h3 className="text-xs sm:text-sm font-semibold text-[#3B3552]">How to use Leaderboard</h3>
                        <p className="text-[11px] text-[#5A5373]">Track progress & compare activity</p>
                      </div>
                    </div>
                    <button
                      onClick={dismissGuide}
                      type="button"
                      aria-label="Dismiss guide"
                      className="text-slate-400 hover:text-slate-600 p-1 rounded-lg transition-colors cursor-pointer"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>

                  <p className="text-[11px] text-slate-600 leading-normal">
                    See who's contributing, track your progress, and compare with others across CommandCenter.
                  </p>

                  <div className="space-y-2 pt-0.5">
                    <div className="flex items-start gap-2 text-xs bg-slate-50 p-2 rounded-lg border border-slate-100">
                      <span className="w-4 h-4 rounded-full bg-indigo-100 text-indigo-700 font-bold text-[10px] flex items-center justify-center shrink-0">1</span>
                      <div>
                        <div className="font-bold text-slate-900 text-[11px]">View your rank</div>
                        <div className="text-[10px] text-slate-500">Check your position and impact score.</div>
                      </div>
                    </div>

                    <div className="flex items-start gap-2 text-xs bg-slate-50 p-2 rounded-lg border border-slate-100">
                      <span className="w-4 h-4 rounded-full bg-emerald-100 text-emerald-700 font-bold text-[10px] flex items-center justify-center shrink-0">2</span>
                      <div>
                        <div className="font-bold text-slate-900 text-[11px]">Compare progress</div>
                        <div className="text-[10px] text-slate-500">See top contributors and streaks.</div>
                      </div>
                    </div>

                    <div className="flex items-start gap-2 text-xs bg-slate-50 p-2 rounded-lg border border-slate-100">
                      <span className="w-4 h-4 rounded-full bg-amber-100 text-amber-700 font-bold text-[10px] flex items-center justify-center shrink-0">3</span>
                      <div>
                        <div className="font-bold text-slate-900 text-[11px]">Change period</div>
                        <div className="text-[10px] text-slate-500">Switch between all-time, monthly, weekly and daily.</div>
                      </div>
                    </div>

                    <div className="flex items-start gap-2 text-xs bg-slate-50 p-2 rounded-lg border border-slate-100">
                      <span className="w-4 h-4 rounded-full bg-indigo-100 text-indigo-700 font-bold text-[10px] flex items-center justify-center shrink-0">4</span>
                      <div>
                        <div className="font-bold text-slate-900 text-[11px]">Track contribution</div>
                        <div className="text-[10px] text-slate-500">Understand contribution trends over time.</div>
                      </div>
                    </div>
                  </div>
                </motion.div>
              </AnimatePresence>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
