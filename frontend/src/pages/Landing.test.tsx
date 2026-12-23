import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Landing from './Landing';
import { useAuth } from '../hooks/useAuth';

vi.mock('../hooks/useAuth', () => ({
  useAuth: vi.fn(),
}));

describe('Landing Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (window as any).IntersectionObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    window.scrollTo = vi.fn();
  });

  it('renders unauthenticated hero and routes CTAs to /login and /register', () => {
    vi.mocked(useAuth).mockReturnValue({ isAuthenticated: false } as any);

    render(
      <MemoryRouter>
        <Landing />
      </MemoryRouter>
    );

    expect(screen.getByText('Proof-first execution.')).toBeInTheDocument();
    const signInLinks = screen.getAllByRole('link', { name: /Sign In/i });
    expect(signInLinks.some((el) => el.getAttribute('href') === '/login')).toBe(true);

    const registerLinks = screen.getAllByRole('link', { name: /Start free workspace|Get Started/i });
    expect(registerLinks.some((el) => el.getAttribute('href') === '/register')).toBe(true);
  });

  it('shows Open Workspace CTA pointing to /pulse when authenticated', () => {
    vi.mocked(useAuth).mockReturnValue({ isAuthenticated: true } as any);

    render(
      <MemoryRouter>
        <Landing />
      </MemoryRouter>
    );

    const workspaceLinks = screen.getAllByRole('link', { name: /Open Workspace/i });
    expect(workspaceLinks.length).toBeGreaterThan(0);
    expect(workspaceLinks.every((el) => el.getAttribute('href') === '/pulse')).toBe(true);
  });

  it('switches interactive tour tabs, AI Copilot prompts, and opens legal dialog', async () => {
    vi.mocked(useAuth).mockReturnValue({ isAuthenticated: false } as any);

    render(
      <MemoryRouter>
        <Landing />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Team Hub' }));
    expect(await screen.findByText('Every squad.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Summarize team velocity' }));
    expect(await screen.findByText(/Daily Pulse hit 92% completion/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cookie Policy' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Session & Cookie Policy');
  });
});
