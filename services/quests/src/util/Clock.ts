export interface Clock {
  nowIso(): string;
  nowSeconds(): number;
}

export class SystemClock implements Clock {
  public nowIso(): string {
    return new Date().toISOString().replace(/\.\d+Z$/, '');
  }

  public nowSeconds(): number {
    return Math.floor(Date.now() / 1000);
  }
}
