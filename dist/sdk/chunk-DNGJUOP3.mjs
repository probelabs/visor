import {
  __esm
} from "./chunk-J7LXIPZS.mjs";

// src/utils/review-options.ts
function localSearchTools(allowed = ["*"]) {
  if (!allowed) return [];
  if (allowed.includes("*")) return [...allowed, "!analyze_all"];
  return allowed.filter((tool) => tool !== "analyze_all");
}
function describeReviewerFailure(issues) {
  const blocking = issues.filter((i) => i.severity === "critical" || i.severity === "error");
  if (!blocking.length || !blocking.every((i) => REVIEWER_FAILURE.test(i.ruleId || ""))) {
    return void 0;
  }
  return `The review did not complete. This is not a finding about the code. ${blocking[0].message || ""}`.trim();
}
var REVIEWER_FAILURE;
var init_review_options = __esm({
  "src/utils/review-options.ts"() {
    "use strict";
    REVIEWER_FAILURE = /(^|\/)(contract\/schema_validation_failed|system\/ai-execution-error|system\/ai-session-reuse-error)$/;
  }
});

export {
  localSearchTools,
  describeReviewerFailure,
  init_review_options
};
//# sourceMappingURL=chunk-DNGJUOP3.mjs.map