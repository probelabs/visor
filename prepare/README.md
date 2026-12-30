# Managed review profiles

Use the same pinned Visor commit for both steps. Preparation needs a Linux x64 or Arm64 runner. It checks the event and installs a checksum-verified Probe binary in the runner temporary directory before checkout. The review receives a single provider key. A repository variable selects the provider without a workflow edit.

The [action release](https://github.com/probelabs/visor/releases/tag/action-v0.1.202.2) includes Linux x64 and arm64 builds of [Probe dca2cd32](https://github.com/probelabs/probe/commit/dca2cd322115eb317823f3d66edd681eb1a96cba) for faster dense searches and JSON rendering. The prepare step checks the archive against the SHA-256 digest pinned for the runner architecture.

```yaml
steps:
  - uses: probelabs/visor/prepare@action-v0.1.202.2
    id: review
    with:
      provider: ${{ vars.VISOR_PROVIDER || 'google' }}
  - uses: actions/checkout@v4
    if: steps.review.outputs.allowed == 'true'
  - uses: probelabs/visor@action-v0.1.202.2
    if: steps.review.outputs.allowed == 'true'
    with:
      review-profile: ${{ steps.review.outputs.profile }}
    env:
      VISOR_API_KEY: ${{ secrets[steps.review.outputs.key] }}
      VISOR_MODEL: ${{ vars[steps.review.outputs.model_var] }}
      VISOR_BEDROCK_PROXY_URL: ${{ vars.VISOR_BEDROCK_PROXY_URL }}
      AWS_REGION: ${{ vars.VISOR_AWS_REGION }}
```

| Provider | Model variable | Secret |
| --- | --- | --- |
| google | VISOR_GOOGLE_MODEL | GOOGLE_API_KEY |
| openai | VISOR_OPENAI_MODEL | VISOR_OPENAI_API_KEY |
| fireworks | VISOR_FIREWORKS_MODEL | FIREWORKS_API_KEY |
| bedrock | VISOR_BEDROCK_MODEL | VISOR_BEDROCK_API_KEY |
| bedrock-proxy | VISOR_BEDROCK_PROXY_MODEL | VISOR_PROXY_API_KEY |

The proxy profile requires an HTTPS Bedrock endpoint. Set the preparation inputs `bedrock-proxy` and `proxy-secret` to use a custom alias and secret name. Google and OpenAI support custom HTTPS endpoints via `VISOR_GOOGLE_API_URL` and `VISOR_OPENAI_API_URL`. Fireworks uses its OpenAI-compatible endpoint. Managed reviews disable provider fallback and require an explicit model and key. They fail on unrecovered API or review output errors.

Use on pull_request, issues and issue_comment events. The action permits owners, members and collaborators. When GitHub does not report the PR author as one of these, for example because their organization membership is private, it accepts an author with write access to the repository. A skipped pull request gets a "Not reviewed" warning on the run. It checks the PR source and author for both PR events and PR comments, and skips Dependabot. The default GitHub token needs pull request read access for the comment lookup. Gate every step that receives credentials with the allowed output. Restrict branch write access to trusted contributors because they can modify workflow files and checked-out code.

### Comparing earlier reviews

Reviews start independently by default. To include the last bot review, set
`VISOR_PREVIOUS_FINDINGS: 'true'` in the environment of the **review** step.
Visor reads every page of PR discussion, sends at most 100 recent replies and
limits earlier findings to 20,000 characters. Section timestamps and commit IDs
distinguish carried-over findings from a later edit to the thread. Older comments
may lack that metadata. The comparison is advisory. Check repeated findings
and missed regressions before enabling it across repositories.

Invalid review output uses Visor's existing isolated, evidence-checked recovery
when available. A check never reruns the entire review to repair its output.
