/**
 * Validator for the `BUDGET_ALERT_EMAIL` config value.
 *
 * `BUDGET_ALERT_EMAIL` is the recipient of every AWS Budgets
 * notification in this stack. The value is read from an environment
 * variable and must never be committed. Validation runs at CDK synth
 * time so a missing or misformed address fails before the stack
 * reaches CloudFormation.
 */
export class BudgetEmail {
  /**
   * Validate and normalise a raw `BUDGET_ALERT_EMAIL` value.
   *
   * @param raw The raw value, typically `process.env['BUDGET_ALERT_EMAIL']`.
   * @returns The normalised value (trimmed) ready to pass to AWS Budgets.
   * @throws {Error} When the value is missing, empty, or not in `local@host.tld`
   *   shape. The message is actionable and names both the offending
   *   value and where to fix it.
   */
  public static resolve(raw: string | undefined): string {
    if (raw === undefined) {
      throw new Error(
        'BUDGET_ALERT_EMAIL must be set to the address that receives AWS Budgets ' +
          'notifications. Export it in your shell or set it before running cdk ' +
          'deploy. The value is never committed to the repo.'
      );
    }
    const value = raw.trim();
    if (value.length === 0) {
      throw new Error('BUDGET_ALERT_EMAIL is empty. Set it before running cdk deploy.');
    }
    if (!BudgetEmail.isLikelyEmail(value)) {
      throw new Error(
        `BUDGET_ALERT_EMAIL does not look like an email address: '${value}'. ` +
          'Expected `local@host.tld` shape.'
      );
    }
    return value;
  }

  /**
   * Shape check for an email address. Accepts the common
   * `local@host.tld` form (any number of dot-separated labels in the
   * local part, at least one dot in the host part, and no whitespace).
   * Intentionally lenient; the goal is to reject typos like `me` or
   * `me@host` with no TLD, not to fully conform to RFC 5322.
   */
  private static isLikelyEmail(value: string): boolean {
    if (/\s/.test(value)) {
      return false;
    }
    const at = value.indexOf('@');
    if (at <= 0 || at === value.length - 1) {
      return false;
    }
    const host = value.slice(at + 1);
    if (!host.includes('.')) {
      return false;
    }
    if (host.startsWith('.') || host.endsWith('.')) {
      return false;
    }
    return true;
  }
}
