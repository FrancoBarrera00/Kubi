import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { buildGeminiHeaders } from '../utils/geminiStorage';

export type VoiceStatus = 'idle' | 'recording' | 'transcribing';

interface UseVoiceRecorderOptions {
  autoSend: boolean;
  contextHint?: string;
  disabled?: boolean;
  onTranscript: (text: string, autoSendRequested: boolean) => void;
}

export interface VoiceRecorderController {
  status: VoiceStatus;
  isRecording: boolean;
  isTranscribing: boolean;
  elapsedSec: number;
  waveBars: number[];
  voiceLevelRef: MutableRefObject<number>;
  error: string | null;
  clearError: () => void;
  startRecording: () => Promise<void>;
  stopRecording: () => void;
  cancelRecording: () => void;
}

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // Continuar con el siguiente
    }
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result ?? '');
      resolve(raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw);
    };
    reader.onerror = () => reject(new Error('No se pudo procesar el audio grabado.'));
    reader.readAsDataURL(blob);
  });
}

function formatMicError(err: unknown): string {
  const name =
    err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return 'Permiso de micrófono denegado. Podés habilitarlo en el navegador o seguir escribiendo.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No se detectó ningún micrófono conectado en esta PC.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'El micrófono está siendo usado por otra aplicación.';
  }
  if (err instanceof Error && err.message) return err.message;
  return 'No se pudo acceder al micrófono.';
}

const DEFAULT_BARS = [0.18, 0.24, 0.3, 0.24, 0.18];

export function useVoiceRecorder({
  autoSend,
  contextHint,
  disabled = false,
  onTranscript,
}: UseVoiceRecorderOptions): VoiceRecorderController {
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [waveBars, setWaveBars] = useState<number[]>(DEFAULT_BARS);
  const [error, setError] = useState<string | null>(null);

  const voiceLevelRef = useRef<number>(0);
  const statusRef = useRef<VoiceStatus>('idle');
  const autoSendRef = useRef<boolean>(autoSend);
  const contextHintRef = useRef<string | undefined>(contextHint);
  const onTranscriptRef = useRef(onTranscript);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const cancelledRef = useRef<boolean>(false);
  const sessionAutoSendRef = useRef<boolean>(false);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const errorDismissRef = useRef<number | null>(null);

  useEffect(() => {
    autoSendRef.current = autoSend;
  }, [autoSend]);

  useEffect(() => {
    contextHintRef.current = contextHint;
  }, [contextHint]);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  const showTransientError = useCallback((msg: string) => {
    setError(msg);
    if (errorDismissRef.current !== null) {
      window.clearTimeout(errorDismissRef.current);
    }
    errorDismissRef.current = window.setTimeout(() => {
      setError((prev) => (prev === msg ? null : prev));
    }, 6500);
  }, []);

  const clearError = useCallback(() => {
    setError(null);
    if (errorDismissRef.current !== null) {
      window.clearTimeout(errorDismissRef.current);
      errorDismissRef.current = null;
    }
  }, []);

  const releaseMediaResources = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignorar
        }
      });
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    voiceLevelRef.current = 0;
    setWaveBars(DEFAULT_BARS);
  }, []);

  const stopRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (!rec || rec.state === 'inactive') return;
    cancelledRef.current = false;
    try {
      rec.stop();
    } catch {
      releaseMediaResources();
      statusRef.current = 'idle';
      setStatus('idle');
    }
  }, [releaseMediaResources]);

  const cancelRecording = useCallback(() => {
    cancelledRef.current = true;
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // Ignorar
      }
    }
    mediaRecorderRef.current = null;
    chunksRef.current = [];
    releaseMediaResources();
    statusRef.current = 'idle';
    setStatus('idle');
    setElapsedSec(0);
  }, [releaseMediaResources]);

  const startRecording = useCallback(async () => {
    if (disabled || statusRef.current !== 'idle') return;
    clearError();

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      showTransientError('Tu navegador no soporta grabación de audio en este entorno.');
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      showTransientError(formatMicError(err));
      return;
    }

    streamRef.current = stream;
    chunksRef.current = [];
    cancelledRef.current = false;
    sessionAutoSendRef.current = autoSendRef.current;

    const mimeType = pickSupportedMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
    } catch {
      try {
        recorder = new MediaRecorder(stream);
      } catch (err) {
        releaseMediaResources();
        showTransientError(formatMicError(err));
        return;
      }
    }

    mediaRecorderRef.current = recorder;
    const effectiveMime = recorder.mimeType || mimeType || 'audio/webm';

    recorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data && ev.data.size > 0) {
        chunksRef.current.push(ev.data);
      }
    };

    recorder.onstop = () => {
      const wasCancelled = cancelledRef.current;
      const shouldAutoSend = sessionAutoSendRef.current || autoSendRef.current;
      const chunks = chunksRef.current;
      chunksRef.current = [];
      mediaRecorderRef.current = null;
      releaseMediaResources();
      setElapsedSec(0);

      if (wasCancelled || chunks.length === 0) {
        statusRef.current = 'idle';
        setStatus('idle');
        return;
      }

      const audioBlob = new Blob(chunks, { type: effectiveMime });
      if (audioBlob.size < 160) {
        statusRef.current = 'idle';
        setStatus('idle');
        return;
      }

      statusRef.current = 'transcribing';
      setStatus('transcribing');

      void (async () => {
        try {
          const audioBase64 = await blobToBase64(audioBlob);
          const res = await fetch('/api/voice/transcribe', {
            method: 'POST',
            headers: buildGeminiHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              audioBase64,
              mimeType: effectiveMime,
              contextHint: contextHintRef.current,
            }),
          });
          const data = (await res.json()) as {
            ok?: boolean;
            text?: string;
            error?: string;
          };
          if (!res.ok) {
            throw new Error(data.error || 'No se pudo transcribir el audio.');
          }
          const cleanText = (data.text ?? '').trim();
          if (cleanText) {
            onTranscriptRef.current(cleanText, shouldAutoSend);
          } else {
            showTransientError('No se escuchó voz clara. Intentá hablar un poco más cerca.');
          }
        } catch (err) {
          showTransientError(
            err instanceof Error ? err.message : 'Error al transcribir el audio.'
          );
        } finally {
          statusRef.current = 'idle';
          setStatus('idle');
        }
      })();
    };

    // Configurar AnalyserNode para nivel de voz 60 FPS (Kubi 3D + onda visual + silencio en modo Auto)
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

    if (AudioCtxCtor) {
      try {
        const audioCtx = new AudioCtxCtor();
        audioCtxRef.current = audioCtx;
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.72;
        source.connect(analyser);

        const timeData = new Uint8Array(analyser.fftSize);
        const freqData = new Uint8Array(analyser.frequencyBinCount);
        const startedAt = performance.now();
        let lastUiUpdate = 0;
        let speechDetectedAt: number | null = null;
        let silenceStartedAt: number | null = null;

        const sampleLoop = (now: number) => {
          if (statusRef.current !== 'recording') return;
          analyser.getByteTimeDomainData(timeData);
          let sumSq = 0;
          for (let i = 0; i < timeData.length; i += 1) {
            const norm = (timeData[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / timeData.length);
          const scaled = Math.min(1, rms * 3.8);
          voiceLevelRef.current = voiceLevelRef.current * 0.65 + scaled * 0.35;

          // En Modo Automático: si ya habló y luego guarda ~1.8s de silencio continuo, cierra y envía
          if (autoSendRef.current && now - startedAt > 700) {
            if (scaled > 0.085) {
              if (speechDetectedAt === null) speechDetectedAt = now;
              silenceStartedAt = null;
            } else if (speechDetectedAt !== null && now - speechDetectedAt > 300) {
              if (silenceStartedAt === null) {
                silenceStartedAt = now;
              } else if (now - silenceStartedAt > 1800) {
                stopRecording();
                return;
              }
            }
          }

          if (now - lastUiUpdate > 65) {
            lastUiUpdate = now;
            analyser.getByteFrequencyData(freqData);
            const bucketIndices = [2, 5, 9, 14, 20];
            const nextBars = bucketIndices.map((idx) => {
              const v = (freqData[idx] ?? 0) / 255;
              return Math.max(0.16, Math.min(1, v * 1.35 + voiceLevelRef.current * 0.25));
            });
            setWaveBars(nextBars);
          }

          rafRef.current = window.requestAnimationFrame(sampleLoop);
        };

        rafRef.current = window.requestAnimationFrame(sampleLoop);
      } catch {
        // Si AudioContext falla, la grabación con MediaRecorder igual funciona
      }
    }

    statusRef.current = 'recording';
    setStatus('recording');
    setElapsedSec(0);
    const startTs = Date.now();
    timerRef.current = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startTs) / 1000));
    }, 250);

    try {
      recorder.start(250);
    } catch (err) {
      releaseMediaResources();
      statusRef.current = 'idle';
      setStatus('idle');
      showTransientError(formatMicError(err));
    }
  }, [clearError, disabled, releaseMediaResources, showTransientError, stopRecording]);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignorar
        }
      }
      if (errorDismissRef.current !== null) {
        window.clearTimeout(errorDismissRef.current);
      }
      releaseMediaResources();
    };
  }, [releaseMediaResources]);

  return {
    status,
    isRecording: status === 'recording',
    isTranscribing: status === 'transcribing',
    elapsedSec,
    waveBars,
    voiceLevelRef,
    error,
    clearError,
    startRecording,
    stopRecording,
    cancelRecording,
  };
}
