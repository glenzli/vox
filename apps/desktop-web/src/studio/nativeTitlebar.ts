import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

export function useNativeTitlebar(documentId: string, theme: string) {
  const header = useRef<HTMLElement>(null);
  const [controlsRight, setControlsRight] = useState<number | null>(null);

  useEffect(() => {
    if (!isTauri() || !navigator.platform.startsWith('Mac')) return;
    const element = header.current;
    if (!element) return;

    let disposed = false;
    let frame = 0;
    let timer = 0;
    let sequence = 0;
    const align = () => {
      const current = ++sequence;
      const centerY = element.getBoundingClientRect().top + element.clientHeight / 2;
      void invoke<number | null>('align_native_titlebar', { centerY }).then(right => {
        if (!disposed && current === sequence) setControlsRight(right);
      }).catch(() => {
        if (!disposed && current === sequence) setControlsRight(null);
      });
    };
    const schedule = () => {
      if (disposed) return;
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      frame = requestAnimationFrame(align);
      // The native titlebar can be laid out again after a window event.
      timer = window.setTimeout(align, 150);
    };

    const nativeWindow = getCurrentWindow();
    const subscriptions = [nativeWindow.onMoved(schedule), nativeWindow.onResized(schedule),
      nativeWindow.onFocusChanged(schedule), nativeWindow.onScaleChanged(schedule)];
    const unlisten: Array<() => void> = [];
    for (const subscription of subscriptions) {
      void subscription.then(stop => { if (disposed) stop(); else unlisten.push(stop); }).catch(() => {});
    }
    const resize = new ResizeObserver(schedule);
    resize.observe(element);
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      resize.disconnect();
      window.removeEventListener('resize', schedule);
      for (const stop of unlisten) stop();
    };
  }, [documentId, theme]);

  const style = controlsRight === null ? undefined : {
    '--titlebar-leading': `${Math.max(91, Math.ceil(controlsRight + 12))}px`,
  } as CSSProperties;
  return { header, style };
}
