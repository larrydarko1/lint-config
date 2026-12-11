/**
 * The code-style gate's Rust rules that one file shows on its own, read with rust.ts's
 * lexer: a doc summary is one sentence, no section-label comments, no `get_` getters,
 * and acronyms written as words. The headers stay in code-style.ts, which weighs them
 * against the project's `headers` rules.
 */
import { collectFailures, type GateFailure } from './report.ts';
import { lexRust, rustDocBlocks, rustItems, summarySentences } from './rust.ts';

/** A `//` line made of rule characters: `// ── Helpers ──`, `// ======`. */
const RUST_SECTION_LABEL = /^\s*\/\/(?![/!])[^\n]*?[─━═–—=*#~-]{3,}/gm;
/** A getter spelled `get_x(&self)`: one receiver, no other arguments. */
const RUST_GETTER = /\bfn\s+(get_\w+)\s*(?:<[^>]*>)?\s*\(\s*&\s*(?:'\w+\s+)?(?:mut\s+)?self\s*\)/g;
/** Two capitals followed by a lowercase letter: `HTTPClient`, `IOError`. */
const SHOUTED_ACRONYM = /[A-Z]{2,}[a-z]/;

/** What one `.rs` file breaks, `rel` being where it sits in the repo. */
export function rustStyleProblems(rel: string, source: string): GateFailure[] {
    const { problems, fail } = collectFailures();
    const lexed = lexRust(source);

    // ── 13. A doc summary is one sentence ──────────────────────────────────
    for (const block of rustDocBlocks(source, lexed)) {
        const sentences = summarySentences(block.lines);
        if (sentences <= 1) continue;
        fail(
            `${rel}:${block.line}`,
            `the first paragraph of this \`${block.kind === 'inner' ? '//!' : '///'}\` block is ${sentences} sentences`,
            'rustdoc shows the first paragraph alone, in module listings and the editor’s hover, so it is the summary and it is one sentence. End it after the first sentence with a blank `//!` or `///` line, and the rest becomes the body.',
        );
    }

    // ── 14. No section labels ─────────────────────────────────────────────
    for (const match of source.matchAll(RUST_SECTION_LABEL)) {
        const at = match.index + (match[0].length - match[0].trimStart().length);
        if (lexed.strings.some((str) => at > str.start && at < str.end)) continue;
        fail(
            `${rel}:${lineAt(source, at)}`,
            `section-label comment: \`${match[0].trim().slice(0, 40)}\``,
            'The item order already places every item, and a label goes stale the first time someone appends to the wrong block. Explain a why next to the code, or split the file.',
        );
    }

    // ── 15. No `get_` on a getter ─────────────────────────────────────────
    for (const match of lexed.code.matchAll(RUST_GETTER)) {
        fail(
            `${rel}:${lineAt(source, match.index)}`,
            `\`${match[1] ?? ''}(&self)\` is a getter named with \`get_\``,
            `A getter takes the field’s name: \`fn ${(match[1] ?? '').slice(4)}(&self)\` (Rust API Guidelines, C-GETTER). \`get\` is for a lookup that can miss, like \`HashMap::get\`.`,
        );
    }

    // ── 16. Acronyms are words ────────────────────────────────────────────
    for (const item of rustItems(source, lexed)) {
        if (!['struct', 'enum', 'union', 'trait', 'type'].includes(item.kind)) continue;
        if (!SHOUTED_ACRONYM.test(item.name)) continue;
        fail(
            `${rel}:${item.line}`,
            `\`${item.name}\` writes an acronym in capitals`,
            'Acronyms are one word in UpperCamelCase: `HttpClient`, `IoError` (RFC 430). Clippy’s `upper_case_acronyms` only flags a name in capitals throughout.',
        );
    }
    return problems;
}

/** 1-based line of a byte offset, so a finding can point at it. */
const lineAt = (source: string, index: number): number => source.slice(0, index).split('\n').length;
