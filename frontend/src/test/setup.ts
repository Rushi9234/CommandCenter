import React from 'react';
import '@testing-library/jest-dom';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';

// Global mock for react-apexcharts so jsdom environments render seamlessly without SVG DOM methods
vi.mock('react-apexcharts', () => ({
  default: (props: any) =>
    React.createElement('div', {
      'data-testid': 'mock-apexchart',
      'data-chart-type': props?.type || 'chart',
    }),
}));
