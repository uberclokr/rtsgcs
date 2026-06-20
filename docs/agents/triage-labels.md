# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the
actual label strings used in this repo's Gitea issue tracker. All five labels exist on the
server (`phill/rtsgcs`) and were created during setup.

| Label in mattpocock/skills | Label in our tracker | Meaning                                  |
| -------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `ready-for-human`    | Requires human implementation            |
| `wontfix`                  | `wontfix`            | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding
label string from this table.

To apply a label at issue-creation time, pass `--labels "<name>"` to `tea-cli issues create`.
To change labels on an **existing** issue, use the Gitea REST API fallback documented in
`docs/agents/issue-tracker.md` (the API references labels by numeric id, resolved at runtime).

Edit the right-hand column if you ever rename these labels in Gitea.
