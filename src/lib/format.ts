import type { CopyDictionary } from '../i18n/dictionary';

const SPACE_GROUP = /\B(?=(\d{3})+(?!\d))/g;

export function formatNumberGrouped(value: number): string {
  const rounded = Math.round(value);
  const abs = Math.abs(rounded);
  const grouped = String(abs).replace(SPACE_GROUP, ' ');
  return rounded < 0 ? `-${grouped}` : grouped;
}

export function formatRubles(value: number, options?: { signed?: boolean }): string {
  const rounded = Math.round(value);
  const abs = Math.abs(rounded);
  const grouped = String(abs).replace(SPACE_GROUP, ' ');
  const sign = rounded < 0 ? '-' : options?.signed && rounded > 0 ? '+' : '';
  return `${sign}${grouped} ₽`;
}

export function formatMonthLabel(ym: string, dict: CopyDictionary, currentYear: number): string {
  const [yStr, mStr] = ym.split('-');
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1;
  const monthName = dict.months[monthIdx] ?? ym;
  if (year !== currentYear) {
    return `${monthName} ${year}`;
  }
  return monthName;
}

export function shiftMonth(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split('-');
  const d = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function clampBillingDay(billingDay: number, monthYm: string): number {
  const safeDay = Math.min(31, Math.max(1, Math.floor(billingDay || 1)));
  const match = /^(\d{4})-(\d{2})$/.exec(monthYm);
  if (!match) return safeDay;
  const year = Number(match[1]);
  const monthNum = Number(match[2]);
  if (!Number.isFinite(year) || !Number.isFinite(monthNum) || monthNum < 1 || monthNum > 12) {
    return safeDay;
  }
  const maxDay = new Date(year, monthNum, 0).getDate();
  return Math.min(safeDay, maxDay);
}

export function formatShortDate(
  ymd: string,
  dict: CopyDictionary,
  referenceYear?: number
): string {
  const parts = ymd.split('-');
  if (parts.length !== 3) return ymd;
  const year = Number(parts[0]);
  const day = Number(parts[2]);
  const monthIdx = Number(parts[1]) - 1;
  const shortMonth = dict.monthsShort[monthIdx] ?? parts[1];
  const refYear = referenceYear ?? new Date().getFullYear();
  if (Number.isFinite(year) && year !== refYear) {
    return `${day} ${shortMonth} ${year}`;
  }
  return `${day} ${shortMonth}`;
}

export function formatBillingDayShort(billingDay: number, monthYm: string, dict: CopyDictionary): string {
  const monthIdx = Number(monthYm.split('-')[1]) - 1;
  const shortMonth = dict.monthsShort[monthIdx] ?? '';
  const clamped = clampBillingDay(billingDay, monthYm);
  return `${clamped} ${shortMonth}`;
}

export function getTodayYmd(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function computeQuickExpectedDate(preset: 'tomorrow' | 'friday' | 'weekend'): string {
  const now = new Date();
  const target = new Date(now);
  if (preset === 'tomorrow') {
    target.setDate(now.getDate() + 1);
  } else if (preset === 'friday') {
    const day = now.getDay(); // 0=Sun..5=Fri..6=Sat
    const diff = day <= 5 ? (5 - day === 0 ? 7 : 5 - day) : 6;
    target.setDate(now.getDate() + diff);
  } else {
    const day = now.getDay();
    const diff = day === 0 ? 7 : 7 - day;
    target.setDate(now.getDate() + diff);
  }
  return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;
}
