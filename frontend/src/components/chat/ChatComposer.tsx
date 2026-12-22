import { useState } from 'react';

const MAX_LENGTH = 4000;

export default function ChatComposer({
  onSend,
  disabled,
  onLoadProjects,
}: {
  onSend: (body: string) => Promise<void>;
  disabled: boolean;
  onLoadProjects?: () => Promise<Array<{ id: string; title: string }>>;
}) {
  const [value, setValue] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const trimmedLength = value.trim().length;
  const canSend = trimmedLength > 0 && trimmedLength <= MAX_LENGTH && !sending && !disabled;

  const handleSend = async () => {
    const body = value.trim();
    if (!body || body.length > MAX_LENGTH || sending) return;
    setSending(true);
    setError('');
    try {
      await onSend(body);
      setValue('');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to send message');
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const [showLinkWork, setShowLinkWork] = useState(false);
  const [projects, setProjects] = useState<Array<{ id: string; title: string }>>([]);
  const [loadingProjects, setLoadingProjects] = useState(false);

  const handleOpenLinkWork = () => {
    const next = !showLinkWork;
    setShowLinkWork(next);
    if (next && projects.length === 0 && onLoadProjects) {
      setLoadingProjects(true);
      onLoadProjects()
        .then((items) => setProjects(items))
        .catch(() => setProjects([]))
        .finally(() => setLoadingProjects(false));
    }
  };

  const insertSnippet = (snippet: string) => {
    setValue((prev: string) => (prev ? `${prev}${prev.endsWith(' ') ? '' : ' '}${snippet}` : snippet));
  };

  return (
    <div className="border-t border-gray-200/90 bg-white px-4 sm:px-6 py-3.5 shadow-sm relative">
      {showLinkWork && (
        <div
          role="menu"
          aria-label="Link project to message"
          className="absolute bottom-full left-4 sm:left-6 mb-2 w-64 max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl p-1.5 z-30"
        >
          <div className="px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Link Project
          </div>
          {loadingProjects ? (
            <div className="px-2 py-2 text-xs text-slate-500">Loading projects...</div>
          ) : projects.length === 0 ? (
            <div className="px-2 py-2 text-xs text-slate-500">No projects found</div>
          ) : (
            projects.map((project) => (
              <button
                key={project.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  insertSnippet(`[Project: ${project.title}](/projects?projectId=${project.id})`);
                  setShowLinkWork(false);
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 truncate cursor-pointer"
              >
                {project.title}
              </button>
            ))
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-600 mb-2 font-medium">
          {error}
        </p>
      )}
      <div className="flex items-center gap-1.5 mb-2 flex-wrap">
        {onLoadProjects && (
          <button
            type="button"
            onClick={handleOpenLinkWork}
            disabled={disabled}
            aria-label="Link Work"
            className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 transition-colors cursor-pointer disabled:opacity-50"
          >
            + Link Work
          </button>
        )}
        <button
          type="button"
          onClick={() => insertSnippet('**bold**')}
          disabled={disabled}
          aria-label="Insert bold text"
          title="Bold"
          className="px-2 py-1 rounded-lg text-[11px] font-bold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
        >
          B
        </button>
        <button
          type="button"
          onClick={() => insertSnippet('`code`')}
          disabled={disabled}
          aria-label="Insert inline code"
          title="Code"
          className="px-2 py-1 rounded-lg text-[11px] font-mono text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
        >
          {'</>'}
        </button>
        <span className="h-3.5 w-px bg-slate-200 mx-0.5" aria-hidden="true" />
        {['👍', '✅', '🚀', '🎯'].map((emoji) => (
          <button
            key={emoji}
            type="button"
            onClick={() => insertSnippet(emoji)}
            disabled={disabled}
            aria-label={`Insert ${emoji}`}
            className="px-1.5 py-0.5 rounded-lg text-xs hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
          >
            {emoji}
          </button>
        ))}
      </div>
      <div className="flex items-end gap-2.5">
        <div className="flex-1 relative">
          <label htmlFor="chat-composer" className="sr-only">
            Type a message
          </label>
          <textarea
            id="chat-composer"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={disabled || sending}
            placeholder="Type a message... (Press Enter to send, Shift+Enter for newline)"
            rows={2}
            maxLength={MAX_LENGTH + 200}
            className="w-full text-sm rounded-xl border border-gray-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 resize-none px-3.5 py-2.5 outline-hidden transition-all disabled:bg-gray-50 text-gray-900 placeholder:text-gray-400"
          />
          <div className="text-[10px] text-gray-400 mt-1 text-right font-medium">
            {value.length} / {MAX_LENGTH}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleSend()}
          disabled={!canSend}
          aria-label="Send message"
          className="btn-primary p-3 rounded-xl shadow-xs disabled:opacity-40 disabled:cursor-not-allowed flex-shrink-0 transition-transform active:scale-95 mb-4"
        >
          {sending ? (
            <div className="spinner w-4 h-4 text-white"></div>
          ) : (
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" />
            </svg>
          )}
        </button>
      </div>
    </div>
  );
}
