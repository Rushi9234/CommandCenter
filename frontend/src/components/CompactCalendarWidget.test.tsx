import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import CompactCalendarWidget from './CompactCalendarWidget';

describe('CompactCalendarWidget', () => {
  it('groups tasks by due_date and triggers onSelectTask when clicked', () => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const onSelectTask = vi.fn();

    render(
      <CompactCalendarWidget
        tasks={[
          {
            task_id: 't-due-1',
            project_id: 'p-1',
            title: 'Submit Sprint Deliverable',
            project_name: 'Core UI',
            due_date: todayIso,
            status: 'in_progress',
            priority: 'high',
          },
        ]}
        onSelectTask={onSelectTask}
      />
    );

    const taskEl = screen.getAllByText('Submit Sprint Deliverable')[0];
    expect(taskEl).toBeInTheDocument();
    fireEvent.click(taskEl);
    expect(onSelectTask).toHaveBeenCalledWith(
      expect.objectContaining({ task_id: 't-due-1', project_id: 'p-1' })
    );
  });

  it('plots project deadlines and goal target dates and invokes their handlers', () => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const onSelectProject = vi.fn();
    const onSelectGoal = vi.fn();

    render(
      <CompactCalendarWidget
        tasks={[]}
        projects={[
          {
            project_id: 'p-10',
            project_name: 'Launch Milestone',
            deadline: todayIso,
            status: 'active',
          },
        ]}
        goals={[
          {
            goal_id: 'g-10',
            title: 'Q4 Reliability Goal',
            target_date: todayIso,
            status: 'active',
          },
        ]}
        onSelectProject={onSelectProject}
        onSelectGoal={onSelectGoal}
      />
    );

    fireEvent.click(screen.getAllByText('Launch Milestone')[0]);
    expect(onSelectProject).toHaveBeenCalledWith(
      expect.objectContaining({ project_id: 'p-10' })
    );

    fireEvent.click(screen.getAllByText('Q4 Reliability Goal')[0]);
    expect(onSelectGoal).toHaveBeenCalledWith(
      expect.objectContaining({ goal_id: 'g-10' })
    );
  });

  it('opens the expanded schedule planner with week grid, category filters, and day agenda', () => {
    const todayIso = new Date().toISOString().slice(0, 10);
    render(
      <CompactCalendarWidget
        tasks={[
          {
            task_id: 't-cal-1',
            project_id: 'p-1',
            title: 'Weekly Sprint Sync',
            project_name: 'Core Platform',
            due_date: todayIso,
            status: 'in_progress',
            priority: 'high',
          },
        ]}
        projects={[
          {
            project_id: 'p-cal-1',
            project_name: 'Mobile Release',
            deadline: todayIso,
            status: 'active',
          },
        ]}
      />
    );

    fireEvent.click(screen.getByTestId('expand-calendar-btn'));
    expect(screen.getByTestId('expanded-calendar-modal')).toBeInTheDocument();
    expect(screen.getByTestId('weekly-grid-container')).toBeInTheDocument();
    expect(screen.getByText('Categories')).toBeInTheDocument();
    expect(screen.getByText('Prioritize')).toBeInTheDocument();
    expect(screen.getAllByText('Weekly Sprint Sync').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Mobile Release').length).toBeGreaterThanOrEqual(1);
  });

  it('opens the same weekly grid planner when clicking any date cell and supports switching to Day view', () => {
    const today = new Date();
    const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const dayNumberText = String(today.getDate());

    render(
      <CompactCalendarWidget
        tasks={[
          {
            task_id: 't-date-click',
            project_id: 'p-1',
            title: 'Calendar Date Click Task',
            project_name: 'Mobile Parity',
            due_date: todayIso,
            status: 'in_progress',
            priority: 'high',
          },
        ]}
      />
    );

    const dayButtons = screen.getAllByRole('button').filter((btn) => btn.textContent?.trim().startsWith(dayNumberText));
    expect(dayButtons.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(dayButtons[0]);

    expect(screen.getByTestId('expanded-calendar-modal')).toBeInTheDocument();
    expect(screen.getByTestId('weekly-grid-container')).toBeInTheDocument();
    expect(screen.getAllByText('Calendar Date Click Task').length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole('button', { name: 'Day' }));
    expect(screen.queryByTestId('weekly-grid-container')).not.toBeInTheDocument();
    expect(screen.getAllByText('Calendar Date Click Task').length).toBeGreaterThanOrEqual(1);
  });
});
