import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, Rotate3D, Scan, Pause } from 'lucide-react';
import { type CustomLiverySettings } from '../game/career/CareerTypes';
import { TEAMS, teamSettings } from '../game/career/Teams';
import { loadFerrari } from '../game/models/Ferrari';
import { showroom } from './TeamShowroom';
import './TeamSelector.css';

type Props = {
  current: CustomLiverySettings;
  onClose: () => void;
  onSave: (settings: CustomLiverySettings) => void;
};
const two = (n: number) => String(n).padStart(2, '0');

export function TeamSelector({ current, onClose, onSave }: Props) {
  const [index, select] = useState(() =>
    Math.max(
      0,
      TEAMS.findIndex((t) => t.id === current.teamId)
    )
  );
  const team = TEAMS[index];
  const [seat, setSeat] = useState(() => Number(team.drivers[1][1] === current.driverCode));
  const [auto, spin] = useState(false);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, retry] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const viewer = useRef<ReturnType<typeof showroom> | null>(null);
  const settings = teamSettings(team, seat);
  function choose(i: number) {
    i = (i + TEAMS.length) % TEAMS.length;
    if (i === index) return;
    select(i);
    setSeat(TEAMS[i]?.id === current.teamId ? Number(TEAMS[i].drivers[1][1] === current.driverCode) : 0);
  }
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    Promise.resolve()
      .then(() => (cancelled ? null : loadFerrari()))
      .then((scene) => {
        if (cancelled || !scene) return;
        viewer.current = showroom(canvas.current!, scene);
        setStatus('ready');
      })
      .catch((err) => {
        if (!cancelled) {
          console.error(err);
          setStatus('error');
        }
      });
    return () => {
      cancelled = true;
      viewer.current?.dispose();
      viewer.current = null;
    };
  }, [attempt]);
  useEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [team]);
  useEffect(() => {
    viewer.current?.show(teamSettings(team, seat));
  }, [team, seat, status]);
  useEffect(() => {
    viewer.current?.auto(auto);
  }, [auto, status]);

  return createPortal(
    <dialog
      className="ts-dialog"
      aria-label="Elige tu escudería"
      ref={dialog}
      style={{ '--team': team.colors[3] } as React.CSSProperties}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          choose(index + (e.key === 'ArrowRight' ? 1 : -1));
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="ts-bar">
        <button data-pad-back="" onClick={onClose} aria-label="Volver sin guardar">
          <ArrowLeft size={21} />
        </button>
        <h1>Escuderías</h1>
        <span>
          F1 <b>/</b> 2026
        </span>
      </header>
      <section className="ts-display">
        <div className="ts-banner" aria-live="polite">
          <h2>{team.short}</h2>
          <p>{team.name}</p>
        </div>
        <div className="ts-stage">
          <canvas
            key={attempt}
            ref={canvas}
            aria-label="Monoplaza 3D. Arrastra para girar y pellizca para ampliar."
            onPointerDown={() => spin(false)}
          />
          {status !== 'ready' && (
            <div className="ts-loading" role="status">
              {status === 'loading' ? (
                'Cargando monoplaza…'
              ) : (
                <button onClick={() => retry((n) => n + 1)}>Vista 3D no disponible · Reintentar</button>
              )}
            </div>
          )}
        </div>
        <div className="ts-tools">
          <button
            aria-pressed={auto}
            aria-label={auto ? 'Detener giro' : 'Giro automático'}
            onClick={() => spin((v) => !v)}
          >
            {auto ? <Pause size={18} /> : <Rotate3D size={20} />}
          </button>
          <span>Arrastra para girar · Pellizca para ampliar</span>
          <button
            aria-label="Restablecer vista"
            onClick={() => {
              spin(false);
              viewer.current?.reset();
            }}
          >
            <Scan size={18} />
          </button>
        </div>
      </section>
      <div className="ts-seats" role="group" aria-label="Piloto">
        {team.drivers.map(([name, code, number], i) => (
          <button key={code} aria-pressed={seat === i} onClick={() => setSeat(i)}>
            <b>{number}</b>
            <span>
              {name.slice(0, name.lastIndexOf(' '))}
              <strong>{name.slice(name.lastIndexOf(' ') + 1)}</strong>
            </span>
            {seat === i && <Check size={15} />}
          </button>
        ))}
      </div>
      <aside className="ts-rail">
        <nav aria-label="Cambiar de escudería">
          <button aria-label="Anterior" onClick={() => choose(index - 1)}>
            <ChevronLeft size={19} />
          </button>
          <span>
            Equipo <b>{two(index + 1)}</b> / {two(TEAMS.length)}
          </span>
          <button aria-label="Siguiente" onClick={() => choose(index + 1)}>
            <ChevronRight size={19} />
          </button>
        </nav>
        <div className="ts-list">
          {TEAMS.map((t, i) => (
            <button data-pad-start={index === i ? '' : undefined}
              key={t.id}
              ref={index === i ? selected : null}
              aria-pressed={index === i}
              onClick={() => choose(i)}
            >
              <i
                style={{
                  background: `linear-gradient(112deg,${t.colors[0]} 0 46%,${t.colors[1]} 47% 72%,${t.colors[2]} 73%)`,
                }}
              />
              {t.short}
              {index === i && <Check size={15} />}
            </button>
          ))}
        </div>
      </aside>
      <button className="ts-confirm" onClick={() => onSave(settings)}>
        Elegir escudería <ArrowRight size={20} />
      </button>
    </dialog>,
    document.body
  );
}
