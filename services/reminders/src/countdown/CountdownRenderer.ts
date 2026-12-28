import {
  COLON_WIDTH,
  DIGIT_GLYPHS,
  DIGIT_HEIGHT,
  DIGIT_WIDTH,
  GLYPH_SPACING,
} from './DigitGlyphs.js';
import type { DigitGlyph } from './DigitGlyphs.js';
import { GifEncoder, type GifColor, type GifFrame } from './GifEncoder.js';

/**
 * Draws the last-call countdown GIF.
 *
 * Layout: an 8x upscaled 5x7 bitmap font spelling `HH:MM:SS` or
 * `00:00:00` on a flat background. 60 frames at 1 fps step one
 * second each; the final frame holds. The GIF is marked as a
 * one-shot animation (the encoder writes NETSCAPE loop count 1)
 * so it never jumps back up to the original value when mail clients
 * decode it.
 */
export class CountdownRenderer {
  private static readonly WIDTH_PX = 140;
  private static readonly HEIGHT_PX = 56;
  private static readonly PIXEL_SCALE = 6;
  private static readonly BACKGROUND: GifColor = [15, 23, 42];
  private static readonly INK: GifColor = [248, 250, 252];
  private static readonly FRAME_COUNT = 60;
  private static readonly FRAME_DELAY_CS = 100;

  private constructor() {
    // utility class; never instantiated
  }

  public static renderLive(secondsRemaining: number): Uint8Array {
    const start = Math.max(0, Math.floor(secondsRemaining));
    const frames: GifFrame[] = [];
    for (let i = 0; i < CountdownRenderer.FRAME_COUNT; i += 1) {
      const remaining = Math.max(0, start - i);
      frames.push({
        indices: CountdownRenderer.renderFrame(remaining),
        delayCentiSeconds: CountdownRenderer.FRAME_DELAY_CS,
      });
    }
    return GifEncoder.encode(
      {
        width: CountdownRenderer.WIDTH_PX,
        height: CountdownRenderer.HEIGHT_PX,
        background: CountdownRenderer.BACKGROUND,
        ink: CountdownRenderer.INK,
      },
      frames
    );
  }

  public static renderEnded(): Uint8Array {
    const frame = CountdownRenderer.renderFrame(0);
    return GifEncoder.encode(
      {
        width: CountdownRenderer.WIDTH_PX,
        height: CountdownRenderer.HEIGHT_PX,
        background: CountdownRenderer.BACKGROUND,
        ink: CountdownRenderer.INK,
      },
      [{ indices: frame, delayCentiSeconds: 0 }]
    );
  }

  public static get frameCount(): number {
    return CountdownRenderer.FRAME_COUNT;
  }

  public static get widthPx(): number {
    return CountdownRenderer.WIDTH_PX;
  }

  public static get heightPx(): number {
    return CountdownRenderer.HEIGHT_PX;
  }

  private static renderFrame(secondsRemaining: number): Uint8Array {
    const indices = new Uint8Array(CountdownRenderer.WIDTH_PX * CountdownRenderer.HEIGHT_PX);
    const text = CountdownRenderer.formatText(secondsRemaining);
    const glyphWidth = CountdownRenderer.measureText(text) * CountdownRenderer.PIXEL_SCALE;
    const glyphHeight = DIGIT_HEIGHT * CountdownRenderer.PIXEL_SCALE;
    const originX = Math.floor((CountdownRenderer.WIDTH_PX - glyphWidth) / 2);
    const originY = Math.floor((CountdownRenderer.HEIGHT_PX - glyphHeight) / 2);
    let cursor = originX;
    for (const ch of text) {
      const glyph = DIGIT_GLYPHS[ch];
      if (glyph === undefined) {
        continue;
      }
      CountdownRenderer.drawGlyph(indices, glyph, cursor, originY);
      cursor += CountdownRenderer.glyphWidth(ch) * CountdownRenderer.PIXEL_SCALE;
      cursor += GLYPH_SPACING * CountdownRenderer.PIXEL_SCALE;
    }
    return indices;
  }

  private static drawGlyph(
    indices: Uint8Array,
    glyph: DigitGlyph,
    originX: number,
    originY: number
  ): void {
    for (let row = 0; row < glyph.length; row += 1) {
      const rowPixels = glyph[row];
      if (rowPixels === undefined) {
        continue;
      }
      for (let col = 0; col < rowPixels.length; col += 1) {
        if (rowPixels[col] !== 1) {
          continue;
        }
        for (let yp = 0; yp < CountdownRenderer.PIXEL_SCALE; yp += 1) {
          const y = originY + row * CountdownRenderer.PIXEL_SCALE + yp;
          if (y < 0 || y >= CountdownRenderer.HEIGHT_PX) {
            continue;
          }
          const rowOffset = y * CountdownRenderer.WIDTH_PX;
          for (let xp = 0; xp < CountdownRenderer.PIXEL_SCALE; xp += 1) {
            const x = originX + col * CountdownRenderer.PIXEL_SCALE + xp;
            if (x < 0 || x >= CountdownRenderer.WIDTH_PX) {
              continue;
            }
            indices[rowOffset + x] = 1;
          }
        }
      }
    }
  }

  private static formatText(secondsRemaining: number): string {
    const seconds = Math.max(0, Math.floor(secondsRemaining));
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    return `${CountdownRenderer.pad(hours)}:${CountdownRenderer.pad(minutes)}:${CountdownRenderer.pad(secs)}`;
  }

  private static measureText(text: string): number {
    let width = 0;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i] ?? '';
      width += CountdownRenderer.glyphWidth(ch);
      if (i < text.length - 1) {
        width += GLYPH_SPACING;
      }
    }
    return width;
  }

  private static glyphWidth(ch: string): number {
    if (ch === ':') return COLON_WIDTH;
    return DIGIT_WIDTH;
  }

  private static pad(n: number): string {
    return n.toString().padStart(2, '0');
  }
}
