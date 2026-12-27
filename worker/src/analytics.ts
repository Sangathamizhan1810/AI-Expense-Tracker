/**
 * Rolling 3-Month Spending Audit & Financial Analytics Engine
 * Mirrors utils/analytics_helpers.py + utils/insights_helpers.py
 * evaluating a rolling 3-month audit window [M-2, M-1, M] ending on `month`,
 * compared against the preceding 3-month baseline [M-5, M-4, M-3].
 */

import {
  getBudgetsInMonths,
  getCategories,
  getExpenses,
  monthDateBounds,
  normalizeMonth,
} from './supabase';
import type { BudgetRecord, CategoryRecord, ExpenseRecord, WorkerEnv } from './types';

export const AUDIT_WINDOW_MONTHS = 3;

export const CATEGORY_META: Record<string, { color: string; icon: string }> = {
  Food: { color: '#10b981', icon: '🍔' },
  Travel: { color: '#3b82f6', icon: '✈️' },
  Shopping: { color: '#ec4899', icon: '🛍️' },
  Bills: { color: '#ef4444', icon: '📄' },
  Entertainment: { color: '#8b5cf6', icon: '🎬' },
  Health: { color: '#06b6d4', icon: '💊' },
  Education: { color: '#f59e0b', icon: '📚' },
  Other: { color: '#64748b', icon: '📦' },
};

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function shiftMonthStr(baseMonth: string, deltaMonths: number): string {
  const [yStr, mStr] = baseMonth.split('-');
  const d = new Date(Date.UTC(Number.parseInt(yStr, 10), Number.parseInt(mStr, 10) - 1 + deltaMonths, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function getMonthWindow(endMonth: string, count = AUDIT_WINDOW_MONTHS): string[] {
  const normalized = normalizeMonth(endMonth);
  const result: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    result.push(shiftMonthStr(normalized, -i));
  }
  return result;
}

export function formatMonthShort(monthStr: string, includeYear = true): string {
  const [yStr, mStr] = monthStr.split('-');
  const mIdx = Number.parseInt(mStr, 10) - 1;
  const monName = SHORT_MONTHS[mIdx] || mStr;
  return includeYear ? `${monName} ${yStr}` : monName;
}

export function formatMonthFull(monthStr: string): string {
  const [yStr, mStr] = monthStr.split('-');
  const mIdx = Number.parseInt(mStr, 10) - 1;
  return `${FULL_MONTHS[mIdx] || mStr} ${yStr}`;
}

export function formatWindowLabel(months: string[]): string {
  if (months.length === 0) return '';
  if (months.length === 1) return formatMonthFull(months[0]);
  const first = months[0];
  const last = months[months.length - 1];
  const [y1] = first.split('-');
  const [y2] = last.split('-');
  if (y1 === y2) {
    return `${formatMonthShort(first, false)}–${formatMonthShort(last, false)} ${y2}`;
  }
  return `${formatMonthShort(first, true)}–${formatMonthShort(last, true)}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export interface DashboardInsightItem {
  type?: string;
  priority?: 'high' | 'medium' | 'tip';
  icon: string;
  title: string;
  text: string;
}

export interface FullDashboardPayload {
  audit_window: {
    months: string[];
    label: string;
    months_count: number;
    end_month: string;
  };
  kpis: {
    month: string;
    month_label: string;
    window_months: string[];
    window_label: string;
    total_spent: number;
    expense_count: number;
    total_budget: number;
    active_budgets_count: number;
    budget_remaining: number;
    budget_utilization: number;
    top_category: {
      name: string;
      amount: number;
      percentage: number;
      color: string;
      icon: string;
    } | null;
    is_over_budget: boolean;
  };
  category_distribution: {
    labels: string[];
    amounts: number[];
    percentages: number[];
    colors: string[];
    icons: string[];
    total_spent: number;
    window_months: string[];
    window_label: string;
  };
  spending_trends: {
    months: string[];
    keys: string[];
    amounts: number[];
  };
  budget_vs_actual: {
    categories: string[];
    budget_amounts: number[];
    actual_amounts: number[];
    percentages: number[];
    colors: string[];
    has_data: boolean;
    window_months: string[];
    window_label: string;
  };
  insights: {
    has_enough_data: boolean;
    month: string;
    month_label: string;
    prev_month: string;
    prev_month_label: string;
    window_months: string[];
    window_label: string;
    prev_window_months: string[];
    prev_window_label: string;
    observations: DashboardInsightItem[];
    savings_tips: DashboardInsightItem[];
  };
}

export async function getFullDashboardPayload(
  env: WorkerEnv,
  userId: number,
  month?: string | null,
): Promise<FullDashboardPayload> {
  const endMonth = normalizeMonth(month);

  // Rolling 3-month current audit window [M-2, M-1, M]
  const currWindow = getMonthWindow(endMonth, AUDIT_WINDOW_MONTHS);
  const currWindowLabel = formatWindowLabel(currWindow);

  // Preceding 3-month comparison window [M-5, M-4, M-3]
  const prevEndMonth = shiftMonthStr(endMonth, -AUDIT_WINDOW_MONTHS);
  const prevWindow = getMonthWindow(prevEndMonth, AUDIT_WINDOW_MONTHS);
  const prevWindowLabel = formatWindowLabel(prevWindow);

  // 6-month chronological range covers both [M-5..M]
  const sixMonthKeys = getMonthWindow(endMonth, 6);
  const { startDate } = monthDateBounds(sixMonthKeys[0]);
  const { endDate } = monthDateBounds(endMonth);

  const [categories, expenses6m, currBudgets]: [CategoryRecord[], ExpenseRecord[], BudgetRecord[]] =
    await Promise.all([
      getCategories(env),
      getExpenses(env, userId, { startDate, endDate }),
      getBudgetsInMonths(env, userId, currWindow),
    ]);

  const catNameById = new Map<number, string>();
  for (const c of categories) {
    catNameById.set(c.id, c.name);
  }

  const currSet = new Set(currWindow);
  const prevSet = new Set(prevWindow);

  // Aggregate expenses across 6 months, current 3M window, and previous 3M window
  const monthlyTotals = new Map<string, number>();
  const currCatSpend = new Map<number, number>();
  const prevCatSpend = new Map<number, number>();
  let currTotalSpent = 0;
  let currExpenseCount = 0;
  let prevTotalSpent = 0;

  for (const exp of expenses6m) {
    const mKey = exp.expense_date.slice(0, 7);
    const amt = Number(exp.amount);
    monthlyTotals.set(mKey, (monthlyTotals.get(mKey) ?? 0) + amt);

    if (currSet.has(mKey)) {
      currTotalSpent += amt;
      currExpenseCount += 1;
      currCatSpend.set(exp.category_id, (currCatSpend.get(exp.category_id) ?? 0) + amt);
    } else if (prevSet.has(mKey)) {
      prevTotalSpent += amt;
      prevCatSpend.set(exp.category_id, (prevCatSpend.get(exp.category_id) ?? 0) + amt);
    }
  }

  currTotalSpent = round2(currTotalSpent);
  prevTotalSpent = round2(prevTotalSpent);

  // Aggregate budgets across the 3-month window per category
  const currCatBudget = new Map<number, number>();
  const activeBudgetCats = new Set<number>();
  let totalBudget = 0;

  for (const b of currBudgets) {
    const lim = Number(b.limit_amount);
    totalBudget += lim;
    currCatBudget.set(b.category_id, (currCatBudget.get(b.category_id) ?? 0) + lim);
    if (lim > 0) activeBudgetCats.add(b.category_id);
  }
  totalBudget = round2(totalBudget);

  const budgetRemaining = totalBudget > 0 ? round2(totalBudget - currTotalSpent) : 0;
  const budgetUtilization = totalBudget > 0 ? round1((currTotalSpent / totalBudget) * 100) : 0;
  const isOverBudget = totalBudget > 0 && currTotalSpent > totalBudget;

  // Top Category + Category Distribution (descending by spend)
  const catDistRows = categories
    .map((c) => ({
      id: c.id,
      name: c.name,
      amount: round2(currCatSpend.get(c.id) ?? 0),
    }))
    .filter((r) => r.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  const topRow = catDistRows[0];
  const topCategory =
    topRow && currTotalSpent > 0
      ? {
          name: topRow.name,
          amount: topRow.amount,
          percentage: round1((topRow.amount / currTotalSpent) * 100),
          color: (CATEGORY_META[topRow.name] || CATEGORY_META.Other).color,
          icon: (CATEGORY_META[topRow.name] || CATEGORY_META.Other).icon,
        }
      : null;

  const distLabels = catDistRows.map((r) => r.name);
  const distAmounts = catDistRows.map((r) => r.amount);
  const distColors = catDistRows.map((r) => (CATEGORY_META[r.name] || CATEGORY_META.Other).color);
  const distIcons = catDistRows.map((r) => (CATEGORY_META[r.name] || CATEGORY_META.Other).icon);
  const distPercentages = distAmounts.map((a) =>
    currTotalSpent > 0 ? round1((a / currTotalSpent) * 100) : 0,
  );

  // 6-Month Spending Trend
  const trendLabels = sixMonthKeys.map((k) => {
    const [y, m] = k.split('-');
    const mIdx = Number.parseInt(m, 10) - 1;
    return `${SHORT_MONTHS[mIdx] || m} ${y.slice(2)}`;
  });
  const trendAmounts = sixMonthKeys.map((k) => round2(monthlyTotals.get(k) ?? 0));

  // Budget vs Actual across 3-month window
  const bvaAll = categories.map((c) => {
    const bLimit = round2(currCatBudget.get(c.id) ?? 0);
    const aSpend = round2(currCatSpend.get(c.id) ?? 0);
    const pct = bLimit > 0 ? round1((aSpend / bLimit) * 100) : aSpend > 0 ? 100.0 : 0.0;
    return {
      name: c.name,
      budget: bLimit,
      actual: aSpend,
      pct,
      color: (CATEGORY_META[c.name] || CATEGORY_META.Other).color,
    };
  });
  const bvaActive = bvaAll.filter((r) => r.budget > 0 || r.actual > 0);
  const bvaDisplay = bvaActive.length > 0 ? bvaActive : bvaAll;

  // Insights: 3M vs Prior 3M
  const hasEnoughData = prevTotalSpent > 0;
  const observations: DashboardInsightItem[] = [];
  const savingsTips: DashboardInsightItem[] = [];

  if (!hasEnoughData) {
    if (currTotalSpent > 0) {
      observations.push({
        type: 'summary',
        icon: '🌱',
        title: 'Last 3 Months Baseline',
        text: `You have logged ₹${currTotalSpent.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} across ${currWindowLabel}. Full 3-month-over-3-month comparisons will activate once prior quarter activity exists!`,
      });
    } else {
      observations.push({
        type: 'summary',
        icon: '📊',
        title: 'No Activity Recorded',
        text: `No expenses have been recorded for ${currWindowLabel}. Log expenses to view your Last 3 Months Audit insights.`,
      });
    }
  } else {
    const deltaAmt = round2(currTotalSpent - prevTotalSpent);
    const deltaPct = round1((deltaAmt / prevTotalSpent) * 100);

    if (deltaAmt > 0) {
      observations.push({
        type: 'increase',
        icon: '📈',
        title: '3-Month Spend Increase',
        text: `Last 3 months spending (${currWindowLabel}) is ${deltaPct}% higher than ${prevWindowLabel} (₹${currTotalSpent.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} vs ₹${prevTotalSpent.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}).`,
      });
    } else if (deltaAmt < 0) {
      observations.push({
        type: 'decrease',
        icon: '📉',
        title: '3-Month Spending Reduction',
        text: `Last 3 months spending (${currWindowLabel}) is ${Math.abs(deltaPct)}% lower than ${prevWindowLabel} (₹${currTotalSpent.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} vs ₹${prevTotalSpent.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}). Great job!`,
      });
    } else {
      observations.push({
        type: 'neutral',
        icon: '⚖️',
        title: 'Steady 3-Month Spending',
        text: `Last 3 months spending (${currWindowLabel}) is equal to ${prevWindowLabel} at ₹${currTotalSpent.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`,
      });
    }

    const catDiffs = categories.map((c) => {
      const curr = round2(currCatSpend.get(c.id) ?? 0);
      const prev = round2(prevCatSpend.get(c.id) ?? 0);
      const delta = round2(curr - prev);
      const pct = prev > 0 ? round1((delta / prev) * 100) : null;
      return { name: c.name, curr, prev, delta, pct };
    });

    const increased = catDiffs
      .filter((d) => d.delta > 0 && d.pct !== null)
      .sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0));

    if (increased.length > 0) {
      const topInc = increased[0];
      observations.push({
        type: 'category_increase',
        icon: (CATEGORY_META[topInc.name] || CATEGORY_META.Other).icon,
        title: `${topInc.name} 3-Month Surge`,
        text: `${topInc.name} spending is ${topInc.pct}% higher than the prior 3 months (₹${topInc.curr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} vs ₹${topInc.prev.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}).`,
      });
    } else {
      const newCats = catDiffs.filter((d) => d.curr > 0 && d.prev === 0).sort((a, b) => b.curr - a.curr);
      if (newCats.length > 0) {
        const topNew = newCats[0];
        observations.push({
          type: 'new_category',
          icon: (CATEGORY_META[topNew.name] || CATEGORY_META.Other).icon,
          title: 'New Category Activity',
          text: `New expenses recorded in ${topNew.name} during ${currWindowLabel}: ₹${topNew.curr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`,
        });
      }
    }

    const decreased = catDiffs
      .filter((d) => d.delta < 0 && d.pct !== null)
      .sort((a, b) => (a.pct ?? 0) - (b.pct ?? 0));

    if (decreased.length > 0 && observations.length < 3) {
      const topDec = decreased[0];
      observations.push({
        type: 'category_decrease',
        icon: '🎉',
        title: `${topDec.name} Savings Win`,
        text: `Well done! ${topDec.name} spending dropped by ${Math.abs(topDec.pct ?? 0)}% over the last 3 months (₹${topDec.curr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} vs ₹${topDec.prev.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}).`,
      });
    }
  }

  // Actionable savings tips from 3-month budgets
  for (const row of bvaDisplay) {
    if (row.budget > 0) {
      if (row.actual >= row.budget) {
        const overage = round2(row.actual - row.budget);
        savingsTips.push({
          priority: 'high',
          icon: '🚨',
          title: `${row.name} 3-Month Budget Exceeded`,
          text: `${row.name} has surpassed your 3-month limit by ₹${overage.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (₹${row.actual.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / ₹${row.budget.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}).`,
        });
      } else if (row.actual >= 0.8 * row.budget) {
        savingsTips.push({
          priority: 'medium',
          icon: '⚠️',
          title: `${row.name} Approaching 3-Month Limit`,
          text: `${row.name} spending reached ${row.pct}% of your ₹${row.budget.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} 3-month limit.`,
        });
      }
    }
  }

  if (savingsTips.length < 3) {
    const discretionary = ['Shopping', 'Food', 'Entertainment'];
    const discSpends = discretionary
      .map((name) => {
        const match = catDistRows.find((r) => r.name === name);
        return match ? { name, amount: match.amount } : null;
      })
      .filter((x): x is { name: string; amount: number } => Boolean(x && x.amount > 0))
      .sort((a, b) => b.amount - a.amount);

    if (discSpends.length > 0) {
      const topDisc = discSpends[0];
      if (topDisc.name === 'Food' && currTotalSpent > 0) {
        const pct = round1((topDisc.amount / currTotalSpent) * 100);
        savingsTips.push({
          priority: 'tip',
          icon: '💡',
          title: 'Meal Planning Strategy',
          text: `Food represents ${pct}% of your last 3 months spending (₹${topDisc.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}). Preparing meals at home 2–3 days a week could save ~₹${Math.round(topDisc.amount * 0.25).toLocaleString('en-IN')}.`,
        });
      } else if (topDisc.name === 'Shopping') {
        savingsTips.push({
          priority: 'tip',
          icon: '💡',
          title: '48-Hour Impulse Rule',
          text: `Shopping spending over the last 3 months is ₹${topDisc.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}. Try waiting 48 hours before non-essential purchases.`,
        });
      } else if (topDisc.name === 'Entertainment') {
        savingsTips.push({
          priority: 'tip',
          icon: '💡',
          title: 'Subscription Audit',
          text: `Entertainment spending over the last 3 months is ₹${topDisc.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}. Review unused recurring subscriptions.`,
        });
      }
    }
  }

  if (savingsTips.length === 0) {
    savingsTips.push(
      currTotalSpent > 0
        ? {
            priority: 'tip',
            icon: '🎯',
            title: 'Set Monthly Budgets',
            text: 'Configure monthly category spending limits under the Budgets tab to receive proactive overspending alerts across your 3-month audit.',
          }
        : {
            priority: 'tip',
            icon: '🪄',
            title: 'Quick Expense Entry',
            text: "Use AI Entry on the Expenses page to quickly log transactions like 'Swiggy 350'.",
          },
    );
  }

  return {
    audit_window: {
      months: currWindow,
      label: currWindowLabel,
      months_count: AUDIT_WINDOW_MONTHS,
      end_month: endMonth,
    },
    kpis: {
      month: endMonth,
      month_label: currWindowLabel,
      window_months: currWindow,
      window_label: currWindowLabel,
      total_spent: currTotalSpent,
      expense_count: currExpenseCount,
      total_budget: totalBudget,
      active_budgets_count: activeBudgetCats.size,
      budget_remaining: budgetRemaining,
      budget_utilization: budgetUtilization,
      top_category: topCategory,
      is_over_budget: isOverBudget,
    },
    category_distribution: {
      labels: distLabels,
      amounts: distAmounts,
      percentages: distPercentages,
      colors: distColors,
      icons: distIcons,
      total_spent: currTotalSpent,
      window_months: currWindow,
      window_label: currWindowLabel,
    },
    spending_trends: {
      months: trendLabels,
      keys: sixMonthKeys,
      amounts: trendAmounts,
    },
    budget_vs_actual: {
      categories: bvaDisplay.map((r) => r.name),
      budget_amounts: bvaDisplay.map((r) => r.budget),
      actual_amounts: bvaDisplay.map((r) => r.actual),
      percentages: bvaDisplay.map((r) => r.pct),
      colors: bvaDisplay.map((r) => r.color),
      has_data: bvaDisplay.some((r) => r.budget > 0 || r.actual > 0),
      window_months: currWindow,
      window_label: currWindowLabel,
    },
    insights: {
      has_enough_data: hasEnoughData,
      month: endMonth,
      month_label: currWindowLabel,
      prev_month: prevEndMonth,
      prev_month_label: prevWindowLabel,
      window_months: currWindow,
      window_label: currWindowLabel,
      prev_window_months: prevWindow,
      prev_window_label: prevWindowLabel,
      observations: observations.slice(0, 3),
      savings_tips: savingsTips.slice(0, 3),
    },
  };
}
