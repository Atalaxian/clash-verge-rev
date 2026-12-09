/** Thresholds the composite sort penalizes and the fields are coloured by. */

export const DELAY_MODERATE_MS = 100
export const DELAY_STRONG_MS = 200
export const SPEED_MODERATE_MBPS = 2
export const SPEED_STRONG_MBPS = 1
/// Past these the answer is not worth reading as a number: the field states the failure the
/// measurement describes, while the composite penalties above still grade the value.
export const ERROR_DELAY_MS = 1000
export const BLOCKED_SPEED_MBPS = 0.1
