import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { createStation } from './core.js';
export { StationError } from './errors.js';
const defaultFile = fileURLToPath(new URL('../data/station.sqlite', import.meta.url));

export function openStation(file = process.env.AGENT_HERE_DB || defaultFile, options = {}) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  return createStation(new DatabaseSync(file), options);
}
