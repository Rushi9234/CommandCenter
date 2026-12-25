import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatusBadge } from './StatusBadge';

describe('StatusBadge', () => {
  it('renders all Report Intelligence statuses with distinct status styles', () => {
    const reportStatuses = [
      'draft',
      'queued',
      'generating',
      'ready',
      'failed',
      'submitted',
      'changes_requested',
      'approved',
      'rejected',
    ];

    for (const status of reportStatuses) {
      const { unmount } = render(<StatusBadge status={status} />);
      const badge = screen.getByText(status);
      expect(badge).toBeInTheDocument();
      // Ensure every Report Intelligence status has an explicit mapped style, not the gray fallback
      expect(badge.className).not.toContain('bg-gray-100');
      unmount();
    }
  });

  it('preserves existing task and priority status mappings', () => {
    const { rerender } = render(<StatusBadge status="todo" />);
    expect(screen.getByText('todo').className).toContain('bg-slate-100');

    rerender(<StatusBadge status="urgent" />);
    expect(screen.getByText('urgent').className).toContain('bg-red-100');
  });
});
