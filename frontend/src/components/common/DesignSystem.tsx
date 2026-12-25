import React from 'react';

export function Card({
  children,
  variant = 'raised',
  padding = 'md',
  className = '',
}: {
  children: React.ReactNode;
  variant?: 'raised' | 'bordered';
  padding?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const surfaceClass = variant === 'raised' ? 'cc-card-clean' : 'cc-card-bordered';
  const paddingClass = padding === 'sm' ? 'p-4' : padding === 'lg' ? 'p-6 sm:p-8' : 'p-6';
  return <div className={`${surfaceClass} ${paddingClass} ${className}`}>{children}</div>;
}

export function Button({
  children,
  variant = 'primary',
  className = '',
  type = 'button',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost';
}) {
  const variantClass =
    variant === 'secondary' ? 'btn-secondary' : variant === 'ghost' ? 'btn-ghost' : 'btn-primary';
  return (
    <button type={type} className={`${variantClass} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
  badge,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  badge?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
      <div className="min-w-0">
        {badge && <div className="mb-2">{badge}</div>}
        <h1 className="text-[28px] font-semibold tracking-tight text-slate-900 leading-tight">{title}</h1>
        {subtitle && <p className="text-sm font-normal text-slate-500 mt-1">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-3 flex-wrap shrink-0">{actions}</div>}
    </div>
  );
}

export interface SubTabItem<T extends string = string> {
  id: T;
  label: string;
  badge?: number | string;
}

export function SubTabs<T extends string>({
  tabs,
  activeTab,
  onChange,
}: {
  tabs: SubTabItem<T>[];
  activeTab: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="cc-subtabs mb-6" role="tablist">
      {tabs.map((tab) => {
        const isActive = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={`cc-subtab ${isActive ? 'cc-subtab-active' : ''}`}
          >
            <span>{tab.label}</span>
            {tab.badge !== undefined && (
              <span
                className={`text-[11px] font-semibold px-1.5 py-0.5 rounded-full leading-none ${
                  isActive ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-700'
                }`}
              >
                {tab.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function StatCard({
  label,
  value,
  meta,
  icon,
  iconBgClass = 'bg-blue-50 text-blue-600',
  valueClassName = 'text-slate-900',
  onClick,
  testId,
}: {
  label: string;
  value: React.ReactNode;
  meta?: React.ReactNode;
  icon?: React.ReactNode;
  iconBgClass?: string;
  valueClassName?: string;
  onClick?: () => void;
  testId?: string;
}) {
  return (
    <div
      onClick={onClick}
      data-testid={testId}
      className={`cc-card-clean p-6 ${onClick ? 'cursor-pointer transition-transform duration-150 hover:-translate-y-0.5' : ''}`}
    >
      <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
        <span>{label}</span>
        {icon && <span className={`w-8 h-8 rounded-xl grid place-items-center shrink-0 ${iconBgClass}`}>{icon}</span>}
      </div>
      <div className={`text-[28px] font-semibold tracking-tight mt-2 mb-1 ${valueClassName}`}>{value}</div>
      {meta && <div className="text-xs font-normal text-slate-500">{meta}</div>}
    </div>
  );
}

export function KpiCard({
  label,
  value,
  meta,
  icon,
  iconBgClass = 'bg-blue-50 text-blue-600',
  valueClassName = 'text-slate-900',
  cardClassName,
  onClick,
  testId,
}: {
  label: string;
  value: React.ReactNode;
  meta?: React.ReactNode;
  icon?: React.ReactNode;
  iconBgClass?: string;
  valueClassName?: string;
  cardClassName?: string;
  onClick?: () => void;
  testId?: string;
}) {
  const baseClass = cardClassName
    ? `rounded-xl border p-4 ${cardClassName} ${
        onClick ? 'cursor-pointer transition-all duration-150 hover:-translate-y-0.5 hover:shadow-clean-raised' : ''
      }`
    : `cc-kpi-card ${onClick ? 'cc-card-3d cursor-pointer' : ''}`;

  return (
    <div onClick={onClick} data-testid={testId} className={baseClass}>
      <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
        <span>{label}</span>
        {icon && <span className={`w-8 h-8 rounded-xl grid place-items-center shrink-0 ${iconBgClass}`}>{icon}</span>}
      </div>
      <div className={`text-[28px] font-semibold tracking-tight mt-2 mb-1 ${valueClassName}`}>{value}</div>
      {meta && <div className="text-xs font-normal text-slate-600">{meta}</div>}
    </div>
  );
}

export function EmptyStateCard({
  icon,
  imageSrc,
  imageAlt = '',
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  imageSrc?: string;
  imageAlt?: string;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="cc-card-bordered py-8 px-6 text-center space-y-2">
      {imageSrc ? (
        <img src={imageSrc} alt={imageAlt} className="w-28 h-28 mx-auto object-contain mb-2 rounded-xl" />
      ) : (
        icon && <div className="mx-auto w-12 h-12 rounded-xl bg-slate-50 grid place-items-center text-slate-500 mb-2">{icon}</div>
      )}
      <p className="text-sm font-semibold text-slate-800">{title}</p>
      {description && <p className="text-xs font-normal text-slate-500 max-w-sm mx-auto">{description}</p>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}

export const EmptyState = EmptyStateCard;
