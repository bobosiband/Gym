/**
 * Shared design tokens used by every reminder email.
 *
 * These are the values the rest of the email code reads from so the
 * three slot templates and the countdown GIF stay visually in sync.
 * The owner's full app redesign is still pending; keeping tokens in
 * one place means that redesign is a one-file change.
 *
 * Colours are chosen for both light and dark email clients:
 *
 *  - Primary ink is near-black on light backgrounds; most clients
 *    invert both for dark mode automatically.
 *  - Accent is a muted blue that stays legible without jumping out
 *    like a marketing CTA.
 *  - "Soft" is a calm neutral used for secondary text and borders.
 *
 * Measurements intentionally stop at a 600px body width (mobile
 * clients render anything wider zoomed out) and avoid custom web
 * fonts.
 */
export const EmailStyle = {
  color: {
    ink: '#0f172a',
    inkMuted: '#475569',
    accent: '#2563eb',
    accentInk: '#ffffff',
    soft: '#e2e8f0',
    background: '#f8fafc',
    card: '#ffffff',
    warn: '#b91c1c',
  },
  font: {
    stack: "Arial, Helvetica, 'Segoe UI', Roboto, sans-serif",
    sizeBase: '16px',
    sizeSmall: '13px',
    sizeLarge: '20px',
    sizeHuge: '64px',
    weightBold: '700',
    weightBody: '400',
  },
  space: {
    xxs: '4px',
    xs: '8px',
    sm: '12px',
    md: '20px',
    lg: '28px',
    xl: '40px',
  },
  radius: {
    panel: '10px',
    button: '999px',
  },
  layout: {
    widthPx: 600,
    paddingPx: 24,
  },
} as const;

export type EmailStyleKey = keyof typeof EmailStyle;
