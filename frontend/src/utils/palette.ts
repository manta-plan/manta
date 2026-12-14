// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

/**
 * Viridis in five evenly spaced stops, low to high, as given in `dev/color.png`:
 * perceptually uniform, and readable with colour-blindness and in greyscale.
 * Every sequential colour scale uses it (the map's ramp, the custom elements'
 * bus map), blending linearly between the stops.
 */
export const VIRIDIS: readonly string[] = ["#440154", "#3b528b", "#21908c", "#5dc863", "#fde725"];
