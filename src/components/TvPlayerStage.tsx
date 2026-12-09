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
  Minimize,
  PictureInPicture2,
  Play,
  Pause,
  RefreshCw,
  Shuffle,
  Tv,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getCategoryNameAr } from '../data/translations';
import type { ActiveIptvPlayback, FreeMovie, MovieStreamInfo, TvChannel } from '../types/tv';
import { ChannelLogo } from './ChannelLogo';

export interface ActiveMoviePlayback {
  movie: FreeMovie;
  stream: MovieStreamInfo;
}

interface TvPlayerStageProps {
  channel: TvChannel | null;
  activeMovie: ActiveMoviePlayback | null;
  activeIptv: ActiveIptvPlayback | null;
  isFavorite: boolean;
  onToggleFavorite: (channelId: string) => void;
  onNextChannel: () => void;
  onPrevChannel: () => void;
  onRandomChannel: () => void;
  onStreamFailed?: (channel: TvChannel, streamId: string) => void;
}

type PlaybackState = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

interface WebkitFullscreenElement extends HTMLDivElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

interface WebkitFullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface WebkitVideoElement extends HTMLVideoElement {
  webkitEnterFullscreen?: () => void;
}

const STANDBY_IMAGE = '/src/assets/images/broadcast_standby_stage_1796499004806.jpg';

function isYoutubeEmbedUrl(url: string): boolean {
  return url.startsWith('https://www.youtube.com/embed/');
}

function formatMediaTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function TvPlayerStage({
  channel,
  activeMovie,
  activeIptv,
  isFavorite,
  onToggleFavorite,
  onNextChannel,
  onPrevChannel,
  onRandomChannel,
  onStreamFailed,
}: TvPlayerStageProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageSectionRef = useRef<HTMLElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const failedStreamKeysRef = useRef<Set<string>>(new Set());

  const [streamIndex, setStreamIndex] = useState(0);
  const [useProxy, setUseProxy] = useState(false);
  const [playbackState, setPlaybackState] = useState<PlaybackState>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(0.85);
  const [retrySeed, setRetrySeed] = useState(0);
  const [standbyImgFailed, setStandbyImgFailed] = useState(false);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isPseudoFullscreen, setIsPseudoFullscreen] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  // Track native fullscreen changes and Escape key for pseudo-fullscreen fallback
  useEffect(() => {
    const doc = document as WebkitFullscreenDocument;
    const handleFsChange = () => {
      const active = Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
      setIsNativeFullscreen(active);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsPseudoFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  // Reset stream index & proxy mode when channel changes
  useEffect(() => {
    setStreamIndex(0);
    setErrorMessage(null);
    setCurrentTime(0);
    setDuration(0);
    if (channel && channel.streams[0]) {
      const shouldStartProxied =
        window.location.protocol === 'https:' && !channel.streams[0].isHttps;
      setUseProxy(shouldStartProxied);
    } else {
      setUseProxy(false);
    }
  }, [channel?.id]);

  // Reset time state when switching IPTV media
  useEffect(() => {
    setErrorMessage(null);
    setCurrentTime(0);
    setDuration(0);
  }, [activeIptv?.id, activeIptv?.streamUrl]);

  const activeStream = channel ? channel.streams[streamIndex] || channel.streams[0] : null;
  const isMovieMode = Boolean(activeMovie);
  const isIptvMode = Boolean(activeIptv);

  const activeYoutubeUrl =
    activeMovie && isYoutubeEmbedUrl(activeMovie.stream.streamUrl)
      ? activeMovie.stream.streamUrl
      : !activeMovie && !activeIptv && activeStream && isYoutubeEmbedUrl(activeStream.url)
        ? activeStream.url
        : null;
  const isYoutubePlayback = Boolean(activeYoutubeUrl);
  const isYoutubeMovie = Boolean(activeMovie && isYoutubePlayback);
  const hasMedia = Boolean(activeIptv || activeMovie || (channel && activeStream));

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !hasMedia || isYoutubePlayback) {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      setPlaybackState(isYoutubePlayback ? 'playing' : 'idle');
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
      if (!cancelled) setCurrentTime(video.currentTime || 0);
    };
    const handleDurationChange = () => {
      if (!cancelled && Number.isFinite(video.duration)) {
        setDuration(video.duration);
      }
    };

    video.addEventListener('playing', handlePlaying);
    video.addEventListener('waiting', handleWaiting);
    video.addEventListener('pause', handlePause);
    video.addEventListener('timeupdate', handleTimeUpdate);
    video.addEventListener('durationchange', handleDurationChange);

    // Case A: Xtream IPTV Playback (Live / VOD Movie / Series Episode)
    if (activeIptv) {
      const targetUrl = activeIptv.streamUrl;
      const ext = activeIptv.extension.toLowerCase();
      const isDirectVideo =
        ['mp4', 'mkv', 'webm', 'ogg', 'mov'].includes(ext) &&
        !/\.m3u8(\?|$)/i.test(targetUrl);

      if (!isDirectVideo && Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: activeIptv.isLive,
          maxBufferLength: activeIptv.isLive ? 30 : 45,
          manifestLoadingTimeOut: 15000,
          levelLoadingTimeOut: 15000,
        });
        hlsRef.current = hls;
        hls.loadSource(targetUrl);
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

        let mediaRecoverAttempts = 0;
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (cancelled || !data.fatal) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoverAttempts < 2) {
            mediaRecoverAttempts++;
            hls.recoverMediaError();
            return;
          }
          cleanupHls();
          setPlaybackState('error');
          setErrorMessage('تعذر تشغيل بث IPTV من هذا الخادم حالياً. جرب إعادة المحاولة أو اختيار محتوى آخر.');
        });
      } else {
        video.src = targetUrl;
        video.volume = volume;
        video.muted = isMuted;
        const onError = () => {
          if (!cancelled) {
            setPlaybackState('error');
            setErrorMessage(
              ext === 'mkv'
                ? 'تعذر تشغيل ملف MKV مباشرة داخل هذا المتصفح، أو تعذر الوصول لرابط الخادم.'
                : 'تعذر تشغيل ملف الفيديو من خادم IPTV حالياً.',
            );
          }
        };
        video.addEventListener('error', onError, { once: true });
        video.play().catch(() => {
          if (!cancelled) {
            video.muted = true;
            setIsMuted(true);
            video.play().catch(() => {
              if (!cancelled) setPlaybackState('paused');
            });
          }
        });
      }

      return () => {
        cancelled = true;
        video.removeEventListener('playing', handlePlaying);
        video.removeEventListener('waiting', handleWaiting);
        video.removeEventListener('pause', handlePause);
        video.removeEventListener('timeupdate', handleTimeUpdate);
        video.removeEventListener('durationchange', handleDurationChange);
        cleanupHls();
        video.removeAttribute('src');
        video.load();
      };
    }

    // Case B: Public Live TV Stream Playback
    if (!channel || !activeStream) {
      return () => {
        cancelled = true;
        video.removeEventListener('playing', handlePlaying);
        video.removeEventListener('waiting', handleWaiting);
        video.removeEventListener('pause', handlePause);
        video.removeEventListener('timeupdate', handleTimeUpdate);
        video.removeEventListener('durationchange', handleDurationChange);
      };
    }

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

      let mediaRecoverAttempts = 0;
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (cancelled || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoverAttempts < 2) {
          mediaRecoverAttempts++;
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
      video.removeEventListener('durationchange', handleDurationChange);
      cleanupHls();
      video.removeAttribute('src');
      video.load();
    };
  }, [
    channel?.id,
    activeStream?.id,
    activeIptv?.id,
    activeIptv?.streamUrl,
    isYoutubePlayback,
    useProxy,
    retrySeed,
  ]);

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
    if (!video || !Number.isFinite(nextTime)) return;
    video.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const toggleFullscreen = () => {
    const doc = document as WebkitFullscreenDocument;
    if (doc.fullscreenElement || doc.webkitFullscreenElement) {
      if (typeof doc.exitFullscreen === 'function') {
        doc.exitFullscreen().catch(() => {});
      } else if (typeof doc.webkitExitFullscreen === 'function') {
        Promise.resolve(doc.webkitExitFullscreen()).catch(() => {});
      }
      return;
    }

    if (isPseudoFullscreen) {
      setIsPseudoFullscreen(false);
      return;
    }

    const el = (stageSectionRef.current || containerRef.current) as WebkitFullscreenElement | null;
    const video = videoRef.current as WebkitVideoElement | null;

    if (el && typeof el.requestFullscreen === 'function') {
      el.requestFullscreen().catch(() => {
        setIsPseudoFullscreen(true);
      });
      return;
    }

    if (el && typeof el.webkitRequestFullscreen === 'function') {
      try {
        Promise.resolve(el.webkitRequestFullscreen()).catch(() => {
          setIsPseudoFullscreen(true);
        });
      } catch {
        setIsPseudoFullscreen(true);
      }
      return;
    }

    if (video && typeof video.webkitEnterFullscreen === 'function') {
      try {
        video.webkitEnterFullscreen();
        return;
      } catch {
        // Fall through to pseudo-fullscreen
      }
    }

    setIsPseudoFullscreen(true);
  };

  const togglePip = () => {
    const video = videoRef.current;
    if (
      !video ||
      typeof document === 'undefined' ||
      !('pictureInPictureEnabled' in document) ||
      !document.pictureInPictureEnabled ||
      typeof video.requestPictureInPicture !== 'function'
    ) {
      return;
    }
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

  const isAnyFullscreen = isNativeFullscreen || isPseudoFullscreen;
  const canSeekVod =
    Boolean(activeIptv && !activeIptv.isLive) && Number.isFinite(duration) && duration > 0;
  const supportsPip =
    typeof document !== 'undefined' &&
    'pictureInPictureEnabled' in document &&
    Boolean(document.pictureInPictureEnabled);

  return (
    <section
      ref={stageSectionRef}
      aria-label="مشغل البث المباشر والأفلام"
      className={
        isPseudoFullscreen
          ? 'fixed inset-0 z-50 bg-[#05070A] flex flex-col justify-between overflow-hidden'
          : 'bg-white dark:bg-[#0D1118] border border-slate-200 dark:border-white/[0.08] rounded-2xl overflow-hidden shadow-lg shadow-slate-900/5 dark:shadow-2xl dark:shadow-black/40 transition-colors'
      }
    >
      {/* 16:9 Broadcast Stage */}
      <div
        ref={containerRef}
        className={
          isPseudoFullscreen
            ? 'relative flex-1 w-full bg-black overflow-hidden flex items-center justify-center'
            : 'relative aspect-video w-full bg-[#05070A] overflow-hidden'
        }
      >
        {!hasMedia ? (
          <div className="relative h-full w-full">
            {!standbyImgFailed ? (
              <img
                src={STANDBY_IMAGE}
                alt="استوديو البث التلفزيوني العالمي"
                referrerPolicy="no-referrer"
                onError={() => setStandbyImgFailed(true)}
                className="h-full w-full object-cover opacity-75"
              />
            ) : (
              <div className="h-full w-full bg-gradient-to-br from-[#121824] via-[#0B0F16] to-[#06080C]" />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#07090D] via-[#07090D]/70 to-black/30" />
            <div className="absolute inset-0 flex flex-col justify-end p-6 sm:p-8 lg:p-10">
              <div className="max-w-2xl space-y-3">
                <p className="text-xs font-medium text-amber-400 tracking-wide">
                  استوديو البث المباشر · IPTV · أفلام يوتيوب · المباريات
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-white leading-snug text-balance">
                  اختر أي قناة أو سيرفر IPTV أو فيلم لبدء البث الفوري
                </h1>
                <p className="text-sm text-slate-300 leading-relaxed max-w-xl">
                  منصة موحدة تجمع القنوات العالمية والعربية المجانية، واشتراك IPTV الخاص بك بكامل تصنيفاته، ومواعيد المباريات المباشرة بتوقيت مكة.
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
        ) : isYoutubePlayback && activeYoutubeUrl ? (
          <iframe
            key={activeYoutubeUrl}
            src={activeYoutubeUrl}
            title={activeMovie ? activeMovie.movie.title : channel?.name || 'بث مباشر'}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            className="h-full w-full border-0 bg-black"
          />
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
                <p className="text-sm font-medium text-slate-200 px-4 text-center">
                  {activeIptv
                    ? `جاري تشغيل ${activeIptv.title}...`
                    : activeMovie
                      ? `جاري تحميل فيلم ${activeMovie.movie.title}...`
                      : `جاري الاتصال ببث ${channel?.name}...`}
                </p>
                {!isMovieMode && !isIptvMode && useProxy && (
                  <p className="text-xs text-slate-400 mt-1">
                    جاري التمرير عبر خادم البث الآمن
                  </p>
                )}
              </div>
            )}

            {/* Error Overlay */}
            {playbackState === 'error' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#07090D]/92 p-6 text-center">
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

                  {!isMovieMode && !isIptvMode && channel && channel.streams.length > 1 && (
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

                  {!isMovieMode && (channel || isIptvMode) && (
                    <button
                      type="button"
                      onClick={onNextChannel}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-white/15 hover:bg-white/5 text-slate-200 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>التالي</span>
                    </button>
                  )}

                  {!isMovieMode && !isIptvMode && channel?.website && (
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

      {/* VOD Seek Bar when watching IPTV VOD Movie / Episode */}
      {canSeekVod && (
        <div className="px-4 sm:px-5 pt-2.5 pb-1 border-t border-slate-200 dark:border-white/[0.06] bg-slate-50 dark:bg-[#0B0E14] flex items-center gap-3">
          <span className="font-mono tabular-nums text-[11px] text-slate-700 dark:text-slate-300 w-14 text-right shrink-0">
            {formatMediaTime(currentTime)}
          </span>
          <input
            type="range"
            min={0}
            max={Math.floor(duration)}
            step={1}
            value={Math.min(Math.floor(currentTime), Math.floor(duration))}
            onChange={(e) => handleSeek(Number(e.target.value))}
            aria-label="تقديم أو ترجيع الفيديو"
            className="flex-1 h-1.5 accent-indigo-600 dark:accent-indigo-400 cursor-pointer"
          />
          <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 w-14 text-left shrink-0">
            {formatMediaTime(duration)}
          </span>
        </div>
      )}

      {/* Player Controls Bar */}
      {hasMedia && (
        <div className="border-t border-slate-200 dark:border-white/[0.08] px-4 py-3.5 sm:px-5 flex flex-col gap-3 bg-white dark:bg-[#0D1118] transition-colors">
          <div className="flex flex-wrap items-center justify-between gap-4">
            {/* Active Media Identity */}
            {activeIptv ? (
              <div className="flex items-center gap-3.5 min-w-0">
                <ChannelLogo src={activeIptv.poster} name={activeIptv.title} size="sm" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <h2 dir="auto" className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-white truncate">
                      {activeIptv.title}
                    </h2>
                    {activeIptv.isLive && playbackState === 'playing' && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 whitespace-nowrap shrink-0">
                        <span className="w-2 h-2 rounded-full bg-rose-500" aria-hidden="true" />
                        <span>مباشر</span>
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    <span className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-300 font-medium">
                      <Tv className="w-3 h-3" />
                      <span>IPTV</span>
                    </span>
                    {activeIptv.subtitle && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{activeIptv.subtitle}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="font-mono uppercase text-slate-700 dark:text-slate-300">
                      {activeIptv.extension}
                    </span>
                  </div>
                </div>
              </div>
            ) : activeMovie ? (
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="h-10 w-12 rounded-lg bg-sky-100 dark:bg-sky-500/15 border border-sky-200 dark:border-sky-500/30 flex items-center justify-center text-sky-700 dark:text-sky-300 shrink-0">
                  <Film className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 dir="auto" className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-white truncate">
                    {activeMovie.movie.title}
                  </h2>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    <span className="text-sky-700 dark:text-sky-400 font-medium">{activeMovie.movie.genre}</span>
                    {activeMovie.movie.durationText && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {activeMovie.movie.durationText}
                        </span>
                      </>
                    )}
                    {activeMovie.movie.channelName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{activeMovie.movie.channelName}</span>
                      </>
                    )}
                    {activeMovie.movie.publishedLabelAr ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{activeMovie.movie.publishedLabelAr}</span>
                      </>
                    ) : activeMovie.movie.year ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{activeMovie.movie.year}</span>
                      </>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : channel ? (
              <div className="flex items-center gap-3.5 min-w-0">
                <ChannelLogo src={channel.logo} name={channel.name} size="sm" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <h2 className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-white truncate">
                      {channel.name}
                    </h2>
                    {playbackState === 'playing' && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 whitespace-nowrap shrink-0">
                        <span className="w-2 h-2 rounded-full bg-rose-500" aria-hidden="true" />
                        <span>مباشر</span>
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    <span>{channel.countryFlag}</span>
                    <span>{channel.countryNameAr}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {channel.categories.map((c) => getCategoryNameAr(c)).join('، ')}
                    </span>
                    {channel.contentRating === 'movies_clips' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-sky-700 dark:text-sky-400">أفلام ومقاطع</span>
                      </>
                    )}
                    {activeStream?.quality && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400/90">
                          {activeStream.quality}
                        </span>
                      </>
                    )}
                    {useProxy && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-500 dark:text-slate-400">بث عبر الوسيط</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            ) : null}

            {/* Playback & Zapping Controls */}
            {isYoutubeMovie && activeMovie ? (
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={onRandomChannel}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-600 dark:bg-sky-500 hover:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Shuffle className="w-3.5 h-3.5" />
                  <span>فيلم عشوائي</span>
                </button>
                <a
                  href={`https://www.youtube.com/watch?v=${encodeURIComponent(activeMovie.movie.id)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 dark:bg-white/[0.06] hover:bg-slate-200 dark:hover:bg-white/[0.12] text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>مشاهدة على يوتيوب</span>
                </a>
              </div>
            ) : (
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {!isYoutubePlayback && (
                  <>
                    <button
                      type="button"
                      onClick={togglePlay}
                      aria-label={playbackState === 'playing' ? 'إيقاف مؤقت' : 'تشغيل'}
                      className="p-2 rounded-lg bg-slate-100 dark:bg-white/[0.06] hover:bg-slate-200 dark:hover:bg-white/[0.12] text-slate-800 dark:text-white transition-colors cursor-pointer"
                    >
                      {playbackState === 'playing' ? (
                        <Pause className="w-4 h-4" />
                      ) : (
                        <Play className="w-4 h-4" />
                      )}
                    </button>

                    <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.06] rounded-lg px-2 py-1">
                      <button
                        type="button"
                        onClick={toggleMute}
                        aria-label={isMuted ? 'إلغاء كتم الصوت' : 'كتم الصوت'}
                        className="p-1 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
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
                  </>
                )}

                {!isMovieMode && (channel || activeIptv) && (
                  <>
                    <button
                      type="button"
                      onClick={onPrevChannel}
                      title="السابق"
                      aria-label="السابق"
                      className="p-2 rounded-lg bg-slate-100 dark:bg-white/[0.06] hover:bg-slate-200 dark:hover:bg-white/[0.12] text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={onNextChannel}
                      title="التالي"
                      aria-label="التالي"
                      className="p-2 rounded-lg bg-slate-100 dark:bg-white/[0.06] hover:bg-slate-200 dark:hover:bg-white/[0.12] text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                  </>
                )}

                {!isMovieMode && !isIptvMode && channel && (
                  <button
                    type="button"
                    onClick={() => onToggleFavorite(channel.id)}
                    aria-label={isFavorite ? 'إزالة من المفضلة' : 'إضافة للمفضلة'}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isFavorite
                        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35'
                        : 'bg-slate-100 dark:bg-white/[0.06] hover:bg-slate-200 dark:hover:bg-white/[0.12] text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400' : ''}`} />
                    <span>{isFavorite ? 'في المفضلة' : 'مفضلة'}</span>
                  </button>
                )}

                {!isYoutubePlayback && supportsPip && (
                  <button
                    type="button"
                    onClick={togglePip}
                    title="صورة داخل صورة"
                    aria-label="صورة داخل صورة"
                    className="p-2 rounded-lg bg-slate-100 dark:bg-white/[0.06] hover:bg-slate-200 dark:hover:bg-white/[0.12] text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                  >
                    <PictureInPicture2 className="w-4 h-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={toggleFullscreen}
                  title={isAnyFullscreen ? 'إنهاء ملء الشاشة' : 'ملء الشاشة'}
                  aria-label={isAnyFullscreen ? 'إنهاء ملء الشاشة' : 'ملء الشاشة'}
                  className="p-2 rounded-lg bg-slate-100 dark:bg-white/[0.06] hover:bg-slate-200 dark:hover:bg-white/[0.12] text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                >
                  {isAnyFullscreen ? (
                    <Minimize className="w-4 h-4" />
                  ) : (
                    <Maximize className="w-4 h-4" />
                  )}
                </button>
              </div>
            )}
          </div>

          {/* Multi-source switcher when a public channel has multiple streams */}
          {!isMovieMode && !isIptvMode && channel && channel.streams.length > 1 && (
            <div className="flex items-center gap-2 pt-2 border-t border-slate-200 dark:border-white/[0.06] overflow-x-auto">
              <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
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
                          : 'bg-slate-100 dark:bg-white/[0.05] text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/[0.1]'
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
