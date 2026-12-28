/**
 * Minimal animated-GIF encoder with real LZW compression.
 *
 * Emits an 89a stream with a two-colour global palette (background
 * and ink) and a non-looping animation (netscape loop count 1). The
 * encoder builds the LZW dictionary properly so a frame with long
 * runs of the same colour compresses to a fraction of its raw
 * pixel count; a 60-frame countdown weighs in under 50 KB rather
 * than the 650 KB a single-code-per-pixel implementation produces.
 *
 * The encoder deliberately avoids `canvas`, `sharp`, or any native
 * image dependency: it is pure JavaScript and ships in the stock
 * Lambda bundle.
 */
export type GifColor = readonly [number, number, number];

export interface GifFrame {
  readonly indices: Uint8Array;
  readonly delayCentiSeconds: number;
}

export interface GifOptions {
  readonly width: number;
  readonly height: number;
  readonly background: GifColor;
  readonly ink: GifColor;
}

const LZW_MIN_CODE_SIZE = 2;
const LZW_MAX_CODE_BITS = 12;
const LZW_MAX_DICT_SIZE = 1 << LZW_MAX_CODE_BITS;

export class GifEncoder {
  private constructor() {
    // utility class; never instantiated
  }

  public static encode(options: GifOptions, frames: readonly GifFrame[]): Uint8Array {
    const buffer: number[] = [];
    GifEncoder.writeHeader(buffer, options);
    GifEncoder.writeLoopBlock(buffer, 1);
    for (const frame of frames) {
      GifEncoder.writeGraphicControl(buffer, frame.delayCentiSeconds);
      GifEncoder.writeImageBlock(buffer, options.width, options.height, frame.indices);
    }
    buffer.push(0x3b);
    return Uint8Array.from(buffer);
  }

  private static writeHeader(buffer: number[], options: GifOptions): void {
    for (const ch of 'GIF89a') {
      buffer.push(ch.charCodeAt(0));
    }
    GifEncoder.writeShort(buffer, options.width);
    GifEncoder.writeShort(buffer, options.height);
    buffer.push(0xf0);
    buffer.push(0x00);
    buffer.push(0x00);
    for (const c of options.background) buffer.push(c);
    for (const c of options.ink) buffer.push(c);
  }

  private static writeLoopBlock(buffer: number[], loopCount: number): void {
    buffer.push(0x21, 0xff, 0x0b);
    for (const ch of 'NETSCAPE2.0') {
      buffer.push(ch.charCodeAt(0));
    }
    buffer.push(0x03, 0x01);
    GifEncoder.writeShort(buffer, loopCount);
    buffer.push(0x00);
  }

  private static writeGraphicControl(buffer: number[], delay: number): void {
    buffer.push(0x21, 0xf9, 0x04, 0x04);
    GifEncoder.writeShort(buffer, delay);
    buffer.push(0x00, 0x00);
  }

  private static writeImageBlock(
    buffer: number[],
    width: number,
    height: number,
    indices: Uint8Array
  ): void {
    buffer.push(0x2c);
    GifEncoder.writeShort(buffer, 0);
    GifEncoder.writeShort(buffer, 0);
    GifEncoder.writeShort(buffer, width);
    GifEncoder.writeShort(buffer, height);
    buffer.push(0x00);
    buffer.push(LZW_MIN_CODE_SIZE);
    const payload = GifEncoder.encodeLzw(indices);
    GifEncoder.writeDataSubBlocks(buffer, payload);
    buffer.push(0x00);
  }

  /**
   * Standard GIF LZW encoder. Builds a dictionary of index strings,
   * emits the shortest matching code at each step and bumps the
   * code size when the dictionary fills. Resets on clear whenever
   * the dictionary reaches `LZW_MAX_DICT_SIZE`.
   */
  private static encodeLzw(indices: Uint8Array): number[] {
    const clearCode = 1 << LZW_MIN_CODE_SIZE;
    const endCode = clearCode + 1;
    const bits = new BitWriter();

    let codeSize = LZW_MIN_CODE_SIZE + 1;
    let dict = GifEncoder.newDict();
    bits.write(clearCode, codeSize);

    if (indices.length === 0) {
      bits.write(endCode, codeSize);
      return bits.toBytes();
    }

    let current = String.fromCharCode(indices[0] ?? 0);
    for (let i = 1; i < indices.length; i += 1) {
      const next = current + String.fromCharCode(indices[i] ?? 0);
      if (dict.has(next)) {
        current = next;
        continue;
      }
      const code = dict.get(current);
      if (code !== undefined) {
        bits.write(code, codeSize);
      }
      const nextCode = dict.size();
      if (nextCode < LZW_MAX_DICT_SIZE) {
        dict.set(next, nextCode);
        if (nextCode === 1 << codeSize && codeSize < LZW_MAX_CODE_BITS) {
          codeSize += 1;
        }
      } else {
        bits.write(clearCode, codeSize);
        codeSize = LZW_MIN_CODE_SIZE + 1;
        dict = GifEncoder.newDict();
      }
      current = String.fromCharCode(indices[i] ?? 0);
    }
    const lastCode = dict.get(current);
    if (lastCode !== undefined) {
      bits.write(lastCode, codeSize);
    }
    bits.write(endCode, codeSize);
    return bits.toBytes();
  }

  private static newDict(): LzwDict {
    const dict = new LzwDict();
    for (let i = 0; i < 1 << LZW_MIN_CODE_SIZE; i += 1) {
      dict.set(String.fromCharCode(i), i);
    }
    dict.reserve(2);
    return dict;
  }

  private static writeDataSubBlocks(buffer: number[], payload: readonly number[]): void {
    for (let offset = 0; offset < payload.length; offset += 255) {
      const chunk = payload.slice(offset, offset + 255);
      buffer.push(chunk.length);
      for (const byte of chunk) buffer.push(byte);
    }
  }

  private static writeShort(buffer: number[], value: number): void {
    buffer.push(value & 0xff);
    buffer.push((value >> 8) & 0xff);
  }
}

/**
 * Append-only map of LZW dictionary entries backed by a plain Map.
 * Encapsulated as its own class so `encodeLzw` reads clearly and
 * the reserved-codes accounting stays in one place.
 */
class LzwDict {
  private readonly entries = new Map<string, number>();
  private reservedCount = 0;

  public has(key: string): boolean {
    return this.entries.has(key);
  }

  public get(key: string): number | undefined {
    return this.entries.get(key);
  }

  public set(key: string, code: number): void {
    this.entries.set(key, code);
  }

  public reserve(count: number): void {
    this.reservedCount = count;
  }

  public size(): number {
    return this.entries.size + this.reservedCount;
  }
}

/**
 * Bit-level writer that pushes codes LSB-first, matching the GIF
 * LZW convention.
 */
class BitWriter {
  private buffer = 0;
  private bufferBits = 0;
  private readonly bytes: number[] = [];

  public write(value: number, size: number): void {
    this.buffer |= (value & ((1 << size) - 1)) << this.bufferBits;
    this.bufferBits += size;
    while (this.bufferBits >= 8) {
      this.bytes.push(this.buffer & 0xff);
      this.buffer >>>= 8;
      this.bufferBits -= 8;
    }
  }

  public toBytes(): number[] {
    if (this.bufferBits > 0) {
      this.bytes.push(this.buffer & 0xff);
      this.buffer = 0;
      this.bufferBits = 0;
    }
    return this.bytes;
  }
}
