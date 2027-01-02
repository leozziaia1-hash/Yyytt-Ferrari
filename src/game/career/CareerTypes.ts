/**
 * CareerTypes.ts - Multi-Car Grand Prix Race Definitions & Teams
 */

import { PLAYER_BAY, RIVAL_BAYS } from '../pit/TeamBays';
import { findTeam, TEAMS, teamSettings } from './Teams';
import { TireCompoundType } from '../physics/TireCompound';

export type RaceDifficulty = 'easy' | 'amateur' | 'medium' | 'expert' | 'hard';
export const gridSizes = [2, 6, 10, 20] as const;
export type GridSize = (typeof gridSizes)[number];
export const levels: { id: RaceDifficulty; name: string; description: string }[] = [
  { id: 'easy', name: 'Novato', description: 'Frena pronto y deja más espacio.' },
  { id: 'amateur', name: 'Amateur', description: 'Busca huecos amplios en las rectas.' },
  { id: 'medium', name: 'Profesional', description: 'Ritmo constante y ataques calculados.' },
  { id: 'expert', name: 'Experto', description: 'Apura las frenadas y defiende el interior.' },
  { id: 'hard', name: 'Leyenda', description: 'Máxima precisión y presión sostenida.' },
];
export type RaceLapOption = 9 | 20 | 50;

export interface TeamLiveryConfig extends CustomLiverySettings {
  id: string;
  teamColorHex: number;
  teamColorCss: string;
  pitStallX: number;
  pitStallZ: number;
}


// One representative per opposing constructor in short fields. In the full
// field the nine pairs share pit boxes, leaving two single-car entries.
export function raceField(player: CustomLiverySettings = DEFAULT_LIVERY_SETTINGS, size: GridSize = 20) {
  const field = [liverySettingsToTeamConfig(player)];
  const rivals = TEAMS.filter((team) => team.id !== findTeam(player.teamId).id);
  for (const [box, team] of rivals.entries()) {
    for (let seat = 0; seat < (size === 20 && box > 0 ? 2 : 1); seat++) {
      if (field.length === size) return field;
      const config = liverySettingsToTeamConfig(teamSettings(team, seat));
      config.id = team.id + '-' + config.driverCode;
      config.pitStallX = RIVAL_BAYS[box];
      field.push(config);
    }
  }
  return field;
}

export interface DriverLeaderboardEntry {
  raceId?: string;
  id: string;
  position: number;
  driverCode: string;
  driverName: string;
  driverNumber: string;
  teamName: string;
  teamColorCss: string;
  currentLap: number;
  currentSector: number;
  currentCompound: TireCompoundType;
  compoundsUsed: TireCompoundType[];
  hasSatisfiedTireRule: boolean;
  tireWearAvg: number;
  pitStopsCount: number;
  isInPit: boolean;
  gapToLeaderFormatted: string;
  gapToAheadFormatted: string;
  lastLapTime: number | null;
  bestLapTime: number | null;
  currentLapTime: number;
  totalRaceTime: number;
  isPlayer: boolean;
  isFinished: boolean;
  retired?: boolean;
  disqualified?: boolean;
  finishPosition?: number;
  hasPenalty: boolean;
  penaltySeconds: number;
}

export interface CareerRaceConfig {
  gridSize?: GridSize;
  totalLaps: RaceLapOption;
  difficulty: RaceDifficulty;
  startingCompound: TireCompoundType;
  requiresTwoCompounds: boolean; // True for 20 and 50 laps
}

export interface CustomLiverySettings {
  teamId?: string;
  driverName: string;
  driverCode: string;
  driverNumber: string;
  teamName: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  haloColor: string;
  sponsorName: string;
}

export interface CareerSeasonDriverStanding {
  id: string;
  driverName: string;
  driverCode: string;
  driverNumber: string;
  teamName: string;
  teamColorCss: string;
  points: number;
  wins: number;
  podiums: number;
  finishes?: number[];
  isPlayer: boolean;
}

export interface CareerSeasonState {
  completed?: boolean;
  scoredRaces?: string[];
  currentRound: number;
  totalRounds: number;
  standings: CareerSeasonDriverStanding[];
  teamObjective: {
    description: string;
    targetPosition: number;
    achieved: boolean;
  };
  lastRaceResult?: {
    position: number;
    pointsAwarded: number;
    objectiveMet: boolean;
  };
}

export const DEFAULT_LIVERY_SETTINGS = teamSettings(TEAMS[0]);
export const RACE_TEAMS = raceField();

export const FIA_POINTS_MAP: Record<number, number> = {
  1: 25,
  2: 18,
  3: 15,
  4: 12,
  5: 10,
  6: 8,
  7: 6,
  8: 4,
  9: 2,
  10: 1,
};

export function getFiaPointsForPosition(position: number): number {
  return FIA_POINTS_MAP[position] || 0;
}

export function loadSavedLivery(): CustomLiverySettings {
  try {
    const raw = localStorage.getItem('apex_custom_livery');
    if (raw) {
      const parsed = JSON.parse(raw);
      const team = TEAMS.find((t) => t.id === parsed.teamId || t.name === parsed.teamName);
      if (!team) return { ...DEFAULT_LIVERY_SETTINGS };
      const seat = team.drivers.findIndex((d) => d[1] === parsed.driverCode);
      return teamSettings(team, seat);
    }
  } catch (e) {
    console.error('Error loading custom livery:', e);
  }
  return { ...DEFAULT_LIVERY_SETTINGS };
}

export function saveLivery(settings: CustomLiverySettings): void {
  try {
    localStorage.setItem('apex_custom_livery', JSON.stringify(settings));
  } catch (e) {
    console.error('Error saving custom livery:', e);
  }
}

export function liverySettingsToTeamConfig(settings: CustomLiverySettings): TeamLiveryConfig {
  const color = findTeam(settings.teamId).colors[3];
  return {
    ...settings,
    id: 'player',
    teamColorHex: parseInt(color.slice(1), 16),
    teamColorCss: color,
    pitStallX: PLAYER_BAY,
    pitStallZ: -116.0,
  };
}

export function loadCareerSeason(): CareerSeasonState {
  try {
    const raw = localStorage.getItem('apex_career_season');
    if (raw) {
      const season: CareerSeasonState = JSON.parse(raw);
      const field = raceField(loadSavedLivery());
      const legacy = [
        'player',
        'scuderia',
        'rio',
        'vid',
        'par',
        'web',
        'fer',
        'rey',
        'sot',
        'ito',
        'dub',
        'cos',
        'alv',
        'lin',
        'eco',
        'sil',
        'san',
        'lun',
        'veg',
        'hay',
      ];
      for (const row of season.standings) {
        const car = field[legacy.indexOf(row.id)];
        if (!car) continue;
        const { id, driverName, driverCode, driverNumber, teamName, teamColorCss } = car;
        Object.assign(row, { id, driverName, driverCode, driverNumber, teamName, teamColorCss });
      }
      return season;
    }
  } catch (e) {
    console.error('Error loading career season:', e);
  }

  const livery = loadSavedLivery();
  return {
    currentRound: 1,
    totalRounds: 5,
    standings: [
      {
        id: 'player',
        driverName: livery.driverName,
        driverCode: livery.driverCode,
        driverNumber: livery.driverNumber,
        teamName: livery.teamName,
        teamColorCss: findTeam(livery.teamId).colors[3],
        points: 0,
        wins: 0,
        podiums: 0,
        isPlayer: true,
      },
    ],
    teamObjective: {
      description: 'Llegar al podio (Top 1 o 2) en el Gran Premio inaugural',
      targetPosition: 2,
      achieved: false,
    },
  };
}

export function saveCareerSeason(season: CareerSeasonState): void {
  try {
    localStorage.setItem('apex_career_season', JSON.stringify(season));
  } catch (e) {
    console.error('Error saving career season:', e);
  }
}

// Count back through runner-up finishes, thirds, etc. Older seasons only
// contain wins and podium counts, which remain useful for breaking ties.
function compareStandings(a: CareerSeasonDriverStanding, b: CareerSeasonDriverStanding) {
  const diff = b.points - a.points || b.wins - a.wins;
  if (diff) return diff;
  if (a.finishes && b.finishes) {
    for (let i = 1; i < Math.max(a.finishes.length, b.finishes.length); i++) {
      const delta = (b.finishes[i] ?? 0) - (a.finishes[i] ?? 0);
      if (delta) return delta;
    }
  }
  return b.podiums - a.podiums;
}

// Score by stable driver ID. Drivers sitting out a round retain their points.
export function scoreRound(prev: CareerSeasonState, entries: DriverLeaderboardEntry[]): CareerSeasonState {
  const player = entries.find((e) => e.isPlayer);
  if (prev.completed || !player || entries.some((e) => !e.isFinished && !e.retired)) return prev;
  if (
    new Set(entries.map((e) => e.id)).size !== entries.length ||
    new Set(entries.map((e) => e.position)).size !== entries.length
  )
    return prev;
  if (player.raceId && prev.scoredRaces?.includes(player.raceId)) return prev;
  if (
    entries.some(
      (e) =>
        e.raceId !== player.raceId ||
        !Number.isInteger(e.position) ||
        e.position < 1 ||
        e.position > entries.length
    )
  )
    return prev;
  const standings = new Map(prev.standings.map((d) => [d.id, d]));
  for (const entry of entries) {
    const { id, driverName, driverCode, driverNumber, teamName, teamColorCss, isPlayer, position } = entry;
    const old = standings.get(id);
    const classified = !entry.retired;
    const finishes = old?.finishes?.slice() ?? [];
    if (classified) finishes[position - 1] = (finishes[position - 1] ?? 0) + 1;
    standings.set(id, {
      id,
      driverName,
      driverCode,
      driverNumber,
      teamName,
      teamColorCss,
      isPlayer,
      finishes,
      points: (old?.points ?? 0) + (classified ? getFiaPointsForPosition(position) : 0),
      wins: (old?.wins ?? 0) + Number(classified && position === 1),
      podiums: (old?.podiums ?? 0) + Number(classified && position <= 3),
    });
  }
  const objectiveMet = !player.retired && player.position <= prev.teamObjective.targetPosition;
  return {
    ...prev,
    completed: prev.currentRound >= prev.totalRounds,
    scoredRaces: player.raceId ? [...(prev.scoredRaces ?? []), player.raceId] : prev.scoredRaces,
    currentRound: Math.min(prev.currentRound + 1, prev.totalRounds),
    standings: [...standings.values()].sort(compareStandings),
    teamObjective: { ...prev.teamObjective, achieved: prev.teamObjective.achieved || objectiveMet },
    lastRaceResult: {
      position: player.position,
      pointsAwarded: player.retired ? 0 : getFiaPointsForPosition(player.position),
      objectiveMet,
    },
  };
}
