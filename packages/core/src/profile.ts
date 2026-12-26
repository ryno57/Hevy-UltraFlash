import type { LayoutProfile } from './types';

/**
 * Reference geometry, in "reference pixels" at scale = 1.0 (table ~1024px wide,
 * 64px row pitch, 66px badge). Measured from MotoGP 24 cropped scoreboards and
 * mirrored by training/synthetic_tables.py.
 *
 * Columns are x-ranges relative to the badge centre. The badge column itself
 * is derived from the detected badge bounds.
 */
export const DEFAULT_PROFILE: LayoutProfile = {
  referenceBadgeWidth: 66,
  referenceRowPitch: 64,
  columns: {
    pos: [-100, -54],
    driver: [52, 438],
    // Real captures centre the result column and start the best-lap tile
    // earlier than the first synthetic layout; split at 626 so the right side
    // of a result never bleeds into the best-lap crop and vice versa.
    result: [442, 626],
    bestLap: [626, 846],
  },
  numberPadding: 4,
  rowBackgroundInset: 1,
};

/** Relative constants used by the layout detector itself. */
export const LAYOUT_CONSTANTS = {
  /** x-window (fraction of width) scanned to find text/badge row bands. */
  bandWindow: [0.02, 0.32] as [number, number],
  /** x-window (fraction of width) scanned to find the badge column. */
  badgeSearchWindow: [0.02, 0.32] as [number, number],
  /** Colour distance (Euclidean RGB, 0..441) above which a pixel counts as ink. */
  inkDistance: 95,
  /** Activity threshold for a row to count as active, as a fraction of width. */
  bandActivityFraction: 0.01,
  /** Fallbacks if badge detection fails. */
  fallbackBadgeCenterFraction: 0.1133,
  fallbackBadgeWidthFraction: 0.0645,
  /** Sanity bounds for the detected badge width, as a fraction of image width. */
  badgeWidthMinFraction: 0.03,
  badgeWidthMaxFraction: 0.14,
  /** Badge columns must keep at least this fraction of the peak column activity. */
  badgeEdgeRatio: 0.45,
  /** Rows whose band is shorter than this fraction of the median are discarded. */
  minRowHeightRatio: 0.42,
} as const;
