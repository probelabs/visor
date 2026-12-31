import {
  init_lazy_otel,
  metrics
} from "./chunk-B2OUZAWY.mjs";
import {
  __esm,
  __export,
  __require
} from "./chunk-J7LXIPZS.mjs";

// src/telemetry/metrics.ts
var metrics_exports = {};
__export(metrics_exports, {
  addDiagramBlock: () => addDiagramBlock,
  addFailIfTriggered: () => addFailIfTriggered,
  addIssues: () => addIssues,
  currentRunSource: () => currentRunSource,
  decActiveCheck: () => decActiveCheck,
  getRunAiCalls: () => getRunAiCalls,
  getRunUsageAttributes: () => getRunUsageAttributes,
  getTestMetricsSnapshot: () => getTestMetricsSnapshot,
  inRunContext: () => inRunContext,
  incActiveCheck: () => incActiveCheck,
  recordAiCall: () => recordAiCall,
  recordCheckDuration: () => recordCheckDuration,
  recordForEachDuration: () => recordForEachDuration,
  recordProviderDuration: () => recordProviderDuration,
  recordRunAiCalls: () => recordRunAiCalls,
  recordRunDuration: () => recordRunDuration,
  recordRunStart: () => recordRunStart,
  resetRunAiCalls: () => resetRunAiCalls,
  resetTestMetricsSnapshot: () => resetTestMetricsSnapshot
});
import { AsyncLocalStorage } from "async_hooks";
function getMeter() {
  return metrics.getMeter("visor");
}
function ensureInstruments() {
  if (initialized) return;
  try {
    checkDurationHist = getMeter().createHistogram("visor.check.duration_ms", {
      description: "Duration of a check execution in milliseconds",
      unit: "ms"
    });
    providerDurationHist = getMeter().createHistogram("visor.provider.duration_ms", {
      description: "Duration of provider execution in milliseconds",
      unit: "ms"
    });
    foreachDurationHist = getMeter().createHistogram("visor.foreach.item.duration_ms", {
      description: "Duration of a forEach item execution in milliseconds",
      unit: "ms"
    });
    issuesCounter = getMeter().createCounter("visor.check.issues", {
      description: "Number of issues produced by checks",
      unit: "1"
    });
    activeChecks = getMeter().createUpDownCounter("visor.run.active_checks", {
      description: "Number of checks actively running",
      unit: "1"
    });
    failIfCounter = getMeter().createCounter("visor.fail_if.triggered", {
      description: "Number of times fail_if condition triggered",
      unit: "1"
    });
    diagramBlocks = getMeter().createCounter("visor.diagram.blocks", {
      description: "Number of Mermaid diagram blocks emitted",
      unit: "1"
    });
    runCounter = getMeter().createCounter("visor.run.total", {
      description: "Total number of visor runs (workflow executions)",
      unit: "1"
    });
    runDurationHist = getMeter().createHistogram("visor.run.duration_ms", {
      description: "Duration of a complete visor run in milliseconds",
      unit: "ms"
    });
    aiCallCounter = getMeter().createCounter("visor.ai_call.total", {
      description: "Total number of AI provider calls",
      unit: "1"
    });
    runAiCallsHist = getMeter().createHistogram("visor.run.ai_calls", {
      description: "Number of AI calls per visor run",
      unit: "1"
    });
    initialized = true;
  } catch {
  }
}
function recordCheckDuration(check, durationMs, group) {
  ensureInstruments();
  try {
    checkDurationHist?.record(durationMs, {
      "visor.check.id": check,
      "visor.check.group": group || "default"
    });
  } catch {
  }
}
function recordProviderDuration(check, providerType, durationMs) {
  ensureInstruments();
  try {
    providerDurationHist?.record(durationMs, {
      "visor.check.id": check,
      "visor.provider.type": providerType
    });
  } catch {
  }
}
function recordForEachDuration(check, index, total, durationMs) {
  ensureInstruments();
  try {
    foreachDurationHist?.record(durationMs, {
      "visor.check.id": check,
      "visor.foreach.index": index,
      "visor.foreach.total": total
    });
  } catch {
  }
}
function addIssues(check, severity, count = 1) {
  ensureInstruments();
  try {
    issuesCounter?.add(count, {
      "visor.check.id": check,
      severity
    });
  } catch {
  }
}
function incActiveCheck(check) {
  ensureInstruments();
  try {
    activeChecks?.add(1, { "visor.check.id": check });
  } catch {
  }
}
function decActiveCheck(check) {
  ensureInstruments();
  try {
    activeChecks?.add(-1, { "visor.check.id": check });
  } catch {
  }
}
function addFailIfTriggered(check, scope) {
  ensureInstruments();
  try {
    failIfCounter?.add(1, { "visor.check.id": check, scope });
  } catch {
  }
  if (TEST_ENABLED) TEST_SNAPSHOT.fail_if_triggered++;
}
function addDiagramBlock(origin) {
  ensureInstruments();
  try {
    diagramBlocks?.add(1, { origin });
  } catch {
  }
}
function recordRunStart(attrs) {
  ensureInstruments();
  try {
    const labels = {};
    if (attrs.source) labels["visor.run.source"] = attrs.source;
    if (attrs.userId) labels["visor.run.user_id"] = attrs.userId;
    if (attrs.userName) labels["visor.run.user_name"] = attrs.userName;
    if (attrs.workflowId) labels["visor.run.workflow"] = attrs.workflowId;
    if (attrs.instanceId) labels["visor.instance_id"] = attrs.instanceId;
    runCounter?.add(1, labels);
  } catch {
  }
}
function recordRunDuration(durationMs, attrs) {
  ensureInstruments();
  try {
    const labels = {};
    if (attrs.source) labels["visor.run.source"] = attrs.source;
    if (attrs.userId) labels["visor.run.user_id"] = attrs.userId;
    if (attrs.workflowId) labels["visor.run.workflow"] = attrs.workflowId;
    if (attrs.success !== void 0) labels["visor.run.success"] = attrs.success;
    runDurationHist?.record(durationMs, labels);
  } catch {
  }
}
function observeModelSteps() {
  if (listening) return;
  try {
    const sdk = __require("ai");
    const measure = ({ usage }) => {
      const run = runs.getStore();
      if (!run) return;
      const input = usage?.inputTokens;
      const output = usage?.outputTokens;
      if (input == null || output == null || !Number.isSafeInteger(input) || !Number.isSafeInteger(output) || input < 0 || output < 0) {
        run.missing++;
        return;
      }
      run.measured++;
      run.input += input;
      run.output += output;
    };
    sdk.registerTelemetry({
      onStepEnd: measure,
      experimental_onDecideEnd: measure
    });
    listening = true;
  } catch {
  }
}
function getRunUsageAttributes() {
  const run = runs.getStore();
  if (!run || !run.measured && !run.missing) return {};
  const attributes = {
    "visor.run.measured_steps": run.measured,
    "visor.run.missing_usage_steps": run.missing
  };
  if (run.measured) {
    attributes["gen_ai.usage.input_tokens"] = run.input;
    attributes["gen_ai.usage.output_tokens"] = run.output;
    attributes["visor.run.total_tokens"] = run.input + run.output;
  }
  return attributes;
}
function inRunContext(source, fn) {
  observeModelSteps();
  return runs.run({ source, calls: 0, input: 0, output: 0, measured: 0, missing: 0 }, fn);
}
function currentRunSource() {
  return runs.getStore()?.source;
}
function recordAiCall(attrs) {
  ensureInstruments();
  (runs.getStore() ?? unscoped).calls++;
  try {
    const labels = {};
    if (attrs.checkId) labels["visor.check.id"] = attrs.checkId;
    if (attrs.model) labels["visor.ai.model"] = attrs.model;
    if (attrs.source) labels["visor.run.source"] = attrs.source;
    aiCallCounter?.add(1, labels);
  } catch {
  }
}
function resetRunAiCalls() {
  (runs.getStore() ?? unscoped).calls = 0;
}
function recordRunAiCalls(attrs) {
  ensureInstruments();
  try {
    const labels = {};
    if (attrs.source) labels["visor.run.source"] = attrs.source;
    if (attrs.workflowId) labels["visor.run.workflow"] = attrs.workflowId;
    runAiCallsHist?.record((runs.getStore() ?? unscoped).calls, labels);
  } catch {
  }
}
function getRunAiCalls() {
  return (runs.getStore() ?? unscoped).calls;
}
function getTestMetricsSnapshot() {
  return { ...TEST_SNAPSHOT };
}
function resetTestMetricsSnapshot() {
  Object.keys(TEST_SNAPSHOT).forEach((k) => TEST_SNAPSHOT[k] = 0);
}
var initialized, TEST_ENABLED, TEST_SNAPSHOT, checkDurationHist, providerDurationHist, foreachDurationHist, issuesCounter, activeChecks, failIfCounter, diagramBlocks, runCounter, runDurationHist, aiCallCounter, runAiCallsHist, runs, listening, unscoped;
var init_metrics = __esm({
  "src/telemetry/metrics.ts"() {
    init_lazy_otel();
    initialized = false;
    TEST_ENABLED = process.env.VISOR_TEST_METRICS === "true";
    TEST_SNAPSHOT = { fail_if_triggered: 0 };
    runs = new AsyncLocalStorage();
    listening = false;
    unscoped = { calls: 0 };
  }
});

export {
  recordCheckDuration,
  recordProviderDuration,
  recordForEachDuration,
  addIssues,
  incActiveCheck,
  decActiveCheck,
  addFailIfTriggered,
  addDiagramBlock,
  recordRunStart,
  recordRunDuration,
  getRunUsageAttributes,
  inRunContext,
  currentRunSource,
  recordAiCall,
  resetRunAiCalls,
  recordRunAiCalls,
  getRunAiCalls,
  getTestMetricsSnapshot,
  resetTestMetricsSnapshot,
  metrics_exports,
  init_metrics
};
//# sourceMappingURL=chunk-XG6CK7NV.mjs.map