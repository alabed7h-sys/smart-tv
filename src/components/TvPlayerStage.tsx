import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Film,
  Heart,
  Loader2,
  Maximize,
  PictureInPicture2,
  Play,
  Pause,
  RefreshCw,
  Shuffle,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getCategoryNameAr } from '../data/translations';
import type { FreeMovie, MovieStreamInfo, TvChannel } from '../types/tv';
import { ChannelLogo } from './ChannelLogo';

export interface ActiveMoviePlayback {
  movie: FreeMovie;
  stream: MovieStreamInfo;
}

interface TvPlayerStageProps {
  channel: TvChannel | null;
  activeMovie: ActiveMoviePlayback | null;
  isFavorite: boolean;
  onToggleFavorite: (channelId: string) => void;
  onNextChannel: () => void;
  onPrevChannel: () => void;
  onRandomChannel: () => void;
  onStreamFailed?: (channel: TvChannel, streamId: string) => void;
}

type PlaybackState = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

const STANDBY_IMAGE = '/src/assets/images/broadcast_standby_stage_1796499004806.jpg';

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function TvPlayerStage({
  channel,
  activeMovie,
  isFavorite,
  onToggleFavorite,
  onNextChannel,
  onPrevChannel,
  onRandomChannel,
  onStreamFailed,
}: TvPlayerStageProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const failedStreamKeysRef = useRef<Set<string>>(new Set());

  const [streamIndex, setStreamIndex] = useState(0);
  const [useProxy, setUseProxy] = useState(false);
  const [playbackState, setPlaybackState] = useState<PlaybackState>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(0.85);
  const [retrySeed, setRetrySeed] = useState(0);

  // Movie seek timeline state
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  // Reset stream index & proxy mode when channel changes
  useEffect(() => {
    setStreamIndex(0);
    setErrorMessage(null);
    if (channel && channel.streams[0]) {
      const shouldStartProxied =
        window.location.protocol === 'https:' && !channel.streams[0].isHttps;
      setUseProxy(shouldStartProxied);
    } else {
      setUseProxy(false);
    }
  }, [channel?.id]);

  // Reset timeline when movie changes
  useEffect(() => {
    setCurrentTime(0);
    setDuration(activeMovie?.stream.durationSeconds || 0);
  }, [activeMovie?.movie.id]);

  const activeStream = channel ? channel.streams[streamIndex] || channel.streams[0] : null;
  const isMovieMode = Boolean(activeMovie);
  const hasMedia = Boolean(activeMovie || (channel && activeStream));

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !hasMedia) {
      setPlaybackState('idle');
      return;
    }

    let cancelled = false;

    const cleanupHls = () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };

    cleanupHls();
    setPlaybackState('loading');
    setErrorMessage(null);

    const handlePlaying = () => {
      if (!cancelled) {
        setPlaybackState('playing');
        setErrorMessage(null);
      }
    };
    const handleWaiting = () => {
      if (!cancelled) setPlaybackState('loading');
    };
    const handlePause = () => {
      if (!cancelled && !video.ended) setPlaybackState('paused');
    };
    const handleTimeUpdate = () => {
      if (!cancelled) {
        setCurrentTime(video.currentTime);
        if (Number.isFinite(video.duration) && video.duration > 0) {
          setDuration(video.duration);
        }
      }
    };

    video.addEventListener('playing', handlePlaying);
    video.addEventListener('waiting', handleWaiting);
    video.addEventListener('pause', handlePause);
    video.addEventListener('timeupdate', handleTimeUpdate);

    // On-Demand Movie MP4 Playback
    if (activeMovie) {
      video.src = activeMovie.stream.streamUrl;
      video.volume = volume;
      video.muted = isMuted;
      const onMovieError = () => {
        if (!cancelled) {
          setPlaybackState('error');
          setErrorMessage('تعذر تحميل ملف الفيلم من المصدر.');
        }
      };
      video.addEventListener('error', onMovieError, { once: true });
      video.play().catch(() => {
        if (!cancelled) {
          video.muted = true;
          setIsMuted(true);
          video.play().catch(() => {
            if (!cancelled) setPlaybackState('paused');
          });
        }
      });

      return () => {
        cancelled = true;
        video.removeEventListener('playing', handlePlaying);
        video.removeEventListener('waiting', handleWaiting);
        video.removeEventListener('pause', handlePause);
        video.removeEventListener('timeupdate', handleTimeUpdate);
        video.removeAttribute('src');
        video.load();
      };
    }

    // Live TV Stream Playback
    if (!channel || !activeStream) return;

    const streamUrl = useProxy
      ? `/api/stream-proxy?streamId=${encodeURIComponent(activeStream.id)}`
      : activeStream.url;

    const isLikelyDirectMedia = /\.(mp4|webm|ogg)(\?.*)?$/i.test(activeStream.url);

    const triggerProxyOrError = (reason: string) => {
      if (cancelled) return;
      if (!useProxy) {
        setUseProxy(true);
        return;
      }

      const failKey = `${channel.id}:${activeStream.id}`;
      if (!failedStreamKeysRef.current.has(failKey)) {
        failedStreamKeysRef.current.add(failKey);
        onStreamFailed?.(channel, activeStream.id);
      }

      const nextWorkingIndex = channel.streams.findIndex(
        (s, idx) => idx !== streamIndex && !failedStreamKeysRef.current.has(`${channel.id}:${s.id}`),
      );
      if (nextWorkingIndex !== -1) {
        const nextStream = channel.streams[nextWorkingIndex];
        setStreamIndex(nextWorkingIndex);
        setUseProxy(window.location.protocol === 'https:' && !nextStream.isHttps);
        return;
      }

      setPlaybackState('error');
      setErrorMessage(reason);
    };

    if (!isLikelyDirectMedia && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        maxBufferLength: 30,
        manifestLoadingTimeOut: 12000,
        levelLoadingTimeOut: 12000,
      });
      hlsRef.current = hls;

      hls.loadSource(streamUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (cancelled) return;
        video.volume = volume;
        video.muted = isMuted;
        video.play().catch(() => {
          if (!cancelled) {
            video.muted = true;
            setIsMuted(true);
            video.play().catch(() => {
              if (!cancelled) setPlaybackState('paused');
            });
          }
        });
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (cancelled || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }
        cleanupHls();
        triggerProxyOrError('تعذر تشغيل البث المباشر حالياً (قد يكون المصدر متوقفاً أو محجوباً جغرافياً).');
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl') || isLikelyDirectMedia) {
      video.src = streamUrl;
      video.volume = volume;
      video.muted = isMuted;
      const onError = () => {
        triggerProxyOrError('تعذر تحميل ملف الفيديو من هذا المصدر.');
      };
      video.addEventListener('error', onError, { once: true });
      video.play().catch(() => {
        if (!cancelled) setPlaybackState('paused');
      });
    } else {
      setPlaybackState('error');
      setErrorMessage('المتصفح لا يدعم صيغة هذا البث.');
    }

    return () => {
      cancelled = true;
      video.removeEventListener('playing', handlePlaying);
      video.removeEventListener('waiting', handleWaiting);
      video.removeEventListener('pause', handlePause);
      video.removeEventListener('timeupdate', handleTimeUpdate);
      cleanupHls();
      video.removeAttribute('src');
      video.load();
    };
  }, [channel?.id, activeStream?.id, activeMovie?.movie.id, activeMovie?.stream.streamUrl, useProxy, retrySeed]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !isMuted;
    video.muted = nextMuted;
    setIsMuted(nextMuted);
  };

  const handleVolumeChange = (nextVol: number) => {
    const video = videoRef.current;
    setVolume(nextVol);
    if (video) {
      video.volume = nextVol;
      if (nextVol > 0 && isMuted) {
        video.muted = false;
        setIsMuted(false);
      }
    }
  };

  const handleSeek = (nextTime: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const toggleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen().catch(() => {});
    }
  };

  const togglePip = () => {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled) return;
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
    } else {
      video.requestPictureInPicture().catch(() => {});
    }
  };

  const handleSwitchStream = (idx: number) => {
    const nextStream = channel?.streams[idx];
    if (!nextStream) return;
    setStreamIndex(idx);
    setErrorMessage(null);
    setUseProxy(window.location.protocol === 'https:' && !nextStream.isHttps);
  };

  return (
    <section
      aria-label="مشغل البث المباشر والأفلام"
      className="bg-[#11151C] border border-white/[0.08] rounded-xl overflow-hidden"
    >
      {/* 16:9 Broadcast Stage */}
      <div
        ref={containerRef}
        className="relative aspect-video w-full bg-[#06080B] overflow-hidden"
      >
        {!hasMedia ? (
          <div className="relative h-full w-full">
            <img
              src={STANDBY_IMAGE}
              alt="استوديو البث التلفزيوني العالمي"
              className="h-full w-full object-cover opacity-80"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#090B0F] via-[#090B0F]/65 to-black/30" />
            <div className="absolute inset-0 flex flex-col justify-end p-6 sm:p-8 lg:p-10">
              <div className="max-w-xl space-y-3">
                <p className="text-xs font-medium text-amber-400">
                  دليل القنوات والأفلام المجانية حول العالم
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-white leading-snug text-balance">
                  اختر أي قناة أو فيلم مجاني لبدء المشاهدة المباشرة
                </h1>
                <p className="text-sm text-slate-300 leading-relaxed">
                  تصفح آلاف القنوات المجانية مصنفة حسب الدولة والتصنيف، أو شاهد الأفلام المجانية المعروضة على الإنترنت.
                </p>
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={onRandomChannel}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Shuffle className="w-4 h-4" />
                    <span>تشغيل قناة عشوائية</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              playsInline
              className="h-full w-full object-contain bg-black"
              onClick={togglePlay}
            />

            {/* Loading Overlay */}
            {playbackState === 'loading' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/55 backdrop-blur-[2px] pointer-events-none">
                <Loader2 className="w-9 h-9 text-amber-400 animate-spin mb-3" />
                <p className="text-sm font-medium text-slate-200">
                  {activeMovie
                    ? `جاري تحميل فيلم ${activeMovie.movie.title}...`
                    : `جاري الاتصال ببث ${channel?.name}...`}
                </p>
                {!isMovieMode && useProxy && (
                  <p className="text-xs text-slate-400 mt-1">
                    جاري التمرير عبر خادم البث الآمن
                  </p>
                )}
              </div>
            )}

            {/* Error Overlay */}
            {playbackState === 'error' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#090B0F]/92 p-6 text-center">
                <div className="w-12 h-12 rounded-full bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 mb-3">
                  <AlertTriangle className="w-6 h-6" />
                </div>
                <h2 className="font-display text-lg font-semibold text-white mb-1">
                  تعذر تشغيل هذا المصدر
                </h2>
                <p className="text-sm text-slate-400 max-w-md mb-5">
                  {errorMessage}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setRetrySeed((s) => s + 1)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>إعادة المحاولة</span>
                  </button>

                  {!isMovieMode && channel && channel.streams.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        handleSwitchStream((streamIndex + 1) % channel.streams.length)
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>تجربة المصدر البديل ({((streamIndex + 1) % channel.streams.length) + 1})</span>
                    </button>
                  )}

                  {!isMovieMode && (
                    <button
                      type="button"
                      onClick={onNextChannel}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-white/15 hover:bg-white/5 text-slate-200 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>القناة التالية</span>
                    </button>
                  )}

                  {!isMovieMode && channel?.website && (
                    <a
                      href={channel.website}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-white/15 hover:bg-white/5 text-slate-300 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>الموقع الرسمي</span>
                    </a>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Movie Timeline Seek Bar */}
      {activeMovie && (
        <div className="border-t border-white/[0.08] px-4 py-2 sm:px-5 flex items-center gap-3 bg-[#0C0F14]">
          <span className="font-mono tabular-nums text-[11px] text-slate-400 w-14 text-left shrink-0">
            {formatTime(currentTime)}
          </span>
          <input
            type="range"
            min={0}
            max={duration > 0 ? duration : 100}
            step={1}
            value={Math.min(currentTime, duration || 100)}
            onChange={(e) => handleSeek(Number(e.target.value))}
            aria-label="شريط تقديم الفيلم"
            className="flex-1 accent-sky-400 cursor-pointer"
          />
          <span className="font-mono tabular-nums text-[11px] text-slate-400 w-14 text-right shrink-0">
            {formatTime(duration)}
          </span>
        </div>
      )}

      {/* Player Telemetry & Controls Bar */}
      {hasMedia && (
        <div className="border-t border-white/[0.08] px-4 py-3.5 sm:px-5 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-4">
            {/* Active Media Identity */}
            {activeMovie ? (
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="h-10 w-12 rounded-lg bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-300 shrink-0">
                  <Film className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 dir="auto" className="font-display text-base sm:text-lg font-semibold text-white truncate">
                    {activeMovie.movie.title}
                  </h2>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400 mt-0.5">
                    <span className="text-sky-400 font-medium">{activeMovie.movie.genre}</span>
                    {activeMovie.movie.year && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{activeMovie.movie.year}</span>
                      </>
                    )}
                    {activeMovie.stream.quality && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-sky-300">
                          {activeMovie.stream.quality}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            ) : channel ? (
              <div className="flex items-center gap-3.5 min-w-0">
                <ChannelLogo src={channel.logo} name={channel.name} size="sm" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <h2 className="font-display text-base sm:text-lg font-semibold text-white truncate">
                      {channel.name}
                    </h2>
                    {playbackState === 'playing' && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400 whitespace-nowrap shrink-0">
                        <span className="w-2 h-2 rounded-full bg-rose-500" aria-hidden="true" />
                        <span>مباشر</span>
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400 mt-0.5">
                    <span>{channel.countryFlag}</span>
                    <span>{channel.countryNameAr}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {channel.categories.map((c) => getCategoryNameAr(c)).join('، ')}
                    </span>
                    {channel.contentRating === 'movies_clips' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-sky-400">أفلام ومقاطع</span>
                      </>
                    )}
                    {channel.isGeoRestricted && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-violet-300">
                          {channel.hasOpenStream
                            ? 'مشفرة إقليمياً (يتوفر مصدر مفتوح)'
                            : 'مشفرة إقليمياً (قد تفتح في دول أخرى)'}
                        </span>
                      </>
                    )}
                    {activeStream?.quality && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-amber-400/90">
                          {activeStream.quality}
                        </span>
                      </>
                    )}
                    {useProxy && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-400">بث عبر الوسيط</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            ) : null}

            {/* Playback & Zapping Controls */}
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={playbackState === 'playing' ? 'إيقاف مؤقت' : 'تشغيل'}
                className="p-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white transition-colors cursor-pointer"
              >
                {playbackState === 'playing' ? (
                  <Pause className="w-4 h-4" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
              </button>

              <div className="flex items-center gap-1.5 bg-white/[0.04] border border-white/[0.06] rounded-lg px-2 py-1">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={isMuted ? 'إلغاء كتم الصوت' : 'كتم الصوت'}
                  className="p-1 text-slate-300 hover:text-white transition-colors cursor-pointer"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={isMuted ? 0 : volume}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  aria-label="مستوى الصوت"
                  className="w-16 accent-amber-500 cursor-pointer"
                />
              </div>

              {!isMovieMode && channel && (
                <>
                  <button
                    type="button"
                    onClick={onPrevChannel}
                    title="القناة السابقة"
                    aria-label="القناة السابقة"
                    className="p-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 transition-colors cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={onNextChannel}
                    title="القناة التالية"
                    aria-label="القناة التالية"
                    className="p-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 transition-colors cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleFavorite(channel.id)}
                    aria-label={isFavorite ? 'إزالة من المفضلة' : 'إضافة للمفضلة'}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isFavorite
                        ? 'bg-amber-500/15 text-amber-300 border border-amber-500/35'
                        : 'bg-white/[0.06] hover:bg-white/[0.12] text-slate-200'
                    }`}
                  >
                    <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'fill-amber-400 text-amber-400' : ''}`} />
                    <span>{isFavorite ? 'في المفضلة' : 'مفضلة'}</span>
                  </button>
                </>
              )}

              {document.pictureInPictureEnabled && (
                <button
                  type="button"
                  onClick={togglePip}
                  title="صورة داخل صورة"
                  aria-label="صورة داخل صورة"
                  className="p-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 transition-colors cursor-pointer"
                >
                  <PictureInPicture2 className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={toggleFullscreen}
                title="ملء الشاشة"
                aria-label="ملء الشاشة"
                className="p-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 transition-colors cursor-pointer"
              >
                <Maximize className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Multi-source switcher when a channel has multiple streams */}
          {!isMovieMode && channel && channel.streams.length > 1 && (
            <div className="flex items-center gap-2 pt-2 border-t border-white/[0.06] overflow-x-auto">
              <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">
                مصادر البث المتاحة:
              </span>
              <div className="flex items-center gap-1.5">
                {channel.streams.map((s, idx) => {
                  const isGeo =
                    s.labels.some((l) => l.toLowerCase().includes('geo-block')) ||
                    Boolean(s.title && /geo[-\s]?block/i.test(s.title));
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => handleSwitchStream(idx)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        idx === streamIndex
                          ? 'bg-amber-500 text-slate-950 font-semibold'
                          : 'bg-white/[0.05] text-slate-300 hover:bg-white/[0.1]'
                      }`}
                    >
                      <span className="tabular-nums">مصدر {idx + 1}</span>
                      {s.quality ? ` (${s.quality})` : ''}
                      {channel.isGeoRestricted ? (isGeo ? ' · مقيد إقليمياً' : ' · مفتوح') : ''}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
