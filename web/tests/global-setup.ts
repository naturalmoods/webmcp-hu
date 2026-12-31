import { requireBuild } from './helpers';

// A webServer előtt fut: ha nincs build, érthető hibát adunk, nem 60 másodperc
// várakozást a kiszolgálóra.
export default function globalSetup(): void {
  requireBuild();
}
