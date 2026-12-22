import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, beforeEach } from 'vitest';
import ContextualQuickGuide, { type QuickGuidePageKey } from './ContextualQuickGuide';

describe('ContextualQuickGuide', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it.each<[QuickGuidePageKey, string]>([
    ['goals', 'Goals Quick Guide'],
    ['projects', 'Projects & Tasks Quick Guide'],
    ['chat', 'Chat Quick Guide'],
    ['sos', 'SOS Hub Quick Guide'],
    ['pulse', 'Work Activity Quick Guide'],
  ])('opens and closes the contextual quick guide for %s', (pageKey, expectedHeading) => {
    render(<ContextualQuickGuide pageKey={pageKey} />);

    const trigger = screen.getByTestId(`quick-guide-btn-${pageKey}`);
    expect(screen.queryByTestId(`quick-guide-panel-${pageKey}`)).not.toBeInTheDocument();

    fireEvent.click(trigger);
    expect(screen.getByTestId(`quick-guide-panel-${pageKey}`)).toBeInTheDocument();
    expect(screen.getByText(expectedHeading)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /got it/i }));
    expect(screen.queryByTestId(`quick-guide-panel-${pageKey}`)).not.toBeInTheDocument();
    expect(localStorage.getItem(`cc_quick_guide_seen_${pageKey}`)).toBe('true');
  });
});
