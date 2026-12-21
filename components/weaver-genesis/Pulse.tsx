import { useEffect, useRef, type PointerEvent } from 'react';
import { gesture, type Gesture, type Preferences } from './model';
import { mountPulse } from './renderer';

interface Props {
  settings: Preferences;
  onGesture: (action: Gesture) => void;
  preview?: boolean;
}

export function Pulse({ settings, onGesture, preview }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const initial = useRef(settings);
  const controller = useRef<ReturnType<typeof mountPulse>>(null);
  const start = useRef<{ id: number; x: number; y: number; time: number; moved: boolean } | null>(null);

  useEffect(() => {
    const instance = mountPulse(canvas.current!, initial.current);
    controller.current = instance;
    const cancel = () => { start.current = null; };
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('blur', cancel);
      instance?.destroy();
      controller.current = null;
    };
  }, []);

  useEffect(() => { controller.current?.set(settings); }, [settings]);

  function activate(action: Gesture) {
    controller.current?.react(action === 'Hold' ? 1 : 0.75);
    onGesture(action);
  }

  function release(event: PointerEvent<HTMLButtonElement>) {
    const press = start.current;
    if (!press || press.id !== event.pointerId) return;
    start.current = null;
    const action = gesture(
      event.clientX - press.x, event.clientY - press.y,
      event.timeStamp - press.time, press.moved
    );
    if (action) activate(action);
  }

  return (
    <button
      type="button"
      className="pulse"
      aria-label={preview ? 'Preview pulse' : 'Activate pulse'}
      onContextMenu={event => event.preventDefault()}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = {
          id: event.pointerId, x: event.clientX, y: event.clientY,
          time: event.timeStamp, moved: false,
        };
      }}
      onPointerMove={event => {
        const press = start.current;
        if (!press || press.id !== event.pointerId) return;
        if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) press.moved = true;
      }}
      onPointerUp={release}
      onLostPointerCapture={() => { start.current = null; }}
      onPointerCancel={() => { start.current = null; }}
      onClick={event => {
        // Pointer releases are handled above. Accept keyboard and assistive activation once.
        if (event.detail === 0) activate('Tap');
      }}
    >
      <canvas aria-hidden="true" ref={canvas} />
    </button>
  );
}
