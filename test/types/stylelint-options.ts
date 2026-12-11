/**
 * What `stylelint()`'s options accept and reject. Compiled by `npm run typecheck`, never run:
 * each `@ts-expect-error` fails the build if the line under it stops being an error.
 */
import { stylelint } from '../../src/stylelint.ts';

stylelint({ spacingUnit: 'rem', noScssImport: true, referenceFiles: ['src/styles/_tokens.scss'] });
stylelint({ styling: 'tailwind', spacingUnit: 'rem', mobileFirst: true });

// An SCSS option has nothing to act on in an app styled with Tailwind.
// @ts-expect-error noScssImport is SCSS-only
stylelint({ styling: 'tailwind', noScssImport: true });
// @ts-expect-error the gate, not Stylelint, resolves a Tailwind app's var(--x)
stylelint({ styling: 'tailwind', unknownCustomProperties: true });
