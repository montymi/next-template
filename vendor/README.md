# Designkit candidate

`montymi-designkit-0.2.0.tgz` is the packed Designkit configurator candidate. It is committed
so this branch and forks can install with `npm ci` before an official release exists.

- Source: [montymi/kits at 32fa1da2cdec03bae9ecbb159204a8ea9946ccca](https://github.com/montymi/kits/tree/32fa1da2cdec03bae9ecbb159204a8ea9946ccca/designkit)
- Version: `@montymi/designkit@0.2.0`
- SHA-256: `130d799dd9c6cd05180992189d0e8f50516d5d18f7a5480299d7b3797f864d9b`
- The lockfile also pins npm's SHA-512 integrity.

To reproduce it, check out that Kits commit and run `npm pack` from `designkit/`. The archive
contains the source, scoped CSS, pure Node token module, types, README and license; it contains
no host identity data, credentials or generated app assets.

After the Kits change is merged and Designkit 0.2.0 is released through its release workflow,
replace the `file:vendor/montymi-designkit-0.2.0.tgz` dependency with the official release URL
using `npm install --save-exact <release-tarball-url>`, commit the updated lockfile, and remove
this archive and candidate note. Re-run lint, typecheck, the production build and Playwright.
The source commit and candidate are reviewable now; this branch does not require a future
release URL or a sibling checkout to install.
