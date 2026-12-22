import ConversationAvatar from './ConversationAvatar';
import { ChatConversation, getConversationTitle } from './types';
import ContextualQuickGuide from '../common/ContextualQuickGuide';

export default function ChatHeader({
  conversation,
  onBack,
  onToggleDetails,
  showSearch = false,
  onToggleSearch,
  searchQuery = '',
  onSearchChange,
}: {
  conversation: ChatConversation;
  onBack: () => void;
  onToggleDetails?: () => void;
  showSearch?: boolean;
  onToggleSearch?: () => void;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
}) {
  const title = getConversationTitle(conversation);
  const isTeam = conversation.type === 'team';

  return (
    <>
    <div className="flex items-center justify-between px-4 sm:px-6 py-3 border-b border-slate-200/80 bg-white/95 backdrop-blur-xs shadow-2xs z-10">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to conversations"
          className="lg:hidden p-1.5 -ml-1 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700 transition-colors shrink-0 cursor-pointer"
        >
          <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
        </button>

        <ConversationAvatar conversation={conversation} size="sm" />

        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-extrabold text-slate-900 truncate">{title}</h2>
            {isTeam ? (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-200/60">
                Team Chat
              </span>
            ) : (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200/60">
                Direct Message
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <ContextualQuickGuide pageKey="chat" />
        {onToggleSearch && (
          <button
            type="button"
            onClick={onToggleSearch}
            aria-label="Search messages in conversation"
            aria-pressed={showSearch}
            title="Search messages"
            className={`p-2 rounded-xl transition-colors cursor-pointer ${
              showSearch
                ? 'text-indigo-600 bg-indigo-50'
                : 'text-slate-500 hover:text-indigo-600 hover:bg-indigo-50/60'
            }`}
          >
            <svg className="w-4.5 h-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </button>
        )}
        {onToggleDetails && (
          <button
            type="button"
            onClick={onToggleDetails}
            aria-label="View conversation details"
            title="View Details"
            className="p-2 rounded-xl text-slate-500 hover:text-indigo-600 hover:bg-indigo-50/60 transition-colors cursor-pointer"
          >
            <svg className="w-4.5 h-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </button>
        )}
      </div>
    </div>
    {showSearch && onSearchChange && (
      <div className="px-4 sm:px-6 py-2 bg-slate-50/90 border-b border-gray-200/80 flex items-center gap-2">
        <svg className="w-4 h-4 text-slate-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>
        <input
          type="search"
          aria-label="Search messages"
          placeholder="Search messages in this thread..."
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          className="flex-1 bg-transparent text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchChange('')}
            className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 px-1.5 py-0.5 rounded cursor-pointer"
          >
            Clear
          </button>
        )}
      </div>
    )}
    </>
  );
}
