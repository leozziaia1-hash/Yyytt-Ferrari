import React, { useEffect, useState } from 'react';
import { ChevronRight, RotateCcw, Flag, Trophy } from 'lucide-react';
import type { RacingGameEngine, RaceShot } from '../game/RacingGameEngine';
import { DEFAULT_LIVERY_SETTINGS, liverySettingsToTeamConfig } from '../game/career/CareerTypes';
import { podiumOrder } from '../game/race/GridFlyover';
import './RaceBroadcast.css';

type Props = {
  shot: RaceShot;
  engine: RacingGameEngine;
  exit: () => void;
  restart: () => void;
  season: boolean;
};

export function RestartButton({
  onRestart,
  seasonResult = false,
}: {
  onRestart: () => void;
  seasonResult?: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  if (!confirm)
    return (
      <button className="race-retry" onClick={() => setConfirm(true)}>
        <RotateCcw size={16} /> Reiniciar carrera
      </button>
    );
  return (
    <div className="race-confirm">
      <span>
        {seasonResult
          ? 'Se anulará el resultado de esta ronda.'
          : 'Volverás a la parrilla y perderás esta carrera.'}
      </span>
      <div>
        <button onClick={() => setConfirm(false)}>Cancelar</button>
        <button onClick={onRestart}>Reiniciar</button>
      </div>
    </div>
  );
}

function time(seconds: number) {
  const t = Math.round(seconds * 1000);
  return (
    Math.floor(t / 60000) +
    ':' +
    String(Math.floor(t / 1000) % 60).padStart(2, '0') +
    '.' +
    String(t % 1000).padStart(3, '0')
  );
}

export function RaceBroadcast({ shot, engine, exit, restart, season }: Props) {
  const race = engine.careerRaceManager;
  const rows = race.leaderboard;
  const winners = podiumOrder(rows);
  const player = rows.find((r) => r.isPlayer);
  const winner = winners[0];
  const grid = shot === 'grid',
    flag = shot === 'flag',
    results = shot === 'results';
  const skip = () => engine.skipRaceShot();
  const [arrivals, setArrivals] = useState(0);
  useEffect(() => {
    if (!flag) return;
    const count = () => setArrivals(race.leaderboard.filter((r) => r.isFinished || r.retired).length);
    count();
    const id = window.setInterval(count, 240);
    return () => window.clearInterval(id);
  }, [race, flag]);
  useEffect(() => {
    if (shot !== 'grid' && shot !== 'podium') return;
    const key = (e: KeyboardEvent) => {
      if (!e.repeat && ['Enter', 'Space', 'Escape'].includes(e.code)) {
        e.preventDefault();
        engine.skipRaceShot();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [shot, engine]);
  if (results)
    return (
      <section className="race-results" data-pad-scope="" aria-label="Clasificación final">
        <header>
          <span>
            {engine.activeCircuit.name} · {race.config.totalLaps} vueltas
          </span>
          <h2>{winner?.isPlayer ? '¡Victoria!' : 'Resultado final'}</h2>
          {winner && (
            <div className="race-winner">
              <Trophy size={15} />
              <b>{winner.driverName}</b>
              <span>{time(winner.totalRaceTime)}</span>
            </div>
          )}
        </header>
        <div className="race-rows">
          {rows.map((r) => (
            <div key={r.id} className={r.isPlayer ? 'mine' : ''} style={{ borderLeftColor: r.teamColorCss }}>
              <strong className={winners.includes(r) ? 'medal' : ''}>
                {String(r.position).padStart(2, '0')}
              </strong>
              <span>
                {r.driverName} {r.isPlayer ? '· Tú' : ''}
                <small>{r.teamName}</small>
              </span>
              <b>{r.hasPenalty ? '+' + r.penaltySeconds + ' s' : ''}</b>
              <strong>
                {r.disqualified
                  ? 'DSQ'
                  : r.retired
                    ? 'DNF'
                    : r.position === 1
                      ? time(r.totalRaceTime)
                      : r.gapToLeaderFormatted}
              </strong>
            </div>
          ))}
        </div>
        <footer>
          <RestartButton onRestart={restart} seasonResult={season} />
          <button data-pad-start="" data-pad-back="" onClick={exit}>
            Volver al menú <ChevronRight size={17} />
          </button>
        </footer>
      </section>
    );
  const field = grid
    ? [
        liverySettingsToTeamConfig(race.playerLivery ?? DEFAULT_LIVERY_SETTINGS),
        ...race.aiCars.map((ai) => ai.team),
      ]
    : [];
  return (
    <section
      className={'race-shot shot-' + shot}
      aria-label={grid ? 'Parrilla' : flag ? 'Bandera a cuadros' : 'Podio'}
    >
      <header>
        {grid ? <Flag size={17} /> : flag ? <i /> : <Trophy size={18} />}
        {grid
          ? 'Parrilla de salida'
          : flag
            ? player?.retired
              ? 'Fin de participación'
              : 'Bandera a cuadros'
            : winner?.isPlayer
              ? '¡Victoria!'
              : 'Ceremonia de podio'}
      </header>
      {grid && (
        <aside>
          {field.map((car, i) => (
            <div key={car.id} style={{ borderColor: car.teamColorCss }}>
              <b>{String(i + 1).padStart(2, '0')}</b>
              {car.driverCode}
            </div>
          ))}
        </aside>
      )}
      <div
        className="race-caption"
        style={{ borderColor: flag ? player?.teamColorCss : grid ? undefined : winner?.teamColorCss }}
      >
        <small>
          {grid
            ? field.length + ' pilotos  /  ' + race.config.totalLaps + ' vueltas'
            : flag
              ? 'Clasificación · ' + arrivals + ' / ' + rows.length
              : 'P1 · ' + winner?.teamName}
        </small>
        <strong>
          {grid
            ? engine.activeCircuit.name
            : flag
              ? player?.retired
                ? 'Retirada'
                : (player?.driverName ?? 'Meta')
              : winner?.driverName}
        </strong>
      </div>
      {shot === 'podium' && (
        <ol className="race-medals" aria-label="Pilotos del podio">
          {winners.map((r, i) => (
            <li key={r.id} style={{ borderColor: r.teamColorCss }}>
              <b>0{i + 1}</b>
              <span>
                {r.driverCode}
                {r.isPlayer && <em> · Tú</em>}
                <small>{r.teamName}</small>
              </span>
            </li>
          ))}
        </ol>
      )}
      {flag && player?.retired && (
        <button data-pad-skip="" onClick={exit}>
          Volver al menú
        </button>
      )}
      {!flag && (
        <button data-pad-skip="" onClick={skip}>
          {grid ? 'Ir a la salida' : 'Ver resultados'} <ChevronRight size={17} />
        </button>
      )}
    </section>
  );
}
