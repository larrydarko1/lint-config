/**
 * A Tailwind v4 theme as the standard lays it out: `tokens.css` holds the `@theme` block, whose
 * values are the default theme, and `themes.css` one `[data-theme]` block per other theme,
 * nested in `@layer base`, overriding the colours. Blocks are found by matching braces, so
 * nesting and indentation don't matter.
 */

/** A rule or at-rule: what precedes its `{`, and what sits between its braces. */
type CssBlock = { head: string; body: string };

/** The theme, read from the two files. */
type TailwindTheme = {
    /** Every `@theme` token, by property name with its `--`. */
    tokens: Map<string, string>;
    /** The namespaces `@theme` resets with `initial`, as a prefix: `color-` for `--color-*`, `` for `--*`. */
    resets: string[];
    /** How many `@theme` blocks tokens.css holds. */
    themeBlocks: number;
    /** Each `[data-theme='name']` block's own declarations, by property name as written. */
    themes: Map<string, Map<string, string>>;
    /** The `:root` block's own declarations in themes.css, or undefined without one. */
    root: Map<string, string> | undefined;
};

/** Reads `tokens.css` and `themes.css` from `dir`; a file that is missing reads as empty. */
export function readTailwindTheme(read: (rel: string) => string | null, dir: string): TailwindTheme {
    const { tokens, blocks } = themeDeclarations(read(`${dir}/tokens.css`) ?? '');
    const resets = [...tokens]
        .filter(([name, value]) => name.endsWith('*') && value === 'initial')
        .map(([name]) => name.slice(2, -1));
    for (const [name, value] of tokens) {
        if (name.endsWith('*') || value === 'initial') tokens.delete(name);
    }

    const themes = new Map<string, Map<string, string>>();
    let root: Map<string, string> | undefined;
    for (const { head, body } of cssBlocks(read(`${dir}/themes.css`) ?? '')) {
        for (const selector of head.split(',').map((part) => part.trim())) {
            const named = /^\[data-theme=['"]?([a-z0-9-]+)['"]?\]$/i.exec(selector)?.[1];
            if (named !== undefined) themes.set(named, ownDeclarations(body));
            else if (selector === ':root') root = ownDeclarations(body);
        }
    }
    return { tokens, resets, themeBlocks: blocks, themes, root };
}

/** Every declaration the `@theme` blocks of a stylesheet make, resets included, and how many blocks there are. */
export function themeDeclarations(source: string): { tokens: Map<string, string>; blocks: number } {
    const blocks = cssBlocks(source).filter(({ head }) => /^@theme\b/.test(head));
    return { tokens: new Map(blocks.flatMap(({ body }) => [...ownDeclarations(body)])), blocks: blocks.length };
}

/** The colour tokens of a declaration map, keyed without `--color-`, as a class names them (`bg-accent`). */
export function colourTokens(declarations: Map<string, string>): Map<string, string> {
    return new Map(
        [...declarations]
            .filter(([name]) => name.startsWith('--color-'))
            .map(([name, value]) => [name.slice('--color-'.length), value]),
    );
}

/** Comments blanked to spaces, keeping the length and the line breaks. */
export function blankComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
}

/** Every block in `source` at any depth, innermost first. Comments and quoted strings hold no block. */
function cssBlocks(source: string): CssBlock[] {
    const text = blankStrings(blankComments(source));
    const blocks: CssBlock[] = [];
    const open: { head: string; from: number }[] = [];
    let head = '';
    for (let at = 0; at < text.length; at += 1) {
        const ch = text[at];
        if (ch === '{') {
            open.push({ head: head.trim(), from: at + 1 });
            head = '';
        } else if (ch === '}') {
            const block = open.pop();
            if (block !== undefined) blocks.push({ head: block.head, body: source.slice(block.from, at) });
            head = '';
        } else if (ch === ';') {
            head = '';
        } else {
            head += ch;
        }
    }
    return blocks;
}

/** The declarations a block makes itself, outside any block nested in it, by property name as written (`--color-bg`, `color-scheme`). */
function ownDeclarations(body: string): Map<string, string> {
    const source = blankComments(body);
    const structure = blankStrings(source);
    let depth = 0;
    let kept = '';
    for (let at = 0; at < source.length; at += 1) {
        const ch = structure[at];
        if (ch === '{') {
            // What preceded it was the nested block's selector, not a declaration.
            if (depth === 0) kept = kept.slice(0, kept.lastIndexOf(';') + 1);
            depth += 1;
        } else if (ch === '}') {
            depth -= 1;
            if (depth === 0) kept += ';';
        } else if (depth === 0) {
            kept += source[at];
        }
    }
    const declarations = new Map<string, string>();
    for (const [, name = '', value = ''] of kept.matchAll(/(?:^|;)\s*(-{0,2}[a-z0-9*-]+)\s*:\s*([^;]*)/gi)) {
        declarations.set(name, value.trim());
    }
    return declarations;
}

/** Quoted strings' punctuation blanked, so a brace or semicolon inside one is text. The length is kept. */
function blankStrings(source: string): string {
    return source.replace(/(['"])(?:\\.|(?!\1)[^\\\n])*\1/g, (quoted) => quoted.replace(/[{};:]/g, ' '));
}
