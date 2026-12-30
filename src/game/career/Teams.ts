import type { CustomLiverySettings } from './CareerTypes';

type Driver = readonly [name: string, code: string, number: string];
interface ConstructorSpec {
  id: string;
  short: string;
  name: string;
  colors: readonly [paint: string, contrast: string, accent: string, identifier: string];
  marks: readonly [pod: string, engine: string, rear: string, front: string, end: string, partner: string];
  drivers: readonly [Driver, Driver];
}

// 2026 launch liveries. The identifier stays legible on dark timing boards even
// when the actual bodywork is nearly black.
export const TEAMS = [
  {
    id: 'ferrari',
    short: 'Ferrari',
    name: 'Scuderia Ferrari HP',
    colors: ['#d01227', '#ffffff', '#ffcd18', '#ff3548'],
    marks: ['CEVA', 'hp', 'Ferrari', 'V-Power', 'Shell', 'RICHARD MILLE'],
    drivers: [
      ['Charles Leclerc', 'LEC', '16'],
      ['Lewis Hamilton', 'HAM', '44'],
    ],
  },
  {
    id: 'mclaren',
    short: 'McLaren',
    name: 'McLaren Mastercard F1 Team',
    colors: ['#ff8000', '#131418', '#ffad31', '#ff921a'],
    marks: ['OKX', 'Gemini', 'McLaren', 'workday', 'Dropbox', 'DELL Technologies'],
    drivers: [
      ['Lando Norris', 'NOR', '1'],
      ['Oscar Piastri', 'PIA', '81'],
    ],
  },
  {
    id: 'mercedes',
    short: 'Mercedes',
    name: 'Mercedes-AMG PETRONAS F1 Team',
    colors: ['#c2c8ce', '#101215', '#00e8ca', '#20e1c6'],
    marks: ['PETRONAS', 'TeamViewer', 'PETRONAS', 'IWC', 'Snapdragon', 'Microsoft'],
    drivers: [
      ['George Russell', 'RUS', '63'],
      ['Kimi Antonelli', 'ANT', '12'],
    ],
  },
  {
    id: 'redbull',
    short: 'Red Bull Racing',
    name: 'Oracle Red Bull Racing',
    colors: ['#122679', '#ec1237', '#ffcf17', '#4c83ff'],
    marks: ['ORACLE', 'Red Bull', 'ORACLE', 'Mobil 1', 'Mobil 1', 'ROKT'],
    drivers: [
      ['Max Verstappen', 'VER', '3'],
      ['Isack Hadjar', 'HAD', '6'],
    ],
  },
  {
    id: 'williams',
    short: 'Williams',
    name: 'Atlassian Williams F1 Team',
    colors: ['#133bde', '#070e2a', '#00b9f4', '#449cff'],
    marks: ['BARCLAYS', 'ATLASSIAN', 'WILLIAMS', 'KOMATSU', 'KOMATSU', 'DURACELL'],
    drivers: [
      ['Carlos Sainz', 'SAI', '55'],
      ['Alexander Albon', 'ALB', '23'],
    ],
  },
  {
    id: 'aston',
    short: 'Aston Martin',
    name: 'Aston Martin Aramco F1 Team',
    colors: ['#006958', '#002c29', '#d5fd2e', '#12c19e'],
    marks: ['aramco', 'MAADEN', 'aramco', 'BOSS', 'coinbase', 'Honda'],
    drivers: [
      ['Fernando Alonso', 'ALO', '14'],
      ['Lance Stroll', 'STR', '18'],
    ],
  },
  {
    id: 'alpine',
    short: 'Alpine',
    name: 'BWT Alpine F1 Team',
    colors: ['#006ed0', '#111422', '#ff94c7', '#ff9dc9'],
    marks: ['BWT', 'eni', 'BWT', 'MSC', 'eni', 'Microsoft'],
    drivers: [
      ['Pierre Gasly', 'GAS', '10'],
      ['Franco Colapinto', 'COL', '43'],
    ],
  },
  {
    id: 'haas',
    short: 'Haas',
    name: 'TGR Haas F1 Team',
    colors: ['#f5f6f7', '#16161b', '#ed1024', '#eceff4'],
    marks: ['HAAS', 'GR', 'HAAS', 'TOYOTA', 'GR', 'MoneyGram'],
    drivers: [
      ['Oliver Bearman', 'BEA', '87'],
      ['Esteban Ocon', 'OCO', '31'],
    ],
  },
  {
    id: 'racingbulls',
    short: 'Racing Bulls',
    name: 'Visa Cash App Racing Bulls',
    colors: ['#f8f9fb', '#103baf', '#ea1536', '#9eb9ff'],
    marks: ['VISA', 'Red Bull', 'VISA', 'Cash App', 'VISA', 'HUGO'],
    drivers: [
      ['Liam Lawson', 'LAW', '30'],
      ['Arvid Lindblad', 'LIN', '41'],
    ],
  },
  {
    id: 'audi',
    short: 'Audi',
    name: 'Audi Revolut F1 Team',
    colors: ['#c7c9cc', '#101012', '#ff231c', '#ff5143'],
    marks: ['Revolut', 'Audi', 'AUDI', 'QATAR', 'Revolut', 'Castrol'],
    drivers: [
      ['Nico Hülkenberg', 'HUL', '27'],
      ['Gabriel Bortoleto', 'BOR', '5'],
    ],
  },
  {
    id: 'cadillac',
    short: 'Cadillac',
    name: 'Cadillac Formula 1 Team',
    colors: ['#202126', '#ebebed', '#a3a6ac', '#bdbfc6'],
    marks: ['TWG', 'Cadillac', 'CADILLAC', 'Jim Beam', 'IFS', 'Claro'],
    drivers: [
      ['Sergio Pérez', 'PER', '11'],
      ['Valtteri Bottas', 'BOT', '77'],
    ],
  },
] as const satisfies readonly ConstructorSpec[];

export type Team = (typeof TEAMS)[number];
export function findTeam(id?: string): Team {
  return TEAMS.find((t) => t.id === id) ?? TEAMS[0];
}
export function teamSettings(team: Team, seat = 0): CustomLiverySettings {
  const [driverName, driverCode, driverNumber] = team.drivers[seat] ?? team.drivers[0];
  const [primaryColor, secondaryColor, accentColor] = team.colors;
  return {
    teamId: team.id,
    teamName: team.name,
    driverName,
    driverCode,
    driverNumber,
    primaryColor,
    secondaryColor,
    accentColor,
    haloColor: primaryColor,
    sponsorName: team.marks[0],
  };
}
export function carLabel(livery: CustomLiverySettings) {
  return findTeam(livery.teamId).short + ' · ' + livery.driverNumber;
}
