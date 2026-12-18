/**
 * Finding a named function's body whichever way it is written: a declaration, or a `const` bound
 * to a function (a hexagonal use-case factory).
 */
import { declaredFunction, fnBody } from './source.ts';

/**
 * An exported function's text: from `export async function name` to the next export, or the
 * function an `export const name =` binds.
 *
 * @returns `''` when the file exports neither; callers must treat that as a failure.
 */
export function exportedFn(source: string, name: string): string {
    const declared = fnBody(source, `export async function ${name}`);
    if (declared !== '') return declared;
    if (!new RegExp(String.raw`\bexport\s+const\s+${RegExp.escape(name)}\s*[:=]`).test(source)) return '';
    return declaredFunction(source, name)?.body ?? '';
}
