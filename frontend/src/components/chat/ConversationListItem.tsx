import ConversationAvatar from './ConversationAvatar';
import { ChatConversation, getConversationTitle } from './types';
import { formatConversationTime } from '../../utils/dateUtils';

export default function ConversationListItem({
  conversation,
  isSelected,
  displayUnreadCount,
  onSelect,
}: {
  conversation: ChatConversation;
  isSelected: boolean;
  displayUnreadCount: number;
  onSelect: (conversationId: string) => void;
}) {
  const title = getConversationTitle(conversation);
  const timestamp = conversation.last_message_at ? formatConversationTime(conversation.last_message_at) : '';

  return (
    <button
      type="button"
      onClick={() => onSelect(conversation.conversation_id)}
      aria-current={isSelected ? 'true' : undefined}
      className={`w-full flex items-center gap-3 px-3.5 py-3 rounded-xl text-left transition-all duration-150 relative ${
        isSelected
          ? 'bg-[#E6F2FC] text-[#3B3552] font-semibold border border-[#75AEE0]'
          : 'hover:bg-[#F7F9FC] text-[#5A5373] hover:text-[#3B3552] border border-transparent'
      }`}
    >
      <ConversationAvatar conversation={conversation} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className={`text-sm truncate ${isSelected ? 'font-semibold text-[#3B3552]' : 'font-medium text-[#3B3552]'}`}>
              {title}
            </span>
            {conversation.type === 'team' && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#F2EEFC] text-[#4E4380] flex-shrink-0">
                Team
              </span>
            )}
          </div>
          {timestamp && <span className="text-[11px] text-gray-400 font-medium flex-shrink-0">{timestamp}</span>}
        </div>
        <div className="flex items-center justify-between gap-2 mt-1">
          <p className={`text-xs truncate ${isSelected ? 'text-[#2E5B84] font-normal' : 'text-[#5A5373]'}`}>
            {conversation.last_message_preview || 'No messages yet'}
          </p>
          {displayUnreadCount > 0 && (
            <span
              className="min-w-[20px] h-[20px] px-1.5 flex items-center justify-center rounded-full bg-[#1F1D2B] text-white text-[10px] font-bold flex-shrink-0"
              aria-label={`${displayUnreadCount} unread`}
            >
              {displayUnreadCount > 99 ? '99+' : displayUnreadCount}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}
