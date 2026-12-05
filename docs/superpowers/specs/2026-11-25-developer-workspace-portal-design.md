# Developer Workspace Portal — Delivery Design

**Date:** 2026-11-25  
**Status:** Approved for Specify

## Intent

Build the Developer Workspace Portal described in `prompt.md` and `docs/01-product-spec.md`: a local-first control plane for a developer to manage projects, execute commands, use real terminals, and observe processes, ports, Git, environments, workspaces, workflows, and system status.

The current workspace contains the product and design documents but no application source, package manifests, or tests. The implementation therefore starts from the documented architecture rather than assuming the implementation summarized in `docs/STATUS.md` is present.

The current development host is Ubuntu 26.04 with Node.js 22.22.1 and npm 9.2.0. Ubuntu is the active implementation and verification environment; Windows remains a required v1 target and must be verified separately.

## Goals

- Deliver the product's 15 documented functional modules through independently verifiable vertical slices.
- Preserve the approved product, architecture, data, API, UX, and security decisions in `docs/`.
- Start with a working foundation, then implement dependent capabilities in roadmap order.
- Keep each slice traceable from user scenario and acceptance criteria to tests and status reporting.
- Support local development on Windows and Linux; treat macOS as an extension, not a v1 verification target.

## Non-goals

- Remote access, multi-user or multi-tenant operation.
- Plugin marketplace, Kubernetes, cloud CI/CD, or verified macOS support.
- Replacing the documented stack or reopening settled architecture and design-system decisions without new evidence.
- Claiming all modules are complete before their acceptance criteria and platform limitations are verified.

## Anti-goals

- A one-shot implementation of all modules without incremental tests or usable milestones.
- Fake command output in place of process execution or a fake terminal in place of a PTY.
- Killing unmanaged processes, modifying project files, or exposing the local control API without explicit safety controls.
- Treating the `STATUS.md` completion summary as proof of code that is absent from this workspace.

## Approaches considered

1. **One monolithic product spec and implementation.** This would cover every module at once, but it does not produce independently verifiable milestones and conflicts with the repository's phase roadmap.
2. **Sequential phase specs and vertical slices — selected.** Use the documented roadmap and dependency order, creating one Specify feature at a time. This provides testable increments and avoids pretending the absent source is already implemented.
3. **Choose isolated modules ad hoc.** This could deliver a visible screen quickly, but would bypass the documented dependencies and safety-critical foundation.

## Delivery sequence

The implementation will be planned and verified in slices, not in this single document:

1. Re-establish the Phase 1 foundation in this docs-only workspace: npm workspaces, shared contracts, storage, host boundary, authenticated localhost server, and web shell/design-system integration.
2. Implement project and environment management.
3. Implement action execution, output streaming, and real PTY terminals.
4. Implement process, port, and Git management.
5. Implement workspaces and workflow orchestration.
6. Implement monitoring, files, notifications, import/export, and backup.
7. Complete cross-platform, performance, security, accessibility, and UX-gate verification.

Each phase will use Specify → plan/tasks → implementation → focused validation, with `docs/STATUS.md` updated only when evidence supports the reported state. Only one feature/spec is created per Specify invocation.

## Constraints and settled decisions

- Local-first, single-user, localhost-only; session token plus Origin/Host validation for host-affecting APIs.
- Follow the stack documented in `docs/02-architecture.md` and the constitution: Node.js/TypeScript, Fastify/WebSocket, SQLite, host adapters, React/Vite, Ant Design 6, and real PTY support.
- Keep OS-specific process, filesystem, terminal, and port behavior behind the host abstraction.
- Preserve process-vs-browser lifecycle semantics, safe process-tree termination, secret masking, and non-destructive defaults.
- Ant Design 6 and the UX governance in `docs/08-ux-governance.md` are mandatory; new screens require loading, empty, error, keyboard, accessibility, responsive, dark/light, and UX-gate coverage.
- Do not add dependencies outside the approved architecture without assessing the trade-off; do not claim platform verification without running the relevant tests.

## Clarifications from builder review

- **Workflows:** Support user-configured script/action nodes, in addition to the documented DAG capabilities (sequential/parallel execution, conditions, dependencies, retry, timeout, failure handling, cancellation, and output passing). Script execution is local to the configured project/workspace; it does not introduce remote targets. Reuse the product's safe execution rules: executable plus argument list by default, shell use explicit, and destructive behavior confirmed.
- **Restore:** Treat backup as a snapshot. Validate it before changes; require explicit confirmation; replace the current configuration only when valid; preserve the current state if restore fails. Do not silently merge conflicting records.
- **Desktop notifications:** Provide in-app notifications and browser desktop notifications while the portal is open, subject to browser permission. A separate native desktop shell/service is out of scope.

## Decisions left to the builder

- Exact package/file sequencing and API details within each approved phase.
- How to adapt roadmap briefs whose prerequisites are missing from the current workspace, while preserving their contracts and scope.
- Which capabilities can be verified on the available operating system and which must be reported as partially verified.
