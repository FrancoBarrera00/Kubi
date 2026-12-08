import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { buildGeminiHeaders } from '../utils/geminiStorage';

export type VoiceStatus = 'idle' | 'recording' | 'paused' | 'transcribing';

interface UseVoiceRecorderOptions {
  autoSend: boolean;
  contextHint?: string;
  disabled?: boolean;
  onTranscript: (text: string, autoSendRequested: boolean) => void;
}

interface RecordedAudioBackup {
  blob: Blob;
  mimeType: string;
  durationSec: number;
  autoSendRequested: boolean;
}

export interface VoiceRecorderController {
  status: VoiceStatus;
  isRecording: boolean;
  isPaused: boolean;
  isTranscribing: boolean;
  elapsedSec: number;
  maxDurationSec: number;
  waveBars: number[];
  voiceLevelRef: MutableRefObject<number>;
  error: string | null;
  hasRetryableAudio: boolean;
  retryAudioDurationSec: number;
  clearError: () => void;
  startRecording: () => Promise<void>;
  pauseRecording: () => void;
  resumeRecording: () => void;
  stopRecording: () => void;
  cancelRecording: () => void;
  retryTranscription: () => Promise<void>;
  discardRetryAudio: () => void;
}

const VOICE_AUDIO_BITRATE = 24_000; // 24 kbps mono: voz nítida con ~80% menos peso
const MAX_RECORDING_SECONDS = 300; // 5 minutos continuos sin cortar frases
const TRANSCRIBE_TIMEOUT_MS = 120_000; // 120 segundos para audios largos

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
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

function createVoiceMediaRecorder(stream: MediaStream, mimeType: string): MediaRecorder {
  const attempts: Array<MediaRecorderOptions | undefined> = [];
  if (mimeType) {
    attempts.push({ mimeType, audioBitsPerSecond: VOICE_AUDIO_BITRATE });
    attempts.push({ mimeType });
  }
  attempts.push({ audioBitsPerSecond: VOICE_AUDIO_BITRATE });
  attempts.push(undefined);

  let lastErr: unknown;
  for (const opts of attempts) {
    try {
      return opts ? new MediaRecorder(stream, opts) : new MediaRecorder(stream);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('No se pudo iniciar la grabación de audio.');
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

function formatTranscribeError(err: unknown, httpStatus?: number): string {
  if (err && typeof err === 'object' && 'name' in err) {
    const name = String((err as { name: unknown }).name);
    if (name === 'AbortError' || name === 'TimeoutError') {
      return 'La transcripción superó el tiempo de espera (120s). Tu audio sigue guardado.';
    }
  }

  const raw = err instanceof Error ? err.message.trim() : String(err ?? '').trim();
  const lower = raw.toLowerCase();

  if (
    lower === 'failed' ||
    lower === 'failed to fetch' ||
    lower.includes('networkerror') ||
    lower.includes('err_network') ||
    lower.includes('load failed')
  ) {
    return 'Corte de red al enviar el audio. Tu grabación sigue guardada.';
  }

  if (httpStatus === 413 || lower.includes('413') || lower.includes('payload too large')) {
    return 'El archivo de audio superó el tamaño máximo permitido (50 MB).';
  }
  if (httpStatus === 503 || lower.includes('503') || lower.includes('unavailable') || lower.includes('overloaded')) {
    return 'Gemini está temporalmente ocupado (503). Tu audio sigue guardado.';
  }
  if (httpStatus === 429 || lower.includes('429') || lower.includes('quota') || lower.includes('rate limit')) {
    return 'Límite temporal de Gemini (429). Esperá unos segundos y tocá Reintentar.';
  }
  if (raw && lower !== 'failed') {
    return raw.length > 160 ? `${raw.slice(0, 158)}…` : raw;
  }
  return 'No se pudo transcribir el audio. Tu grabación sigue guardada.';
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
  const [hasRetryableAudio, setHasRetryableAudio] = useState(false);
  const [retryAudioDurationSec, setRetryAudioDurationSec] = useState(0);

  const voiceLevelRef = useRef<number>(0);
  const statusRef = useRef<VoiceStatus>('idle');
  const autoSendRef = useRef<boolean>(autoSend);
  const contextHintRef = useRef<string | undefined>(contextHint);
  const onTranscriptRef = useRef(onTranscript);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const cancelledRef = useRef<boolean>(false);
  const sessionAutoSendRef = useRef<boolean>(false);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const errorDismissRef = useRef<number | null>(null);

  const accumulatedMsRef = useRef<number>(0);
  const segmentStartTsRef = useRef<number>(0);
  const lastRecordedAudioRef = useRef<RecordedAudioBackup | null>(null);

  useEffect(() => {
    autoSendRef.current = autoSend;
  }, [autoSend]);

  useEffect(() => {
    contextHintRef.current = contextHint;
  }, [contextHint]);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  const clearErrorTimer = useCallback(() => {
    if (errorDismissRef.current !== null) {
      window.clearTimeout(errorDismissRef.current);
      errorDismissRef.current = null;
    }
  }, []);

  const showError = useCallback(
    (msg: string, sticky: boolean) => {
      clearErrorTimer();
      setError(msg);
      if (!sticky) {
        errorDismissRef.current = window.setTimeout(() => {
          setError((prev) => (prev === msg ? null : prev));
        }, 6500);
      }
    },
    [clearErrorTimer]
  );

  const clearError = useCallback(() => {
    clearErrorTimer();
    setError(null);
  }, [clearErrorTimer]);

  const discardRetryAudio = useCallback(() => {
    lastRecordedAudioRef.current = null;
    setHasRetryableAudio(false);
    setRetryAudioDurationSec(0);
    clearError();
  }, [clearError]);

  const stopMeterLoop = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    voiceLevelRef.current = 0;
    setWaveBars(DEFAULT_BARS);
  }, []);

  const releaseMediaResources = useCallback(() => {
    stopMeterLoop();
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
    analyserRef.current = null;
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
  }, [stopMeterLoop]);

  const stopRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (!rec || rec.state === 'inactive') return;
    cancelledRef.current = false;
    if (statusRef.current === 'recording' && segmentStartTsRef.current > 0) {
      accumulatedMsRef.current += Math.max(0, Date.now() - segmentStartTsRef.current);
      segmentStartTsRef.current = 0;
    }
    try {
      rec.stop();
    } catch {
      releaseMediaResources();
      statusRef.current = 'idle';
      setStatus('idle');
    }
  }, [releaseMediaResources]);

  const startMeterLoop = useCallback(() => {
    const analyser = analyserRef.current;
    if (!analyser) return;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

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

      // En Modo Automático: si ya habló y guarda ~1.8s de silencio continuo, cierra y envía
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
  }, [stopRecording]);

  const transcribeBackup = useCallback(
    async (entry: RecordedAudioBackup) => {
      statusRef.current = 'transcribing';
      setStatus('transcribing');
      clearError();

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), TRANSCRIBE_TIMEOUT_MS);

      try {
        const headers = buildGeminiHeaders({
          'Content-Type': entry.mimeType || 'audio/webm',
          'x-voice-mime-type': entry.mimeType || 'audio/webm',
          'x-voice-duration-sec': String(Math.max(1, Math.round(entry.durationSec))),
        });
        if (contextHintRef.current) {
          headers['x-voice-context-hint'] = encodeURIComponent(
            contextHintRef.current.slice(0, 240)
          );
        }

        const res = await fetch('/api/voice/transcribe', {
          method: 'POST',
          headers,
          body: entry.blob,
          signal: controller.signal,
        });

        const rawBody = await res.text();
        let data: { ok?: boolean; text?: string; error?: string } = {};
        if (rawBody) {
          try {
            data = JSON.parse(rawBody) as { ok?: boolean; text?: string; error?: string };
          } catch {
            data = { error: res.ok ? undefined : rawBody.slice(0, 140) };
          }
        }

        if (!res.ok) {
          throw Object.assign(new Error(data.error || `Error ${res.status} al transcribir`), {
            httpStatus: res.status,
          });
        }

        // Éxito: recién ahora liberamos el respaldo del audio
        lastRecordedAudioRef.current = null;
        setHasRetryableAudio(false);
        setRetryAudioDurationSec(0);

        const cleanText = (data.text ?? '').trim();
        if (cleanText) {
          onTranscriptRef.current(cleanText, entry.autoSendRequested);
        } else {
          showError('No se escuchó voz clara. Intentá hablar un poco más cerca.', false);
        }
      } catch (err) {
        const httpStatus =
          err && typeof err === 'object' && 'httpStatus' in err
            ? Number((err as { httpStatus: unknown }).httpStatus)
            : undefined;
        // Mantenemos el Blob en memoria para que el usuario pueda tocar "Reintentar" sin volver a grabar
        lastRecordedAudioRef.current = entry;
        setHasRetryableAudio(true);
        setRetryAudioDurationSec(entry.durationSec);
        showError(formatTranscribeError(err, httpStatus), true);
      } finally {
        window.clearTimeout(timeoutId);
        statusRef.current = 'idle';
        setStatus('idle');
      }
    },
    [clearError, showError]
  );

  const retryTranscription = useCallback(async () => {
    if (disabled || statusRef.current !== 'idle') return;
    const backup = lastRecordedAudioRef.current;
    if (!backup) return;
    await transcribeBackup(backup);
  }, [disabled, transcribeBackup]);

  const pauseRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (!rec || rec.state !== 'recording' || statusRef.current !== 'recording') return;
    try {
      rec.pause();
      if (segmentStartTsRef.current > 0) {
        accumulatedMsRef.current += Math.max(0, Date.now() - segmentStartTsRef.current);
        segmentStartTsRef.current = 0;
      }
      stopMeterLoop();
      statusRef.current = 'paused';
      setStatus('paused');
    } catch {
      // Algunos navegadores antiguos no soportan pause(); ignorar sin romper la grabación
    }
  }, [stopMeterLoop]);

  const resumeRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (!rec || rec.state !== 'paused' || statusRef.current !== 'paused') return;
    try {
      rec.resume();
      segmentStartTsRef.current = Date.now();
      statusRef.current = 'recording';
      setStatus('recording');
      startMeterLoop();
    } catch {
      // Ignorar si el navegador no soporta resume()
    }
  }, [startMeterLoop]);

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
    accumulatedMsRef.current = 0;
    segmentStartTsRef.current = 0;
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
      showError('Tu navegador no soporta grabación de audio en este entorno.', false);
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      showError(formatMicError(err), false);
      return;
    }

    streamRef.current = stream;
    chunksRef.current = [];
    cancelledRef.current = false;
    sessionAutoSendRef.current = autoSendRef.current;
    accumulatedMsRef.current = 0;
    segmentStartTsRef.current = Date.now();

    const mimeType = pickSupportedMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = createVoiceMediaRecorder(stream, mimeType);
    } catch (err) {
      releaseMediaResources();
      showError(formatMicError(err), false);
      return;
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
      const recordedSec = Math.max(1, Math.round(accumulatedMsRef.current / 1000));
      chunksRef.current = [];
      mediaRecorderRef.current = null;
      accumulatedMsRef.current = 0;
      segmentStartTsRef.current = 0;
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

      const backup: RecordedAudioBackup = {
        blob: audioBlob,
        mimeType: effectiveMime,
        durationSec: recordedSec,
        autoSendRequested: shouldAutoSend,
      };
      lastRecordedAudioRef.current = backup;
      setHasRetryableAudio(true);
      setRetryAudioDurationSec(recordedSec);

      void transcribeBackup(backup);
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
        analyserRef.current = analyser;
      } catch {
        analyserRef.current = null;
      }
    }

    statusRef.current = 'recording';
    setStatus('recording');
    setElapsedSec(0);
    startMeterLoop();

    timerRef.current = window.setInterval(() => {
      if (statusRef.current !== 'recording') return;
      const totalMs =
        accumulatedMsRef.current +
        (segmentStartTsRef.current > 0 ? Date.now() - segmentStartTsRef.current : 0);
      const sec = Math.floor(totalMs / 1000);
      setElapsedSec(sec);
      if (sec >= MAX_RECORDING_SECONDS) {
        stopRecording();
      }
    }, 250);

    try {
      recorder.start(1000);
    } catch (err) {
      releaseMediaResources();
      statusRef.current = 'idle';
      setStatus('idle');
      showError(formatMicError(err), false);
    }
  }, [clearError, disabled, releaseMediaResources, showError, startMeterLoop, stopRecording, transcribeBackup]);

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
      clearErrorTimer();
      releaseMediaResources();
    };
  }, [clearErrorTimer, releaseMediaResources]);

  return {
    status,
    isRecording: status === 'recording',
    isPaused: status === 'paused',
    isTranscribing: status === 'transcribing',
    elapsedSec,
    maxDurationSec: MAX_RECORDING_SECONDS,
    waveBars,
    voiceLevelRef,
    error,
    hasRetryableAudio,
    retryAudioDurationSec,
    clearError,
    startRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
    cancelRecording,
    retryTranscription,
    discardRetryAudio,
  };
}
