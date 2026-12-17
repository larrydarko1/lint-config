/**
 * The metrics gate's `/livez` probe timeout. The handler awaits nothing, but a pod at
 * its CPU limit is throttled, so a loop doing real work can take over a second to answer.
 */
import type { OwnContainer } from './k8s-docs.ts';
import { collectFailures, type GateFailure } from './report.ts';

/** Fixed, so the two probes cannot be pointed at one handler. */
export const LIVENESS_PATH = '/livez';

/** A loop that misses three answers this long is wedged, not busy. */
const LIVENESS_TIMEOUT_S = 5;

/**
 * Every liveness probe on `/livez` that gives up before a busy loop can answer.
 *
 * @param containers The pod containers of the Deployments this repository owns.
 */
export function livenessProblems(containers: readonly OwnContainer[]): GateFailure[] {
    const { problems, fail } = collectFailures();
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
