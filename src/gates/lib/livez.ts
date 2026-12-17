/**
 * The metrics gate's `/livez` rules. The handler awaits nothing and touches no
 * dependency, so only a wedged loop fails it, and a liveness probe on it waits long
 * enough for a loop slowed by its CPU limit to answer.
 */
import type { OwnContainer, ProbeHandler } from './k8s-docs.ts';
import { collectFailures, type GateFailure } from './report.ts';

/** Fixed, so the two probes cannot be pointed at one handler. */
export const LIVENESS_PATH = '/livez';

/** The Express `app.get('/livez', …)` shape, when a handler names no pattern of its own. */
const EXPRESS_HANDLER = /app\.get\(\s*['"`]\/livez['"`][\s\S]*?\n\}\);/;

/** Anything in a /livez handler that reaches outside this process. */
const DEPENDENCY_CALLS = /\b(?:getDb|mongo|redis|Redis|queue|Queue|fetch|ping)\b/;

/** A loop that misses three answers this long is wedged, not busy. */
const LIVENESS_TIMEOUT_S = 5;

/**
 * Everything wrong with the `/livez` handlers and the liveness probes that call them.
 *
 * @param containers The pod containers of the Deployments this repository owns.
 */
export function livezProblems(handlers: readonly ProbeHandler[], containers: readonly OwnContainer[]): GateFailure[] {
    const { problems, fail } = collectFailures();

    for (const handler of handlers) {
        if (handler.code === undefined) {
            fail(
                handler.file,
                'is missing',
                `The ${LIVENESS_PATH} handler this rule reads is gone. If it moved, say so in the check script rather than leaving the rule unenforced.`,
            );
            continue;
        }
        const found = (handler.pattern ?? EXPRESS_HANDLER).exec(handler.code)?.[0];
        if (found === undefined) {
            fail(
                handler.file,
                `has no recognisable ${LIVENESS_PATH} handler`,
                'Either the endpoint was removed — in which case the liveness probes can never pass — or it was rewritten into a shape this rule no longer recognises. Both need a human.',
            );
            continue;
        }
        if (/\bawait\b/.test(found)) {
            fail(
                handler.file,
                `${LIVENESS_PATH} awaits something`,
                'Liveness must be answerable synchronously. Anything awaited is a dependency, and a dependency in liveness turns an outage into a restart storm. Dependencies belong in readiness, where the pod is merely pulled from the load balancer and recovers by itself.',
            );
        }
        const dependency = DEPENDENCY_CALLS.exec(found)?.[0];
        if (dependency !== undefined) {
            fail(
                handler.file,
                `${LIVENESS_PATH} references a dependency (\`${dependency}\`)`,
                'Same reason: the probe must prove only that this event loop is turning. Move the check to readiness.',
            );
        }
    }

    for (const { deployment, container } of containers) {
        const probe = container.livenessProbe;
        if (probe?.httpGet?.path !== LIVENESS_PATH) continue;
        // Kubernetes' default.
        const seconds = probe.timeoutSeconds ?? 1;
        if (seconds >= LIVENESS_TIMEOUT_S) continue;
        fail(
            deployment.rel,
            `Deployment \`${deployment.name}\`'s liveness probe gives up after ${seconds} s${probe.timeoutSeconds === undefined ? ' (the default)' : ''}`,
            `A pod at its CPU limit is throttled, so its loop can take over a second to answer while it does real work. Kubernetes then restarts it, and its traffic lands on the pods that are already struggling. Set \`timeoutSeconds\` to ${LIVENESS_TIMEOUT_S} or more.`,
        );
    }
    return problems;
}
