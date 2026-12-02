'use strict';

/**
 * Resolve config.topology into { plexes: [{ name, regions: [name] }] }.
 * An integer `plexes` generates PLEX1..N each with REGION1..M (regionsPerPlex).
 */
function buildTopology(topology = {}) {
  const { plexes = 2, regionsPerPlex = 5 } = topology;
  let list;
  if (Array.isArray(plexes)) {
    list = plexes.map((p) => ({ name: p.name, regions: [...(p.regions || [])] }));
  } else {
    list = Array.from({ length: plexes }, (_, i) => ({
      name: `PLEX${i + 1}`,
      regions: Array.from({ length: regionsPerPlex }, (_, j) => `REGION${j + 1}`),
    }));
  }
  const byName = new Map(list.map((p) => [p.name, p]));
  return { plexes: list, plex: (name) => byName.get(name) };
}

module.exports = { buildTopology };
