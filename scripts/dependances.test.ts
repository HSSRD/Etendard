import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// Chaque dépendance directe a sa ligne dans docs/dependances.md, et ses versions suivent ADR 0013.
const read = (path: string) => readFileSync(path, 'utf8');
const { dependencies, devDependencies, expo } = JSON.parse(
  read('package.json'),
);
const declared: Record<string, string> = {
  ...dependencies,
  ...devDependencies,
};
const sdk: Record<string, string> = JSON.parse(
  read('node_modules/expo/bundledNativeModules.json'),
);

/** Noms de la première colonne des lignes du tableau qui suit le titre `heading`. */
const documented = (doc: string, heading: string) => {
  const start = doc.indexOf(`\n${heading}\n`);
  const end = doc.indexOf('\n#', start + 1);
  return [...doc.slice(start, end).matchAll(/^\| `([^`]+)` +\|/gm)]
    .map((match) => match[1])
    .toSorted();
};

test('docs/dependances.md a une ligne par dépendance, dans le tableau de son champ', () => {
  const doc = read('docs/dependances.md');

  expect(documented(doc, '### dependencies')).toEqual(
    Object.keys(dependencies).toSorted(),
  );
  expect(documented(doc, '### devDependencies')).toEqual(
    Object.keys(devDependencies).toSorted(),
  );
});

test('un module exclu de l’autolinking a sa ligne dans docs/dependances.md et n’est pas déclaré', () => {
  const excluded: string[] = expo.autolinking.exclude;

  expect(
    documented(
      read('docs/dependances.md'),
      '## Modules natifs exclus de l’autolinking',
    ),
  ).toEqual(excluded.toSorted());
  // Un module déclaré est importé par le bundle (#89) : exclu, il manquerait aux apps.
  expect(excluded.filter((name) => Object.hasOwn(declared, name))).toEqual([]);
});

test('une version est exacte, sauf la plage que pose `expo install` pour le SDK', () => {
  // Posés par `expo install` hors de bundledNativeModules.json : le SDK lui-même et l'outillage TypeScript.
  const fromExpoInstall = new Set(['expo', 'typescript', '@types/react']);
  // Plage du SDK : même opérateur et même version mineure (une mise à jour d'Expo peut relever le correctif
  // sans changer package.json). Version exacte du SDK : identique.
  const minor = (version: string) => /^([~^]\d+\.\d+)\.\d+$/.exec(version)?.[1];
  const offRule = Object.entries(declared).filter(([name, version]) => {
    if (Object.hasOwn(sdk, name)) {
      const expected = sdk[name] ?? '';
      if (version === expected) return false;
      return minor(version) === undefined || minor(version) !== minor(expected);
    }
    // `expo install expo@^59.0.0 --fix` (montée de SDK) garde le `^` donné.
    if (fromExpoInstall.has(name)) return !/^[~^]?\d+\.\d+\.\d+$/.test(version);
    return !/^\d+\.\d+\.\d+$/.test(version);
  });

  // Renovate ne propose pas les versions exactes du SDK (renovate.json) : un correctif d'expo qui en change une échoue ici.
  expect(
    offRule,
    "Hors SDK : version exacte (ADR 0013). Module du SDK dans la PR « Expo SDK » de Renovate : lance `pnpm expo install --fix` dans sa branche et commite package.json et pnpm-lock.yaml (Renovate ne la rebase plus seul ; s'il la recrée, recommence)",
  ).toEqual([]);
  // `expo install` aligne les types sur la mineure de React : plus récents, ils acceptent une API absente à l'exécution.
  expect(
    minor(declared['@types/react'] ?? ''),
    '`pnpm expo install @types/react`',
  ).toBe(minor(`~${sdk['react']}`));
});

test('Renovate ne propose aucune version d’une dépendance que le SDK fixe exactement', () => {
  const { packageRules } = JSON.parse(read('renovate.json'));
  // Une règle restreinte par `matchUpdateTypes` (celle de `@types/react`) laisse passer des PR.
  const disabled: string[] = packageRules.flatMap(
    (rule: {
      enabled?: boolean;
      matchUpdateTypes?: string[];
      matchPackageNames: string[];
    }) =>
      rule.enabled === false && rule.matchUpdateTypes === undefined
        ? rule.matchPackageNames
        : [],
  );
  // Une version exacte du SDK n'a ni `~` ni `^` : toute autre version échoue au test précédent.
  const pinnedBySdk = Object.keys(declared).filter((name) =>
    /^\d/.test(sdk[name] ?? ''),
  );

  // Égalité : une plage `~` du SDK garde ses PR de correctif.
  expect(
    disabled.toSorted(),
    'Montée de SDK : aligne la liste de la règle `enabled: false` de renovate.json sur les versions exactes du SDK',
  ).toEqual(pinnedBySdk.toSorted());
});
