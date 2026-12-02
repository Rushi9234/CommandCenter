import React from 'react';
import ReactApexChart from 'react-apexcharts';

export interface DonutSegment {
  label: string;
  value: number;
  color: string;
}

export interface DonutChartProps {
  segments: DonutSegment[];
  totalLabel?: string;
  size?: number;
  title?: string;
  className?: string;
}

export const DonutChart: React.FC<DonutChartProps> = ({
  segments = [],
  totalLabel = 'Total Tasks',
  size = 200,
  title = 'Task Status Distribution',
  className = '',
}) => {
  const total = segments.reduce((sum, s) => sum + s.value, 0);

  if (total === 0) {
    return (
      <div className={`flex flex-col items-center justify-center p-6 text-gray-400 bg-slate-50/50 rounded-2xl border border-slate-100 ${className}`}>
        <span className="text-sm font-medium">No tasks recorded yet</span>
      </div>
    );
  }

  const series = segments.map((s) => s.value);
  const labels = segments.map((s) => s.label);
  const colors = segments.map((s) => s.color);

  const chartOptions: any = {
    chart: {
      type: 'donut',
      fontFamily: 'Inter, sans-serif',
      parentHeightOffset: 0,
      animations: {
        enabled: true,
        easing: 'easeinout',
        speed: 500,
      },
    },
    labels,
    colors,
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
        customScale: 0.82, // PREVENTS LABELS FROM TOUCHING EDGES / BEING CUT OFF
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
              fontSize: '22px',
              fontWeight: 900,
              color: '#0F172A',
              offsetY: 4,
            },
            total: {
              show: true,
              showAlways: true,
              label: totalLabel.toUpperCase(),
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
        formatter: (val: any) => `${val} Items`,
      },
    },
  };

  return (
    <div className={`bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-col items-center ${className}`} data-testid="donut-chart">
      {title && (
        <div className="w-full flex items-center justify-between mb-2">
          <h4 className="text-xs font-bold text-gray-700 uppercase tracking-wider">{title}</h4>
          <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
            {total} Items
          </span>
        </div>
      )}

      <div className="relative flex items-center justify-center my-1" style={{ width: size, height: size }}>
        <ReactApexChart options={chartOptions} series={series} type="donut" height={size} width={size} />
      </div>

      {/* Segment Legend */}
      <div className="w-full grid grid-cols-2 gap-2 mt-2 pt-3 border-t border-slate-100">
        {segments.map((seg, i) => (
          <div key={i} className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: seg.color }} />
              <span className="text-slate-600 truncate font-medium">{seg.label}</span>
            </div>
            <span className="font-bold text-slate-900 ml-1">{seg.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

export default DonutChart;
