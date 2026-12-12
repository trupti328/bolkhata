// Where the website is: BOLKHATA_SITE if set, else ../public (this folder inside the
// bolkhata repo), else ../bolkhata/public (this folder next to the repo).
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
export const websiteDir = () => (process.env.BOLKHATA_SITE ? resolve(process.env.BOLKHATA_SITE)
  : [join(here, '..', 'public'), join(here, '..', 'bolkhata', 'public')].find((p) => existsSync(join(p, 'index.html')))
    || join(here, '..', 'public'));
