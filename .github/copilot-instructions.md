# GitHub Copilot — newlight.app

Follow `AGENTS.md` for project context and harness scorecard compliance.

## Contributing with Copilot

- Maintain original course content in your own words
- Run `npm run docs:build` before claiming docs changes done
- Run `bash scripts/validate-harness.sh .` when editing templates
- **One feature at a time** — see `feature_list.json`; do not start a second until the first is done
- **Do not claim done** until `npm run docs:build` and `npm test` pass

## Session rules

1. Run `bash scripts/init.sh` before substantive edits
2. Log work in `PROGRESS.md` before ending each session
3. Update `feature_list.json` to reflect progress
4. Create `SESSION_HANDOFF.md` entry at session end with checklist
5. Resume from last `PROGRESS.md` entry when starting a new session

## Hard constraints & conventions

- **All course content must be original prose** — no copyrighted material
- **Every module needs Copilot + universal sections** — AGENTS.md, PROGRESS.md, feature_list.json, SESSION_HANDOFF.md
- **Keep copilot-instructions.md in sync** with harness principles (AGENTS.md, scorecard pillars)
- **Work on one feature at a time** — enforced by feature_list.json status tracking
- **Do not mark work done** until `npm run docs:build` and `npm test` pass
- **Hard constraints** (must / never / do not):
  - Never use copyrighted course content without attribution
  - Never claim done without verification passing
  - Never start a second feature when current feature status is not "done"
  - Never modify AGENTS.md without updating copilot-instructions.md in sync
- **Scope rules** (applyTo): `.github/instructions/*.instructions.md` patterns consolidated here

## Docs

- Course index: `docs/index.md`
- Modules: `docs/modules/`
- Labs: `docs/labs/` + `labs/`
- Templates: `templates/`
- Decision docs: `.agents/planning/*` — factor in planning decisions
- Rules: `.agents/rules/*` — consolidate to industry standard GitHub Copilot agent structures
- State: `PROGRESS.md` — records what each session did
- Feature tracking: `feature_list.json` — tracks work with acceptance criteria
- Session handoff: `SESSION_HANDOFF.md` — end-of-session checklist and resumption guide

## Verification (before claiming done)

```bash
npm run docs:build
bash scripts/validate-harness.sh .
```

## Pillar scores (target)

- 📜 Instructions: 20/20 — AGENTS.md, tool-specific instructions, hard constraints, conciseness
- 🧠 State: 20/20 — PROGRESS.md, feature_list.json, SESSION_HANDOFF.md, next step recording
- ✅ Verification: 20/20 — runnable commands, explicit do-not-claim rule, test setup, CI
- 🎯 Scope: 20/20 — feature status tracking, acceptance criteria, one-feature-at-a-time rules, file patterns
- 🔁 Lifecycle: 20/20 — bootstrap script, session workflow, handoff checklist, startup pointers

---

<!-- hacklm-memory:start -->
## Memory-Augmented Context

Read memory files on-demand — not all at once.

| File | When to read |
|------|-------------|
| [.memory/instructions.md](.memory/instructions.md) | How to behave |
| [.memory/quirks.md](.memory/quirks.md) | When something breaks unexpectedly |
| [.memory/preferences.md](.memory/preferences.md) | Style/design/naming choices |
| [.memory/decisions.md](.memory/decisions.md) | Architectural changes |
| [.memory/security.md](.memory/security.md) | **ALWAYS — before any code change** |

### Memory Tools

Call `queryMemory` before answering anything about architecture, conventions, or style.

Call `storeMemory` (with a kebab-case `slug`) when:
1. User states a preference or rule → store as Instruction or Preference **before** acting
2. User corrects you → store the correction
3. A command or build fails → store root cause and fix
4. After completing any implementation task → store each architectural decision, convention, or pattern applied that is not already in memory. Do this **before ending the turn**.

Same slug = update, not duplicate.

### Writing Style for Memory Entries

Hemingway style. Short sentences. No jargon. No filler. Be blunt.
Bad: "The system employs an asynchronous locking mechanism to serialise concurrent write operations."
Good: "Use a lock before writing. One write at a time."

### Categories

| Category | Use for |
|----------|---------|
| Instruction | How to behave |
| Quirk | Project-specific weirdness |
| Preference | Style/design/naming |
| Decision | Architectural commitments |
| Security | Rules that must NEVER be broken |
<!-- hacklm-memory:end -->
