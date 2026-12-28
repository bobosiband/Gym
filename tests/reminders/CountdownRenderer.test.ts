import { describe, expect, it } from 'vitest';

import { CountdownRenderer } from '../../services/reminders/src/countdown/CountdownRenderer.js';

/**
 * Minimal GIF decoder sufficient for the assertions below. Reads
 * the logical screen descriptor, counts frames by walking image
 * blocks, reads each graphic-control extension's delay field, and
 * decodes the NETSCAPE loop count.
 */
class MiniGif {
  public frameCount = 0;
  public delays: number[] = [];
  public loopCount: number | null = null;
  public width = 0;
  public height = 0;

  public static decode(bytes: Uint8Array): MiniGif {
    const gif = new MiniGif();
    let i = 0;
    gif.width = bytes[6]! | (bytes[7]! << 8);
    gif.height = bytes[8]! | (bytes[9]! << 8);
    const gctSize = 2 << (bytes[10]! & 0x07);
    i = 13 + gctSize * 3;
    let currentDelay: number | null = null;
    while (i < bytes.length) {
      const byte = bytes[i]!;
      if (byte === 0x21) {
        const label = bytes[i + 1]!;
        if (label === 0xf9) {
          currentDelay = bytes[i + 4]! | (bytes[i + 5]! << 8);
          i = MiniGif.skipSubBlocks(bytes, i + 2);
        } else if (label === 0xff) {
          const blockSize = bytes[i + 2]!;
          const appId = String.fromCharCode(...bytes.slice(i + 3, i + 3 + blockSize));
          const subStart = i + 3 + blockSize;
          if (appId === 'NETSCAPE2.0') {
            const loopBlockSize = bytes[subStart]!;
            void loopBlockSize;
            gif.loopCount = bytes[subStart + 2]! | (bytes[subStart + 3]! << 8);
          }
          i = MiniGif.skipSubBlocks(bytes, subStart);
        } else {
          i = MiniGif.skipSubBlocks(bytes, i + 2);
        }
      } else if (byte === 0x2c) {
        gif.frameCount += 1;
        gif.delays.push(currentDelay ?? 0);
        currentDelay = null;
        i += 10;
        i += 1;
        i = MiniGif.skipSubBlocks(bytes, i);
      } else if (byte === 0x3b) {
        break;
      } else {
        i += 1;
      }
    }
    return gif;
  }

  private static skipSubBlocks(bytes: Uint8Array, offset: number): number {
    let i = offset;
    while (i < bytes.length) {
      const size = bytes[i]!;
      i += 1;
      if (size === 0) {
        return i;
      }
      i += size;
    }
    return i;
  }
}

describe('CountdownRenderer.renderLive', () => {
  it('emits exactly 60 frames and does not loop', () => {
    const gif = MiniGif.decode(CountdownRenderer.renderLive(7200));
    expect(gif.frameCount).toBe(60);
    expect(gif.loopCount).toBe(1);
  });

  it('uses a 100 centisecond per-frame delay', () => {
    const gif = MiniGif.decode(CountdownRenderer.renderLive(3600));
    for (const delay of gif.delays) {
      expect(delay).toBe(100);
    }
  });

  it('stays under 150 KB even for a long countdown', () => {
    const bytes = CountdownRenderer.renderLive(7200);
    expect(bytes.byteLength).toBeLessThan(150 * 1024);
  });

  it('handles 59 seconds remaining and clamps at zero', () => {
    const gif59 = MiniGif.decode(CountdownRenderer.renderLive(59));
    expect(gif59.frameCount).toBe(60);
    const gifZero = MiniGif.decode(CountdownRenderer.renderLive(0));
    expect(gifZero.frameCount).toBe(60);
  });

  it('renderEnded returns a single still frame', () => {
    const gif = MiniGif.decode(CountdownRenderer.renderEnded());
    expect(gif.frameCount).toBe(1);
  });
});
