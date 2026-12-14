// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { QueryResult } from "./custom-query";

/** A generator carrier's offer: `available` GW at `cost` €/MWh, of which `generated` GW was dispatched. */
export interface SupplyBlock {
  carrier: string;
  start: number;
  available: number;
  generated: number;
  cost: number;
}

/** A kind of demand's bid: `volume` GW at up to `price` €/MWh. */
export interface DemandStep {
  carrier: string;
  start: number;
  volume: number;
  price: number;
}

export interface MeritOrder {
  supply: SupplyBlock[];
  demand: DemandStep[];
  clearing: { volume: number; price: number } | null;
}

const EMPTY: MeritOrder = { supply: [], demand: [], clearing: null };

function valuesOf(result: QueryResult, quantity: string): Map<string, number> {
  const series = result.series.find((item) => item.name === quantity);
  const values = new Map<string, number>();
  if (!series) return values;
  result.xLabels.forEach((carrier, index) => {
    const value = series.values[index];
    if (value !== null && value !== undefined && Number.isFinite(value)) values.set(carrier, value);
  });
  return values;
}

const EPSILON = 1e-9;

/** The price at which the supply and demand curves meet, and the volume traded there. */
function clear(supply: SupplyBlock[], demand: DemandStep[]): MeritOrder["clearing"] {
  const supplyTotal = supply.at(-1) ? supply.at(-1)!.start + supply.at(-1)!.available : 0;
  const demandTotal = demand.at(-1) ? demand.at(-1)!.start + demand.at(-1)!.volume : 0;
  const breaks = [
    ...new Set([
      0,
      ...supply.map((block) => block.start + block.available),
      ...demand.map((step) => step.start + step.volume),
    ]),
  ].sort((a, b) => a - b);
  let clearing: MeritOrder["clearing"] = null;
  for (let index = 1; index < breaks.length; index += 1) {
    const lo = breaks[index - 1];
    const hi = breaks[index];
    const middle = (lo + hi) / 2;
    const offer = supply.find(
      (block) => block.start <= middle && middle < block.start + block.available,
    );
    const bid = demand.find((step) => step.start <= middle && middle < step.start + step.volume);
    if (!offer || !bid || bid.price + EPSILON < offer.cost) break;
    const limitedBySupply = hi >= supplyTotal - EPSILON && demandTotal > supplyTotal + EPSILON;
    clearing = { volume: hi, price: limitedBySupply ? bid.price : offer.cost };
  }
  return clearing;
}

/**
 * The supply blocks and demand steps of a merit_order result grouped by carrier
 * and quantity: offers sorted by cost, bids by price, each stacked from zero.
 * A cost or price is the capacity-weighted mean, the product's average over the
 * power's.
 */
export function meritOrderOf(result: QueryResult): MeritOrder {
  const available = valuesOf(result, "Available");
  const generated = valuesOf(result, "Generated");
  const offerValue = valuesOf(result, "Available × cost");
  const demand = valuesOf(result, "Demand");
  const bidValue = valuesOf(result, "Demand × price");
  if (available.size === 0 && demand.size === 0) return EMPTY;

  const offers = [...available]
    .filter(([, power]) => power > EPSILON)
    .map(([carrier, power]) => ({
      carrier,
      available: power,
      generated: Math.min(generated.get(carrier) ?? 0, power),
      cost: (offerValue.get(carrier) ?? 0) / power,
    }))
    .sort((a, b) => a.cost - b.cost);
  let end = 0;
  const supply = offers.map((offer) => {
    const block = { ...offer, start: end };
    end += offer.available;
    return block;
  });

  const bids = [...demand]
    .filter(([, power]) => power > EPSILON)
    .map(([carrier, power]) => ({
      carrier,
      volume: power,
      price: (bidValue.get(carrier) ?? 0) / power,
    }))
    .sort((a, b) => b.price - a.price);
  end = 0;
  const steps = bids.map((bid) => {
    const step = { ...bid, start: end };
    end += bid.volume;
    return step;
  });

  return { supply, demand: steps, clearing: clear(supply, steps) };
}

/** The corners of the demand step line, from the first bid's left edge to the last bid's right edge. */
export function demandLine(demand: DemandStep[]): [number, number][] {
  return demand.flatMap((step) => [
    [step.start, step.price] as [number, number],
    [step.start + step.volume, step.price] as [number, number],
  ]);
}

/** The axis ranges that hold every supply block and demand step, whatever their sign. */
export function meritOrderExtent(order: MeritOrder): {
  power: number;
  priceMin: number;
  priceMax: number;
} {
  const lastSupply = order.supply.at(-1);
  const lastDemand = order.demand.at(-1);
  const prices = [
    0,
    ...order.supply.map((block) => block.cost),
    ...order.demand.map((step) => step.price),
  ];
  return {
    power: Math.max(
      lastSupply ? lastSupply.start + lastSupply.available : 0,
      lastDemand ? lastDemand.start + lastDemand.volume : 0,
    ),
    priceMin: Math.min(...prices),
    priceMax: Math.max(...prices),
  };
}
