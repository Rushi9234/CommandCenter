import { useState } from 'react';
import ReactApexChart from 'react-apexcharts';

// ============================================================================
// 1. INTERACTIVE PROGRESS RING CHART
// ============================================================================
interface ProgressRingProps {
  percent: number;
  completed?: number;
  total?: number;
  size?: number;
  stroke?: number;
  label?: string;
  color?: string;
}

export function InteractiveProgressRing({
  percent,
  completed,
  total,
  size = 120,
  stroke = 12,
  label = 'Progress',
  color = '#4F46E5',
}: ProgressRingProps) {
  const [isHovered, setIsHovered] = useState(false);
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (Math.min(100, Math.max(0, percent)) / 100) * circumference;

  return (
    <div
      className="relative flex flex-col items-center justify-center cursor-pointer group"
      style={{ width: size, height: size }}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      tabIndex={0}
      role="img"
      aria-label={`${label}: ${percent}%`}
    >
      <svg width={size} height={size} className="transform -rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke="#E5E7EB"
          strokeWidth={stroke}
          fill="transparent"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={color}
          strokeWidth={stroke + (isHovered ? 2 : 0)}
          fill="transparent"
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          strokeLinecap="round"
          className="transition-all duration-500 ease-out"
        />
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
        <span className="text-2xl font-bold text-gray-900">{percent}%</span>
        {label && <span className="text-[10px] uppercase font-semibold text-gray-400 tracking-wider">{label}</span>}
      </div>

      {isHovered && (
        <div className="absolute -top-12 left-1/2 -translate-x-1/2 z-30 bg-gray-900 text-white text-xs rounded-lg px-3 py-1.5 shadow-xl whitespace-nowrap pointer-events-none transition-all duration-150 border border-gray-700">
          <div className="font-bold">{label}: {percent}%</div>
          {completed !== undefined && total !== undefined && (
            <div className="text-[11px] text-gray-300">
              {completed} of {total} completed
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 2. INTERACTIVE TASK DONUT CHART (APEXCHARTS - ZERO CUT-OFF GUARANTEE)
// ============================================================================
interface TaskDonutProps {
  completed: number;
  inProgress: number;
  pendingReview: number;
  todo: number;
}

export function InteractiveTaskDonut({ completed, inProgress, pendingReview, todo }: TaskDonutProps) {
  const [hoveredCategory, setHoveredCategory] = useState<string | null>(null);
  const total = completed + inProgress + pendingReview + todo;

  if (total === 0) {
    return (
      <div className="text-center py-8 text-gray-400 text-sm">
        No tasks assigned to display status distribution.
      </div>
    );
  }

  const completedPct = Math.round((completed / total) * 100);
  const inProgPct = Math.round((inProgress / total) * 100);
  const reviewPct = Math.round((pendingReview / total) * 100);
  const todoPct = Math.max(0, 100 - completedPct - inProgPct - reviewPct);

  const categories = [
    { key: 'Completed', count: completed, pct: completedPct, color: '#10B981', bgClass: 'bg-emerald-50', textClass: 'text-emerald-900', dotClass: 'bg-emerald-500' },
    { key: 'In Progress', count: inProgress, pct: inProgPct, color: '#3B82F6', bgClass: 'bg-blue-50', textClass: 'text-blue-900', dotClass: 'bg-blue-500' },
    { key: 'Pending Review', count: pendingReview, pct: reviewPct, color: '#8B5CF6', bgClass: 'bg-purple-50', textClass: 'text-purple-900', dotClass: 'bg-purple-500' },
    { key: 'To Do', count: todo, pct: todoPct, color: '#9CA3AF', bgClass: 'bg-gray-100', textClass: 'text-gray-700', dotClass: 'bg-gray-400' },
  ];

  const series = [completed, inProgress, pendingReview, todo];
  const chartOptions: any = {
    chart: {
      type: 'donut',
      fontFamily: 'Inter, sans-serif',
      parentHeightOffset: 0,
      animations: {
        enabled: true,
        easing: 'easeinout',
        speed: 600,
      },
    },
    labels: ['Completed', 'In Progress', 'Pending Review', 'To Do'],
    colors: ['#10B981', '#3B82F6', '#8B5CF6', '#9CA3AF'],
    stroke: {
      width: 2,
      colors: ['#FFFFFF'],
    },
    dataLabels: {
      enabled: true,
      formatter: function (val: any, opts: any) {
        return (opts?.w?.config?.series?.[opts.seriesIndex] || 0) + ' (' + Math.round(Number(val)) + '%)';
      },
      dropShadow: { enabled: false },
      style: {
        fontSize: '11px',
        fontWeight: 700,
      },
      minAngleToShowLabel: 12,
    },
    plotOptions: {
      pie: {
        customScale: 0.82, // PREVENTS TOUCHING EDGES / CUT-OFF
        donut: {
          size: '66%',
          labels: {
            show: true,
            name: {
              show: true,
              fontSize: '12px',
              fontWeight: 600,
              color: '#64748B',
              offsetY: -4,
            },
            value: {
              show: true,
              fontSize: '24px',
              fontWeight: 900,
              color: '#0F172A',
              offsetY: 4,
            },
            total: {
              show: true,
              showAlways: true,
              label: 'ACTIVE TASKS',
              fontSize: '10px',
              fontWeight: 700,
              color: '#64748B',
              formatter: () => String(total),
            },
          },
        },
      },
    },
    legend: { show: false },
    tooltip: {
      theme: 'dark',
      y: {
        formatter: (val: any) => `${val} Tasks`,
      },
    },
  };

  return (
    <div className="flex flex-col sm:flex-row items-center gap-6 p-4">
      <div className="relative w-56 h-56 flex items-center justify-center p-2">
        <ReactApexChart options={chartOptions} series={series} type="donut" height={220} width={220} />
      </div>

      <div className="space-y-2 flex-1 w-full text-xs">
        {categories.map((cat) => (
          <div
            key={cat.key}
            onMouseEnter={() => setHoveredCategory(cat.key)}
            onMouseLeave={() => setHoveredCategory(null)}
            className={`flex items-center justify-between p-2 rounded-lg cursor-pointer transition-all ${cat.bgClass} ${
              hoveredCategory === cat.key ? 'ring-2 ring-indigo-500 scale-[1.02]' : ''
            }`}
          >
            <div className={`flex items-center gap-2 font-semibold ${cat.textClass}`}>
              <span className={`w-3 h-3 rounded-full ${cat.dotClass} inline-block`}></span>
              {cat.key}
            </div>
            <span className={`font-bold ${cat.textClass}`}>
              {cat.count} ({cat.pct}%)
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// 3. INTERACTIVE 7-DAY WORK TREND CHART (APEXCHARTS SMOOTH SPLINE)
// ============================================================================
interface WorkTrendProps {
  trend: Array<{ date: string; completions: number; updates: number }>;
}

export function InteractiveWorkTrendChart({ trend }: WorkTrendProps) {
  if (!trend || trend.length === 0) {
    return (
      <div className="text-center py-8 text-gray-400 text-sm">
        No recent work activity recorded.
      </div>
    );
  }

  const series = [
    {
      name: 'Completions',
      data: trend.map((t) => t.completions),
    },
    {
      name: 'Updates',
      data: trend.map((t) => t.updates),
    },
  ];

  const categories = trend.map((t) => {
    return new Date(t.date + 'T00:00:00').toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
  });

  const chartOptions: any = {
    chart: {
      type: 'area',
      height: 250,
      fontFamily: 'Inter, sans-serif',
      toolbar: { show: false },
    },
    colors: ['#10B981', '#3B82F6'],
    dataLabels: { enabled: false },
    stroke: {
      curve: 'smooth',
      width: [3, 2.5],
    },
    fill: {
      type: 'gradient',
      gradient: {
        shadeIntensity: 1,
        opacityFrom: 0.45,
        opacityTo: 0.05,
        stops: [0, 95, 100],
      },
    },
    grid: {
      borderColor: '#F1F5F9',
      strokeDashArray: 4,
    },
    xaxis: {
      categories,
      labels: {
        style: { colors: '#64748B', fontSize: '11px', fontWeight: 600 },
      },
      axisBorder: { show: false },
      axisTicks: { show: false },
    },
    yaxis: {
      labels: {
        style: { colors: '#64748B', fontSize: '11px', fontWeight: 600 },
      },
    },
    legend: {
      position: 'top',
      horizontalAlign: 'right',
      fontSize: '11px',
      fontWeight: 600,
    },
    tooltip: {
      theme: 'dark',
      y: {
        formatter: (val: any) => `${val} events`,
      },
    },
  };

  return (
    <div className="w-full pt-2">
      <ReactApexChart options={chartOptions} series={series} type="area" height={250} />
    </div>
  );
}
