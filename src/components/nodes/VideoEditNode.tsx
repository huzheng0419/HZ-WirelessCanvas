import { memo, useEffect, useRef, useState } from 'react';
import { Handle, Position, useReactFlow, type Node, type NodeProps } from '@xyflow/react';
import { Clapperboard, Download, Expand, Film, MoreVertical, Plus, Send, SlidersHorizontal, UserRound } from 'lucide-react';
import LoopingVideo from '../LoopingVideo';
import { useUpdateNodeData } from './useUpdateNodeData';
import { useUpstreamMaterials } from './useUpstreamMaterials';
import { placeSingleNode } from '../../utils/nodePlacement';
import { useRunBusStore } from '../../stores/runBus';

const VIDEO_WIDTH = 436;
const VIDEO_HEIGHT = 350;

function formatTime(seconds: number) {
  const value = Math.max(0, Math.round(seconds));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}

/** LibTV 风格的短视频片段重拍 / 智能续写工作节点。 */
const VideoEditNode = ({ id, data, selected }: NodeProps) => {
  const update = useUpdateNodeData(id);
  const rf = useReactFlow();
  const upstream = useUpstreamMaterials(id);
  const d = (data as any) || {};
  const videoUrl = String(d.videoUrl || d.videoUrls?.[0] || upstream.videos[0] || '');
  const [titleEditing, setTitleEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState(String(d.label || '短视频-片段重拍'));
  const [duration, setDuration] = useState(Number(d.durationSeconds) || 0);
  const [currentTime, setCurrentTime] = useState(Number(d.currentTime) || 0);
  const [rangeStart, setRangeStart] = useState(Number(d.rangeStart) || 0);
  const [rangeEnd, setRangeEnd] = useState(Number(d.rangeEnd) || 0);
  const [draggingMarker, setDraggingMarker] = useState<'start' | 'end' | null>(null);
  const timelineDragRef = useRef<'start' | 'end' | 'move' | 'playhead' | null>(null);
  const timelineTrackRef = useRef<HTMLDivElement | null>(null);
  const timelineStateRef = useRef({ duration: 0, start: 0, end: 0, current: 0 });
  const [prompt, setPrompt] = useState(String(d.prompt || ''));
  const [busy, setBusy] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!titleEditing) setTitleDraft(String(d.label || '短视频-片段重拍'));
  }, [d.label, titleEditing]);

  const saveTitle = () => {
    update({ label: titleDraft.trim() || '短视频-片段重拍' });
    setTitleEditing(false);
  };

  const effectiveDuration = duration || Number(d.durationSeconds) || 102.7;
  const safeStart = Math.max(0, Math.min(rangeStart, effectiveDuration));
  const safeEnd = Math.max(safeStart, Math.min(rangeEnd || Math.min(effectiveDuration, safeStart + 5), effectiveDuration));
  const segmentLabel = `${formatTime(safeStart)}–${formatTime(safeEnd)}`;
  const markerA = `${(safeStart / effectiveDuration) * 100}%`;
  const markerB = `${(safeEnd / effectiveDuration) * 100}%`;
  const rangeWidth = `${Math.max(0, ((safeEnd - safeStart) / effectiveDuration) * 100)}%`;
  const thumbnail = d.previewUrl || d.thumbnailUrl || '';

  // Keep the drag listener independent from ReactFlow's event delegation.  The
  // browser can move a captured pointer outside the narrow handle, so the
  // latest timeline values live in refs while the window listener is active.
  timelineStateRef.current = {
    duration: effectiveDuration,
    start: safeStart,
    end: safeEnd,
    current: currentTime,
  };

  const submit = async () => {
    if (!videoUrl || busy) return;
    setBusy(true);
    const nodeId = `seedance-edit-${id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const me = rf.getNode(id);
    const baseX = (me?.position?.x ?? 0) + ((me as any)?.measured?.width || VIDEO_WIDTH) + 80;
    const baseY = me?.position?.y ?? 0;
    const finalPrompt = [
      d.action === 'extend' ? '智能续写' : '片段重拍',
      prompt.trim(),
      `只处理视频 1 中的 ${segmentLabel}，保持该时间段之外的内容、人物、镜头和整体时长不变。`,
    ].filter(Boolean).join('，');

    const seedanceNode: Node = {
      id: nodeId,
      type: 'seedance-2-5',
      position: placeSingleNode(baseX, baseY, 'seedance-2-5', rf.getNodes(), { source: `placement:video-edit:${id}` }),
      data: {
        seedanceVersion: '2.5',
        model: 'doubao-seedance-2-5-260628',
        providerSource: 'volcengine',
        providerId: 'volcengine',
        providerModel: 'doubao-seedance-2-5-260628',
        duration: d.action === 'extend' ? 4 : -1,
        ratio: 'adaptive',
        resolution: '720p',
        frameMode: 'multiframe',
        generateAudio: true,
        prompt: finalPrompt,
        localRefImages: [],
        localRefVideos: [videoUrl],
        omniReferenceTaskType: d.action === 'extend' ? 'extend' : 'edit',
        segmentRanges: [{ videoIndex: 0, start: safeStart, end: safeEnd }],
        rangeStart: safeStart,
        rangeEnd: safeEnd,
        label: d.action === 'extend' ? '智能续写结果' : '片段重拍结果',
      },
      selected: true,
    };
    rf.addNodes([seedanceNode]);
    rf.setEdges((edges) => [...edges, { id: `e-${id}-${nodeId}`, source: id, target: nodeId, type: 'deletable' }]);
    update({ prompt, rangeStart: safeStart, rangeEnd: safeEnd, durationSeconds: effectiveDuration });
    window.setTimeout(() => useRunBusStore.getState().triggerRun(nodeId), 0);
    setBusy(false);
  };

  const onTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    setCurrentTime(video.currentTime);
    update({ currentTime: video.currentTime });
  };

  type TimelineInputEvent = React.PointerEvent<HTMLElement> | React.MouseEvent<HTMLElement>;

  const timelineValueFromEvent = (event: TimelineInputEvent) => {
    const rect = (timelineTrackRef.current || event.currentTarget).getBoundingClientRect();
    if (!rect.width) return 0;
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    return ratio * effectiveDuration;
  };

  const applyTimelineValue = (mode: 'start' | 'end' | 'move' | 'playhead', value: number) => {
    const timeline = timelineStateRef.current;
    if (mode === 'playhead') {
      const next = Math.max(0, Math.min(value, timeline.duration));
      timeline.current = next;
      setCurrentTime(next);
      if (videoRef.current && Number.isFinite(videoRef.current.duration)) videoRef.current.currentTime = next;
    } else if (mode === 'move') {
      const span = timeline.end - timeline.start;
      let next = value - span / 2;
      if (next < 0) next = 0;
      if (next + span > timeline.duration) next = Math.max(0, timeline.duration - span);
      timeline.start = next;
      timeline.end = next + span;
      setRangeStart(next);
      setRangeEnd(next + span);
    } else if (mode === 'start') {
      const next = Math.min(value, Math.max(0, timeline.end - 0.01));
      timeline.start = next;
      setRangeStart(next);
    } else {
      const next = Math.max(timeline.start + 0.01, Math.min(value, timeline.duration));
      timeline.end = next;
      setRangeEnd(next);
    }
  };

  const applyTimelineClientX = (mode: 'start' | 'end' | 'move' | 'playhead', clientX: number) => {
    const rect = timelineTrackRef.current?.getBoundingClientRect();
    if (!rect?.width) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    applyTimelineValue(mode, ratio * timelineStateRef.current.duration);
  };

  useEffect(() => {
    const onMove = (event: PointerEvent | MouseEvent) => {
      const mode = timelineDragRef.current;
      if (!mode) return;
      event.preventDefault();
      event.stopPropagation();
      applyTimelineClientX(mode, event.clientX);
    };
    const onEnd = (event: PointerEvent | MouseEvent) => {
      const mode = timelineDragRef.current;
      if (!mode) return;
      event.preventDefault();
      event.stopPropagation();
      timelineDragRef.current = null;
      setDraggingMarker(null);
      const timeline = timelineStateRef.current;
      update({ currentTime: timeline.current, rangeStart: timeline.start, rangeEnd: timeline.end, durationSeconds: timeline.duration });
    };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('pointerup', onEnd, true);
    window.addEventListener('mouseup', onEnd, true);
    window.addEventListener('pointercancel', onEnd, true);
    return () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('pointerup', onEnd, true);
      window.removeEventListener('mouseup', onEnd, true);
      window.removeEventListener('pointercancel', onEnd, true);
    };
  }, []);

  const handleTimelinePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const rect = timelineTrackRef.current?.getBoundingClientRect();
    if (!rect?.width) return;
    const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const state = timelineStateRef.current;
    const duration = Math.max(0.01, state.duration);
    const startFraction = state.start / duration;
    const endFraction = state.end / duration;
    // LibTV treats the whole strip as the hit target.  Decide which marker
    // the user meant from proximity, instead of relying on a 6px child button
    // that can be swallowed by the canvas/event layer in embedded browsers.
    const hitRadius = Math.max(0.035, 20 / rect.width);
    let mode: 'start' | 'end' | 'playhead' = 'playhead';
    if (Math.abs(fraction - startFraction) <= hitRadius) mode = 'start';
    else if (Math.abs(fraction - endFraction) <= hitRadius) mode = 'end';
    timelineDragRef.current = mode;
    setDraggingMarker(mode === 'playhead' ? null : mode);
    applyTimelineValue(mode, fraction * duration);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  // Some embedded browsers report native mouse events for a captured drag.
  // Keep the same range state machine on that path so the narrow handles do
  // not lose the drag as soon as the pointer leaves the 12px handle.
  const handleTimelineMouseDown = (event: React.MouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const rect = timelineTrackRef.current?.getBoundingClientRect();
    if (!rect?.width) return;
    const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const state = timelineStateRef.current;
    const duration = Math.max(0.01, state.duration);
    const startFraction = state.start / duration;
    const endFraction = state.end / duration;
    const hitRadius = Math.max(0.035, 20 / rect.width);
    let mode: 'start' | 'end' | 'playhead' = 'playhead';
    if (Math.abs(fraction - startFraction) <= hitRadius) mode = 'start';
    else if (Math.abs(fraction - endFraction) <= hitRadius) mode = 'end';
    timelineDragRef.current = mode;
    setDraggingMarker(mode === 'playhead' ? null : mode);
    applyTimelineValue(mode, fraction * duration);
  };

  const handleTimelinePointerDownCapture = (event: React.PointerEvent<HTMLDivElement>) => {
    const handle = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-segment-remake-handle]');
    const mode = handle?.dataset.segmentRemakeHandle;
    if (mode !== 'start' && mode !== 'end') return;
    event.preventDefault();
    event.stopPropagation();
    timelineDragRef.current = mode;
    setDraggingMarker(mode);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    applyTimelineValue(mode, timelineValueFromEvent(event));
  };

  const handleTimelineMouseDownCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    const handle = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-segment-remake-handle]');
    const mode = handle?.dataset.segmentRemakeHandle;
    if (mode !== 'start' && mode !== 'end') return;
    event.preventDefault();
    event.stopPropagation();
    timelineDragRef.current = mode;
    setDraggingMarker(mode);
    applyTimelineValue(mode, timelineValueFromEvent(event));
  };

  const handleRangeHandlePointerDown = (mode: 'start' | 'end', event: React.PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    timelineDragRef.current = mode;
    setDraggingMarker(mode);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    applyTimelineValue(mode, timelineValueFromEvent(event));
  };

  const handleRangeHandleMouseDown = (mode: 'start' | 'end', event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    timelineDragRef.current = mode;
    setDraggingMarker(mode);
    applyTimelineValue(mode, timelineValueFromEvent(event));
  };

  const handlePlayheadPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    timelineDragRef.current = 'playhead';
    setDraggingMarker(null);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    applyTimelineValue('playhead', timelineValueFromEvent(event));
  };

  const handleTimelinePointerMove = (event: React.PointerEvent<HTMLElement>) => {
    event.stopPropagation();
    const mode = timelineDragRef.current;
    if (!mode) return;
    applyTimelineValue(mode, timelineValueFromEvent(event));
  };

  const handleTimelineMouseMove = (event: React.MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    const mode = timelineDragRef.current;
    if (!mode) return;
    applyTimelineValue(mode, timelineValueFromEvent(event));
  };

  const endTimelineDrag = (event?: React.PointerEvent<HTMLElement>) => {
    event?.stopPropagation();
    const mode = timelineDragRef.current;
    timelineDragRef.current = null;
    setDraggingMarker(null);
    if (mode) update({ currentTime, rangeStart: safeStart, rangeEnd: safeEnd, durationSeconds: effectiveDuration });
  };

  const endTimelineMouseDrag = (event?: React.MouseEvent<HTMLElement>) => {
    event?.stopPropagation();
    const mode = timelineDragRef.current;
    timelineDragRef.current = null;
    setDraggingMarker(null);
    if (mode) update({ currentTime, rangeStart: safeStart, rangeEnd: safeEnd, durationSeconds: effectiveDuration });
  };

  return (
    <div className="relative overflow-visible" style={{ width: 660 }}>
      <div className="t8-libtv-node-title cursor-grab active:cursor-grabbing">
        <Clapperboard size={13} className="shrink-0" />
        {titleEditing ? (
          <input autoFocus value={titleDraft} onChange={(event) => setTitleDraft(event.target.value)} onBlur={saveTitle} onKeyDown={(event) => { if (event.key === 'Enter') saveTitle(); if (event.key === 'Escape') { setTitleDraft(String(d.label || '短视频-片段重拍')); setTitleEditing(false); } }} onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()} className="h-[18px] w-[220px] rounded bg-black/70 px-1.5 text-[12px] text-white outline-none ring-1 ring-white/20" />
        ) : (
          <button type="button" className="truncate text-left" onDoubleClick={(event) => { event.stopPropagation(); setTitleDraft(String(d.label || '短视频-片段重拍')); setTitleEditing(true); }} onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()} title="双击编辑标题">{String(d.label || '短视频-片段重拍')}</button>
        )}
      </div>

      <div className="t8-libtv-node-card relative" style={{ width: VIDEO_WIDTH, height: VIDEO_HEIGHT }}>
        <Handle type="target" position={Position.Left} style={{ background: '#a1a1aa', border: 0 }} />
        <Handle type="source" position={Position.Right} style={{ background: '#38bdf8', border: 0 }} />
        {videoUrl ? (
          <LoopingVideo ref={(element) => { videoRef.current = element; }} src={videoUrl} lazy={false} crossOrigin="anonymous" controls className="h-full w-full rounded-[inherit] object-contain" style={{ background: '#000' }} onTimeUpdate={onTimeUpdate} onLoadedMetadata={(event) => { const value = event.currentTarget.duration; if (Number.isFinite(value) && value > 0) { setDuration(value); if (!rangeEnd) setRangeEnd(Math.min(value, 5)); } }} />
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-white/45">请连接或传入视频</div>
        )}
        <div className="nodrag nopan absolute bottom-10 right-2 z-20 flex items-center gap-1 rounded-md bg-black/70 px-1.5 py-1 text-white/80">
          <button type="button" className="p-1 hover:text-white" title="下载" onClick={() => videoUrl && window.open(videoUrl, '_blank')}><Download size={12} /></button>
          <button type="button" className="p-1 hover:text-white" title="放大"><Expand size={12} /></button>
          <button type="button" className="p-1 hover:text-white" title="更多"><MoreVertical size={12} /></button>
        </div>
        <div aria-hidden="true" className="pointer-events-auto absolute inset-x-0 top-0 bottom-20 z-[3] cursor-grab active:cursor-grabbing" />
      </div>

      <div className="nodrag nopan nowheel mt-3 flex h-[52px] items-center gap-3 rounded-xl border border-white/10 bg-[#070707] px-3 text-xs text-white/50 shadow-lg">
        <div
          ref={timelineTrackRef}
          data-segment-remake-track="true"
          className="relative h-12 flex-1 touch-none overflow-hidden rounded-lg bg-black"
          onPointerDownCapture={handleTimelinePointerDownCapture}
          onPointerDown={handleTimelinePointerDown}
          onPointerMove={handleTimelinePointerMove}
          onPointerUp={endTimelineDrag}
          onPointerCancel={endTimelineDrag}
          onMouseDownCapture={handleTimelineMouseDownCapture}
          onMouseDown={handleTimelineMouseDown}
          onMouseMove={handleTimelineMouseMove}
          onMouseUp={endTimelineMouseDrag}
        >
          <div className="absolute inset-0 flex overflow-hidden rounded-lg opacity-80">
            {Array.from({ length: 12 }, (_, index) => (
              thumbnail ? (
                <img key={index} src={thumbnail} alt="" className="h-full min-w-0 flex-1 object-cover" />
              ) : (
                <div key={index} className="h-full min-w-0 flex-1 bg-gradient-to-br from-slate-700/70 via-slate-900 to-black" />
              )
            ))}
          </div>
          <div data-segment-remake-range="true" className="absolute inset-y-0 z-[7] overflow-hidden rounded-lg" style={{ left: markerA, width: rangeWidth }}>
            <span className="pointer-events-none absolute left-1/2 top-1/2 z-[4] -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-md bg-black/70 px-2 py-1 text-xs leading-[18px] text-white shadow-lg">{(safeEnd - safeStart).toFixed(1)}s</span>
            {/* Keep the visible rail LibTV-sized, but give each endpoint a wider
                transparent hit area.  At the browser's 48% zoom the visual rail
                is only ~6px wide, which is too small for reliable pointer input. */}
            <button type="button" aria-label={segmentLabel} data-segment-remake-handle="start" className="absolute left-0 top-0 z-[20] h-full w-8 cursor-ew-resize" style={{ backgroundColor: 'rgba(255,255,255,0.01)' }} onPointerDown={(event) => handleRangeHandlePointerDown('start', event)} onPointerMove={handleTimelinePointerMove} onPointerUp={endTimelineDrag} onPointerCancel={endTimelineDrag} onMouseDown={(event) => handleRangeHandleMouseDown('start', event)} onMouseMove={handleTimelineMouseMove} onMouseUp={endTimelineMouseDrag}>
              <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 flex w-3 items-center justify-center rounded-l-lg border-y-2 border-l-2 border-blue-400 bg-blue-500 shadow-sm"><span className="h-[15px] w-px rounded-full bg-white/90" /></span>
            </button>
            <button type="button" aria-label={segmentLabel} data-segment-remake-handle="end" className="absolute right-0 top-0 z-[20] h-full w-8 cursor-ew-resize" style={{ backgroundColor: 'rgba(255,255,255,0.01)' }} onPointerDown={(event) => handleRangeHandlePointerDown('end', event)} onPointerMove={handleTimelinePointerMove} onPointerUp={endTimelineDrag} onPointerCancel={endTimelineDrag} onMouseDown={(event) => handleRangeHandleMouseDown('end', event)} onMouseMove={handleTimelineMouseMove} onMouseUp={endTimelineMouseDrag}>
              <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 flex w-3 items-center justify-center rounded-r-lg border-y-2 border-r-2 border-blue-400 bg-blue-500 shadow-sm"><span className="h-[15px] w-px rounded-full bg-white/90" /></span>
            </button>
          </div>
          {/* Native range thumbs are intentionally transparent; they provide a
              browser-level drag path when an embedded canvas swallows custom
              pointer/mouse movement events. */}
          <input
            type="range"
            min={0}
            max={effectiveDuration}
            step={0.01}
            value={safeStart}
            aria-label="片段起点"
            data-segment-remake-native-handle="start"
            style={{ display: 'none' }}
            className="timeline-native-range timeline-native-range-start pointer-events-none absolute inset-0 z-[4] h-full w-full appearance-none bg-transparent"
            onChange={(event) => {
              const next = Math.min(Number(event.currentTarget.value), Math.max(0, timelineStateRef.current.end - 0.01));
              timelineStateRef.current.start = next;
              setRangeStart(next);
              update({ rangeStart: next, rangeEnd: timelineStateRef.current.end, durationSeconds: timelineStateRef.current.duration });
            }}
          />
          <input
            type="range"
            min={0}
            max={effectiveDuration}
            step={0.01}
            value={safeEnd}
            aria-label="片段终点"
            data-segment-remake-native-handle="end"
            style={{ display: 'none' }}
            className="timeline-native-range timeline-native-range-end pointer-events-none absolute inset-0 z-[6] h-full w-full appearance-none bg-transparent"
            onChange={(event) => {
              const next = Math.max(timelineStateRef.current.start + 0.01, Math.min(Number(event.currentTarget.value), timelineStateRef.current.duration));
              timelineStateRef.current.end = next;
              setRangeEnd(next);
              update({ rangeStart: timelineStateRef.current.start, rangeEnd: next, durationSeconds: timelineStateRef.current.duration });
            }}
          />
          <input
            type="range"
            min={0}
            max={effectiveDuration}
            step={0.01}
            value={Math.max(0, Math.min(currentTime, effectiveDuration))}
            aria-label="回放进度"
            data-segment-remake-native-playhead="true"
            style={{ display: 'none' }}
            className="timeline-native-playhead pointer-events-none absolute inset-0 z-[2] h-full w-full appearance-none bg-transparent opacity-0"
            onChange={(event) => {
              const next = Math.max(0, Math.min(Number(event.currentTarget.value), timelineStateRef.current.duration));
              timelineStateRef.current.current = next;
              setCurrentTime(next);
              if (videoRef.current && Number.isFinite(videoRef.current.duration)) videoRef.current.currentTime = next;
              update({ currentTime: next, rangeStart: timelineStateRef.current.start, rangeEnd: timelineStateRef.current.end, durationSeconds: timelineStateRef.current.duration });
            }}
          />
          <button type="button" role="slider" aria-label="回放进度" aria-valuemin={0} aria-valuemax={effectiveDuration} aria-valuenow={currentTime} aria-valuetext={`${currentTime.toFixed(1)}s`} data-segment-remake-playhead="true" className="absolute inset-y-0 z-10 w-4 -translate-x-1/2 cursor-ew-resize touch-none" style={{ left: `${(Math.max(0, Math.min(currentTime, effectiveDuration)) / effectiveDuration) * 100}%` }} onPointerDown={handlePlayheadPointerDown} onPointerMove={handleTimelinePointerMove} onPointerUp={endTimelineDrag} onPointerCancel={endTimelineDrag} onMouseDown={handleTimelineMouseDown} onMouseMove={handleTimelineMouseMove} onMouseUp={endTimelineMouseDrag} />
        </div>
        <span className="shrink-0">2/5 个片段</span>
      </div>

      <div className="mt-3 rounded-2xl border border-white/10 bg-[#292929] p-4 text-white/80 shadow-xl">
        <div className="mb-3 flex items-center gap-1.5 text-[11px] text-white/45">
          <button type="button" className="rounded-full bg-white/5 px-2 py-1 hover:bg-white/10"><Plus size={11} className="mr-1 inline" />参考</button>
          <button type="button" className="rounded-full bg-white/5 px-2 py-1 hover:bg-white/10">标记</button>
          <button type="button" className="rounded-full bg-white/5 px-2 py-1 hover:bg-white/10"><UserRound size={11} className="mr-1 inline" />角色库</button>
          <button type="button" className="ml-auto rounded p-1 hover:bg-white/10" title="展开"><Expand size={13} /></button>
        </div>
        <div className="mb-3 flex min-h-14 items-start gap-2">
          {thumbnail ? <img src={thumbnail} alt="视频参考" className="h-12 w-12 rounded-md object-cover" /> : <div className="flex h-12 w-12 items-center justify-center rounded-md bg-black/40 text-white/30"><Film size={16} /></div>}
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 pt-1 text-[11px]">
            <span className="rounded-full bg-white/10 px-2 py-1">拖入<b className="text-white">视频 1</b> 个</span>
            <span className="rounded-full bg-white/10 px-2 py-1">▣ {segmentLabel}</span>
          </div>
        </div>
        <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} onBlur={(event) => update({ prompt: event.currentTarget.value })} placeholder={d.action === 'extend' ? '描述希望如何智能续写…' : '描述需要重拍的片段…'} className="h-20 w-full resize-none rounded-lg border border-white/10 bg-black/20 px-2 py-2 text-xs text-white outline-none placeholder:text-white/30" />
        <div className="mt-3 flex items-center gap-3 text-[11px] text-white/65">
          <span className="font-semibold text-white">▣ 2.5 <span className="text-amber-300">●</span></span>
          <span>|</span><span>720P · 1个 · ♪</span>
          <button type="button" className="ml-auto rounded p-1 hover:bg-white/10" title="参数"><SlidersHorizontal size={14} /></button>
          <span className="text-white/40">⌁ 6828</span>
          <button type="button" disabled={!videoUrl || busy} onClick={() => void submit()} className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-black disabled:opacity-40" title="生成"><Send size={14} /></button>
        </div>
      </div>
    </div>
  );
};

export default memo(VideoEditNode);
