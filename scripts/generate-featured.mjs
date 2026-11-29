import { access, mkdir, writeFile } from 'node:fs/promises';
import { featuredVehicles } from './fixtures.mjs';

const output = new URL('../src/client/generated/', import.meta.url);
await Promise.all(featuredVehicles.map((vehicle) =>
  access(new URL(`../public${vehicle.image}`, import.meta.url)),
));
await mkdir(output, { recursive: true });
await writeFile(
  new URL('featured.json', output),
  `${JSON.stringify(featuredVehicles, null, 2)}\n`,
);
