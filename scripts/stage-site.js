// Only copy the application sources used by the private Worker. No local keys, accounts or databases.
import { mkdirSync, copyFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
for (const dir of ['public', 'src']) {
  mkdirSync('hosted/' + dir, { recursive: true });
  const files =
    dir === 'src'
      ? [
          'access',
          'brief',
          'catalog',
          'community',
          'core',
          'errors',
          'hotel',
          'impact',
          'intent',
          'knowledge',
          'lounge',
          'router',
          'trends',
        ].map((name) => name + '.js')
      : readdirSync('public').filter((name) => /^[a-z]+\.(css|js|html|svg)$/.test(name));
  for (const file of files) copyFileSync(dir + '/' + file, 'hosted/' + dir + '/' + file);
}
