import { describe, expect, it } from 'vitest';

import { DebugSessionRecorder } from '../../apps/web/src/counters/DebugSessionRecorder.js';

function makeLandmarks(y: number): Array<{
  x: number;
  y: number;
  z: number;
  visibility: number;
}> {
  return Array.from({ length: 33 }, (_, i) => ({
    x: 0.5,
    y,
    z: 0,
    visibility: i === 11 || i === 12 ? 0.9 : 0,
  }));
}

describe('DebugSessionRecorder', () => {
  it('records frames with full landmark payloads', () => {
    const recorder = new DebugSessionRecorder();
    recorder.recordFrame(100, makeLandmarks(0.4), null);
    recorder.recordFrame(133, makeLandmarks(0.45), null);
    expect(recorder.size()).toBe(2);
    const snap = recorder.snapshot();
    expect(snap.frames).toHaveLength(2);
    expect(snap.frames[0]!.timestampMs).toBe(100);
    expect(snap.frames[0]!.posePresent).toBe(true);
    expect(snap.frames[0]!.landmarks).not.toBeNull();
    expect(snap.frames[0]!.landmarks).toHaveLength(33);
  });

  it('records pose-lost frames with null landmarks and posePresent false', () => {
    const recorder = new DebugSessionRecorder();
    recorder.recordPoseLost(166, null);
    const snap = recorder.snapshot();
    expect(snap.frames).toHaveLength(1);
    expect(snap.frames[0]!.posePresent).toBe(false);
    expect(snap.frames[0]!.landmarks).toBeNull();
  });

  it('caps the buffer at maxFrames (oldest frame dropped first)', () => {
    const recorder = new DebugSessionRecorder(3);
    recorder.recordFrame(10, makeLandmarks(0.1), null);
    recorder.recordFrame(20, makeLandmarks(0.2), null);
    recorder.recordFrame(30, makeLandmarks(0.3), null);
    recorder.recordFrame(40, makeLandmarks(0.4), null);
    expect(recorder.size()).toBe(3);
    const timestamps = recorder.snapshot().frames.map((f) => f.timestampMs);
    expect(timestamps).toEqual([20, 30, 40]);
  });

  it('clear resets the buffer and the source info', () => {
    const recorder = new DebugSessionRecorder();
    recorder.recordFrame(1, makeLandmarks(0.1), null);
    recorder.clear();
    expect(recorder.size()).toBe(0);
    expect(recorder.snapshot().frames).toHaveLength(0);
    expect(recorder.snapshot().videoWidth).toBeNull();
    expect(recorder.snapshot().videoHeight).toBeNull();
  });

  it('captureSourceInfo records resolution and model', () => {
    const recorder = new DebugSessionRecorder();
    // Fake video element surface: only the fields the recorder touches.
    const videoLike = {
      videoWidth: 640,
      videoHeight: 480,
      clientWidth: 0,
      clientHeight: 0,
    } as HTMLVideoElement;
    recorder.captureSourceInfo(videoLike, 'pose_landmarker_lite');
    const snap = recorder.snapshot();
    expect(snap.videoWidth).toBe(640);
    expect(snap.videoHeight).toBe(480);
    expect(snap.model).toBe('pose_landmarker_lite');
  });

  it('snapshot always includes schemaVersion and ISO recordedAt', () => {
    const recorder = new DebugSessionRecorder();
    recorder.recordFrame(1, makeLandmarks(0.1), null);
    const snap = recorder.snapshot();
    expect(snap.schemaVersion).toBe(1);
    expect(snap.recordedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });
});
