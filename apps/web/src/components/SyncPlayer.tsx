import { FingerprintMap, LiveSyncSession, type SyncStatus } from '@rowhouse/sync-engine';
import { formatTimecode, type ReactionType } from '@rowhouse/types';
import { Button, ReactionBar, SyncLock, TimeCode, Waveform } from '@rowhouse/ui';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/client';
import { parseTimecode } from '../lib/film-time';
import { createMicListener } from '../lib/mic-listener';

/** A match normally lands within ten seconds; past this it is not going to. */
const LISTEN_TIMEOUT_MS = 30_000;

export interface TrackDetail {
  track: {
    id: string;
    title: string;
    durationSeconds: number;
    completionRate: number;
    hasFingerprint: boolean;
    isLiveReplay: boolean;
    tone: string | null;
  };
  creator: { handle: string; name: string };
  film: { title: string; slug: string } | null;
  markers: { t: number; type: ReactionType; count: number }[];
  chapters: { t: number; title: string }[];
  audioUrl: string;
  fingerprintUrl: string | null;
}

export default function SyncPlayer({ detail }: { detail: TrackDetail }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [mic] = useState(() => createMicListener());
  const syncAttempt = useRef(0);
  const logged = useRef({ start: false, end: false });

  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
  const [confidence, setConfidence] = useState(0);
  const [manual, setManual] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const duration = detail.track.durationSeconds;

  useEffect(
    () => () => {
      syncAttempt.current++;
      mic.stop();
    },
    [mic],
  );

  /** Report the start and the end of a listen, once each per visit. */
  function logListen(moment: 'start' | 'end') {
    if (logged.current[moment]) return;
    logged.current[moment] = true;
    void api(`/tracks/${detail.track.id}/listen`, {
      method: 'POST',
      body: JSON.stringify({ completed: moment === 'end' }),
    }).catch(() => {});
  }

  function togglePlay() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio
        .play()
        .catch(() => setNote('Commentary audio is not available for this demo track.'));
    } else {
      audio.pause();
    }
  }

  function seek(seconds: number) {
    const audio = audioRef.current;
    if (audio) audio.currentTime = seconds;
    setPosition(seconds);
  }

  /** Release the microphone and abandon a fingerprint download in progress. */
  function stopSync() {
    syncAttempt.current++;
    mic.stop();
  }

  function cancelSync() {
    stopSync();
    setSyncStatus('idle');
  }

  /** Hold up your phone: match the film audio and jump the commentary to that frame. */
  async function startSync() {
    if (!detail.fingerprintUrl) {
      setNote('This track has no fingerprint map yet. Use the manual position below.');
      return;
    }
    stopSync();
    const attempt = syncAttempt.current;
    const fail = (message: string) => {
      if (attempt !== syncAttempt.current) return;
      setSyncStatus('idle');
      setNote(message);
    };
    setNote(null);
    setSyncStatus('listening');

    let session: LiveSyncSession;
    try {
      const res = await fetch(detail.fingerprintUrl);
      if (!res.ok) throw new Error(`fingerprint_${res.status}`);
      session = new LiveSyncSession(FingerprintMap.deserialize(await res.arrayBuffer()));
    } catch {
      fail('Could not load this track’s fingerprint map. Use the manual position below.');
      return;
    }
    if (attempt !== syncAttempt.current) return;

    try {
      await mic.start({
        timeoutMs: LISTEN_TIMEOUT_MS,
        onTimeout: () =>
          fail(
            'Could not find your place in the film. Turn it up and try again, or enter it below.',
          ),
        onChunk: (chunk, sr) => {
          const s = session.pushCapture(chunk, sr);
          setSyncStatus(s.status);
          setConfidence(s.confidence);
          if (s.status === 'locked') {
            mic.stop();
            seek(s.positionSeconds);
            void audioRef.current?.play().catch(() => {});
          }
        },
      });
    } catch {
      fail('Could not access the microphone. Use the manual position below.');
    }
  }

  function applyManual() {
    const seconds = parseTimecode(manual);
    if (seconds === null) return;
    if (syncStatus === 'listening') cancelSync();
    seek(Math.min(duration, seconds));
    void audioRef.current?.play().catch(() => {});
  }

  return (
    <div className="rounded-lg border border-border bg-surface/60 p-5 sm:p-6">
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <audio
        ref={audioRef}
        src={detail.audioUrl}
        preload="none"
        onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime)}
        onPlay={() => {
          setPlaying(true);
          logListen('start');
        }}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          logListen('end');
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <Button
            onClick={togglePlay}
            aria-label={playing ? 'Pause commentary' : 'Play commentary'}
          >
            {playing ? 'Pause' : 'Play commentary'}
          </Button>
          <TimeCode seconds={position} className="text-text-mid" />
          <span className="text-text-dim">/</span>
          <TimeCode seconds={duration} className="text-text-dim" />
        </div>
        <ReactionBar className="flex-wrap" onReact={() => {}} />
      </div>

      <div className="mt-5">
        <Waveform
          durationSeconds={duration}
          positionSeconds={position}
          markers={detail.markers}
          onSeek={seek}
          height={84}
        />
      </div>

      {detail.chapters.length > 0 && (
        <div className="mt-5 flex flex-wrap gap-2">
          {detail.chapters.map((ch) => (
            <button
              key={`${ch.t}-${ch.title}`}
              type="button"
              onClick={() => seek(ch.t)}
              className="rounded-md border border-border bg-surface px-2.5 py-1 text-xs text-text-mid transition-colors hover:border-accent/50 hover:text-text-hi"
            >
              <span className="font-mono text-text-dim">{formatTimecode(ch.t)}</span> · {ch.title}
            </button>
          ))}
        </div>
      )}

      <div className="mt-6 grid gap-4 border-t border-border pt-5 sm:grid-cols-[1fr_auto] sm:items-center">
        <div>
          <p className="text-sm text-text-mid">Watching along?</p>
          <p className="text-xs text-text-dim">
            Press play on your film, then sync. The commentary jumps to your exact frame.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={syncStatus === 'listening' ? cancelSync : startSync}
          >
            {syncStatus === 'listening' ? 'Stop listening' : 'Sync to my film'}
          </Button>
        </div>
      </div>

      {syncStatus !== 'idle' && (
        <div className="mt-4">
          <SyncLock
            status={syncStatus}
            positionSeconds={position}
            confidence={confidence}
            onResync={startSync}
          />
        </div>
      )}

      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-text-dim hover:text-text-mid">
          No mic? Enter your position manually
        </summary>
        <div className="mt-3 flex items-center gap-2">
          <input
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            placeholder="14:32"
            inputMode="numeric"
            className="w-24 rounded-md border border-border bg-bg px-2 py-1.5 font-mono text-sm text-text-hi outline-none focus:border-accent"
          />
          <Button size="sm" variant="ghost" onClick={applyManual}>
            Jump here
          </Button>
        </div>
      </details>

      {note && <p className="mt-3 text-sm text-accent-hi">{note}</p>}
    </div>
  );
}
