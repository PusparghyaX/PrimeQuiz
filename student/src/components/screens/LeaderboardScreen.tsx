import { useEffect, useRef, useState } from 'react';
import { Award, Check, ChevronDown, Clock, Medal, Search, Trophy } from 'lucide-react';
import { getExamLeaderboard } from '../../api';
import type { ExamMeta, LeaderboardEntry } from '../../types';
import { formatDurationVerbose, normalizeCode } from '../../utils/examLogic';

interface LeaderboardScreenProps {
  exams: ExamMeta[];
  initialExamCode: string | null;
}

export function LeaderboardScreen({ exams, initialExamCode }: LeaderboardScreenProps) {
  const [selectedCode, setSelectedCode] = useState<string>(
    initialExamCode || exams[0]?.public_code || ''
  );
  const [customCodeInput, setCustomCodeInput] = useState('');
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (initialExamCode) {
      setSelectedCode(initialExamCode);
    }
  }, [initialExamCode]);

  useEffect(() => {
    setSelectedCode((prev) => prev || exams[0]?.public_code || '');
  }, [exams]);

  useEffect(() => {
    if (!selectedCode) {
      setEntries([]);
      return;
    }
    let active = true;
    setLoading(true);
    getExamLeaderboard(selectedCode)
      .then((list) => {
        if (active) setEntries(list);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedCode]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeCode(customCodeInput);
    if (!cleaned) return;
    setSelectedCode(cleaned);
    setCustomCodeInput('');
  };

  const activeExam = exams.find((e) => e.public_code === selectedCode);
  const topThree = entries.slice(0, 3);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-stone-900">
            Official Leaderboard
          </h1>
          <p className="text-sm text-stone-600 mt-1">
            Ranked live open-window attempts only — post-window practice attempts are excluded.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full md:w-auto">
          {exams.length > 0 && (
            <div ref={dropdownRef} className="relative w-full sm:w-68">
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={dropdownOpen}
                onClick={() => setDropdownOpen((o) => !o)}
                className="w-full px-4 py-2.5 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 flex items-center justify-between gap-2 text-left text-sm font-semibold text-stone-900 transition-colors cursor-pointer"
              >
                <span className="truncate">
                  {activeExam?.title || (selectedCode ? `Exam #${selectedCode}` : 'Select exam')}
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-stone-500 shrink-0 transition-transform ${
                    dropdownOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {dropdownOpen && (
                <div
                  role="listbox"
                  aria-label="Choose exam leaderboard"
                  className="absolute right-0 mt-1.5 w-full max-h-72 overflow-y-auto bg-white rounded-xl border border-stone-200 shadow-xl py-1.5 z-20"
                >
                  {exams.map((ex) => {
                    const isSelected = ex.public_code === selectedCode;
                    return (
                      <button
                        key={ex.public_code}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => {
                          setSelectedCode(ex.public_code);
                          setDropdownOpen(false);
                        }}
                        className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 text-sm transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-teal-50 text-teal-900 font-semibold'
                            : 'text-stone-700 hover:bg-stone-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate">{ex.title}</div>
                          <div className="text-[11px] font-mono text-stone-500">
                            {ex.subject} · #{ex.public_code}
                          </div>
                        </div>
                        {isSelected && <Check className="w-4 h-4 text-teal-700 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Direct Exam Code Leaderboard Lookup */}
          <form onSubmit={handleLookupSubmit} className="flex items-center gap-1.5">
            <div className="relative flex-1 sm:w-40">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={customCodeInput}
                onChange={(e) => setCustomCodeInput(e.target.value.toUpperCase())}
                placeholder="Exam code..."
                className="w-full pl-8 pr-2.5 py-2.5 rounded-xl border border-stone-300 bg-white font-mono text-xs font-bold uppercase text-stone-900 placeholder:font-sans placeholder:font-normal placeholder:normal-case placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
            <button
              type="submit"
              className="px-3.5 py-2.5 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-xs font-semibold text-stone-700 cursor-pointer whitespace-nowrap"
            >
              Load
            </button>
          </form>
        </div>
      </div>

      {!selectedCode ? (
        <div className="exam-surface rounded-2xl p-10 text-center space-y-2">
          <Trophy className="w-8 h-8 text-stone-300 mx-auto" />
          <div className="text-sm font-bold text-stone-800">Select or Enter an Exam Code</div>
          <p className="text-xs text-stone-500 max-w-md mx-auto">
            Enroll in a batch or enter an exam code above to view its official open-window
            leaderboard rankings.
          </p>
        </div>
      ) : loading ? (
        <div className="exam-surface rounded-2xl p-8 text-center text-sm text-stone-500">
          Loading official rankings for #{selectedCode}...
        </div>
      ) : entries.length === 0 ? (
        <div className="exam-surface rounded-2xl p-8 text-center space-y-1.5">
          <div className="text-sm font-bold text-stone-800">
            No ranked leaderboard entries for #{selectedCode} yet
          </div>
          <p className="text-xs text-stone-500">
            Only completed attempts taken during the live open window appear here.
          </p>
        </div>
      ) : (
        <>
          {/* Top 3 Podium Cards */}
          <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {topThree.map((entry) => {
              const isFirst = entry.rank === 1;
              return (
                <div
                  key={entry.attemptId}
                  className={`rounded-2xl p-5 border space-y-3 ${
                    entry.isCurrentUser
                      ? 'bg-teal-50/70 border-teal-300'
                      : isFirst
                      ? 'bg-amber-50/50 border-amber-200'
                      : 'bg-white border-stone-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-stone-700">
                      {isFirst ? (
                        <Trophy className="w-4 h-4 text-amber-600" />
                      ) : entry.rank === 2 ? (
                        <Medal className="w-4 h-4 text-stone-500" />
                      ) : (
                        <Award className="w-4 h-4 text-amber-700" />
                      )}
                      <span>Rank #{entry.rank}</span>
                    </div>
                    {entry.isCurrentUser && (
                      <span className="text-xs font-bold text-teal-800">You</span>
                    )}
                  </div>

                  <div>
                    <div className="text-base font-bold text-stone-900 truncate">
                      {entry.studentName}
                    </div>
                    <div className="text-xs font-mono text-stone-500">
                      {entry.rollNumber || 'Candidate'}
                    </div>
                  </div>

                  <div className="flex items-end justify-between pt-2 border-t border-stone-200/70">
                    <div>
                      <div className="text-[11px] font-medium text-stone-500">Score</div>
                      <div className="text-xl font-extrabold font-mono text-stone-900 tabular-nums">
                        {entry.score}
                        <span className="text-xs font-semibold text-stone-500">
                          /{entry.maxScore}
                        </span>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs font-semibold text-emerald-700 tabular-nums">
                        {entry.percentage}%
                      </div>
                      <div className="inline-flex items-center gap-1 text-xs text-stone-500 font-mono tabular-nums">
                        <Clock className="w-3 h-3" />
                        <span>{formatDurationVerbose(entry.timeTakenSeconds)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </section>

          {/* Complete Ranked Table */}
          <section className="exam-surface rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-stone-200 bg-stone-50 text-xs font-semibold text-stone-600">
                    <th className="py-3 px-4 w-16">Rank</th>
                    <th className="py-3 px-4">Student</th>
                    <th className="py-3 px-4 text-right">Score</th>
                    <th className="py-3 px-4 text-right hidden sm:table-cell">Accuracy</th>
                    <th className="py-3 px-4 text-right">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 text-sm">
                  {entries.map((row) => (
                    <tr
                      key={row.attemptId}
                      className={row.isCurrentUser ? 'bg-teal-50/70 font-semibold' : 'bg-white'}
                    >
                      <td className="py-3.5 px-4 font-mono font-bold text-stone-700 tabular-nums">
                        #{row.rank}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2">
                          <span className="text-stone-900 font-semibold">{row.studentName}</span>
                          {row.isCurrentUser && (
                            <span className="text-[11px] font-bold text-teal-800">(You)</span>
                          )}
                        </div>
                        {row.rollNumber && (
                          <div className="text-xs font-mono text-stone-500">{row.rollNumber}</div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-bold text-stone-900 tabular-nums">
                        {row.score}/{row.maxScore}
                        <span className="text-xs font-medium text-stone-500 ml-1.5">
                          ({row.percentage}%)
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-stone-700 tabular-nums hidden sm:table-cell">
                        {row.accuracy}%
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-stone-600 tabular-nums">
                        {formatDurationVerbose(row.timeTakenSeconds)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
