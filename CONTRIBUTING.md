# Contributing to FluidForge

Thank you for your interest in contributing to **FluidForge**, a free and open-source multi-domain engineering CAD and real-time simulation suite.

## License

FluidForge is licensed strictly under the **GNU Affero General Public License v3.0 only (`AGPL-3.0-only`)**.
All contributions must be original work compatible with `AGPL-3.0-only` and carry the SPDX header:

```ts
// SPDX-License-Identifier: AGPL-3.0-only
```

Do not submit copyrighted proprietary symbol libraries, vendor binaries, manuals, or third-party proprietary circuit files.

## Language Policy

All repository content — source code, comments, identifiers, tests, documentation, commit messages, pull requests, and issues — must be written in **English**.

## Development Workflow

- Node.js 24+ is required (native TypeScript execution and `node:test`).
- Run tests locally with:
  ```bash
  npm test
  npm run typecheck
  ```
- All heavy production bundles, end-to-end Playwright UI tests, and cross-platform desktop binaries (Linux, Windows, macOS) are built and verified in GitHub Actions CI.
