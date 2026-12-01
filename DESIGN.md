# DESIGN.md

## Surface brief: the chat page

- Visitor mode: Operate. The visitor came to talk to the character and to pick which take each mood plays.
- Visual direction: a cartoon theatre at night. The room is dark teal ink; the stage, a 16:9 screen with a soft warm glow under it, is the only light. The character's own art supplies the colour.
- Intensity: restrained. The loops are the show; the interface stays out of the way.
- Signature move: moods swap by crossfading stacked loops in place, so the character never flashes to black between talking and reacting.

Chosen by the builder from the brief, not picked by the owner. Change them here first if the direction changes.

## System

| Token | Value | Use |
| --- | --- | --- |
| `--paper` | `#13201f` | Page ground |
| `--paper-2` | `#1c2c2a` | Take tiles, code blocks |
| `--field` | `#0e1817` | Text field |
| `--ink` | `#f3e6c8` | Text |
| `--ink-2` | `#b9ab8c` | Secondary text (7.4:1 on ground) |
| `--tomato` | `#b53620` | Send button |
| `--gold` | `#e3b341` | Focus ring, the take in use, Play again |
| `--line` | `#2f4340` | Dividers, tile edges |
| `--bad` | `#ff8a73` | Errors |

- Type: Bricolage Grotesque from Google Fonts, upright only, 400 to 700. Tabular numerals for costs and times. Monospace only for commands.
- Spacing: 8 px inside a group, 24 px between groups, 40 px between the stage and the chat.
- Components: native HTML controls (form, textarea, buttons with `aria-pressed` for the take picker). No framework and no runtime dependencies, as in every mischief kit.

## Screen spec

- Goal: talk to the character and hear it answer.
- Primary action: Send (Enter sends, Shift+Enter adds a line).
- Decision order: the conversation first; the take picker sits below, apart.
- States:
  - Empty (no character set up): the setup commands and the cost, and the mock command.
  - Idle: the idle loop plays; the log invites a first message.
  - Waiting: the thinking loop plays, Send reads Sending and is disabled.
  - Talking: the talking loop plays under the audio; the line, its mood, cost and time appear in the log with Play again.
  - Reacting: the mood loop plays for 1.4 s, then idle.
  - Error: the message under the field says what failed and that nothing was retried.
  - Mock: a line in the header says replies are canned and nothing is billed.
- The note under the stage always says the mouth is not synced to the words.
