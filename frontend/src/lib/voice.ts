// Voice input for the journal: Whisper tiny (English) running in the browser through transformers.js. Nothing is sent
// to a speech service. The model (about 41 MB) and ONNX Runtime are downloaded the first time the microphone is used,
// through this site's /api/ml/ route (cloudflare/worker.js), and kept by the service worker, so later use works offline.
type Transcriber = (audio: Float32Array) => Promise<{ text: string } | { text: string }[]>;

export const MODEL = 'onnx-community/whisper-tiny.en';
let loading: Promise<Transcriber> | null = null;

/** True where the browser can record audio at all. */
export const canRecord = () =>
  typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';

/** Loads the model once; `progress` gets 0–100 while files download. */
export function loadTranscriber(progress?: (pct: number) => void): Promise<Transcriber> {
  loading ??= (async () => {
    const { pipeline, env } = await import('@huggingface/transformers');
    env.allowLocalModels = false;
    env.remoteHost = `${location.origin}/api/ml/hf/`;
    env.useWasmCache = false; // ORT fetches its own files from this origin (a blob: module would break the CSP)
    const paths = env.backends.onnx.wasm?.wasmPaths;
    if (paths && typeof paths === 'object') {
      for (const k of ['mjs', 'wasm'] as const) {
        const p = paths[k];
        if (typeof p === 'string') paths[k] = p.replace('https://cdn.jsdelivr.net/', `${location.origin}/api/ml/cdn/`);
      }
    }
    const files = new Map<string, [number, number]>();
    // ponytail: fixed 3-minute cap. ONNX Runtime can abort without rejecting (a failed wasm fetch), which would leave the
    // button spinning forever; past the cap it is an error the page can show. Raise it if slow phones need longer.
    const stuck = new Promise<never>((_, no) => setTimeout(() => no(new Error('speech model took too long')), 180_000));
    const asr = await Promise.race([stuck, pipeline('automatic-speech-recognition', MODEL, {
      dtype: 'q8', device: 'wasm',
      progress_callback: (e: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (e.status !== 'progress' || !e.file || !e.total) return;
        files.set(e.file, [e.loaded ?? 0, e.total]);
        let got = 0, all = 0;
        for (const [l, t] of files.values()) { got += l; all += t; }
        progress?.(Math.round((got / all) * 100));
      },
    })]);
    return asr as unknown as Transcriber;
  })();
  loading.catch(() => { loading = null; }); // a failed download can be tried again
  return loading;
}

/** Recorded audio (any format the browser recorded) as 16 kHz mono samples, what Whisper reads. */
export async function toSamples(blob: Blob): Promise<Float32Array> {
  const ctx = new AudioContext({ sampleRate: 16_000 });
  try {
    const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
    return audio.getChannelData(0);
  } finally {
    void ctx.close();
  }
}

/** Whisper's words for silence or noise, which should not end up in the journal. */
export const cleanTranscript = (text: string) =>
  text.replace(/\[(?:BLANK_AUDIO|MUSIC|NOISE|SILENCE)\]|\((?:silence|music|noise)\)/gi, '').replace(/\s+/g, ' ').trim();
