/**
 * Finding a named function's body whichever way it is written: a declaration, a `const` bound to
 * a function (a hexagonal use-case factory), or an object's method or arrow property (an adapter's).
 */
import { declaredFunction, fnBody, functionParts, propertyValue } from './source.ts';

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

/** The body of `fn`: a function, a `const` bound to one, or an object's method or arrow property. `''` when none is. */
export function namedFunctionBody(source: string, fn: string): string {
    return declaredFunction(source, fn)?.body ?? memberFunctionBody(source, fn);
}

/** The body of an object's method or arrow property `fn`, as an adapter writes its port's methods. `''` when none is. */
export function memberFunctionBody(source: string, fn: string): string {
    const property = propertyValue(source, fn);
    const arrow = property === null ? null : functionParts(property);
    if (arrow !== null) return arrow.body;
    const method = new RegExp(String.raw`(?:^|[{,;]\s*)(?:async\s+)?${RegExp.escape(fn)}\s*(?=\()`, 'm').exec(source);
    if (method === null) return '';
    return functionParts(source.slice(method.index + method[0].length))?.body ?? '';
}
