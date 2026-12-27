import { describe, expect, it } from 'vitest';

import { BudgetEmail } from '../../infra/budget/lib/BudgetEmail.js';

/**
 * The email validator is the only input filter between an env var and
 * the AWS Budgets subscriber list. If it is wrong, alerts go
 * nowhere. These tests pin the exact set of inputs it rejects.
 */
describe('BudgetEmail.resolve', () => {
  it('accepts a normal email', () => {
    expect(BudgetEmail.resolve('owner@example.com')).toBe('owner@example.com');
  });

  it('trims surrounding whitespace', () => {
    expect(BudgetEmail.resolve('  owner@example.com\n')).toBe('owner@example.com');
  });

  it('throws when the value is undefined', () => {
    expect(() => BudgetEmail.resolve(undefined)).toThrow(/BUDGET_ALERT_EMAIL must be set/);
  });

  it('throws when the value is empty after trimming', () => {
    expect(() => BudgetEmail.resolve('   ')).toThrow(/empty/);
  });

  it('throws when the value has no @', () => {
    expect(() => BudgetEmail.resolve('not-an-email')).toThrow(/does not look like/);
  });

  it('throws when the host has no dot', () => {
    expect(() => BudgetEmail.resolve('owner@localhost')).toThrow(/does not look like/);
  });

  it('throws when the local part is empty', () => {
    expect(() => BudgetEmail.resolve('@example.com')).toThrow(/does not look like/);
  });

  it('throws when the host part is empty', () => {
    expect(() => BudgetEmail.resolve('owner@')).toThrow(/does not look like/);
  });

  it('throws when the value contains whitespace', () => {
    expect(() => BudgetEmail.resolve('owner @example.com')).toThrow(/does not look like/);
  });
});
