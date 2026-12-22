import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import * as api from '../services/api';
import { useAuth } from '../hooks/useAuth';
import { useRealtime, type RealtimeEvent } from '../hooks/useRealtime';
import ConversationList from '../components/chat/ConversationList';
import ChatHeader from '../components/chat/ChatHeader';
import MessageList from '../components/chat/MessageList';
import ChatComposer from '../components/chat/ChatComposer';
import ConversationContextPanel from '../components/chat/ConversationContextPanel';
import AIAssistantView from '../components/chat/AIAssistantView';
import { ChatMode } from '../components/chat/ChatModeSwitcher';
import { ChatConversation, ChatMessage, mergeMessages } from '../components/chat/types';

export default function Chat() {
  const { user } = useAuth();
  const currentUserId = user?.user_id || '';
  const [searchParams, setSearchParams] = useSearchParams();

  const selectedConversationId = searchParams.get('conversation');
  const initialMode = searchParams.get('mode') === 'ai' ? 'ai' : 'team';
  const [chatMode, setChatMode] = useState<ChatMode>(initialMode);
  const [showDetailsPanel, setShowDetailsPanel] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : true
  );
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [unreadWhileScrolledUp, setUnreadWhileScrolledUp] = useState(0);

  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [conversationsLoading, setConversationsLoading] = useState(true);
  const [conversationsError, setConversationsError] = useState('');
  const conversationsLoadedOnceRef = useRef(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesError, setMessagesError] = useState('');
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [conversationUnavailable, setConversationUnavailable] = useState(false);
  const [messagesRetryToken, setMessagesRetryToken] = useState(0);

  const [teamMemberNames, setTeamMemberNames] = useState<Record<string, Record<string, string>>>({});
  const [announcement, setAnnouncement] = useState('');

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const scrollIntentRef = useRef<'bottom' | 'preserve' | null>(null);
  const preserveScrollRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
  const messagesRequestVersion = useRef(0);

  const selectedConversation = conversations.find((c) => c.conversation_id === selectedConversationId) || null;

  const handleModeChange = (newMode: ChatMode) => {
    setChatMode(newMode);
    if (newMode === 'ai') {
      setSearchParams(selectedConversationId ? { mode: 'ai', conversation: selectedConversationId } : { mode: 'ai' });
    } else {
      setSearchParams(selectedConversationId ? { conversation: selectedConversationId } : {});
    }
  };

  const loadConversations = async (options: { silent?: boolean } = {}) => {
    if (!options.silent) setConversationsLoading(true);
    setConversationsError('');
    try {
      const res = await api.getChatConversations();
      const rawList: ChatConversation[] = res.data.data || [];
      const updatedList = rawList.map((c) =>
        c.conversation_id === selectedConversationId ? { ...c, unread_count: 0 } : c
      );
      setConversations(updatedList);
      conversationsLoadedOnceRef.current = true;
    } catch (error: any) {
      if (!options.silent || !conversationsLoadedOnceRef.current) {
        setConversationsError(error.response?.data?.error || 'Failed to load conversations');
      }
    } finally {
      if (!options.silent) setConversationsLoading(false);
    }
  };

  useEffect(() => {
    void loadConversations();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedConversationId || !selectedConversation) return;

    api
      .markConversationRead(selectedConversationId)
      .then(() => {
        setConversations((prev) =>
          prev.map((c) =>
            c.conversation_id === selectedConversationId ? { ...c, unread_count: 0 } : c
          )
        );
      })
      .catch(() => {});
  }, [selectedConversationId, !!selectedConversation]);

  const isNearBottom = () => {
    const container = messagesContainerRef.current;
    if (!container) return true;
    return container.scrollHeight - container.scrollTop - container.clientHeight < 150;
  };

  useEffect(() => {
    if (!selectedConversationId) {
      setMessages([]);
      setMessagesError('');
      setConversationUnavailable(false);
      setNextCursor(null);
      return;
    }
    if (conversationsLoading) return;

    if (!selectedConversation) {
      setConversationUnavailable(true);
      setMessages([]);
      return;
    }

    setConversationUnavailable(false);
    const requestVersion = ++messagesRequestVersion.current;
    setMessagesLoading(true);
    setMessagesError('');
    setUnreadWhileScrolledUp(0);
    setSearchQuery('');
    setShowSearch(false);
    scrollIntentRef.current = 'bottom';

    api
      .getChatMessages(selectedConversationId)
      .then((res) => {
        if (messagesRequestVersion.current !== requestVersion) return;
        setMessages(res.data.data.messages.slice().reverse());
        setNextCursor(res.data.data.next_cursor);
      })
      .catch((error: any) => {
        if (messagesRequestVersion.current !== requestVersion) return;
        if (error.response?.status === 404) {
          setConversationUnavailable(true);
        } else {
          setMessagesError(error.response?.data?.error || 'Failed to load messages');
        }
      })
      .finally(() => {
        if (messagesRequestVersion.current === requestVersion) setMessagesLoading(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedConversationId, conversationsLoading, !!selectedConversation, messagesRetryToken]);

  useLayoutEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) return;
    if (scrollIntentRef.current === 'bottom') {
      container.scrollTop = container.scrollHeight;
    } else if (scrollIntentRef.current === 'preserve' && preserveScrollRef.current) {
      const { scrollHeight: oldHeight, scrollTop: oldTop } = preserveScrollRef.current;
      container.scrollTop = oldTop + (container.scrollHeight - oldHeight);
    }
    scrollIntentRef.current = null;
    preserveScrollRef.current = null;
  }, [messages]);

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) return;
    const handleScroll = () => {
      if (isNearBottom()) {
        setUnreadWhileScrolledUp(0);
      }
    };
    container.addEventListener('scroll', handleScroll);
    return () => container.removeEventListener('scroll', handleScroll);
  }, [selectedConversationId]);

  // WhatsApp-like live sync fallback (2.5s) when a conversation is open & visible
  useEffect(() => {
    if (!selectedConversationId || conversationUnavailable) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      void loadConversations({ silent: true });
      api
        .getChatMessages(selectedConversationId)
        .then((res) => {
          const incoming: ChatMessage[] = res.data.data.messages.slice().reverse();
          setMessages((prev) => {
            const newlyArrived = incoming.filter((m) => !prev.some((existing) => existing.message_id === m.message_id));
            if (newlyArrived.length === 0) return prev;
            const fromOthers = newlyArrived.filter((m) => m.sender_user_id !== currentUserId);
            if (fromOthers.length > 0) {
              if (isNearBottom()) {
                scrollIntentRef.current = 'bottom';
              } else {
                setUnreadWhileScrolledUp((c) => c + fromOthers.length);
              }
            }
            return mergeMessages(prev, incoming);
          });
        })
        .catch(() => {});
    }, 2500);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedConversationId, conversationUnavailable, currentUserId]);

  useEffect(() => {
    if (selectedConversation?.type !== 'team' || !selectedConversation.team_id) return;
    const teamId = selectedConversation.team_id;
    if (teamMemberNames[teamId]) return;
    api
      .getTeamMembers(teamId)
      .then((res) => {
        const map: Record<string, string> = {};
        (res.data.data || []).forEach((member: any) => {
          map[member.user_id] = member.full_name;
        });
        setTeamMemberNames((prev) => ({ ...prev, [teamId]: map }));
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedConversation?.team_id]);

  const getSenderName = (senderUserId: string): string | undefined => {
    if (senderUserId === currentUserId) return 'You';
    if (!selectedConversation?.team_id) return undefined;
    return teamMemberNames[selectedConversation.team_id]?.[senderUserId];
  };

  const handleSelectConversation = (conversationId: string) => {
    setSearchParams(chatMode === 'ai' ? { mode: 'ai', conversation: conversationId } : { conversation: conversationId });
  };

  const handleBackToList = () => {
    setSearchParams(chatMode === 'ai' ? { mode: 'ai' } : {});
  };

  const handleConversationCreated = async (conversationId: string) => {
    await loadConversations();
    setSearchParams(chatMode === 'ai' ? { mode: 'ai', conversation: conversationId } : { conversation: conversationId });
  };

  const handleLoadOlder = async () => {
    if (!selectedConversationId || !nextCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const res = await api.getChatMessages(selectedConversationId, nextCursor);
      const container = messagesContainerRef.current;
      if (container) {
        preserveScrollRef.current = { scrollHeight: container.scrollHeight, scrollTop: container.scrollTop };
        scrollIntentRef.current = 'preserve';
      }
      setMessages((prev) => mergeMessages(prev, res.data.data.messages.slice().reverse()));
      setNextCursor(res.data.data.next_cursor);
    } catch {
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleSend = async (body: string) => {
    if (!selectedConversationId) return;
    const res = await api.sendChatMessage(selectedConversationId, body);
    const newMessage: ChatMessage = res.data.data.message;
    scrollIntentRef.current = 'bottom';
    setMessages((prev) => mergeMessages(prev, [newMessage]));
    void loadConversations({ silent: true });
  };

  useRealtime((event: RealtimeEvent) => {
    if (
      event.type === 'join_request.approved' ||
      event.type === 'team_invite.accepted' ||
      event.type.startsWith('team.')
    ) {
      void loadConversations({ silent: true });
      const teamId = selectedConversation?.team_id;
      if (teamId) {
        api
          .getTeamMembers(teamId)
          .then((res) => {
            const map: Record<string, string> = {};
            (res.data.data || []).forEach((member: any) => {
              map[member.user_id] = member.full_name;
            });
            setTeamMemberNames((prev) => ({ ...prev, [teamId]: map }));
          })
          .catch(() => {});
      }
      return;
    }

    if (event.type !== 'chat.message_created') return;

    if (event.conversationId && event.conversationId === selectedConversationId) {
      void api.markConversationRead(event.conversationId).catch(() => {});
    }

    void loadConversations({ silent: true });

    if (!event.conversationId || event.conversationId !== selectedConversationId) return;

    api
      .getChatMessages(event.conversationId)
      .then((res) => {
        const incoming: ChatMessage[] = res.data.data.messages.slice().reverse();
        const newlyArrived = incoming.filter((m) => !messages.some((existing) => existing.message_id === m.message_id));
        const fromOthers = newlyArrived.filter((m) => m.sender_user_id !== currentUserId);
        if (fromOthers.length > 0) {
          setAnnouncement(fromOthers.length === 1 ? 'New message received' : `${fromOthers.length} new messages received`);
          if (isNearBottom()) {
            scrollIntentRef.current = 'bottom';
          } else {
            setUnreadWhileScrolledUp((prev) => prev + fromOthers.length);
          }
        }
        setMessages((prev) => mergeMessages(prev, incoming));
      })
      .catch(() => {});
  });

  return (
    <div className="flex h-[calc(100vh-4rem)] overflow-hidden bg-white">
      <div aria-live="polite" role="status" className="sr-only">
        {announcement}
      </div>

      {/* LEFT COLUMN: Conversation List */}
      <ConversationList
        conversations={conversations}
        loading={conversationsLoading}
        error={conversationsError}
        onRetry={() => void loadConversations()}
        selectedConversationId={selectedConversationId}
        currentUserId={currentUserId}
        onSelect={handleSelectConversation}
        onConversationCreated={handleConversationCreated}
        mode={chatMode}
        onModeChange={handleModeChange}
        className={`w-full lg:w-80 lg:shrink-0 border-r border-slate-200/80 ${
          selectedConversationId || chatMode === 'ai' ? 'hidden lg:flex' : 'flex'
        }`}
      />

      {/* CENTER & RIGHT COLUMNS */}
      <div className={`flex-1 min-w-0 flex ${selectedConversationId || chatMode === 'ai' ? 'flex' : 'hidden lg:flex'}`}>
        {/* MODE 1: AI ASSISTANT MODE */}
        {chatMode === 'ai' ? (
          <div className="flex-1 min-w-0 flex flex-col">
            <AIAssistantView />
          </div>
        ) : (
          /* MODE 2: TEAM & DIRECT CHAT MODE */
          <div className="flex-1 min-w-0 flex">
            {/* Center Main Chat Panel */}
            <div className="flex-1 min-w-0 flex flex-col">
              {!selectedConversationId && (
                <div className="flex-1 flex flex-col items-center justify-center text-center p-8 bg-slate-50/40">
                  <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mb-3 shadow-xs border border-indigo-100">
                    <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                    </svg>
                  </div>
                  <h3 className="text-base font-extrabold text-slate-900 mb-1">Select a conversation</h3>
                  <p className="text-xs text-slate-500 max-w-xs">Choose a direct or team chat from the sidebar to start messaging.</p>
                </div>
              )}

              {selectedConversationId && conversationUnavailable && (
                <div className="flex-1 flex flex-col items-center justify-center text-center px-4 bg-slate-50/40">
                  <p className="text-sm font-semibold text-slate-700 mb-3">This conversation is unavailable.</p>
                  <button type="button" onClick={handleBackToList} className="btn-secondary text-xs px-3.5 py-2">
                    Back to conversations
                  </button>
                </div>
              )}

              {selectedConversationId && selectedConversation && !conversationUnavailable && (
                <>
                  <ChatHeader
                    conversation={selectedConversation}
                    onBack={handleBackToList}
                    onToggleDetails={() => setShowDetailsPanel((prev) => !prev)}
                    showSearch={showSearch}
                    onToggleSearch={() => {
                      setShowSearch((prev) => {
                        if (prev) setSearchQuery('');
                        return !prev;
                      });
                    }}
                    searchQuery={searchQuery}
                    onSearchChange={setSearchQuery}
                  />
                  <div className="relative flex-1 flex flex-col min-h-0">
                    {searchQuery.trim() &&
                    messages.filter((m) => (m.body || '').toLowerCase().includes(searchQuery.trim().toLowerCase())).length === 0 ? (
                      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500">
                        <p className="text-sm font-semibold text-slate-700">No messages match &ldquo;{searchQuery.trim()}&rdquo;</p>
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          className="mt-2 text-xs font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                        >
                          Clear search
                        </button>
                      </div>
                    ) : (
                      <MessageList
                        ref={messagesContainerRef}
                        conversation={selectedConversation}
                        messages={
                          searchQuery.trim()
                            ? messages.filter((m) => (m.body || '').toLowerCase().includes(searchQuery.trim().toLowerCase()))
                            : messages
                        }
                        currentUserId={currentUserId}
                        loading={messagesLoading}
                        error={messagesError}
                        onRetry={() => {
                          setMessagesError('');
                          setMessagesRetryToken((prev) => prev + 1);
                        }}
                        hasOlder={nextCursor !== null}
                        loadingOlder={loadingOlder}
                        onLoadOlder={() => void handleLoadOlder()}
                        getSenderName={getSenderName}
                      />
                    )}
                    {unreadWhileScrolledUp > 0 && (
                      <button
                        type="button"
                        data-testid="jump-to-latest-btn"
                        onClick={() => {
                          const container = messagesContainerRef.current;
                          if (container) container.scrollTop = container.scrollHeight;
                          setUnreadWhileScrolledUp(0);
                        }}
                        className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 px-3.5 py-1.5 rounded-full bg-indigo-600 text-white text-xs font-semibold shadow-lg hover:bg-indigo-700 transition-colors cursor-pointer flex items-center gap-1.5"
                      >
                        <span aria-hidden="true">↓</span>
                        <span>
                          {unreadWhileScrolledUp} new {unreadWhileScrolledUp === 1 ? 'message' : 'messages'}
                        </span>
                      </button>
                    )}
                  </div>
                  <ChatComposer
                    onSend={handleSend}
                    disabled={messagesLoading}
                    onLoadProjects={() =>
                      Promise.resolve(api.getMyProjects?.() as any).then((res: any) => res?.data?.data ?? [])
                    }
                  />
                </>
              )}
            </div>

            {/* Right Column: Context Panel (Desktop & Responsive Slide-over) */}
            {selectedConversationId && selectedConversation && !conversationUnavailable && showDetailsPanel && (
              <>
                <div
                  className="fixed inset-0 bg-slate-900/20 z-30 xl:hidden"
                  onClick={() => setShowDetailsPanel(false)}
                  aria-hidden="true"
                />
                <ConversationContextPanel
                  conversation={selectedConversation}
                  onClose={() => setShowDetailsPanel(false)}
                  className="w-72 xl:w-80 shrink-0 flex fixed inset-y-0 right-0 z-40 shadow-2xl xl:static xl:z-auto xl:shadow-none"
                />
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
