import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Gamepad2 } from 'lucide-react';
import type { RacingGameEngine } from '../game/RacingGameEngine';
import { Key, labels, ProController } from '../game/input/ProController';
import { clearSelection, navigate } from '../game/input/MenuNavigation';
import { PadDriving } from '../game/input/PadDriving';

interface Options {
  engine: React.RefObject<RacingGameEngine | null>;
  mode: 'menu' | 'loading' | 'intro' | 'drive' | 'paused';
  pause: (paused: boolean) => void;
  children: React.ReactNode;
}
const Context = createContext<{ name: string; open: () => void }>({ name: '', open: () => {} });
export function GamepadButton() {
  const { name, open } = useContext(Context);
  return (
    <button
      type="button"
      onClick={open}
      title={name || 'Configurar mando'}
      aria-label="Controles del mando"
      className="flex items-center gap-2 rounded-full bg-black/50 border border-white/20 text-xs text-white px-3 py-1.5 hover:bg-white/15"
    >
      <Gamepad2 size={16} className={name ? 'text-emerald-300' : 'text-neutral-400'} />
      <span className="hidden md:inline">MANDO</span>
    </button>
  );
}
const guide = [
  ['Stick izquierdo', 'Dirección progresiva'],
  ['ZR / ZL', 'Acelerar / frenar · Mantén ZL parado para retroceder'],
  ['Stick derecho ↑ / ↓', 'Dosificar gas / freno'],
  ['B · mantener', 'Bloquear las cuatro ruedas'],
  ['A', 'Activar o cerrar DRS'],
  ['Y', 'Pedir o cancelar boxes'],
  ['← / →', 'Compuesto para la próxima parada'],
  ['−', 'Mostrar u ocultar neumáticos'],
  ['↑ / ↓', 'Minimapa / clasificación'],
  ['X / R', 'Cambiar cámara / distancia'],
  ['L · mantener', 'Mirar atrás'],
  ['L3', 'Silenciar o activar el sonido'],
  ['R3 · 1,2 s', 'Devolver el coche a pista'],
  ['+', 'Pausa / reanudar'],
  ['Menús', 'Stick o cruceta · A aceptar · B volver · L / R recorrer'],
  ['Presentaciones', 'A, B o + para saltar'],
  ['Cámara libre', 'Stick izquierdo mover · Derecho girar · ZR / ZL altura'],
];
export function GamepadControls(props: Options) {
  const latest = useRef(props);
  const dialog = useRef<HTMLDialogElement>(null);
  const report = useRef<HTMLOutputElement>(null);
  const [name, setName] = useState('');
  const [step, progress] = useState<number | null>(null);
  const [pad] = useState(() => new ProController(progress));
  const [notice, setNotice] = useState('');
  const [blocked, setBlocked] = useState(false);
  useLayoutEffect(() => {
    latest.current = props;
  });
  useEffect(() => {
    if (!navigator.getGamepads) {
      setBlocked(true);
      return;
    }
    const driving = new PadDriving();
    let frame = 0,
      timer = 0,
      active = false,
      focused = document.hasFocus(),
      lastScan = -Infinity;
    let previousMode = latest.current.mode;
    let lastReport = 0;
    function show(message: string) {
      window.clearTimeout(timer);
      setNotice(message);
      timer = window.setTimeout(() => setNotice(''), 1800);
    }
    function release() {
      driving.release();
      pad.clear();
      active = false;
      delete document.body.dataset.padActive;
      clearSelection();
    }
    function suspend() {
      const options = latest.current;
      if (active && options.mode === 'drive' && !options.engine.current?.isMultiplayer) options.pause(true);
      release();
    }
    function disconnect() {
      suspend();
      pad.bind(null);
      setName('');
      show('Mando desconectado');
    }
    function disconnected(e: GamepadEvent) {
      if (e.gamepad.index === pad.index) disconnect();
    }
    function connected() {
      lastScan = -Infinity;
    }
    function blur() {
      focused = false;
      suspend();
    }
    function focus() {
      focused = true;
      connected();
    }
    function visibility() {
      if (document.hidden) blur();
      else if (document.hasFocus()) focus();
    }
    function manual(e: Event) {
      if (pad.calibrating) return;
      if (
        e instanceof KeyboardEvent &&
        (latest.current.mode !== 'drive' ||
          ![
            'KeyW',
            'KeyS',
            'KeyA',
            'KeyD',
            'ArrowLeft',
            'ArrowRight',
            'ArrowUp',
            'ArrowDown',
            'Space',
          ].includes(e.code))
      )
        return;
      if (active) release();
    }
    function tick(now: number) {
      frame = requestAnimationFrame(tick);
      if (!focused || document.hidden || (pad.index === -1 && now - lastScan < 400)) return;
      lastScan = now;
      let list;
      try {
        list = navigator.getGamepads();
      } catch {
        if (pad.index !== -1) disconnect();
        setBlocked(true);
        cancelAnimationFrame(frame);
        return;
      }
      let device: Gamepad | null | undefined = list[pad.index];
      if (pad.index !== -1 && (!device?.connected || device.id !== pad.id)) {
        disconnect();
        return;
      }
      if (!device) {
        device =
          list.find(
            (p) => p?.connected && /057e|switch|pro controller/i.test(p.id) && p.buttons.length >= 12
          ) ?? list.find((p) => p?.connected && p.axes.length >= 2 && p.buttons.length >= 12);
        if (!device) return;
        pad.bind(device);
        setName(device.id);
        show('Mando conectado · A aceptar · B volver');
      }
      const options = latest.current;
      const game = options.engine.current;
      if (previousMode !== options.mode) {
        if (options.mode === 'drive') pad.leaveMenu();
        previousMode = options.mode;
      }
      if (!pad.read(device, now)) return;
      if (!active && (pad.held || pad.x || pad.y || pad.ry || pad.rx || pad.brake || pad.throttle)) {
        active = true;
        document.body.dataset.padActive = '';
      }
      if (!active) return;
      if (dialog.current?.open) {
        if (report.current && now - lastReport >= 60) {
          lastReport = now;
          const buttons = labels.filter((_, i) => pad.held & (1 << i)).join('  ');
          const text =
            (buttons || 'En reposo') +
            ' · Dirección ' +
            Math.round(pad.x * 100) +
            ' % · Pedal ' +
            Math.round(-pad.ry * 100) +
            ' %';
          if (report.current.textContent !== text) report.current.textContent = text;
        }
        if (pad.ry) dialog.current.scrollTop += pad.ry * pad.dt * 530;
        navigate(pad);
        return;
      }
      if (options.mode !== 'drive') {
        driving.release();
        if (options.mode === 'intro') {
          if (pad.pressed & (Key.A | Key.Plus | Key.B))
            document.querySelector<HTMLButtonElement>('[data-pad-skip]')?.click();
        } else if (options.mode === 'paused' && pad.pressed & (Key.Plus | Key.B)) options.pause(false);
        else if (options.mode !== 'loading') navigate(pad);
        return;
      }
      if (!game || game.isPaused) {
        driving.release();
        return;
      }
      if (pad.pressed & Key.Plus) {
        driving.release();
        options.pause(true);
        return;
      }
      driving.drive(game, pad, now, show);
    }
    window.addEventListener('gamepadconnected', connected);
    window.addEventListener('gamepaddisconnected', disconnected);
    window.addEventListener('blur', blur);
    window.addEventListener('focus', focus);
    window.addEventListener('pointerdown', manual, true);
    window.addEventListener('keydown', manual, true);
    document.addEventListener('visibilitychange', visibility);
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      release();
      window.removeEventListener('gamepadconnected', connected);
      window.removeEventListener('gamepaddisconnected', disconnected);
      window.removeEventListener('blur', blur);
      window.removeEventListener('focus', focus);
      window.removeEventListener('pointerdown', manual, true);
      window.removeEventListener('keydown', manual, true);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [pad]);
  return (
    <Context.Provider
      value={{
        name,
        open: () => {
          dialog.current?.showModal();
          if (dialog.current) dialog.current.scrollTop = 0;
        },
      }}
    >
      {props.children}
      {notice && (
        <div
          role="status"
          className="fixed bottom-[12%] left-1/2 -translate-x-1/2 z-[10000] pointer-events-none rounded-lg bg-black/90 px-4 py-2 text-sm text-cyan-100 text-center"
        >
          {notice}
        </div>
      )}
      <dialog
        ref={dialog}
        onClose={() => pad.cancel()}
        className="m-auto w-[min(94vw,620px)] max-h-[90dvh] rounded-2xl bg-neutral-950 text-white border border-white/20 backdrop:bg-black/80 p-5 overflow-y-auto"
      >
        <div className="flex justify-between items-center mb-3">
          <h2 className="font-bold text-lg">Mando · Switch Pro</h2>
          <button
            data-pad-back=""
            data-pad-start=""
            className="rounded-lg bg-white/10 px-4 py-2 text-sm"
            onClick={() => dialog.current?.close()}
          >
            Cerrar
          </button>
        </div>
        <p className="text-sm text-cyan-200 break-words mb-3">
          {blocked
            ? 'Gamepad API no disponible. Abre el juego con HTTPS o en localhost y permite el uso de mandos.'
            : name || 'Conecta el mando por USB o Bluetooth y pulsa un botón con el juego en primer plano.'}
        </p>
        {step === null ? (
          <>
            {name && (
              <output
                aria-live="off"
                ref={report}
                className="block rounded-lg bg-white/10 p-2 mb-3 text-xs font-mono text-emerald-300"
              >
                Pulsa un botón para comprobarlo
              </output>
            )}
            <p className="text-xs text-neutral-300 mb-3">
              Si tu PC intercambia los botones, asígnalos según las letras impresas en el mando. El perfil se
              guarda en este navegador.
            </p>
            <div className="flex gap-2 mb-4 text-sm">
              <button
                disabled={!name}
                onClick={() => pad.calibrate()}
                className="px-3 py-2 font-semibold text-black bg-cyan-300 rounded-lg disabled:opacity-40"
              >
                Asignar botones
              </button>
              <button
                disabled={!name}
                onClick={() => pad.defaults()}
                className="bg-white/10 px-3 py-2 rounded-lg disabled:opacity-40"
              >
                Restablecer
              </button>
            </div>
            <dl>
              {guide.map(([key, action]) => (
                <div key={key} className="grid grid-cols-[36%_1fr] border-t border-white/10 py-2 text-sm">
                  <dt className="font-bold text-cyan-200">{key}</dt>
                  <dd>{action}</dd>
                </div>
              ))}
            </dl>
          </>
        ) : (
          <div className="text-center p-5">
            <p>
              Botón {step + 1} de {labels.length} · Pulsa y suelta
            </p>
            <strong className="block my-5 text-5xl text-cyan-200">{labels[step]}</strong>
            <p className="text-xs text-neutral-300 mb-4">
              L3 y R3 son las pulsaciones de los sticks. Las flechas corresponden a la cruceta.
            </p>
            <button onClick={() => pad.cancel()} className="px-4 py-2 rounded-lg bg-white/10">
              Cancelar
            </button>
          </div>
        )}
      </dialog>
    </Context.Provider>
  );
}
