import { t, tf } from '@/i18n/t';
import { monthLabel } from '@/lib/credit';
import type { EstimateLabel } from '@/lib/payroll';

/** "Kinh doanh" → "Phòng Kinh doanh"; unknown → "phòng của bạn". */
export function departmentLabel(name: string | null | undefined): string {
  return name ? tf('payroll.department', { name }) : t('payroll.lead.ownDepartment');
}

/** "2026-12" → "12/2026". */
export const monthText = monthLabel;

export function estimateText(label: EstimateLabel): string {
  switch (label.kind) {
    case 'none':
      return t('payroll.estimate.none');
    case 'default':
      return tf('payroll.estimate.default', { minutes: label.minutes });
    case 'skill':
      return tf('payroll.estimate.skill', { minutes: label.minutes, skill: label.title });
    case 'skills':
      return tf('payroll.estimate.skills', { count: label.count });
  }
}

/** Card frame shared by the page's sections (_shared.css .card). */
export const card = 'rounded-[calc(var(--radius)+4px)] border bg-card shadow-[var(--shadow-card)]';

const NUMBER = new Intl.NumberFormat('vi-VN');
export const formatCount = (value: number): string => NUMBER.format(value);
