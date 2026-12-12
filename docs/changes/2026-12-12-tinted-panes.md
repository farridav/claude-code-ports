# Tinted blocks for ports

- Each project is a tinted block, with the port numbers lined up.
- Stop is a power icon on the desktop and `stop` in a terminal, and still asks first.
- What it lists and how it stops a process are unchanged.

The same redesign in the other mods: [handoff](https://github.com/farridav/claude-code-handoff/blob/main/docs/changes/2026-12-12-tinted-panes.md), [pull-requests](https://github.com/farridav/claude-code-pull-requests/blob/main/docs/changes/2026-12-12-tinted-panes.md), [multi-repo](https://github.com/farridav/claude-code-recursive-git/blob/main/docs/changes/2026-12-12-tinted-panes.md).

```mermaid
flowchart LR
  subgraph Before
    a["Cards with port chips"] --> b["■ stops it"]
  end
  subgraph After
    c["A tinted block for each project"] --> d["Ports in a column, then the name"]
    d --> e["Icon with a tooltip, or a word in a terminal"]
  end
  Before --> After
```

| File | Change | Reason |
| --- | --- | --- |
| `hooks/ui.tsx` | New: the header, tinted blocks and actions | An action is an icon with a tooltip on the desktop and a word in a terminal, decided in one place |
| `hooks/register.tsx` | Draws with the shared pieces | One look across the mods |
| `tests/register.test.tsx` | Follows the new rows, and covers icon against word | Keeps the behaviour above checked |
| `CONTRIBUTING.md` | Rewrites the pane style | So the four panes stay alike |
| `Makefile` | Claude Code 2.1.345, TypeScript 5.9 | Older builds refuse an icon in a button; TypeScript 5.6 gives up on the API types |
| `README.md`, `docs/images/` | Describes the new pane, with fresh screenshots | The old ones showed the old pane |

## Duplication noticed, not acted on

- `hooks/ui.tsx` is copied into each of the four repos, differing in its icons and in whether a block folds. They publish separately, so sharing it would need a package and a build step.
