# Security Policy

## Supported versions

Only the latest release and `main` receive security fixes.

| Version        | Supported |
| -------------- | --------- |
| latest release | ✅        |
| `main`         | ✅        |
| older releases | ❌        |

## Threat model

Developer Workspace Portal is a **single-user tool that runs on your own machine**. The design assumes only the local user can reach it:

- the API listens on `127.0.0.1` only (not configurable);
- every request must carry a loopback `Host` on an allowed port, and a matching `Origin` when one is sent;
- all routes except health and session creation require a random `httpOnly`, `SameSite=Strict` session cookie;
- file access is confined to allowed roots (no `..`, no symlink escape, `.git` read-only, the database and key never served);
- environment secrets are encrypted at rest with AES-256-GCM and masked in logs and exports.

**Do not expose the portal to a network** (reverse proxy, port forwarding, `0.0.0.0`). Running it that way is outside the supported model, and reports that depend on it are not vulnerabilities.

In scope: bypass of the loopback/Host/Origin/session checks (including DNS-rebinding and cross-site request techniques), path traversal or symlink escape, command or argument injection, secret disclosure, killing processes outside the managed set without acknowledgement, and unsafe handling of untrusted repository content.

## Reporting a vulnerability

Please report privately — **do not open a public issue or pull request** for a vulnerability.

Use GitHub's private reporting: go to the repository's **Security** tab → **Report a vulnerability**
(<https://github.com/tranphuc8a/project-management/security/advisories/new>).

Include the affected version or commit, the steps to reproduce, and the impact you expect. You can expect an acknowledgement within a few days and a fix or mitigation plan after triage. Please allow time for a fix before any public disclosure; reporters are credited in the release notes unless they prefer to stay anonymous.

If private reporting is unavailable to you, open an issue titled "Security contact request" **without any technical detail**, and the maintainer will arrange a private channel.
