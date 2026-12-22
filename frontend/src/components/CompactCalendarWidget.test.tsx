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
});
