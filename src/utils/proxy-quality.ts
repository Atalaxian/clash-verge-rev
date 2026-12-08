/** Thresholds the composite sort penalizes and the fields are coloured by. */

export const DELAY_MODERATE_MS = 100
export const DELAY_STRONG_MS = 200
export const SPEED_MODERATE_MBPS = 2
export const SPEED_STRONG_MBPS = 1
/// Beyond these the measurement itself is worthless: the field says `Poor` instead of a
/// number, and the node still ranks above a node that answered nothing.
export const POOR_DELAY_MS = 500
export const POOR_SPEED_MBPS = 0.5
