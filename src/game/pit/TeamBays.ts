// Occupy alternating bays first on a short grid. The player and the staffed
// neighbouring garage are fixed anchors in all three sets of pit buildings.
export const PLAYER_BAY = -22;
export const STAFFED_BAY = 22;
export const RIVAL_BAYS = [STAFFED_BAY, -49, -4, 39, 13.5, -32, -13, -40.5, 4.75, 30.5] as const;
export const TEAM_BAYS = [PLAYER_BAY, ...RIVAL_BAYS].sort((a, b) => a - b);
