import { RepCounter } from '@gym/pose';
import type { PoseLandmarks, PoseSource } from '@gym/pose';
import { MediaPipePoseSource, SkeletonRenderer } from '@gym/pose/browser';
import { StrictPushupRepDetector } from '@gym/exercise-pushup';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { DebugSessionRecorder } from './DebugSessionRecorder.js';
import type { ExerciseCounterProps } from './ExerciseCounterComponent.js';
import { FrameRateMeter } from './FrameRateMeter.js';

type Status = 'idle' | 'starting' | 'running' | 'stopped' | 'error';
type Phase = 'unknown' | 'up' | 'down' | 'pause' | 'dropout';
type View = 'front' | 'side' | 'unknown';
type ArmingState = 'countdown' | 'waitingForPosition' | 'holding' | 'armed' | 'disarmed';

/**
 * Push-up counter widget. Composes a {@link MediaPipePoseSource}
 * (browser-only; pulls in the MediaPipe WASM runtime the first time
 * the module is imported) with the generic {@link RepCounter} and
 * the {@link StrictPushupRepDetector} strategy.
 *
 * The widget draws a mirrored skeleton overlay on top of the camera
 * feed so the user can see what the detector sees. Posture, phase,
 * detected view, and the current signal are shown in text alongside
 * the rep count; the arming-state banner at the top of the frame
 * tells the user what is happening before the counter is actually
 * ready ("Get ready", "Get into position", "Hold still", "Ready").
 *
 * When `?debug=1` is present in the page URL the widget also runs a
 * {@link DebugSessionRecorder} and a {@link FrameRateMeter}, exposes
 * live fps / no-pose share / arming / phase in a status line, and
 * offers a "Download debug session" button that packages the
 * landmark + observation stream into an on-device JSON file. The
 * camera stream is never recorded; only landmarks and timestamps go
 * into the payload.
 */
export default function PushupExerciseCounter(props: ExerciseCounterProps): JSX.Element {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceRef = useRef<PoseSource | null>(null);
  const counterRef = useRef<RepCounter>(new RepCounter(new StrictPushupRepDetector()));
  const rendererRef = useRef<SkeletonRenderer>(new SkeletonRenderer());
  const debugEnabled = useMemo(() => isDebugEnabled(), []);
  const recorderRef = useRef<DebugSessionRecorder | null>(
    debugEnabled ? new DebugSessionRecorder() : null
  );
  const meterRef = useRef<FrameRateMeter | null>(debugEnabled ? new FrameRateMeter() : null);
  const [status, setStatus] = useState<Status>('idle');
  const [count, setCount] = useState<number>(0);
  const [angle, setAngle] = useState<number | null>(null);
  const [phase, setPhase] = useState<Phase>('unknown');
  const [view, setView] = useState<View>('unknown');
  const [failReason, setFailReason] = useState<string | null>(null);
  const [armingState, setArmingState] = useState<ArmingState>('countdown');
  const [posePresent, setPosePresent] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fps, setFps] = useState<number>(0);
  const [noPoseShare, setNoPoseShare] = useState<number>(0);
  const [recordedFrames, setRecordedFrames] = useState<number>(0);

  const syncFromCounter = useCallback((counter: RepCounter) => {
    setCount(counter.getCount());
    const observation = counter.getLastObservation();
    setAngle(observation?.signalValue ?? null);
    setPhase((observation?.phaseLabel as Phase | undefined) ?? 'unknown');
    setView((observation?.view as View | undefined) ?? 'unknown');
    setFailReason(observation?.failReason ?? null);
    setArmingState((observation?.armingState as ArmingState | undefined) ?? 'countdown');
    setPosePresent(observation?.posePresent ?? true);
  }, []);

  const syncDebugMeters = useCallback(() => {
    const meter = meterRef.current;
    const recorder = recorderRef.current;
    if (meter !== null) {
      setFps(meter.getFps());
      setNoPoseShare(meter.getNoPoseShare());
    }
    if (recorder !== null) {
      setRecordedFrames(recorder.size());
    }
  }, []);

  const handleFrame = useCallback(
    (landmarks: PoseLandmarks) => {
      drawOverlay(canvasRef.current, videoRef.current, rendererRef.current, landmarks);
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      counterRef.current.processFrame(landmarks);
      const observation = counterRef.current.getLastObservation();
      meterRef.current?.observe(nowMs, true);
      recorderRef.current?.recordFrame(nowMs, landmarks, observation);
      syncFromCounter(counterRef.current);
      syncDebugMeters();
    },
    [syncFromCounter, syncDebugMeters]
  );

  const handlePoseLost = useCallback(
    (nowMs: number) => {
      clearOverlay(canvasRef.current);
      counterRef.current.processPoseLost(nowMs);
      const observation = counterRef.current.getLastObservation();
      meterRef.current?.observe(nowMs, false);
      recorderRef.current?.recordPoseLost(nowMs, observation);
      syncFromCounter(counterRef.current);
      syncDebugMeters();
    },
    [syncFromCounter, syncDebugMeters]
  );

  const start = useCallback(async () => {
    if (videoRef.current === null) {
      return;
    }
    counterRef.current.reset();
    recorderRef.current?.clear();
    meterRef.current?.clear();
    setCount(0);
    setAngle(null);
    setPhase('unknown');
    setView('unknown');
    setFailReason(null);
    setArmingState('countdown');
    setPosePresent(false);
    setErrorMessage(null);
    setFps(0);
    setNoPoseShare(0);
    setRecordedFrames(0);
    setStatus('starting');
    try {
      const source = new MediaPipePoseSource({ videoElement: videoRef.current });
      sourceRef.current = source;
      await source.start(handleFrame, handlePoseLost);
      recorderRef.current?.captureSourceInfo(
        videoRef.current,
        MediaPipePoseSource.defaults.modelAssetUrl
      );
      setStatus('running');
    } catch (err) {
      setStatus('error');
      const message = resolveCameraErrorMessage(err);
      setErrorMessage(message);
      props.onError?.(err);
    }
  }, [handleFrame, handlePoseLost, props]);

  const finish = useCallback(async () => {
    const source = sourceRef.current;
    sourceRef.current = null;
    if (source !== null) {
      await source.stop();
    }
    setStatus('stopped');
    props.onComplete(counterRef.current.getCount());
  }, [props]);

  const cancel = useCallback(async () => {
    const source = sourceRef.current;
    sourceRef.current = null;
    if (source !== null) {
      await source.stop();
    }
    setStatus('idle');
    props.onCancel?.();
  }, [props]);

  const downloadDebugSession = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder === null) {
      return;
    }
    const payload = recorder.snapshot();
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `gym-pushup-debug-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }, []);

  useEffect(() => {
    return () => {
      void sourceRef.current?.stop();
    };
  }, []);

  const feedback = resolveFeedback(armingState, phase, failReason, posePresent);
  const setupHint =
    status === 'idle' || status === 'starting'
      ? 'Place your phone on the floor in front of you, about an arm’s length away, so your head, shoulders and arms are in view.'
      : null;

  return (
    <section aria-labelledby="exercise-counter-title" className="exercise-counter">
      <h2 id="exercise-counter-title">Push-up counter</h2>
      {setupHint !== null ? <p className="exercise-counter-setup-hint">{setupHint}</p> : null}
      <p className="exercise-counter-stats">
        <strong aria-label="rep count">{count}</strong> reps
        {angle !== null ? (
          <span className="exercise-counter-signal"> | signal {angle.toFixed(2)}</span>
        ) : null}
        <span className="exercise-counter-signal"> | phase {phase}</span>
        <span className="exercise-counter-signal"> | view {view}</span>
        <span className="exercise-counter-signal"> | arming {armingState}</span>
      </p>
      <p
        role="status"
        aria-live="polite"
        className={`exercise-counter-posture exercise-counter-posture-${feedback.level}`}
      >
        {feedback.message}
      </p>
      <div className="exercise-counter-stage">
        <video ref={videoRef} className="exercise-counter-video" playsInline muted />
        <canvas ref={canvasRef} className="exercise-counter-overlay" aria-hidden="true" />
      </div>
      <div className="exercise-counter-actions">
        {status === 'idle' || status === 'stopped' || status === 'error' ? (
          <button type="button" onClick={start}>
            {status === 'stopped' ? 'Start new session' : 'Start camera'}
          </button>
        ) : null}
        {status === 'starting' ? <span role="status">Loading model...</span> : null}
        {status === 'running' ? (
          <>
            <button type="button" onClick={finish}>
              Finish and log
            </button>
            <button type="button" onClick={cancel}>
              Cancel
            </button>
          </>
        ) : null}
      </div>
      {debugEnabled ? (
        <aside className="exercise-counter-debug" aria-label="Debug mode">
          <p className="exercise-counter-debug-line">
            <strong>debug</strong>
            <span> fps {fps.toFixed(1)}</span>
            <span> | no-pose {(noPoseShare * 100).toFixed(0)}%</span>
            <span> | frames {recordedFrames}</span>
          </p>
          <button type="button" onClick={downloadDebugSession} disabled={recordedFrames === 0}>
            Download debug session
          </button>
          <p className="exercise-counter-debug-note">
            Debug mode records landmarks and timestamps in memory only. No pixels leave your device.
            The download is a local file.
          </p>
        </aside>
      ) : null}
      {errorMessage !== null ? (
        <p role="alert" className="form-error">
          {errorMessage}
        </p>
      ) : null}
    </section>
  );
}

/**
 * True when the page URL carries `?debug=1`. Checked once at
 * component construction so toggling the query string requires a
 * reload (debug mode is a build-switchable feature, not a runtime
 * toggle, and lives entirely in the owner's hands).
 */
function isDebugEnabled(): boolean {
  if (typeof window === 'undefined' || typeof window.location === 'undefined') {
    return false;
  }
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('debug') === '1';
  } catch {
    return false;
  }
}

/**
 * Draw the skeleton overlay for a single frame. Called before any
 * state change so the overlay keeps rendering even when the detector
 * pauses or reports a landmark dropout.
 */
function drawOverlay(
  canvas: HTMLCanvasElement | null,
  video: HTMLVideoElement | null,
  renderer: SkeletonRenderer,
  landmarks: PoseLandmarks
): void {
  if (canvas === null || video === null) {
    return;
  }
  const width = video.videoWidth || video.clientWidth;
  const height = video.videoHeight || video.clientHeight;
  if (width === 0 || height === 0) {
    return;
  }
  if (canvas.width !== width) {
    canvas.width = width;
  }
  if (canvas.height !== height) {
    canvas.height = height;
  }
  const context = canvas.getContext('2d');
  if (context === null) {
    return;
  }
  renderer.render(context, landmarks, { width, height }, { mirrored: true });
}

/**
 * Wipe the skeleton overlay when the pose source reports a lost pose.
 * Leaving stale skeleton pixels on screen misleads the user into
 * thinking the detector is still tracking them.
 */
function clearOverlay(canvas: HTMLCanvasElement | null): void {
  if (canvas === null) {
    return;
  }
  const context = canvas.getContext('2d');
  if (context === null) {
    return;
  }
  context.clearRect(0, 0, canvas.width, canvas.height);
}

interface Feedback {
  readonly level: 'ok' | 'warn' | 'info';
  readonly message: string;
}

/**
 * Translate the arming state, phase, and failReason into the
 * user-facing status line. The arming state comes first: while the
 * gate is in `countdown`, `waitingForPosition`, `holding` or
 * `disarmed` the counter is not actually counting, so the user needs
 * to see that before any rep-quality tips.
 */
function resolveFeedback(
  armingState: ArmingState,
  phase: Phase,
  failReason: string | null,
  posePresent: boolean
): Feedback {
  if (!posePresent) {
    return { level: 'warn', message: 'Looking for you' };
  }
  switch (armingState) {
    case 'countdown':
      return { level: 'info', message: 'Get ready' };
    case 'waitingForPosition':
      return { level: 'warn', message: 'Get into position' };
    case 'holding':
      return { level: 'info', message: 'Hold still' };
    case 'disarmed':
      return {
        level: 'warn',
        message:
          failReason === 'keep the phone still' ? 'Keep the phone still' : 'Get back into position',
      };
    case 'armed':
      break;
  }
  if (phase === 'pause') {
    return { level: 'warn', message: 'Paused' };
  }
  if (failReason === 'go lower') {
    return { level: 'info', message: 'Go lower' };
  }
  if (failReason === 'lock out at the top') {
    return { level: 'info', message: 'Lock out at the top' };
  }
  if (failReason === 'rep timing out of range') {
    return { level: 'info', message: 'Slow the rep down a touch' };
  }
  return { level: 'ok', message: 'Ready' };
}

/**
 * Produce a user-facing message for a `getUserMedia` or MediaPipe
 * failure. The browser's own `error.message` is usually "Permission
 * denied" or "Requested device not found"; those are fine but a
 * `NotAllowedError` on iOS Safari sometimes carries an empty
 * message, so we surface the error name too.
 */
function resolveCameraErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'NotAllowedError') {
      return 'Camera permission was denied. Allow camera access in your browser settings and try again.';
    }
    if (err.name === 'NotFoundError') {
      return 'No camera was found on this device. Log push-ups manually below.';
    }
    if (err.name === 'NotReadableError') {
      return 'The camera is being used by another app. Close it and try again.';
    }
    return err.message.length > 0 ? err.message : 'Could not start the camera.';
  }
  return 'Could not start the camera.';
}
