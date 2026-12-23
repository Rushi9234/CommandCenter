import React from 'react';
import ReactApexChart from 'react-apexcharts';

export interface LineChartPoint {
  label: string;
  value: number;
}

export interface LineChartProps {
  data: LineChartPoint[];
  title?: string;
  height?: number;
  color?: string;
  className?: string;
}

export const LineChart: React.FC<LineChartProps> = ({
  data = [],
  title = 'Work Trend',
  height = 200,
  color = '#4E4380', // snoozy moon-deep
  className = '',
}) => {
  if (!data || data.length === 0) {
    return (
      <div className={`flex flex-col items-center justify-center p-6 text-gray-400 bg-slate-50/50 rounded-2xl border border-slate-100 ${className}`}>
        <span className="text-sm font-medium">No activity trend data available</span>
      </div>
    );
  }

  const series = [
    {
      name: title,
      data: data.map((d) => d.value),
    },
  ];

  const categories = data.map((d) => d.label);

  const chartOptions: any = {
    chart: {
      type: 'area',
      height,
      fontFamily: 'Inter, sans-serif',
      toolbar: { show: false },
    },
    colors: [color],
    dataLabels: { enabled: false },
    stroke: {
      curve: 'smooth',
      width: 2.5,
    },
    fill: {
      type: 'gradient',
      gradient: {
        shadeIntensity: 1,
        opacityFrom: 0.35,
        opacityTo: 0.05,
        stops: [0, 95, 100],
      },
    },
    grid: {
      borderColor: '#E2DDF0',
      strokeDashArray: 4,
    },
    xaxis: {
      categories,
      labels: {
        style: { colors: '#61597E', fontSize: '10px', fontWeight: 600 },
      },
      axisBorder: { show: false },
      axisTicks: { show: false },
    },
    yaxis: {
      labels: {
        style: { colors: '#61597E', fontSize: '10px', fontWeight: 600 },
      },
    },
    tooltip: {
      theme: 'dark',
      y: {
        formatter: (val: any) => `${val} items`,
      },
    },
  };

  return (
    <div className={`w-full bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs ${className}`} data-testid="line-chart">
      {title && (
        <div className="flex items-center justify-between mb-2 px-1">
          <h4 className="text-xs font-bold text-gray-700 uppercase tracking-wider">{title}</h4>
          <span className="text-[10px] font-semibold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100">
            Realtime Analytics
          </span>
        </div>
      )}
      <div className="w-full">
        <ReactApexChart options={chartOptions} series={series} type="area" height={height} />
      </div>
    </div>
  );
};

export default LineChart;
