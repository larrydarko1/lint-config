/**
 * Observability: the scrape chain, the probes and metric cardinality. Each of
 * these breaks while the manifests stay valid and nothing errors.
 * –––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––––
 *   1–3. ServiceMonitor → Service → pods all select each other.
 *   4.   The NetworkPolicy admits the monitoring namespace.
 *   5.   A scrape-only Service is headless (else Prometheus scrapes a random pod).
 *   6.   The scrape interval equals the gauge refresh.
 *   7.   Every process that registers metrics serves them.
 *   8–9, 12. Probe shape, on the fixed `/livez` and `/healthz` paths.
 *   10.  `/livez` touches no dependency.
 *   11.  The `/healthz` dependency check is bounded by a timeout.
 *   13.  The listener starts before slow initialisation.
 *   14.  Queue consumers have no readiness probe.
 *   15.  Every kube-linter exclusion carries a reason.
 *   16.  No unbounded metric label.
 *   17.  The route label is looked up in the route table, never rebuilt from the request.
 *   18.  CI knows about every CRD the manifests use.
 *   19.  The readiness probe waits longer than the `/healthz` bound.
 */
import fs from 'node:fs';
import path from 'node:path';

import YAML from 'yaml';

import { repoReader } from './lib/files.ts';
import { isRecord } from './lib/json.ts';
import { isK8sDoc, type Container, type K8sDoc, type Labels, type ScrapeEndpoint } from './lib/k8s-docs.ts';
import { REPO_ROOT } from './lib/repo-root.ts';
import { collectFailures, createGateReport, plural, type GateFailure } from './lib/report.ts';
import { routeLabelProblems, type RouteLabel } from './lib/route-label.ts';
import { stripComments } from './lib/strip-comments.ts';

export type MetricsOptions = Omit<MetricsInput, 'root'> & {
    root?: string;
};

type Resource = {
    rel: string;
    kind: string;
    name: string;
    doc: K8sDoc;
};

type ScrapeTarget = {
    monitor: Resource;
    service: Resource;
    deployment: Resource;
    container: string;
    podLabels: Labels;
    port: number | undefined;
    path: string;
    interval: string | undefined;
};

/** A handler read out of a source file by pattern, so a rewrite is reported rather than passed. */
type Handler = {
    file: string;
    /** Defaults to the Express `app.get('/livez', …)` / `app.get('/healthz', …)` shape. */
    pattern?: RegExp;
};

type MetricsInput = {
    root: string;
    /**
     * The manifest directory, walked recursively; `kustomization.yaml` is skipped.
     * Omit it only while nothing is deployed: rules 1–6, 8, 9, 12, 14 and 18 then
     * have nothing to read, and the summary says the scrape chain went unchecked.
     */
    manifests?: string;
    /** The namespace Prometheus runs in. Defaults to `monitoring`. */
    monitoringNamespace?: string;
    /** The CI workflow that dry-runs the manifests. */
    workflow?: string;
    /** The kube-linter config whose exclusions must each carry a reason. */
    kubeLinter?: string;
    /** Each process that registers metrics: the module, the file that serves them, its name. */
    metricModules?: { module: string; server: string; label: string }[];
    /** The timer that refreshes the gauges, and which ServiceMonitors it has to agree with. */
    gaugeRefresh?: { file: string; call: string; monitors: RegExp };
    /** The listener that must start before the slow initialisation beside it. */
    listenBeforeInit?: { file: string; listen: string; slowInit: RegExp };
    /** Every `/livez` handler — each must await nothing and touch no dependency. */
    livezHandlers?: Handler[];
    /** Every `/healthz` handler: each dependency check is bounded by a timeout the readiness probe outlasts. */
    healthzHandlers?: Handler[];
    /** Deployments whose probe paths and readiness timeout this repo owns. Others are third-party charts. */
    ownWorkloads?: RegExp;
    /** Deployments that pull their work, and so must have no readiness probe. */
    queueConsumers?: RegExp;
    /** The function that builds the route label, and the route lookup it calls. */
    routeLabel?: RouteLabel;
    /** Services that exist only to be scraped, and so must be headless. */
    headlessServices?: string[];
    /** Extra unbounded label names, beyond the built-in list. */
    unboundedLabels?: string[];
};

type MetricsInspection = {
    problems: GateFailure[];
    counts: { monitors: number; services: number; workloads: number; crdKinds: string[] };
};

const K8S_SHAPE_WHY =
    'A label, port or probe is not the type Kubernetes reads it as, so `kubectl apply` refuses the document, and every rule here would be reading a shape it does not have.';

/** Kinds every cluster already knows. Anything else is a CRD CI has to install. */
const CORE_KINDS = new Set([
    'Namespace',
    'Deployment',
    'Service',
    'ConfigMap',
    'Secret',
    'Ingress',
    'Job',
    'CronJob',
    'StatefulSet',
    'DaemonSet',
    'PersistentVolumeClaim',
    'PersistentVolume',
    'ServiceAccount',
    'Role',
    'RoleBinding',
    'ClusterRole',
    'ClusterRoleBinding',
    'NetworkPolicy',
    'HorizontalPodAutoscaler',
    'PodDisruptionBudget',
    'ResourceQuota',
    'LimitRange',
]);

/** Kustomize's own kinds never reach the API server, so CI never installs them. */
const KUSTOMIZE_KINDS = new Set(['Kustomization', 'Component']);

/** Label names with one value per record: one time series each. They belong in logs. */
const UNBOUNDED_LABELS = [
    'id',
    'userId',
    'user_id',
    'videoId',
    'mediaId',
    'jobId',
    'requestId',
    'path',
    'url',
    'email',
    'ip',
    'sessionId',
];

/** Anything in a /livez handler that reaches outside this process. */
const DEPENDENCY_CALLS = /\b(?:getDb|mongo|redis|Redis|queue|Queue|fetch|ping)\b/;

/** Fixed, so the two probes cannot be pointed at one handler. */
const EXCLUSION_ENTRY = /^\s*-\s*'?([a-z0-9-]+)'?\s*$/;

const LIVENESS_PATH = '/livez';
const READINESS_PATH = '/healthz';

/** Every problem found, without printing. */
export function inspectMetrics(input: MetricsInput): MetricsInspection {
    const {
        root,
        manifests: manifestDir,
        monitoringNamespace = 'monitoring',
        workflow,
        kubeLinter,
        metricModules = [],
        gaugeRefresh,
        listenBeforeInit,
        livezHandlers = [],
        healthzHandlers = [],
        ownWorkloads,
        queueConsumers,
        routeLabel,
        headlessServices = [],
        unboundedLabels = [],
    } = input;

    const { problems, fail } = collectFailures();

    const { abs, exists, read } = repoReader(root);
    /** Source with comments blanked. Not for the kube-linter config, where comments are the rule. */
    const code = (rel: string): string => stripComments(read(rel));

    const walk = (rel: string): string[] => {
        if (!exists(rel)) return [];
        return fs.readdirSync(abs(rel), { withFileTypes: true }).flatMap((entry) => {
            const child = `${rel}/${entry.name}`;
            return entry.isDirectory() ? walk(child) : [child];
        });
    };

    // ── Parse every manifest once ────────────────────────────────────────────
    const resources: Resource[] = [];
    const files = (manifestDir === undefined ? [] : walk(manifestDir))
        // kustomization.yaml is build input, not a cluster resource.
        .filter((rel) => /\.ya?ml$/.test(rel) && path.basename(rel) !== 'kustomization.yaml')
        .sort();

    for (const rel of files) {
        let documents: ReturnType<typeof YAML.parseAllDocuments>;
        try {
            documents = YAML.parseAllDocuments(read(rel));
        } catch (error) {
            fail(
                rel,
                `is not valid YAML (${(error instanceof Error ? error.message : String(error)).split('\n')[0] ?? ''})`,
                'Every relationship this gate checks is invisible while the file cannot be parsed, so this has to be the first thing reported.',
            );
            continue;
        }
        for (const document of documents) {
            // The parser recovers rather than throws, so read `errors`.
            if (document.errors.length > 0) {
                fail(
                    rel,
                    `is not valid YAML (${document.errors[0]?.message.split('\n')[0] ?? ''})`,
                    'Every relationship this gate checks is invisible while the file cannot be parsed, so this has to be reported before anything that reads it.',
                );
                continue;
            }
            const object = document.toJS() as unknown;
            // `typeof`: `kind` may parse as a map or a number.
            if (!isRecord(object) || typeof object['kind'] !== 'string' || object['kind'] === '') continue;
            if (!isK8sDoc(object)) {
                fail(rel, `has a \`${object['kind']}\` that is not the shape Kubernetes accepts`, K8S_SHAPE_WHY);
                continue;
            }
            resources.push({ rel, kind: object.kind, name: object.metadata?.name ?? '<unnamed>', doc: object });
        }
    }

    if (manifestDir !== undefined && resources.length === 0) {
        fail(
            manifestDir,
            'contains no manifests',
            'Every rule below would pass vacuously — the gate would report success having read nothing. Did the directory move?',
        );
        return { problems, counts: { monitors: 0, services: 0, workloads: 0, crdKinds: [] } };
    }

    const byKind = (kind: string): Resource[] => resources.filter((resource) => resource.kind === kind);
    const services = byKind('Service');
    const monitors = byKind('ServiceMonitor');
    const deployments = byKind('Deployment');
    const policies = byKind('NetworkPolicy');

    const podsOf = (deployment: Resource): Labels => deployment.doc.spec?.template?.metadata?.labels ?? {};
    const containersOf = (deployment: Resource): Container[] => deployment.doc.spec?.template?.spec?.containers ?? [];

    // ── 1-3. ServiceMonitor → Service → pods ────────────────────────────────
    const scraped: ScrapeTarget[] = [];

    if (manifestDir !== undefined && monitors.length === 0) {
        fail(
            manifestDir,
            'declares no ServiceMonitor',
            'Nothing tells Prometheus to scrape anything, so every metric the code registers is computed and then thrown away on each pod restart.',
        );
    }

    /** One endpoint of one ServiceMonitor, through one Service it selects, to the containers behind it. */
    const scrapeThrough = (monitor: Resource, endpoint: ScrapeEndpoint, service: Resource): void => {
        const ports = service.doc.spec?.ports ?? [];
        const port = ports.find((candidate) => candidate.name === endpoint.port);
        if (port === undefined) {
            fail(
                monitor.rel,
                `ServiceMonitor \`${monitor.name}\` scrapes port \`${endpoint.port ?? ''}\`, which Service \`${service.name}\` does not declare`,
                `A ServiceMonitor endpoint names a Service port by NAME. Both documents stay schema-valid, so renaming the port on one side leaves a target stuck at DOWN and nothing else. Service \`${service.name}\` declares: ${ports.length > 0 ? ports.map((p) => (p.name === undefined || p.name === '' ? `${String(p.port)} (unnamed)` : `\`${p.name}\` (${String(p.port)})`)).join(', ') : 'no ports'}.`,
            );
            return;
        }

        const podSelector = service.doc.spec?.selector;
        if (podSelector === undefined || Object.keys(podSelector).length === 0) {
            fail(
                service.rel,
                `Service \`${service.name}\` has no pod selector`,
                'A Service without one creates no endpoints at all, so it resolves to nothing — which looks the same from outside as a workload that is merely idle.',
            );
            return;
        }

        const backing = deployments.filter((deployment) => matches(podSelector, podsOf(deployment)));
        if (backing.length === 0) {
            fail(
                service.rel,
                `Service \`${service.name}\` selects ${JSON.stringify(podSelector)}, which matches no Deployment's pod template`,
                "A Service selecting nothing has no endpoints — indistinguishable from a workload that is simply idle. The selector must match `spec.template.metadata.labels`, not the Deployment's own labels, and those two are easy to edit apart.",
            );
            return;
        }

        const target = port.targetPort ?? port.port;
        for (const deployment of backing) {
            for (const container of containersOf(deployment)) {
                const declared = (container.ports ?? []).map((p) => p.containerPort);
                const named = (container.ports ?? []).find((p) => p.name === target);
                if (typeof target === 'number' ? !declared.includes(target) : named === undefined) {
                    fail(
                        deployment.rel,
                        `Deployment \`${deployment.name}\` container \`${container.name ?? ''}\` does not expose ${typeof target === 'number' ? `port ${target}` : `a port named \`${String(target)}\``}, which Service \`${service.name}\` targets`,
                        `The Service forwards to a port nothing is listening on, so every scrape is refused. Declared containerPorts: ${declared.length > 0 ? declared.join(', ') : 'none'}.`,
                    );
                    continue;
                }
                scraped.push({
                    monitor,
                    service,
                    deployment,
                    container: container.name ?? '',
                    podLabels: podsOf(deployment),
                    port: typeof target === 'number' ? target : named?.containerPort,
                    path: endpoint.path ?? '/metrics',
                    interval: endpoint.interval,
                });
            }
        }
    };

    for (const monitor of monitors) {
        const selector = monitor.doc.spec?.selector?.matchLabels;
        if (selector === undefined) {
            fail(
                monitor.rel,
                `ServiceMonitor \`${monitor.name}\` has no \`spec.selector.matchLabels\``,
                'It selects no Service, so it scrapes nothing. This is valid YAML and a valid ServiceMonitor — it simply never fires.',
            );
            continue;
        }

        const targets = services.filter((service) => matches(selector, service.doc.metadata?.labels));
        if (targets.length === 0) {
            fail(
                monitor.rel,
                `ServiceMonitor \`${monitor.name}\` selects ${JSON.stringify(selector)}, which matches no Service`,
                `Prometheus discovers pods THROUGH a Service, so this scrapes nothing at all and nothing reports it. The Services and their labels: ${services.map((service) => `${service.name}=${JSON.stringify(service.doc.metadata?.labels ?? {})}`).join(', ')}.`,
            );
            continue;
        }

        for (const endpoint of monitor.doc.spec?.endpoints ?? []) {
            for (const service of targets) scrapeThrough(monitor, endpoint, service);
        }
    }

    // ── 4. The NetworkPolicy admits the monitoring namespace ────────────────
    for (const { deployment, podLabels, port } of scraped) {
        // `podSelector: {}` (no matchLabels) selects every pod in the namespace.
        const applicable = policies.filter((policy) => {
            const podSelector = policy.doc.spec?.podSelector;
            return podSelector !== undefined && matches(podSelector.matchLabels ?? {}, podLabels);
        });
        const admitted = applicable.some((policy) =>
            (policy.doc.spec?.ingress ?? []).some(
                (rule) =>
                    (rule.from ?? []).some(
                        (from) =>
                            from.namespaceSelector?.matchLabels?.['kubernetes.io/metadata.name'] ===
                            monitoringNamespace,
                    ) &&
                    (rule.ports === undefined || rule.ports.some((candidate) => candidate.port === port)),
            ),
        );
        if (!admitted) {
            fail(
                applicable[0]?.rel ?? `${manifestDir}/network-policies`,
                `nothing admits the \`${monitoringNamespace}\` namespace to \`${deployment.name}\` on port ${String(port)}`,
                'Under default-deny the scrape is DROPPED — no refusal, no log, no event. The Service and the ServiceMonitor both look correct while the target sits at DOWN. Add an ingress rule from the monitoring namespace on this port.',
            );
        }
    }

    // ── 5. A scrape-only Service is headless ────────────────────────────────
    for (const name of headlessServices) {
        const service = services.find((candidate) => candidate.name === name);
        if (service === undefined) {
            fail(
                // Named in the options with no manifests to find it in
                manifestDir ?? 'manifests',
                `no Service named \`${name}\``,
                'It is listed as scrape-only, so either it was renamed and this rule stopped applying to anything, or it is gone and nothing is being scraped.',
            );
            continue;
        }
        if (service.doc.spec?.clusterIP !== 'None') {
            fail(
                service.rel,
                `Service \`${name}\` exists only to be scraped but is not headless`,
                'Without `clusterIP: None` there is one endpoint for the whole Deployment, so each scrape lands on whichever pod the proxy picks. Nothing errors; the series simply interleaves samples from different pods, which on a gauge is indistinguishable from the value moving.',
            );
        }
    }

    // ── 6. The scrape interval equals the gauge refresh ─────────────────────
    if (gaugeRefresh !== undefined) {
        const source = exists(gaugeRefresh.file) ? code(gaugeRefresh.file) : null;
        problems.push(...gaugeRefreshProblems(gaugeRefresh, source, scraped));
    }

    // ── 7. Every process that registers metrics serves them ────────────────
    for (const { module, server, label } of metricModules) {
        if (!exists(module)) {
            fail(
                module,
                'is missing',
                `The ${label} metrics module is gone, so this section is checking nothing. If it moved, update the list in the check script rather than leaving the rule silently unenforced.`,
            );
            continue;
        }

        const source = code(module);
        const registers =
            /new\s+(?:Histogram|Gauge|Counter|Summary)\s*\(/.test(source) || /collectDefaultMetrics\s*\(/.test(source);
        if (!registers) continue;

        if (!exists(server)) {
            fail(
                server,
                'is missing',
                `Nothing serves the ${label} metrics, so every one of them is computed and discarded.`,
            );
            continue;
        }

        const serves = code(server);
        if (!/['"`]\/metrics['"`]/.test(serves)) {
            fail(
                server,
                'registers prom-client metrics but serves no /metrics route',
                'prom-client only writes to an in-memory register. With no endpoint exposing it, every metric is computed and then thrown away on each pod restart — the most common way observability work silently produces nothing at all.',
            );
        }
        for (const { monitor, path: scrapePath } of scraped.filter((target) => target.monitor.name.includes(label))) {
            if (!new RegExp(`['"\`]${RegExp.escape(scrapePath)}['"\`]`).test(serves)) {
                fail(
                    monitor.rel,
                    `ServiceMonitor \`${monitor.name}\` scrapes \`${scrapePath}\`, which ${server} does not serve`,
                    'Prometheus gets a 404 on every scrape and records it as a failed target, not as an error anyone is paged for.',
                );
            }
        }
    }

    // ── 8-9, 12. Probe shape ────────────────────────────────────────────────
    const podContainers = deployments.flatMap((deployment) =>
        containersOf(deployment).map((container) => ({ deployment, container })),
    );
    for (const { deployment, container } of podContainers) {
        const declared = (container.ports ?? []).map((p) => p.containerPort);

        if (container.livenessProbe?.exec !== undefined) {
            fail(
                deployment.rel,
                `Deployment \`${deployment.name}\` uses an \`exec\` liveness probe: ${JSON.stringify(container.livenessProbe.exec.command)}`,
                'An exec probe starts a NEW process, which succeeds on its own terms and never touches the one whose health was in question — it passes for a wedged event loop. That is worse than no probe, because it reports health it cannot possibly know. Use an httpGet against the real listener. (Readiness is exempt: `redis-cli ping` genuinely exercises the real server.)',
            );
        }

        const probes = [
            ['liveness', container.livenessProbe?.httpGet?.port],
            ['readiness', container.readinessProbe?.httpGet?.port],
        ] as const;
        for (const [kind, port] of probes) {
            if (typeof port !== 'number' || declared.includes(port)) continue;
            fail(
                deployment.rel,
                `Deployment \`${deployment.name}\` probes ${kind} on port ${port}, which container \`${container.name ?? ''}\` does not declare`,
                `The probe can never succeed, so the pod is either killed on a loop (liveness) or never enters service (readiness). Declared containerPorts: ${declared.length > 0 ? declared.join(', ') : 'none'}.`,
            );
        }

        if (ownWorkloads !== undefined && !ownWorkloads.test(deployment.name)) continue;

        const live = container.livenessProbe?.httpGet?.path;
        const ready = container.readinessProbe?.httpGet?.path;

        if (live !== undefined && live !== LIVENESS_PATH) {
            fail(
                deployment.rel,
                `Deployment \`${deployment.name}\` probes liveness at \`${live}\``,
                `Liveness must hit \`${LIVENESS_PATH}\` — the dependency-free endpoint. Any other path risks carrying a dependency check, which turns a database blip into a cluster-wide restart storm: every pod fails at once, all get killed, and not one comes back faster for it.`,
            );
        }
        if (ready !== undefined && ready !== READINESS_PATH) {
            fail(
                deployment.rel,
                `Deployment \`${deployment.name}\` probes readiness at \`${ready}\``,
                `Readiness must hit \`${READINESS_PATH}\` — the dependency-aware one. Pointing it at ${LIVENESS_PATH} means the pod reports ready before its dependencies are up, and the first requests it is sent fail.`,
            );
        }
        if (live !== undefined && live === ready) {
            fail(
                deployment.rel,
                `Deployment \`${deployment.name}\` uses \`${live}\` for both liveness and readiness`,
                'They answer opposite questions and have opposite consequences — one restarts the pod, the other only pulls it from the load balancer. One endpoint cannot mean both.',
            );
        }
    }

    // ── 10. /livez is dependency-free ───────────────────────────────────────
    for (const handler of livezHandlers) {
        if (!exists(handler.file)) {
            fail(
                handler.file,
                'is missing',
                `The ${LIVENESS_PATH} handler this rule reads is gone. If it moved, say so in the check script rather than leaving the rule unenforced.`,
            );
            continue;
        }
        const found = (handler.pattern ?? /app\.get\(\s*['"`]\/livez['"`][\s\S]*?\n\}\);/).exec(
            code(handler.file),
        )?.[0];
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

    // ── 11. The readiness check is bounded ──────────────────────────────────
    /** The `/healthz` bounds in milliseconds, and whether one was a name rather than a number. */
    const healthzBounds: number[] = [];
    let unreadBound = false;
    for (const handler of healthzHandlers) {
        if (!exists(handler.file)) {
            fail(
                handler.file,
                'is missing',
                `Nothing serves ${READINESS_PATH}, so the readiness probe can never pass and the pod never enters service.`,
            );
            continue;
        }
        const found = (handler.pattern ?? /app\.get\(\s*['"`]\/healthz['"`][\s\S]*?\n\}\);/).exec(
            code(handler.file),
        )?.[0];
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
        for (const [, value] of found.matchAll(/(?:AbortSignal\.timeout\(|\btimeout:)\s*([\w.]+)/g)) {
            const ms = Number(value?.replaceAll('_', ''));
            if (Number.isFinite(ms)) healthzBounds.push(ms);
            else unreadBound = true;
        }
    }

    // ── 19. The readiness probe outlasts the /healthz bound ─────────────────
    const bound = healthzBounds.length > 0 ? Math.max(...healthzBounds) : undefined;
    const readinessProbes = podContainers.filter(
        ({ deployment, container }) =>
            (ownWorkloads === undefined || ownWorkloads.test(deployment.name)) &&
            container.readinessProbe?.httpGet?.path === READINESS_PATH,
    );
    for (const { deployment, container } of readinessProbes) {
        const set = container.readinessProbe?.timeoutSeconds;
        if (bound === undefined) {
            if (unreadBound && set === undefined) {
                fail(
                    deployment.rel,
                    `Deployment \`${deployment.name}\`'s readiness probe sets no timeoutSeconds, and ${READINESS_PATH}'s timeout is not a number this gate can read`,
                    `Kubernetes gives up on a probe after 1 s unless told otherwise, likely before the handler's own timeout can answer 503, so a slow dependency shows up as a probe timeout instead. Set \`timeoutSeconds\` a second longer than that timeout.`,
                );
            }
            continue;
        }
        // Kubernetes' default.
        const seconds = set ?? 1;
        if (seconds * 1000 > bound) continue;
        fail(
            deployment.rel,
            `Deployment \`${deployment.name}\`'s readiness probe gives up after ${seconds} s${set === undefined ? ' (the default)' : ''}, before ${READINESS_PATH}'s ${bound} ms timeout`,
            `Kubernetes stops waiting first, so a slow dependency shows up as a probe timeout instead of the 503 the handler sends. Set \`timeoutSeconds\` to ${Math.floor(bound / 1000) + 1} or more.`,
        );
    }

    // ── 13. The listener starts before slow init ────────────────────────────
    if (listenBeforeInit !== undefined && exists(listenBeforeInit.file)) {
        // Blank function declarations first, or a same-file definition reads as the earliest call.
        const body = code(listenBeforeInit.file).replace(/\bfunction\s+(\w+)\s*\(/g, (match) =>
            ' '.repeat(match.length),
        );
        const listen = body.search(new RegExp(String.raw`\b${RegExp.escape(listenBeforeInit.listen)}\s*\(`));
        const slowInit = body.search(listenBeforeInit.slowInit);

        if (listen === -1) {
            fail(
                listenBeforeInit.file,
                `never calls \`${listenBeforeInit.listen}\``,
                `The process registers metrics and exposes none of them, and has no ${LIVENESS_PATH} for the kubelet to probe — so the liveness probe fails forever.`,
            );
        } else if (slowInit !== -1 && listen > slowInit) {
            fail(
                listenBeforeInit.file,
                `\`${listenBeforeInit.listen}\` runs after the slow initialisation it is supposed to precede`,
                `${LIVENESS_PATH} must answer while the database is still dialling and the models are still loading. If the listener only starts afterwards, kubelet fails the probe and restarts the pod mid-startup — an endless crash loop that presents as a broken image.`,
            );
        }
    }

    // ── 14. Queue consumers have no readiness probe ─────────────────────────
    const consumers = deployments.filter((deployment) => queueConsumers?.test(deployment.name) === true);
    for (const deployment of consumers) {
        if (!containersOf(deployment).some((container) => container.readinessProbe !== undefined)) continue;
        fail(
            deployment.rel,
            `Deployment \`${deployment.name}\` has a readinessProbe`,
            "A queue consumer PULLS its work; nothing is routed to it. Readiness gates only a pod's membership in a Service's endpoints, and the only Service here exists so Prometheus can scrape it — so a failing readiness probe would cut off the queue-depth metrics at exactly the moment a dependency blip makes you need them.",
        );
    }

    // ── 15. Every kube-linter exclusion carries a reason ────────────────────
    if (kubeLinter !== undefined && !exists(kubeLinter)) {
        fail(
            kubeLinter,
            'is missing',
            'Nothing records which policies are waived or why, so the next person reads every exclusion as laziness.',
        );
    } else if (kubeLinter !== undefined) {
        const lines = read(kubeLinter).split('\n');
        for (let i = 0; i < lines.length; i++) {
            const entry = EXCLUSION_ENTRY.exec(lines[i] ?? '');
            if (entry === null || isJustified(lines, i)) continue;
            fail(
                `${kubeLinter}:${i + 1}`,
                `exclusion \`${entry[1] ?? ''}\` has no comment explaining it`,
                'A waived policy check with no rationale is indistinguishable from one waived to make the build go green. Write down what makes it inapplicable here, so the next reader can tell whether it still is.',
            );
        }
    }

    // ── 16. No unbounded metric label ───────────────────────────────────────
    const unbounded = new Set([...UNBOUNDED_LABELS, ...unboundedLabels]);
    for (const { module } of metricModules) {
        if (!exists(module)) continue;
        const labels = [...code(module).matchAll(/labelNames:\s*\[([^\]]*)\]/g)]
            .flatMap((declaration) => (declaration[1] ?? '').split(','))
            .map((label) => label.trim().replace(/^['"`]|['"`]$/g, ''));
        for (const label of labels.filter((name) => unbounded.has(name))) {
            fail(
                module,
                `metric label \`${label}\` is unbounded`,
                `Prometheus holds one time series per distinct label combination, in memory, forever. \`${label}\` has as many values as you have records, so this does not degrade — it takes the server down. Put the identifier in a log line, where it is queryable and costs nothing.`,
            );
        }
    }

    // ── 17. The route label is looked up in the route table ─────────────────
    if (routeLabel !== undefined && exists(routeLabel.file)) {
        problems.push(...routeLabelProblems(code(routeLabel.file), routeLabel));
    }

    // ── 18. CI knows about every CRD the manifests use ──────────────────────
    const crdKinds = [...new Set(resources.map((resource) => resource.kind))]
        .filter((kind) => !CORE_KINDS.has(kind) && !KUSTOMIZE_KINDS.has(kind))
        .sort();

    if (workflow !== undefined && !exists(workflow)) {
        fail(
            workflow,
            'is missing',
            `Nothing validates the manifests in CI, so the CRD kinds in use (${crdKinds.join(', ')}) are unchecked until apply time.`,
        );
    } else if (workflow !== undefined) {
        const source = read(workflow);
        for (const kind of crdKinds) {
            const pluralKind = `${kind.toLowerCase()}s`;
            if (!source.includes(pluralKind)) {
                fail(
                    workflow,
                    `does not install the CRD for \`${kind}\``,
                    `A server-side dry-run resolves every kind against the live API and rejects an unregistered one outright as "no matches for kind". Add the ${pluralKind} CRD to the install step.`,
                );
            }
            if (new RegExp(String.raw`-skip[^\n]*\b${RegExp.escape(kind)}\b`).test(source)) {
                fail(
                    workflow,
                    `passes \`-skip ${kind}\` to kubeconform`,
                    'A skipped kind is not schema-checked at all, so a typo in it sails through CI and only surfaces at apply time. Resolve the schema instead — `-schema-location` against the CRDs catalog validates it properly.',
                );
            }
        }
    }

    return {
        problems,
        counts: {
            monitors: monitors.length,
            services: new Set(scraped.map((target) => target.service.name)).size,
            workloads: new Set(scraped.map((target) => target.deployment.name)).size,
            crdKinds,
        },
    };
}

/** Run the gate and print. */
export function checkMetrics({ root = REPO_ROOT, ...rest }: MetricsOptions): void {
    const report = createGateReport({ name: 'Metrics' });
    const { problems, counts } = inspectMetrics({ root, ...rest });

    for (const { file, what, why } of problems) report.fail(file, what, why);

    report.done({
        summary:
            rest.manifests === undefined
                ? `No manifests configured, so the scrape chain and the probes were not checked; ` +
                  `${LIVENESS_PATH} dependency-free and listening before slow init, a bounded ${READINESS_PATH}, no unbounded metric label.`
                : `${plural(counts.monitors, 'ServiceMonitor')} resolving through ${plural(counts.services, 'named Service port')} ` +
                  `to ${plural(counts.workloads, 'workload')}, each admitted from the monitoring namespace and scraped in step with the gauge refresh; ` +
                  `probes by httpGet only, ${LIVENESS_PATH} dependency-free and listening before slow init, readiness outlasting ${READINESS_PATH}'s timeout, no unbounded metric label, ` +
                  `and ${plural(counts.crdKinds.length, 'CRD kind')} registered for CI${counts.crdKinds.length > 0 ? ` (${counts.crdKinds.join(', ')})` : ''}.`,
        notMachineChecked:
            'Whether a metric is worth collecting, whether the histogram buckets suit the real latency distribution, or whether an alert threshold is the right one. Nor whether Prometheus is deployed at all — this proves the chain is wired, not that anything is listening at the far end of it.',
    });
}

// One comment above a run of exclusions justifies the run.
function isJustified(lines: string[], index: number): boolean {
    for (let j = index - 1; j >= 0; j--) {
        if (/^\s*#/.test(lines[j] ?? '')) return true;
        if (!EXCLUSION_ENTRY.test(lines[j] ?? '')) return false;
    }
    return false;
}

function gaugeRefreshProblems(
    refresh: NonNullable<MetricsInput['gaugeRefresh']>,
    source: string | null,
    scraped: ScrapeTarget[],
): GateFailure[] {
    const { problems, fail } = collectFailures();
    if (source === null) {
        fail(
            refresh.file,
            'is missing',
            'It is where the gauges are refreshed on a timer; without it this rule checks nothing and the interval below is graded against no number at all.',
        );
        return problems;
    }
    const timer = /setInterval\(([\s\S]*?),\s*([\d_]+)\s*\)/.exec(source);
    if (timer === null || !new RegExp(String.raw`\b${RegExp.escape(refresh.call)}\s*\(`).test(timer[1] ?? '')) {
        fail(
            refresh.file,
            `does not call \`${refresh.call}()\` on an interval`,
            'The gauges are then only ever whatever they were at startup, and Prometheus scrapes a constant. A queue that is backing up looks exactly like one that is empty.',
        );
        return problems;
    }
    const refreshSeconds = Number((timer[2] ?? '').replace(/_/g, '')) / 1000;
    for (const { monitor, interval } of scraped) {
        if (interval === undefined || !/^\d+s$/.test(interval) || !refresh.monitors.test(monitor.name)) continue;
        const scrapeSeconds = Number(interval.replace('s', ''));
        if (scrapeSeconds === refreshSeconds) continue;
        fail(
            monitor.rel,
            `ServiceMonitor \`${monitor.name}\` scrapes every ${scrapeSeconds}s, but ${refresh.file} refreshes the gauges every ${refreshSeconds}s`,
            'Gauges are point-in-time. Scraping slower than the refresh silently discards samples; scraping faster records the same value repeatedly. Either way a saturation graph misreports when a backlog began, and nothing errors. Keep the two numbers equal.',
        );
    }
    return problems;
}

/**
 * True when every key of `selector` is in `labels` with the same (stringified) value.
 * An empty selector matches everything, as a NetworkPolicy's does; a Service's
 * empty selector is handled where the Service is read.
 */
const matches = (selector: Record<string, unknown> | undefined, labels: Labels | undefined): boolean =>
    selector !== undefined &&
    labels !== undefined &&
    Object.entries(selector).every(([key, value]) => String(labels[key]) === String(value));
