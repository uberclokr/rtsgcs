# Issue tracker: Gitea/Forgejo

Issues and PRDs for this repo live as issues on the self-hosted Gitea/Forgejo server at
`http://192.168.1.36:3000`, repo **`phill/rtsgcs`** (the rebuild; the prior iteration's repo was
renamed to `phill/rtsgcs-old`). Use the [`tea`](https://gitea.com/gitea/tea) CLI (invoked as
`tea-cli` on this machine) for **reads**, but **create/label operations go through the Gitea REST
API** — this `tea` build is incompatible with the server's API on writes (see below).

> All `tea-cli` commands accept `--repo phill/rtsgcs` (or run inside the clone and omit it).
> The configured login is `192.168.1.36:3000`; `tea-cli` prints a harmless
> `NOTE: no gitea login detected, falling back to login '192.168.1.36:3000'` — ignore it.

> **Known breakage:** `tea-cli issues create` fails with
> `json: cannot unmarshal array into Go value of type gitea.Issue` against this Gitea/Forgejo
> version (a tea↔server mismatch). **Create issues via the REST API instead** (see
> "Creating issues & labels"). `tea` reads (`issues list`, `issues <index>`) work fine.

## Conventions

- **Create an issue**: use the REST API (see "Creating issues & labels (REST)"), *not*
  `tea-cli issues create` — it is broken on this server.
- **Read an issue**: `tea-cli issues <index> --comments` (a bare index shows the issue in detail).
  Add `--output yaml` for machine-readable output.
- **List issues**: `tea-cli issues list --state all --output yaml` with `--labels "..."`,
  `--state open|closed|all`, `--keyword "..."`, or `--author "..."` filters.
  Use `--fields index,title,state,labels,author` to control columns.
- **Comment on an issue**: `tea-cli comment <index> "..."` (works for issues and PRs alike).
- **Close / reopen**: `tea-cli issues close <index>` / `tea-cli issues reopen <index>`.
  `tea` has no "close with comment" flag — post the explanation first with
  `tea-cli comment <index> "..."`, then close.

### Creating issues & labels (REST)

All writes use the Gitea REST API. The token is the one registered with `tea login` (with
`write:issue` scope) — it is stored at `~/.config/tea/config.yml` under the `192.168.1.36:3000`
login if you need to read it.

```bash
export GITEA_TOKEN=...                       # scoped write:issue token (see tea config)
API=http://192.168.1.36:3000/api/v1/repos/phill/rtsgcs
H="Authorization: token $GITEA_TOKEN"
```

Labels are referenced by **numeric id**, not name. Resolve names → ids once:

```bash
curl -s -H "$H" "$API/labels"   # -> [{ "id": 8, "name": "ready-for-agent", ... }, ...]
```

**Create an issue** (encode multi-line markdown bodies safely with Python/jq, not bash quoting):

```bash
RFA=$(curl -s -H "$H" "$API/labels" | python3 -c 'import sys,json;print(next(l["id"] for l in json.load(sys.stdin) if l["name"]=="ready-for-agent"))')
python3 -c 'import json,sys;print(json.dumps({"title":sys.argv[1],"body":open(sys.argv[2]).read(),"labels":[int(sys.argv[3])]}))' "My title" body.md "$RFA" > /tmp/p.json
curl -s -X POST -H "$H" -H 'Content-Type: application/json' "$API/issues" -d @/tmp/p.json
```

### Label changes on existing issues

- **Replace the full label set** (the simplest way to move an issue between triage states —
  send exactly the labels it should now have):
  `curl -s -X PUT  -H "$H" -H 'Content-Type: application/json' "$API/issues/<index>/labels" -d '{"labels":[<id>,...]}'`
- **Add a label**:
  `curl -s -X POST -H "$H" -H 'Content-Type: application/json' "$API/issues/<index>/labels" -d '{"labels":[<id>]}'`
- **Remove one label**:
  `curl -s -X DELETE -H "$H" "$API/issues/<index>/labels/<labelId>"`

(See `docs/agents/triage-labels.md` for the canonical name → label mapping; the ids above are
discovered at runtime via the `labels` endpoint, not hard-coded.)

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature
requests; `/triage` reads this flag.)_

When set to `yes`, PRs run through the same labels and states as issues:

- **List PRs**: `tea-cli pulls list --state all --output yaml`, or
  `tea-cli issues list --kind pulls` to apply issue-style filters. Keep only PRs whose author is
  not a collaborator/owner (a contributor's request, not a maintainer's in-flight work — check
  membership against the repo's collaborator list via
  `curl -s -H "$H" "$API/collaborators"`).
- **Read a PR**: `tea-cli pulls <index> --comments`; use `--fields ...,diff,patch` for the diff.
- **Comment / close**: `tea-cli comment <index> "..."`, `tea-cli pulls close <index>`.
- **Labels**: same REST-API fallback as issues — Gitea shares one number space across issues and
  PRs, so `$API/issues/<index>/labels` works for a PR index too.

## When a skill says "publish to the issue tracker"

Create a Gitea issue with `tea-cli issues create`.

## When a skill says "fetch the relevant ticket"

Run `tea-cli issues <index> --comments`.
