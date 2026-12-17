/**
 * The metrics gate's `/healthz` rules. The handler bounds the dependency check it
 * awaits, so a hung database answers 503, and a readiness probe on it waits longer
 * than that bound, or Kubernetes gives up before the 503 arrives.
 */
import type { Container } from './k8s-docs.ts';
import { collectFailures, type GateFailure } from './report.ts';

type HealthzHandler = {
    file: string;
    /** The file's code with comments blanked, or undefined when the file is missing. */
    code: string | undefined;
    pattern?: RegExp | undefined;
};

type OwnContainer = { deployment: { rel: string; name: string }; container: Container };

/** Fixed, so the two probes cannot be pointed at one handler. */
export const READINESS_PATH = '/healthz';

/** The Express `app.get('/healthz', …)` shape, when a handler names no pattern of its own. */
const EXPRESS_HANDLER = /app\.get\(\s*['"`]\/healthz['"`][\s\S]*?\n\}\);/;

/** A bound's value: a number, or a name this rule can't read. */
const BOUND = /(?:AbortSignal\.timeout\(|\btimeout:)\s*([\w.]+)/g;

/**
 * Everything wrong with the `/healthz` handlers and the readiness probes that call them.
 *
 * @param containers The pod containers of the Deployments this repository owns.
 */
export function healthzProblems(
    handlers: readonly HealthzHandler[],
    containers: readonly OwnContainer[],
): GateFailure[] {
    const { problems, fail } = collectFailures();
    const bounds: number[] = [];
    let unreadBound = false;

    for (const handler of handlers) {
        if (handler.code === undefined) {
            fail(
                handler.file,
                'is missing',
                `Nothing serves ${READINESS_PATH}, so the readiness probe can never pass and the pod never enters service.`,
            );
            continue;
        }
        const found = (handler.pattern ?? EXPRESS_HANDLER).exec(handler.code)?.[0];
        if (found === undefined) {
            fail(
                handler.file,
                `has no recognisable ${READINESS_PATH} handler`,
                'Either it is gone, or it was rewritten into a shape this rule no longer recognises.',
            );
            continue;
        }
        if (/\bawait\b/.test(found) && (/\btimeoutMS\b/.test(found) || !/AbortSignal|timeout:/.test(found))) {
            fail(
                handler.file,
                `${READINESS_PATH} awaits a dependency with no timeout`,
                'A hung dependency then holds the probe open until kubelet times it out, so the pod reports a probe TIMEOUT rather than the 503 it meant to send — slower to react, and a different thing on every dashboard that counts readiness failures. Bound it with `signal: AbortSignal.timeout(5000)`: the MongoDB driver ignores `timeoutMS` from 7.8 (CVE-2026-119179), so it bounds nothing.',
            );
            continue;
        }
        for (const [, value] of found.matchAll(BOUND)) {
            const ms = Number(value?.replaceAll('_', ''));
            if (Number.isFinite(ms)) bounds.push(ms);
            else unreadBound = true;
        }
    }

    const bound = bounds.length > 0 ? Math.max(...bounds) : undefined;
    for (const { deployment, container } of containers) {
        const probe = container.readinessProbe;
        if (probe?.httpGet?.path !== READINESS_PATH) continue;
        if (bound === undefined) {
            if (unreadBound && probe.timeoutSeconds === undefined) {
                fail(
                    deployment.rel,
                    `Deployment \`${deployment.name}\`'s readiness probe sets no timeoutSeconds, and ${READINESS_PATH}'s timeout is not a number this gate can read`,
                    `Kubernetes gives up on a probe after 1 s unless told otherwise, likely before the handler's own timeout can answer 503, so a slow dependency shows up as a probe timeout instead. Set \`timeoutSeconds\` a second longer than that timeout.`,
                );
            }
            continue;
        }
        // Kubernetes' default.
        const seconds = probe.timeoutSeconds ?? 1;
        if (seconds * 1000 > bound) continue;
        fail(
            deployment.rel,
            `Deployment \`${deployment.name}\`'s readiness probe gives up after ${seconds} s${probe.timeoutSeconds === undefined ? ' (the default)' : ''}, before ${READINESS_PATH}'s ${bound} ms timeout`,
            `Kubernetes stops waiting first, so a slow dependency shows up as a probe timeout instead of the 503 the handler sends. Set \`timeoutSeconds\` to ${Math.floor(bound / 1000) + 1} or more.`,
        );
    }
    return problems;
}
