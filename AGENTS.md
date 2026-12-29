# AGENTS.md — newlight.app

## Project

A lightweight modular web CRM for New Light Anglican Church built with Vite + React + React Router.

## Commands

```bash
npm install
npm run docs:dev      # VitePress local site
npm run docs:build    # production build
npm run validate      # harness self-check
bash scripts/init.sh  # install + verify course repo
```

## Verification (before claiming done)

```bash
npm run docs:build
bash scripts/validate-harness.sh .
```

## Hard constraints

- All course content must be original prose
- Every module needs Copilot + universal sections
- Keep copilot-instructions.md in sync with harness principles
- Work on one feature at a time — see `feature_list.json`; do not start a second until the first is done
- Do not mark work done until `npm run docs:build` and `npm test` pass

## Doc map

- Course index: `docs/index.md`
- Modules: `docs/modules/`
- Labs: `docs/labs/` + `labs/`
- Templates: `templates/`

## Session lifecycle

Read PROGRESS.md and feature_list.json before multi-session work on this repo.