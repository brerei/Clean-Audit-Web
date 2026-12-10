# Third-party notices

This inventory is based on the locked dependency tree and bundled assets. License metadata is evidence for review, not legal approval. Re-run the review whenever dependencies or assets change.

## Direct dependencies

| Package | Declared license |
|---|---|
| `dexie` | Apache-2.0 |
| `i18next` | MIT |
| `jspdf` | MIT |
| `jszip` | MIT or GPL-3.0-or-later; this project selects the MIT option |
| `react`, `react-dom`, `react-i18next` | MIT |
| `@eslint/js` | MIT |
| `@playwright/test` | Apache-2.0 |
| `@types/react`, `@types/react-dom` | MIT |
| `@vitejs/plugin-react` | MIT |
| `eslint`, `eslint-plugin-react-hooks`, `globals`, `typescript-eslint`, `vite`, `vite-plugin-pwa`, `vitest` | MIT |
| `fake-indexeddb`, `pdfjs-dist`, `typescript` | Apache-2.0 |

Exact package versions are in `package-lock.json`; package license files remain available in the installed dependency tree.

## Notable transitive license terms

- `caniuse-lite` browser compatibility data (npm package author metadata: Ben Briggs) is marked CC BY 4.0. Preserve attribution to the package/project and the license when redistributing relevant build material. Source: [browserslist/caniuse-lite](https://github.com/browserslist/caniuse-lite); [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- `dompurify` offers MPL-2.0 or Apache-2.0; the package includes both notices. The Apache-2.0 option is available.
- `jszip` offers MIT or GPL-3.0-or-later; this project selects the MIT option.
- `pako` declares MIT AND Zlib terms. The JavaScript port is copyright 2014–2017 Vitaly Puzrin and Andrey Tupitsin; its zlib port is copyright 1995–2013 Jean-loup Gailly and Mark Adler. Retain the package's MIT notice and the zlib notice below when distributing bundled code.
- `rgbcolor` offers MIT or an additional permission; this project uses the MIT option and its included copyright notice.
- `type-fest` offers MIT or CC0-1.0; the MIT option is available.
- Other non-MIT declarations in the locked tree include Python-2.0 and BlueOak-1.0.0. No missing license metadata or GPL-only dependency was found in the reviewed installed tree; preserve available license alternatives and notices as described above.

### Zlib notice for Pako

Copyright (C) 1995-2013 Jean-loup Gailly and Mark Adler

This software is provided 'as-is', without any express or implied
warranty. In no event will the authors be held liable for any damages
arising from the use of this software.

Permission is granted to anyone to use this software for any purpose,
including commercial applications, and to alter it and redistribute it
freely, subject to the following restrictions:

1. The origin of this software must not be misrepresented; you must not
   claim that you wrote the original software. If you use this software
   in a product, an acknowledgment in the product documentation would be
   appreciated but is not required.
2. Altered source versions must be plainly marked as such, and must not be
   misrepresented as being the original software.
3. This notice may not be removed or altered from any source distribution.

## Bundled font

`src/assets/fonts/NotoSans-Regular.ttf` identifies itself as Noto Sans Regular version 2.003, embeds `Copyright 2015 Google Inc. All Rights Reserved.`, and declares the SIL Open Font License, Version 1.1, in its font metadata. The accompanying notice was corrected to OFL 1.1; the prior Apache-2.0 text did not match the bundled font's embedded declaration. The current upstream Noto Sans family is also listed under OFL: [Google Fonts Noto Sans](https://github.com/google/fonts/tree/main/ofl/notosans). Redistribution with software is permitted under OFL 1.1 subject to its conditions; the font remains under OFL, not the application's proposed MIT license. Confirm exact legacy-font provenance and ownership as part of legal approval.

## Application license and release review

The root `LICENSE` is a proposed MIT license only. Legal ownership, the copyright holder, and company authority to publish remain unconfirmed. This inventory does not grant rights or certify that any release is approved. Before distribution, retain required dependency and asset notices in both source and any bundled release artifacts.
