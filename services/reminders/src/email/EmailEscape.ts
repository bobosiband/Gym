/**
 * Minimal HTML-escape helper for interpolating string data into the
 * email templates. Covers the five characters that matter inside an
 * HTML body; email HTML has no scripts or attributes we would need
 * attribute-context escaping for.
 */
export class EmailEscape {
  private constructor() {
    // utility class; never instantiated
  }

  public static html(input: string): string {
    return input
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Escape a value for a URL path or query. Delegates to
   * encodeURIComponent and is wrapped here purely so call sites
   * read with intent.
   */
  public static url(input: string): string {
    return encodeURIComponent(input);
  }
}
