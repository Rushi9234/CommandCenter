import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

interface MobileBottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  testId?: string;
}

/**
 * Snoozy-themed mobile-first slide-up drawer (matches the approved mobile preview BottomSheet
 * while adapting cleanly to tablet/desktop widths if opened above mobile breakpoints).
 */
export function MobileBottomSheet({
  open,
  onClose,
  title,
  subtitle,
  children,
  testId,
}: MobileBottomSheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-[#3B3552]/45 backdrop-blur-[2px] z-50"
            aria-hidden="true"
          />
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 320, damping: 30, mass: 0.85 }}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            data-testid={testId}
            className="fixed inset-x-0 bottom-0 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-lg sm:bottom-4 z-50 bg-[var(--card-bg)] border-t sm:border border-[var(--border-subtle)] rounded-t-[26px] sm:rounded-[24px] shadow-2xl flex flex-col max-h-[88dvh] safe-bottom text-[var(--text-primary)]"
          >
            <div className="flex justify-center pt-2.5 pb-1 shrink-0 sm:hidden">
              <div className="w-10 h-1 rounded-full bg-[var(--border-strong)]" />
            </div>
            <div className="flex items-center justify-between px-5 pt-2 sm:pt-4 pb-3 border-b border-[var(--border-subtle)] shrink-0">
              <div className="min-w-0 pr-3">
                <h3 className="text-[16px] font-bold text-[var(--text-primary)] truncate">{title}</h3>
                {subtitle && (
                  <p className="text-[12px] text-[var(--text-muted)] truncate mt-0.5">{subtitle}</p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close sheet"
                className="w-9 h-9 rounded-full bg-[var(--well-bg)] border border-[var(--well-border)] flex items-center justify-center text-[var(--text-primary)] hover:bg-[var(--frame-hover)] shrink-0 transition-colors cursor-pointer"
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M18 6L6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-4 no-scrollbar">
              {children}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

export interface SegmentedTabItem<T extends string = string> {
  id: T;
  label: string;
  count?: number | string;
}

export function MobileSegmentedTabs<T extends string>({
  tabs,
  active,
  onChange,
  className = '',
}: {
  tabs: SegmentedTabItem<T>[];
  active: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <div className={`cc-segmented ${className}`} role="tablist">
      {tabs.map((tab) => {
        const isActive = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={`cc-segmented-btn ${isActive ? 'cc-segmented-btn-active' : ''}`}
          >
            <span>{tab.label}</span>
            {tab.count !== undefined && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                  isActive
                    ? 'bg-[var(--indigo-soft)] text-[var(--indigo)]'
                    : 'bg-[var(--border-subtle)] text-[var(--text-muted)]'
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
