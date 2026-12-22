"use client";

import React from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Title,
  Tooltip,
  Legend,
} from 'chart.js';
import { Line, Bar } from 'react-chartjs-2';
import EmptyState from './EmptyState';
import { useT } from '@/lib/i18n';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Title,
  Tooltip,
  Legend,
);

type ChartCardProps = {
  title: string;
  variant: 'line' | 'bar';
  data: {
    labels: string[];
    datasets: Array<{ label: string; data: number[] }>;
  };
  isLoading?: boolean;
  emptyHelper?: string;
};

export default function ChartCard({
  title,
  variant,
  data,
  isLoading,
  emptyHelper,
}: ChartCardProps) {
  const t = useT();
  const hasData = data.datasets.length > 0 && data.datasets.some((d) => d.data.length > 0);

  return (
    <div className="rounded-[24px] bg-white p-6 shadow-[0_12px_32px_rgba(0,0,0,0.08)]">
      <h3 className="mb-4 text-sm font-bold uppercase tracking-[0.2em] text-[rgba(3,72,82,0.6)]">
        {title}
      </h3>
      {isLoading ? (
        <div data-testid="chart-skeleton" className="h-64 sm:h-72 w-full animate-pulse rounded bg-slate-100" />
      ) : !hasData ? (
        <EmptyState helperText={emptyHelper ?? t('No data yet')} />
      ) : (
        <div className="relative h-64 sm:h-72 w-full">
          {variant === 'line' ? (
            <Line 
              data={data} 
              options={{ 
                responsive: true, 
                maintainAspectRatio: false,
                scales: {
                  x: {
                    ticks: {
                      callback: function(value) {
                        const label = this.getLabelForValue(value as number);
                        if (typeof label === 'string' && label.length > 12) {
                          return label.substring(0, 10) + '...';
                        }
                        return label;
                      }
                    }
                  }
                },
                plugins: {
                  tooltip: {
                    callbacks: {
                      title: (context) => context[0].label
                    }
                  }
                }
              }} 
            />
          ) : (
            <Bar 
              data={data} 
              options={{ 
                responsive: true, 
                maintainAspectRatio: false,
                scales: {
                  x: {
                    ticks: {
                      callback: function(value) {
                        const label = this.getLabelForValue(value as number);
                        if (typeof label === 'string' && label.length > 12) {
                          return label.substring(0, 10) + '...';
                        }
                        return label;
                      }
                    }
                  }
                },
                plugins: {
                  tooltip: {
                    callbacks: {
                      title: (context) => context[0].label
                    }
                  }
                }
              }} 
            />
          )}
        </div>
      )}
    </div>
  );
}
