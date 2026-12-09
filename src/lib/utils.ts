import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(amount: number) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(amount);
}

export function getMarketerDeposit(userId: string) {
  // Deterministic value between 100 and 250 based on userId
  let hash = 0;
  for (let i = 0; i < userId.length; i++) {
    hash = userId.charCodeAt(i) + ((hash << 5) - hash);
  }
  const min = 100;
  const max = 250;
  const range = max - min + 1;
  return min + (Math.abs(hash) % range);
}

export function formatRemainingSuspensionDuration(remainingMs: number): string {
  const safeMs = Math.max(0, remainingMs);

  // Immediately when suspended (23h 59m+), display "24 hours"
  if (safeMs >= 23 * 60 * 60 * 1000 + 59 * 60 * 1000) {
    return '24 hours';
  }

  if (safeMs >= 60 * 60 * 1000) {
    const hours = Math.floor(safeMs / (60 * 60 * 1000));
    const remMinutes = Math.floor((safeMs % (60 * 60 * 1000)) / (60 * 1000));
    if (remMinutes === 0) {
      return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
    }
    return `${hours} ${hours === 1 ? 'hour' : 'hours'} ${remMinutes} ${remMinutes === 1 ? 'minute' : 'minutes'}`;
  }

  if (safeMs >= 60 * 1000) {
    const mins = Math.max(1, Math.floor(safeMs / (60 * 1000)));
    return `${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
  }

  const secs = Math.max(1, Math.ceil(safeMs / 1000));
  return `${secs} ${secs === 1 ? 'second' : 'seconds'}`;
}

export function formatDepositSuspensionMessage(remainingMs: number): string {
  return `You're suspended. Try again after ${formatRemainingSuspensionDuration(remainingMs)}.`;
}

export function formatCountdownClock(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  return [hours, mins, secs].map((v) => String(v).padStart(2, '0')).join(':');
}
